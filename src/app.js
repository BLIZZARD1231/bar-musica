// Arma la aplicacion Express (middlewares, rutas y manejo de errores)
const express = require('express');
const path = require('path');

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "frame-ancestors 'none'"
  });
  next();
});
app.use(express.json({ limit: '10kb' }));

// Atajo corto para abrir el reproductor desde el navegador de la tele
app.get('/tv', (req, res) => res.redirect('/player.html'));
app.use(express.static(path.join(__dirname, '..', 'public')));

app.use('/api', require('./routes/public'));
app.use('/api', require('./routes/admin'));
app.use('/api', require('./routes/qr'));

// Errores (por ejemplo JSON mal formado): respuesta simple, sin detalles internos
app.use((err, req, res, next) => {
  res.status(err.status && err.status < 500 ? err.status : 500).json({ error: 'Peticion invalida' });
});

module.exports = app;
