// Protege rutas según la sesión y el rol.
exports.requireLogin = (req, res, next) => {
  if (!req.session.user) return res.redirect('/login');
  next();
};

exports.requireAdmin = (req, res, next) => {
  if (!req.session.user) return res.redirect('/login');
  if (req.session.user.role !== 'admin') {
    return res.status(403).render('error', { title: 'Sin permiso', message: 'Esta sección es solo para administradores.' });
  }
  next();
};
