# Hilo & Suela: tienda de ropa y zapatos

Aplicación web con **Node.js + Express + EJS + PostgreSQL**.

- **Administrador:** crear, editar, eliminar, listar y buscar productos.
- **Cliente (usuario):** ver y buscar productos y añadirlos al carrito.
- Registro e inicio de sesión con contraseñas cifradas (bcrypt) y sesiones.

## Cómo correrlo en Windows

1. Instala **Node.js LTS** y **PostgreSQL** (guarda la contraseña del usuario `postgres`).
2. Abre esta carpeta en VS Code y abre el terminal (`Ctrl + ñ` o `Ctrl + \``).
3. Copia `.env.example` como `.env` y escribe tu contraseña de Postgres en `DB_PASSWORD`:
   ```
   copy .env.example .env
   ```
4. Instala las dependencias:
   ```
   npm install
   ```
5. Crea la base de datos, las tablas y los datos de prueba:
   ```
   npm run db:init
   ```
6. Arranca la aplicación:
   ```
   npm start
   ```
7. Abre http://localhost:3000

## Usuarios de prueba

| Rol | Correo | Contraseña |
|---|---|---|
| Administrador | admin@tienda.com | admin123 |
| Cliente | cliente@tienda.com | cliente123 |

## Estructura

```
server.js            Arranque, sesiones y manejo de errores
db/schema.sql        Tablas: users, products, cart_items
db/init.js           Crea la BD, las tablas y los datos de prueba
src/db.js            Conexión a PostgreSQL
src/middleware/      Control de acceso por rol
src/routes/          auth.js, shop.js (usuario), admin.js (CRUD)
views/               Páginas EJS
public/style.css     Estilos
```

## Problemas comunes

- **password authentication failed:** la clave de `DB_PASSWORD` en `.env` no es la que pusiste al instalar Postgres.
- **ECONNREFUSED:** PostgreSQL no está encendido. Abre "Servicios" de Windows e inicia `postgresql-x64-XX`.
- **El puerto 3000 está ocupado:** cambia `PORT` en `.env`.
