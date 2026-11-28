// Limites de pedidos (por celular y por IP) y de busquedas por IP
const cfg = require('../config');

const limits = new Map(); // clave -> { count, blockedUntil, last }
function cooldownMs() { return (Number(cfg.cooldownMinutes) || 20) * 60 * 1000; }
function limitFor(key) {
  const now = Date.now();
  let rec = limits.get(key);
  if (rec) {
    const blocked = rec.blockedUntil > now;
    // termino la espera, o estuvo inactivo mas que la espera: empieza de cero
    if (!blocked && (rec.blockedUntil || now - rec.last > cooldownMs())) rec = null;
  }
  if (!rec) { rec = { count: 0, blockedUntil: 0, last: now }; limits.set(key, rec); }
  return rec;
}
function limitInfo(key, max) {
  const rec = limitFor(key);
  const blocked = rec.blockedUntil > Date.now();
  return {
    max,
    remaining: blocked ? 0 : Math.max(0, max - rec.count),
    blockedUntil: blocked ? rec.blockedUntil : 0,
    waitSec: blocked ? Math.ceil((rec.blockedUntil - Date.now()) / 1000) : 0
  };
}
function countRequest(key, max) {
  const rec = limitFor(key);
  rec.count++;
  rec.last = Date.now();
  if (rec.count >= max) rec.blockedUntil = Date.now() + cooldownMs();
}
const maxPerClient = () => Number(cfg.maxRequestsPerBurst) || 4;
const maxPerIp = () => Number(cfg.maxRequestsPerIp) || 12;

// Limite de busquedas por IP (evita que alguien sature la busqueda)
const searches = new Map();
function searchAllowed(ip) {
  const now = Date.now();
  let r = searches.get(ip);
  if (!r || r.reset <= now) { r = { n: 0, reset: now + 60 * 1000 }; searches.set(ip, r); }
  r.n++;
  return r.n <= 20;
}

// Limpieza periodica para no acumular memoria
setInterval(() => {
  const now = Date.now();
  for (const [k, r] of limits) if (!(r.blockedUntil > now) && now - r.last > cooldownMs()) limits.delete(k);
  for (const [k, r] of searches) if (r.reset <= now) searches.delete(k);
}, 5 * 60 * 1000).unref();

module.exports = { limitInfo, countRequest, maxPerClient, maxPerIp, searchAllowed };
