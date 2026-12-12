const express = require('express');
const db = require('../db');
const { requireLogin } = require('../middleware/auth');
const { simulatePayment } = require('../services/paymentSimulator');

const router = express.Router();

const getCartItems = async (queryable, userId, lockRows = false) => {
  const lockClause = lockRows ? ' FOR UPDATE OF c, p' : '';
  const result = await queryable.query(
    `SELECT c.id AS cart_item_id, c.product_id, c.quantity, p.name, p.price
     FROM cart_items c
     JOIN products p ON p.id = c.product_id
     WHERE c.user_id = $1
     ORDER BY c.id${lockClause}`,
    [userId]
  );
  return result.rows;
};

const calculateTotalCents = (items) => items.reduce(
  (sum, item) => sum + Math.round(Number(item.price) * 100) * Number(item.quantity),
  0
);

const flashAndRedirect = (req, res, path, text) => {
  req.session.flash = { type: 'error', text };
  return res.redirect(path);
};

const requireCustomer = (req, res, next) => {
  if (req.session.user.role !== 'user') {
    return res.status(403).render('error', {
      title: 'Sin permiso',
      message: 'Esta sección es solo para clientes.',
    });
  }
  next();
};

router.get('/checkout', requireLogin, requireCustomer, async (req, res) => {
  const items = await getCartItems(db, req.session.user.id);
  if (!items.length) {
    return flashAndRedirect(req, res, '/cart', 'Tu carrito está vacío.');
  }

  const total = calculateTotalCents(items) / 100;
  res.render('checkout', { title: 'Finalizar compra', items, total });
});

router.post('/checkout', requireLogin, requireCustomer, async (req, res) => {
  const userId = req.session.user.id;
  const body = req.body || {};
  const items = await getCartItems(db, userId);
  if (!items.length) {
    return flashAndRedirect(req, res, '/cart', 'Tu carrito está vacío.');
  }

  const totalCents = calculateTotalCents(items);
  const payment = await simulatePayment({
    amount: totalCents / 100,
    cardNumber: body.cardNumber,
    expiry: body.expiry,
    cvv: body.cvv,
    holder: body.holder,
  });

  const attemptResult = await db.query(
    `INSERT INTO payment_attempts (user_id, reference, amount, status, message, card_last4)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [userId, payment.reference, totalCents / 100, payment.status, payment.message, payment.last4]
  );
  const attemptId = attemptResult.rows[0].id;

  if (payment.status !== 'APPROVED') {
    return flashAndRedirect(req, res, '/checkout', payment.message);
  }

  let client;
  let transactionStarted = false;
  let releaseError;
  let orderId;
  let abortedPayment;

  try {
    client = await db.connect();
    await client.query('BEGIN');
    transactionStarted = true;

    const lockedItems = await getCartItems(client, userId, true);
    if (!lockedItems.length) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      abortedPayment = { path: '/cart', message: 'Tu carrito está vacío.' };
    } else if (calculateTotalCents(lockedItems) !== totalCents) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      abortedPayment = {
        path: '/checkout',
        message: 'El carrito cambió. Revisa el total e intenta de nuevo.',
      };
    } else {
      const orderResult = await client.query(
        `INSERT INTO orders (user_id, total, status, payment_reference, card_last4)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [userId, totalCents / 100, 'PAID', payment.reference, payment.last4]
      );
      orderId = orderResult.rows[0].id;

      for (const item of lockedItems) {
        await client.query(
          `INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity)
           VALUES ($1, $2, $3, $4, $5)`,
          [orderId, item.product_id, item.name, item.price, item.quantity]
        );

        const stockResult = await client.query(
          'UPDATE products SET stock = stock - $1 WHERE id = $2 AND stock >= $1',
          [item.quantity, item.product_id]
        );
        if (!stockResult.rowCount) {
          await client.query('ROLLBACK');
          transactionStarted = false;
          abortedPayment = {
            path: '/cart',
            message: 'No hay stock suficiente para completar el pedido.',
          };
          break;
        }
      }

      if (!abortedPayment) {
        await client.query('DELETE FROM cart_items WHERE user_id = $1', [userId]);
        await client.query(
          'UPDATE payment_attempts SET order_id = $1 WHERE id = $2',
          [orderId, attemptId]
        );
        await client.query(
          `INSERT INTO order_events (order_id, event, detail, actor)
           VALUES ($1, $2, $3, $4)`,
          [
            orderId,
            'Pedido creado y pago aprobado',
            `Pago simulado aprobado. Referencia ${payment.reference}.`,
            req.session.user.name,
          ]
        );
        await client.query('COMMIT');
        transactionStarted = false;
      }
    }
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        releaseError = rollbackError;
        console.error('No se pudo revertir la transacción del pedido:', rollbackError);
      }
    }
    try {
      await db.query(
        'UPDATE payment_attempts SET status = $1, message = $2 WHERE id = $3',
        ['VOIDED', 'No fue posible completar el pedido.', attemptId]
      );
    } catch (attemptError) {
      console.error('No se pudo actualizar el intento de pago:', attemptError);
    }
    throw error;
  } finally {
    if (client) client.release(releaseError);
  }

  if (abortedPayment) {
    await db.query(
      'UPDATE payment_attempts SET status = $1, message = $2 WHERE id = $3',
      ['VOIDED', abortedPayment.message, attemptId]
    );
    return flashAndRedirect(req, res, abortedPayment.path, abortedPayment.message);
  }

  res.redirect(`/orders/${orderId}`);
});

router.get('/orders', requireLogin, requireCustomer, async (req, res) => {
  const result = await db.query(
    `SELECT id, total, status, payment_reference, card_last4, created_at
     FROM orders
     WHERE user_id = $1
     ORDER BY created_at DESC, id DESC`,
    [req.session.user.id]
  );
  res.render('orders', { title: 'Mis pedidos', orders: result.rows });
});

router.get('/orders/:id', requireLogin, requireCustomer, async (req, res) => {
  const orderId = Number(req.params.id);
  if (!Number.isSafeInteger(orderId) || orderId < 1) {
    return res.status(404).render('error', {
      title: 'Pedido no encontrado',
      message: 'No se encontró el pedido solicitado.',
    });
  }

  const orderResult = await db.query(
    `SELECT id, total, status, payment_reference, card_last4, created_at
     FROM orders
     WHERE id = $1 AND user_id = $2`,
    [orderId, req.session.user.id]
  );
  if (!orderResult.rowCount) {
    return res.status(404).render('error', {
      title: 'Pedido no encontrado',
      message: 'No se encontró el pedido solicitado.',
    });
  }

  const itemsResult = await db.query(
    `SELECT id, product_id, product_name, unit_price, quantity
     FROM order_items
     WHERE order_id = $1
     ORDER BY id`,
    [orderId]
  );
  res.render('order', {
    title: `Pedido #${orderId}`,
    order: orderResult.rows[0],
    items: itemsResult.rows,
  });
});

module.exports = router;
