// Crea la base de datos (si no existe), las tablas y datos de prueba.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const bcrypt = require('bcryptjs');

const base = {
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
};

(async () => {
  const dbName = process.env.DB_NAME;

  let c = new Client({ ...base, database: 'postgres' });
  await c.connect();
  const exists = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (!exists.rowCount) {
    await c.query(`CREATE DATABASE "${dbName}"`);
    console.log(`Base de datos "${dbName}" creada.`);
  }
  await c.end();

  c = new Client({ ...base, database: dbName });
  await c.connect();
  await c.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  console.log('Tablas listas.');

  const adminHash = await bcrypt.hash('admin123', 10);
  const userHash = await bcrypt.hash('cliente123', 10);
  await c.query(
    `INSERT INTO users (name, email, password_hash, role) VALUES
     ('Administrador', 'admin@tienda.com', $1, 'admin'),
     ('Cliente Demo', 'cliente@tienda.com', $2, 'user')
     ON CONFLICT (email) DO NOTHING`,
    [adminHash, userHash]
  );

  const n = await c.query('SELECT COUNT(*)::int AS n FROM products');
  if (n.rows[0].n === 0) {
    await c.query(`INSERT INTO products (name, category, size, price, stock, description) VALUES
      ('Camiseta básica algodón', 'ropa', 'M', 39900, 25, 'Camiseta de algodón, corte regular.'),
      ('Jean slim azul oscuro', 'ropa', '32', 119900, 12, 'Jean elástico de tiro medio.'),
      ('Camisa de lino manga larga', 'ropa', 'L', 89900, 8, 'Camisa ligera ideal para clima cálido.'),
      ('Buso con capota gris', 'ropa', 'M', 99900, 15, 'Buso de algodón perchado con bolsillo canguro.'),
      ('Tenis urbanos blancos', 'zapatos', '40', 179900, 10, 'Tenis de cuero sintético, suela de goma.'),
      ('Botines de cuero café', 'zapatos', '41', 249900, 5, 'Botines clásicos con suela antideslizante.'),
      ('Sandalias de playa', 'zapatos', '38', 69900, 20, 'Sandalias livianas y resistentes al agua.')`);
    console.log('Productos de prueba insertados.');
  }

  await c.end();
  console.log('\nListo. Usuarios de prueba:');
  console.log('  admin@tienda.com   / admin123');
  console.log('  cliente@tienda.com / cliente123');
})().catch((e) => {
  console.error('\nError:', e.message);
  console.error('Revisa que PostgreSQL esté encendido y que DB_PASSWORD en .env sea correcta.');
  process.exit(1);
});
