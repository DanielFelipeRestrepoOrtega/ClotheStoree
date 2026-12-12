const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');

const router = express.Router();

router.get('/login', (req, res) => res.render('login', { title: 'Entrar' }));

router.post('/login', async (req, res) => {
  const { email, password } = req.body;
  const r = await db.query('SELECT * FROM users WHERE email = $1', [(email || '').trim().toLowerCase()]);
  const u = r.rows[0];
  if (!u || !(await bcrypt.compare(password || '', u.password_hash))) {
    req.session.flash = { type: 'error', text: 'Correo o contraseña incorrectos.' };
    return res.redirect('/login');
  }
  req.session.user = { id: u.id, name: u.name, email: u.email, role: u.role };
  res.redirect(u.role === 'admin' ? '/admin' : '/products');
});

router.get('/register', (req, res) => res.render('register', { title: 'Crear cuenta' }));

router.post('/register', async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password || password.length < 6) {
    req.session.flash = { type: 'error', text: 'Completa todos los campos. La contraseña debe tener mínimo 6 caracteres.' };
    return res.redirect('/register');
  }
  const exists = await db.query('SELECT 1 FROM users WHERE email = $1', [email.trim().toLowerCase()]);
  if (exists.rowCount) {
    req.session.flash = { type: 'error', text: 'Ese correo ya tiene una cuenta.' };
    return res.redirect('/register');
  }
  const hash = await bcrypt.hash(password, 10);
  // Todo registro público nace con rol "user". El admin se crea solo desde la base de datos.
  await db.query('INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, $4)', [
    name.trim(), email.trim().toLowerCase(), hash, 'user',
  ]);
  req.session.flash = { type: 'ok', text: 'Cuenta creada. Ya puedes entrar.' };
  res.redirect('/login');
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

module.exports = router;
