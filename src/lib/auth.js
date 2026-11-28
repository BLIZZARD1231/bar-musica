// PIN de admin, clave del reproductor y proteccion contra adivinanza
const crypto = require('crypto');
const cfg = require('../config');
const { isLocal, realIp } = require('./network');

const WEAK_PINS = new Set(['1234', '0000', '1111', '12345', '123456', '111111', '000000', '1234567', '12345678', 'admin', 'password', 'cambia-este-pin']);
function pinProblem() {
  const p = String(cfg.adminPin || '');
  if (!p) return 'No hay ADMIN_PIN definido (.env o variables de Railway).';
  if (p.length < 6) return 'El adminPin es muy corto (minimo 6 caracteres).';
  if (WEAK_PINS.has(p.toLowerCase())) return 'El adminPin es demasiado facil de adivinar.';
  return null;
}
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Proteccion contra adivinar el PIN: 8 fallos bloquean 10 minutos a esa IP;
// y si hay 40 fallos entre todos, se bloquean los intentos remotos 10 minutos
// (desde la propia laptop el panel siempre funciona).
const pinFails = new Map();
const MAX_FAILS = 8;
const BLOCK_MS = 10 * 60 * 1000;
const GLOBAL_MAX_FAILS = 40;
let gWindowStart = 0, gFails = 0, gBlockedUntil = 0;

// Valida una clave secreta enviada en una cabecera, con bloqueo por intentos fallidos.
function checkSecret(req, header, secret) {
  const pin = req.get(header);
  if (!pin || !secret) return false;
  const now = Date.now();
  if (gBlockedUntil > now) return false;
  const key = realIp(req);
  const rec = pinFails.get(key) || { n: 0, until: 0 };
  if (rec.until > now) return false;
  if (safeEqual(pin, secret)) { pinFails.delete(key); return true; }
  rec.n++;
  if (rec.n >= MAX_FAILS) { rec.n = 0; rec.until = now + BLOCK_MS; }
  pinFails.set(key, rec);
  if (now - gWindowStart > BLOCK_MS) { gWindowStart = now; gFails = 0; }
  gFails++;
  if (gFails >= GLOBAL_MAX_FAILS) { gBlockedUntil = now + BLOCK_MS; gFails = 0; }
  return false;
}
// PIN del panel de admin (tambien desde la propia laptop)
function pinOk(req) { return !pinProblem() && checkSecret(req, 'x-pin', String(cfg.adminPin)); }
// Clave del reproductor cuando corre en otro equipo (por ejemplo, la tele). Solo sirve para avisar
// que termino una cancion; no da acceso al panel de admin.
function playerOk(req) {
  const k = String(cfg.playerKey || '');
  return k.length >= 6 && checkSecret(req, 'x-player-key', k);
}
// El reproductor en la laptop puede pasar de cancion sin clave; el resto de acciones de admin piden PIN
function isAdmin(req) { return isLocal(req) || pinOk(req); }

// Las acciones de admin exigen una cabecera propia: una pagina web ajena no puede enviarla
// sin permiso del navegador, asi nadie puede disparar acciones desde otra pestana.
function needHdr(req, res, next) {
  if (req.get('x-requested-with') !== 'bar-musica') return res.status(403).json({ error: 'No autorizado' });
  next();
}

// Limpieza periodica para no acumular memoria
setInterval(() => {
  const now = Date.now();
  for (const [k, r] of pinFails) if (r.until <= now && r.n === 0) pinFails.delete(k);
}, 5 * 60 * 1000).unref();

module.exports = { pinProblem, pinOk, playerOk, isAdmin, needHdr };
