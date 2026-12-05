const express = require('express');
const db = require('../db');
const { requireAdmin } = require('../middleware/auth');

const router = express.Router();
router.use(requireAdmin);

const clean = (b) => ({
  name: (b.name || '').trim(),
  category: b.category === 'zapatos' ? 'zapatos' : 'ropa',
  size: (b.size || '').trim(),
  price: Number(b.price),
  stock: parseInt(b.stock, 10),
  description: (b.description || '').trim(),
  image_url: (b.image_url || '').trim(),
});
const invalid = (p) => !p.name || !(p.price >= 0) || !(p.stock >= 0);

// LISTAR + BUSCAR
router.get('/', async (req, res) => {
  const q = (req.query.q || '').trim();
  const r = q
    ? await db.query('SELECT * FROM products WHERE name ILIKE $1 OR category ILIKE $1 ORDER BY id DESC', [`%${q}%`])
    : await db.query('SELECT * FROM products ORDER BY id DESC');
  res.render('admin/list', { title: 'Administrar productos', products: r.rows, q });
});

// CREAR
router.get('/new', (req, res) => res.render('admin/form', { title: 'Nuevo producto', product: null }));

router.post('/', async (req, res) => {
  const p = clean(req.body);
  if (invalid(p)) {
    req.session.flash = { type: 'error', text: 'Revisa el nombre, el precio y el stock.' };
    return res.redirect('/admin/new');
  }
  await db.query(
    `INSERT INTO products (name, category, size, price, stock, description, image_url)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [p.name, p.category, p.size, p.price, p.stock, p.description, p.image_url]
  );
  req.session.flash = { type: 'ok', text: 'Producto creado.' };
  res.redirect('/admin');
});

// EDITAR
router.get('/:id/edit', async (req, res) => {
  const r = await db.query('SELECT * FROM products WHERE id = $1', [req.params.id]);
  if (!r.rowCount) return res.redirect('/admin');
  res.render('admin/form', { title: 'Editar producto', product: r.rows[0] });
});

router.post('/:id', async (req, res) => {
  const p = clean(req.body);
  if (invalid(p)) {
    req.session.flash = { type: 'error', text: 'Revisa el nombre, el precio y el stock.' };
    return res.redirect(`/admin/${req.params.id}/edit`);
  }
  await db.query(
    `UPDATE products SET name=$1, category=$2, size=$3, price=$4, stock=$5, description=$6, image_url=$7
     WHERE id=$8`,
    [p.name, p.category, p.size, p.price, p.stock, p.description, p.image_url, req.params.id]
  );
  req.session.flash = { type: 'ok', text: 'Producto actualizado.' };
  res.redirect('/admin');
});

// ELIMINAR
router.post('/:id/delete', async (req, res) => {
  await db.query('DELETE FROM products WHERE id = $1', [req.params.id]);
  req.session.flash = { type: 'ok', text: 'Producto eliminado.' };
  res.redirect('/admin');
});

module.exports = router;
