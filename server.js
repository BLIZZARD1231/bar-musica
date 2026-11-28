// Punto de entrada: valida la configuracion y arranca el servidor
const cfg = require('./src/config');
const app = require('./src/app');
const { pinProblem } = require('./src/lib/auth');
const { baseUrl } = require('./src/lib/network');

if (require.main === module) {
  const problem = pinProblem();
  if (problem) {
    console.error('==========================================');
    console.error(' NO SE PUEDE INICIAR: ' + problem);
    console.error(' Define ADMIN_PIN en el archivo .env (o en las variables de Railway): minimo 6 caracteres, no uses 1234.');
    console.error('==========================================');
    process.exit(1);
  }
  app.listen(cfg.port, '0.0.0.0', () => {
    console.log('==========================================');
    console.log(' Musica del bar lista');
    console.log(` Reproductor (abrelo en la laptop): http://localhost:${cfg.port}/player.html`);
    console.log(` Clientes (el QR apunta aqui):      ${baseUrl()}/pedir.html`);
    console.log(` QR para imprimir:                  http://localhost:${cfg.port}/qr.html`);
    console.log(` Panel admin:                       ${baseUrl()}/admin.html`);
    console.log('==========================================');
  });
}

module.exports = app;
