require('dotenv').config();
const path = require('path');
const express = require('express');
const session = require('express-session');
const db = require('./src/db');

const app = express();

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'dev-secret',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 1000 * 60 * 60 * 8 },
  })
);

// Variables disponibles en todas las vistas
app.use(async (req, res, next) => {
  res.locals.user = req.session.user || null;
  res.locals.currentPath = req.path;
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  res.locals.money = (n) => '$ ' + Number(n).toLocaleString('es-CO');
  res.locals.cartCount = 0;
  if (req.session.user && req.session.user.role === 'user') {
    const r = await db.query(
      'SELECT COALESCE(SUM(quantity), 0)::int AS n FROM cart_items WHERE user_id = $1',
      [req.session.user.id]
    );
    res.locals.cartCount = r.rows[0].n;
  }
  next();
});

app.get('/', (req, res) => {
  res.render('home', { title: 'Inicio' });
});

app.use(require('./src/routes/auth'));
app.use(require('./src/routes/shop'));
app.use(require('./src/routes/orders'));
app.use('/admin', require('./src/routes/adminOrders'));
app.use('/admin', require('./src/routes/admin'));

app.use((req, res) => {
  res.status(404).render('error', { title: 'No encontrado', message: 'Esa página no existe.' });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', { title: 'Error', message: 'Ocurrió un error en el servidor.' });
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Tienda corriendo en http://localhost:${port}`));
