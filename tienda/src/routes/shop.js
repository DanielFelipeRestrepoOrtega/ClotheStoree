const express = require('express');
const db = require('../db');
const { requireLogin } = require('../middleware/auth');

const router = express.Router();

// Catálogo con búsqueda por nombre/descripción y filtro por categoría
router.get('/products', requireLogin, async (req, res) => {
  const q = (req.query.q || '').trim();
  const cat = req.query.cat || '';
  const params = [];
  let where = 'WHERE 1=1';
  if (q) { params.push(`%${q}%`); where += ` AND (name ILIKE $${params.length} OR description ILIKE $${params.length})`; }
  if (cat) { params.push(cat); where += ` AND category = $${params.length}`; }
  const r = await db.query(`SELECT * FROM products ${where} ORDER BY id DESC`, params);
  res.render('products', { title: 'Catálogo', products: r.rows, q, cat });
});

router.post('/cart/add/:id', requireLogin, async (req, res) => {
  if (req.session.user.role !== 'user') return res.redirect('/admin');
  const p = await db.query('SELECT id, stock FROM products WHERE id = $1', [req.params.id]);
  if (!p.rowCount || p.rows[0].stock < 1) {
    req.session.flash = { type: 'error', text: 'Producto no disponible.' };
    return res.redirect('/products');
  }
  await db.query(
    `INSERT INTO cart_items (user_id, product_id, quantity) VALUES ($1, $2, 1)
     ON CONFLICT (user_id, product_id) DO UPDATE SET quantity = cart_items.quantity + 1`,
    [req.session.user.id, req.params.id]
  );
  req.session.flash = { type: 'ok', text: 'Añadido al carrito.' };
  res.redirect(req.get('referer') || '/products');
});

router.get('/cart', requireLogin, async (req, res) => {
  const r = await db.query(
    `SELECT c.id, c.quantity, p.name, p.size, p.price, (c.quantity * p.price) AS subtotal
     FROM cart_items c JOIN products p ON p.id = c.product_id
     WHERE c.user_id = $1 ORDER BY c.id`,
    [req.session.user.id]
  );
  const total = r.rows.reduce((s, i) => s + Number(i.subtotal), 0);
  res.render('cart', { title: 'Carrito', items: r.rows, total });
});

router.post('/cart/remove/:id', requireLogin, async (req, res) => {
  await db.query('DELETE FROM cart_items WHERE id = $1 AND user_id = $2', [req.params.id, req.session.user.id]);
  res.redirect('/cart');
});

module.exports = router;
