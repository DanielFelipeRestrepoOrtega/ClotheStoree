const express = require('express');
const db = require('../db');
const { requireAdmin } = require('../middleware/auth');

const router = express.Router();
const shippingStatuses = ['PREPARING', 'SHIPPED', 'DELIVERED', 'CANCELLED'];
const paymentAttemptStatuses = ['APPROVED', 'DECLINED', 'VOIDED'];
const shippingTransitions = { SHIPPED: 'PREPARING', DELIVERED: 'SHIPPED' };

class AdminOrderError extends Error {
  constructor(status, title, message) {
    super(message);
    this.status = status;
    this.title = title;
  }
}

const renderRouteError = (res, error) => {
  if (!(error instanceof AdminOrderError)) throw error;
  return res.status(error.status).render('error', {
    title: error.title,
    message: error.message,
  });
};

const parseOrderId = (value) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const withTransaction = async (callback) => {
  let client;
  let transactionStarted = false;
  let releaseError;

  try {
    client = await db.connect();
    await client.query('BEGIN');
    transactionStarted = true;
    const result = await callback(client);
    await client.query('COMMIT');
    transactionStarted = false;
    return result;
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        releaseError = rollbackError;
        console.error('No se pudo revertir la transacción administrativa:', rollbackError);
      }
    }
    throw error;
  } finally {
    if (client) client.release(releaseError);
  }
};

router.use(requireAdmin);

router.get('/orders', async (req, res) => {
  const rawStatus = req.query.estado;
  const shippingStatus = typeof rawStatus === 'string' ? rawStatus : '';
  if (rawStatus !== undefined && rawStatus !== '' && !shippingStatuses.includes(shippingStatus)) {
    return res.status(400).render('error', {
      title: 'Filtro no válido',
      message: 'El estado de envío seleccionado no es válido.',
    });
  }

  const whereClause = shippingStatus ? 'WHERE o.shipping_status = $1' : '';
  const params = shippingStatus ? [shippingStatus] : [];
  const result = await db.query(
    `SELECT o.id, o.payment_reference, u.name AS customer_name, u.email AS customer_email,
            o.created_at, o.total, o.payment_status, o.shipping_status
     FROM orders o
     JOIN users u ON u.id = o.user_id
     ${whereClause}
     ORDER BY o.created_at DESC, o.id DESC`,
    params
  );
  res.render('admin/orders', {
    title: 'Pedidos',
    orders: result.rows,
    shippingStatuses,
    selectedStatus: shippingStatus,
  });
});

router.get('/orders/:id', async (req, res) => {
  const orderId = parseOrderId(req.params.id);
  if (!orderId) {
    return res.status(404).render('error', {
      title: 'Pedido no encontrado',
      message: 'No se encontró el pedido solicitado.',
    });
  }

  const orderResult = await db.query(
    `SELECT o.id, o.user_id, u.name AS customer_name, u.email AS customer_email,
            o.created_at, o.total, o.payment_reference, o.card_last4,
            o.payment_status, o.shipping_status, o.refunded_at
     FROM orders o
     JOIN users u ON u.id = o.user_id
     WHERE o.id = $1`,
    [orderId]
  );
  if (!orderResult.rowCount) {
    return res.status(404).render('error', {
      title: 'Pedido no encontrado',
      message: 'No se encontró el pedido solicitado.',
    });
  }

  const [itemsResult, eventsResult] = await Promise.all([
    db.query(
      `SELECT id, product_id, product_name, unit_price, quantity
       FROM order_items
       WHERE order_id = $1
       ORDER BY id`,
      [orderId]
    ),
    db.query(
      `SELECT id, event, detail, actor, created_at
       FROM order_events
       WHERE order_id = $1
       ORDER BY created_at, id`,
      [orderId]
    ),
  ]);
  res.render('admin/order-detail', {
    title: `Pedido #${orderId}`,
    order: orderResult.rows[0],
    items: itemsResult.rows,
    events: eventsResult.rows,
    shippingStatuses,
  });
});

router.post('/orders/:id/status', async (req, res) => {
  const orderId = parseOrderId(req.params.id);
  if (!orderId) {
    return res.status(404).render('error', {
      title: 'Pedido no encontrado',
      message: 'No se encontró el pedido solicitado.',
    });
  }

  const nextStatus = req.body && req.body.shipping_status;
  const previousStatus = Object.prototype.hasOwnProperty.call(shippingTransitions, nextStatus)
    ? shippingTransitions[nextStatus]
    : null;
  if (!previousStatus) {
    return res.status(400).render('error', {
      title: 'Transición no válida',
      message: 'Solo se puede avanzar de Preparando a Enviado o de Enviado a Entregado.',
    });
  }

  try {
    await withTransaction(async (client) => {
      const orderResult = await client.query(
        'SELECT shipping_status FROM orders WHERE id = $1 FOR UPDATE',
        [orderId]
      );
      if (!orderResult.rowCount) {
        throw new AdminOrderError(404, 'Pedido no encontrado', 'No se encontró el pedido solicitado.');
      }
      if (orderResult.rows[0].shipping_status !== previousStatus) {
        throw new AdminOrderError(409, 'Transición no válida', 'Ese cambio no está permitido para el estado actual del pedido.');
      }

      const updateResult = await client.query(
        `UPDATE orders
         SET shipping_status = $1
         WHERE id = $2 AND shipping_status = $3
         RETURNING id`,
        [nextStatus, orderId, previousStatus]
      );
      if (!updateResult.rowCount) {
        throw new AdminOrderError(409, 'Transición no válida', 'El estado del pedido cambió. Actualiza la página e intenta de nuevo.');
      }

      await client.query(
        `INSERT INTO order_events (order_id, event, detail, actor)
         VALUES ($1, $2, $3, $4)`,
        [
          orderId,
          'Estado de envío actualizado',
          `Estado cambiado de ${previousStatus} a ${nextStatus}.`,
          req.session.user.name,
        ]
      );
    });
  } catch (error) {
    return renderRouteError(res, error);
  }

  req.session.flash = { type: 'ok', text: 'Estado de envío actualizado.' };
  res.redirect(`/admin/orders/${orderId}`);
});

router.post('/orders/:id/refund', async (req, res) => {
  const orderId = parseOrderId(req.params.id);
  if (!orderId) {
    return res.status(404).render('error', {
      title: 'Pedido no encontrado',
      message: 'No se encontró el pedido solicitado.',
    });
  }

  try {
    await withTransaction(async (client) => {
      const orderResult = await client.query(
        `SELECT id, payment_reference, payment_status, shipping_status
         FROM orders
         WHERE id = $1
         FOR UPDATE`,
        [orderId]
      );
      if (!orderResult.rowCount) {
        throw new AdminOrderError(404, 'Pedido no encontrado', 'No se encontró el pedido solicitado.');
      }

      const order = orderResult.rows[0];
      if (order.payment_status !== 'PAID' || order.shipping_status === 'DELIVERED') {
        throw new AdminOrderError(
          409,
          'Reembolso no permitido',
          'El pedido ya fue reembolsado o ya fue entregado.'
        );
      }

      const itemsResult = await client.query(
        'SELECT product_id, quantity FROM order_items WHERE order_id = $1',
        [orderId]
      );
      for (const item of itemsResult.rows) {
        await client.query(
          'UPDATE products SET stock = stock + $1 WHERE id = $2',
          [item.quantity, item.product_id]
        );
      }

      const updateResult = await client.query(
        `UPDATE orders
         SET payment_status = $1, shipping_status = $2, refunded_at = NOW()
         WHERE id = $3 AND payment_status = $4 AND shipping_status <> $5
         RETURNING id`,
        ['REFUNDED', 'CANCELLED', orderId, 'PAID', 'DELIVERED']
      );
      if (!updateResult.rowCount) {
        throw new AdminOrderError(
          409,
          'Reembolso no permitido',
          'El pedido ya fue reembolsado o ya fue entregado.'
        );
      }

      await client.query(
        `INSERT INTO order_events (order_id, event, detail, actor)
         VALUES ($1, $2, $3, $4)`,
        [
          orderId,
          'Reembolso procesado',
          `Reembolso simulado de la referencia ${order.payment_reference}.`,
          req.session.user.name,
        ]
      );
    });
  } catch (error) {
    return renderRouteError(res, error);
  }

  req.session.flash = { type: 'ok', text: 'Reembolso simulado procesado; el inventario fue devuelto.' };
  res.redirect(`/admin/orders/${orderId}`);
});

router.get('/payments', async (req, res) => {
  const rawStatus = req.query.status;
  const status = typeof rawStatus === 'string' ? rawStatus : '';
  if (rawStatus !== undefined && rawStatus !== '' && !paymentAttemptStatuses.includes(status)) {
    return res.status(400).render('error', {
      title: 'Filtro no válido',
      message: 'El estado de pago seleccionado no es válido.',
    });
  }

  const whereClause = status ? 'WHERE p.status = $1' : '';
  const params = status ? [status] : [];
  const result = await db.query(
    `SELECT p.id, p.order_id, COALESCE(u.name, 'Usuario eliminado') AS customer_name,
            u.email AS customer_email, p.reference, p.amount, p.status, p.message,
            p.card_last4, p.created_at
     FROM payment_attempts p
     LEFT JOIN users u ON u.id = p.user_id
     ${whereClause}
     ORDER BY p.created_at DESC, p.id DESC`,
    params
  );
  res.render('admin/payments', {
    title: 'Intentos de pago',
    attempts: result.rows,
    paymentStatuses: paymentAttemptStatuses,
    selectedStatus: status,
  });
});

router.get('/carts', async (req, res) => {
  const result = await db.query(
    `SELECT u.id AS user_id, u.name AS customer_name, u.email AS customer_email,
            SUM(c.quantity)::int AS product_count,
            SUM(c.quantity * p.price) AS total
     FROM users u
     JOIN cart_items c ON c.user_id = u.id
     JOIN products p ON p.id = c.product_id
     WHERE u.role = $1
     GROUP BY u.id, u.name, u.email
     ORDER BY total DESC, u.name ASC`,
    ['user']
  );
  res.render('admin/carts', { title: 'Carritos de clientes', carts: result.rows });
});

router.get('/sales', async (req, res) => {
  const [salesResult, refundsResult, shippingResult, productsResult, attemptsResult] = await Promise.all([
    db.query(
      `SELECT COALESCE(SUM(total), 0) AS total_sold,
              COUNT(*) AS order_count,
              COALESCE(AVG(total), 0) AS average_ticket
       FROM orders
       WHERE payment_status = $1`,
      ['PAID']
    ),
    db.query(
      `SELECT COALESCE(SUM(total), 0) AS total_refunded
       FROM orders
       WHERE payment_status = $1`,
      ['REFUNDED']
    ),
    db.query(
      `SELECT shipping_status, COUNT(*)::int AS order_count
       FROM orders
       WHERE payment_status = $1
       GROUP BY shipping_status
       ORDER BY shipping_status`,
      ['PAID']
    ),
    db.query(
      `SELECT i.product_id, i.product_name,
              SUM(i.quantity)::int AS quantity_sold,
              SUM(i.unit_price * i.quantity) AS total_sales
       FROM order_items i
       JOIN orders o ON o.id = i.order_id
       WHERE o.payment_status = $1
       GROUP BY i.product_id, i.product_name
       ORDER BY SUM(i.quantity) DESC, i.product_name ASC
       LIMIT $2`,
      ['PAID', 5]
    ),
    db.query(
      `SELECT COUNT(*) AS rejected_attempts
       FROM payment_attempts
       WHERE status = $1`,
      ['DECLINED']
    ),
  ]);

  const sales = salesResult.rows[0];
  res.render('admin/sales', {
    title: 'Indicadores de ventas',
    totalSold: sales.total_sold,
    orderCount: Number(sales.order_count),
    averageTicket: sales.average_ticket,
    totalRefunded: refundsResult.rows[0].total_refunded,
    ordersByShippingStatus: shippingResult.rows,
    topProducts: productsResult.rows,
    rejectedAttempts: Number(attemptsResult.rows[0].rejected_attempts),
  });
});

module.exports = router;
