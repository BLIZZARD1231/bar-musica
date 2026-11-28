// Direcciones (LAN / publica) y origen de las peticiones
const os = require('os');
const cfg = require('../config');

function lanUrl() {
  // Si pones "lanIp" en la config, se usa esa IP tal cual
  if (cfg.lanIp) return `http://${cfg.lanIp}:${cfg.port}`;
  const virtual = /vethernet|vmware|virtualbox|vbox|hyper-v|wsl|docker|loopback|bluetooth|tailscale|zerotier/i;
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const name of Object.keys(nets)) {
    if (virtual.test(name)) continue;
    for (const n of nets[name]) {
      if (n.family === 'IPv4' && !n.internal) candidates.push({ name, address: n.address });
    }
  }
  // Prioriza WiFi/Ethernet reales y direcciones que no terminen en .1 (suelen ser virtuales o el router)
  const pref = candidates.find(c => /wi-?fi|wlan|inal|ethernet/i.test(c.name) && !c.address.endsWith('.1'))
    || candidates.find(c => !c.address.endsWith('.1'))
    || candidates[0];
  return `http://${pref ? pref.address : 'localhost'}:${cfg.port}`;
}

// URL publica (tunel o dominio). Se fija con PUBLIC_URL / publicUrl, la da Railway, o la registra scripts/tunnel.js
const railwayUrl = process.env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN : '';
let publicUrl = String(cfg.publicUrl || railwayUrl || '').replace(/\/$/, '');
const getPublicUrl = () => publicUrl;
const setPublicUrl = (u) => { publicUrl = u; };
const baseUrl = () => publicUrl || lanUrl();

// ---------- Origen de la peticion ----------
function isLoopbackAddr(ip) {
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

// Un tunel (cloudflared, ngrok) conecta desde 127.0.0.1 pero agrega cabeceras de reenvio.
// Si vemos esas cabeceras, la peticion viene de internet aunque la IP parezca local.
function viaProxy(req) {
  return !!(req.get('cf-connecting-ip') || req.get('x-forwarded-for') || req.get('forwarded') || req.get('x-real-ip'));
}

// Solo es "la propia laptop" si viene de 127.0.0.1, sin cabeceras de tunel y con Host de localhost
// (el chequeo de Host evita ataques de "DNS rebinding" desde otras paginas web)
function isLocal(req) {
  if (cfg.trustProxy) return false; // en la nube nadie es "local": el admin siempre usa PIN
  const loopback = isLoopbackAddr(req.socket.remoteAddress || '');
  const hostOk = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.get('host') || '');
  return loopback && hostOk && !viaProxy(req);
}

// IP real del cliente. Las cabeceras del tunel SOLO se creen si la conexion llega desde esta misma
// laptop (o sea, desde cloudflared). Si alguien entra directo por el WiFi del local no puede falsificarla.
function realIp(req) {
  const remote = req.socket.remoteAddress || '';
  if (cfg.trustProxy) {
    // El proxy de la plataforma AGREGA la IP real al final de X-Forwarded-For; lo que venga antes lo puede falsificar el cliente.
    const xff = (req.get('x-forwarded-for') || '').split(',').map(s => s.trim()).filter(Boolean);
    return xff.length ? xff[xff.length - 1] : (req.get('x-real-ip') || remote);
  }
  if (isLoopbackAddr(remote)) {
    const h = req.get('cf-connecting-ip') || (req.get('x-forwarded-for') || '').split(',')[0].trim();
    if (h) return h;
  }
  return remote;
}

// Identifica a cada cliente: id guardado en su celular, o su IP real si no lo trae.
function clientKey(req) {
  const cid = req.get('x-cid');
  if (cid && /^[\w-]{8,64}$/.test(cid)) return 'c:' + cid;
  return 'ip:' + realIp(req);
}

module.exports = { lanUrl, baseUrl, getPublicUrl, setPublicUrl, isLocal, realIp, clientKey };
