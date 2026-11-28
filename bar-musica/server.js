const express = require('express');
const os = require('os');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const QRCode = require('qrcode');

let yts = null;
try { yts = require('yt-search'); } catch (e) { console.warn('yt-search no instalado: la busqueda no funcionara'); }

// Credenciales: se leen de .env (en tu PC) o de las variables del sistema (en Railway).
// Las variables ya definidas en el sistema tienen prioridad sobre el archivo .env.
try { process.loadEnvFile(path.join(__dirname, '.env')); } catch (e) { /* sin .env: se usan las variables del sistema y config.json */ }

function readConfig() {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')); }
  catch (e) { return {}; }
}

// Variables de entorno -> claves de config. Si existen, ganan sobre config.json.
function readEnvConfig() {
  const e = process.env;
  const out = {};
  const str = (k, v) => { if (v !== undefined && String(v).trim() !== '') out[k] = String(v).trim(); };
  const num = (k, v) => { if (v !== undefined && String(v).trim() !== '' && !isNaN(Number(v))) out[k] = Number(v); };
  num('port', e.PORT);
  str('adminPin', e.ADMIN_PIN);
  str('playerKey', e.PLAYER_KEY);
  str('publicUrl', e.PUBLIC_URL);
  str('lanIp', e.LAN_IP);
  num('maxRequestsPerBurst', e.MAX_REQUESTS_PER_BURST);
  num('maxRequestsPerIp', e.MAX_REQUESTS_PER_IP);
  num('cooldownMinutes', e.COOLDOWN_MINUTES);
  num('maxQueue', e.MAX_QUEUE);
  num('maxSeconds', e.MAX_SECONDS);
  num('maxPendingPerClient', e.MAX_PENDING_PER_CLIENT);
  if (e.FALLBACK && e.FALLBACK.trim()) out.fallback = e.FALLBACK.split(',').map(s => s.trim()).filter(Boolean);
  return out;
}

const cfg = Object.assign(
  {
    port: 3000,
    adminPin: '',
    maxPendingPerClient: 0,     // 0 = desactivado (manda maxRequestsPerBurst)
    maxRequestsPerBurst: 4,     // pedidos seguidos por celular antes de la espera
    maxRequestsPerIp: 12,       // tope por conexion de internet (varios celulares pueden compartir IP)
    cooldownMinutes: 20,        // espera tras llegar al maximo
    maxQueue: 40,               // tope de canciones esperando en total
    maxSeconds: 600,
    fallback: []
  },
  readConfig(),
  readEnvConfig()
);

// En la nube (Railway) todo llega a traves del proxy de la plataforma: no existe "la propia laptop".
// Se activa con TRUST_PROXY=1 o automaticamente si Railway define RAILWAY_ENVIRONMENT.
const TRUST_PROXY = process.env.TRUST_PROXY === '1' || !!process.env.RAILWAY_ENVIRONMENT;

// ---------- Estado en memoria ----------
let queue = [];      // canciones pendientes
let current = null;  // cancion sonando
let seq = 0;         // cambia cada vez que cambia la cancion actual
let fallbackIdx = 0;
let nextId = 1;

function fallbackPick() {
  if (!cfg.fallback.length) return null;
  const id = cfg.fallback[fallbackIdx % cfg.fallback.length];
  fallbackIdx++;
  return { qid: 0, id, title: '(lista base del bar)', thumb: '', by: 'bar' };
}

function advance() {
  current = queue.shift() || fallbackPick() || null;
  seq++;
  return current;
}

// Lo que ven los clientes: nunca incluye quien pidio cada cancion
function pub(s) { return s ? { qid: s.qid, id: s.id, title: s.title, thumb: s.thumb } : null; }

// ---------- Utilidades ----------
function lanUrl() {
  // Si pones "lanIp" en config.json, se usa esa IP tal cual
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

// URL publica (tunel). Se puede fijar en config.json ("publicUrl") o la registra tunnel.js al iniciar
const railwayUrl = process.env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN : '';
let publicUrl = String(cfg.publicUrl || railwayUrl || '').replace(/\/$/, '');
function baseUrl() { return publicUrl || lanUrl(); }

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
  if (TRUST_PROXY) return false; // en la nube nadie es "local": el admin siempre usa PIN
  const loopback = isLoopbackAddr(req.socket.remoteAddress || '');
  const hostOk = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.get('host') || '');
  return loopback && hostOk && !viaProxy(req);
}

// IP real del cliente. Las cabeceras del tunel SOLO se creen si la conexion llega desde esta misma
// laptop (o sea, desde cloudflared). Si alguien entra directo por el WiFi del local no puede falsificarla.
function realIp(req) {
  const remote = req.socket.remoteAddress || '';
  if (TRUST_PROXY) {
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

// ---------- PIN de admin ----------
const WEAK_PINS = new Set(['1234', '0000', '1111', '12345', '123456', '111111', '000000', '1234567', '12345678', 'admin', 'password', 'cambia-este-pin']);
function pinProblem() {
  const p = String(cfg.adminPin || '');
  if (!p) return 'No hay adminPin en config.json.';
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

// ---------- Limites por celular y por IP ----------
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
  for (const [k, r] of pinFails) if (r.until <= now && r.n === 0) pinFails.delete(k);
  for (const [k, r] of searches) if (r.reset <= now) searches.delete(k);
}, 5 * 60 * 1000).unref();

// ---------- Datos verificados de videos ----------
// El servidor nunca confia en el titulo/duracion que manda el celular: usa lo que dijo YouTube.
const meta = new Map(); // id -> { title, seconds, at }
function rememberVideo(v) {
  meta.set(v.videoId, { title: String(v.title || ''), seconds: Number(v.seconds) || 0, at: Date.now() });
  if (meta.size > 1000) meta.delete(meta.keys().next().value);
}
async function verifyVideo(id) {
  const c = meta.get(id);
  if (c && Date.now() - c.at < 6 * 60 * 60 * 1000) return c;
  if (!yts) throw new Error('busqueda no disponible');
  const v = await yts({ videoId: id });
  if (!v || !v.title) throw new Error('video no encontrado');
  const m = { title: String(v.title), seconds: Number(v.seconds) || 0, at: Date.now() };
  meta.set(id, m);
  return m;
}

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
app.use(express.static(path.join(__dirname, 'public')));

// ---------- API publica (clientes) ----------
app.get('/api/search', async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (!q) return res.json([]);
  if (!yts) return res.status(500).json({ error: 'Busqueda no disponible' });
  if (!searchAllowed(realIp(req))) return res.status(429).json({ error: 'Muchas busquedas seguidas. Espera un momento.' });
  try {
    const r = await yts(q);
    const out = r.videos
      .filter(v => v.seconds > 0 && v.seconds <= cfg.maxSeconds)
      .slice(0, 8);
    out.forEach(rememberVideo);
    res.json(out.map(v => ({
      id: v.videoId,
      title: v.title,
      thumb: v.thumbnail,
      duration: v.timestamp,
      author: v.author && v.author.name
    })));
  } catch (e) {
    console.error('Error buscando:', e.message);
    res.status(502).json({ error: 'No se pudo buscar. Intenta de nuevo.' });
  }
});

app.get('/api/state', (req, res) => {
  res.set('Cache-Control', 'no-store').json({ current: pub(current), seq, queue: queue.map(pub) });
});

// Revisa si este celular/IP puede pedir ahora. Devuelve null si puede, o { status, body } si no.
function checkAllowed(by, ipKey, id) {
  const lim = limitInfo(by, maxPerClient());
  if (lim.waitSec > 0) {
    return { status: 429, body: { error: `Llegaste al limite de ${lim.max} canciones. Podras pedir de nuevo en ${Math.ceil(lim.waitSec / 60)} min.`, limit: lim } };
  }
  const limIp = limitInfo(ipKey, maxPerIp());
  if (limIp.waitSec > 0) {
    return { status: 429, body: { error: `Se hicieron demasiados pedidos desde tu conexion. Intenta en ${Math.ceil(limIp.waitSec / 60)} min.` } };
  }
  if (queue.some(s => s.id === id) || (current && current.id === id)) {
    return { status: 409, body: { error: 'Esa cancion ya esta en la cola' } };
  }
  if (queue.length >= (Number(cfg.maxQueue) || 40)) {
    return { status: 429, body: { error: 'La cola esta llena. Intenta en unos minutos.' } };
  }
  if (cfg.maxPendingPerClient > 0) {
    const mine = queue.filter(s => s.by === by).length;
    if (mine >= cfg.maxPendingPerClient) {
      return { status: 429, body: { error: `Ya tienes ${mine} canciones en cola. Espera a que suene una.` } };
    }
  }
  return null;
}

app.post('/api/queue', async (req, res) => {
  const { id } = req.body || {};
  if (typeof id !== 'string' || !/^[\w-]{11}$/.test(id)) return res.status(400).json({ error: 'Video invalido' });
  const by = clientKey(req);
  const ipKey = 'ipcap:' + realIp(req);

  let blocked = checkAllowed(by, ipKey, id);
  if (blocked) return res.status(blocked.status).json(blocked.body);

  let m;
  try { m = await verifyVideo(id); }
  catch (e) { return res.status(502).json({ error: 'No pude verificar ese video. Intenta de nuevo.' }); }
  if (!(m.seconds > 0 && m.seconds <= cfg.maxSeconds)) {
    return res.status(400).json({ error: 'Ese video es muy largo o no es valido.' });
  }

  // Tras la verificacion (que espera a YouTube) se revisa de nuevo: otro pedido pudo llegar en el medio
  blocked = checkAllowed(by, ipKey, id);
  if (blocked) return res.status(blocked.status).json(blocked.body);

  queue.push({
    qid: nextId++,
    id,
    title: m.title.slice(0, 120),
    thumb: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    by
  });
  countRequest(by, maxPerClient());
  countRequest(ipKey, maxPerIp());
  // si no suena nada (o solo suena la lista base), esta pasa a sonar de inmediato
  if (!current || current.qid === 0) advance();
  res.json({ ok: true, position: queue.length, limit: limitInfo(by, maxPerClient()) });
});

// Estado del limite de este celular (para mostrarlo en la pagina de pedidos)
app.get('/api/limit', (req, res) => {
  res.set('Cache-Control', 'no-store').json(limitInfo(clientKey(req), maxPerClient()));
});

// ---------- API protegida (reproductor local y admin con PIN) ----------
// El reproductor avisa que termino: solo avanza si coincide el seq (evita saltos dobles)
app.post('/api/advance', needHdr, (req, res) => {
  const { seq: clientSeq } = req.body || {};
  // Con seq = el reproductor avisando que termino la cancion (basta ser la laptop o traer la clave del reproductor).
  // Sin seq = "saltar cancion" desde el panel de admin (exige PIN).
  const allowed = clientSeq === undefined ? pinOk(req) : (isLocal(req) || playerOk(req) || pinOk(req));
  if (!allowed) return res.status(403).json({ error: 'No autorizado' });
  if (clientSeq !== undefined && clientSeq !== seq) return res.json({ current: pub(current), seq, ignored: true });
  advance();
  res.json({ current: pub(current), seq });
});

app.post('/api/remove', needHdr, (req, res) => {
  if (!pinOk(req)) return res.status(403).json({ error: 'No autorizado' });
  const { qid } = req.body || {};
  queue = queue.filter(s => s.qid !== qid);
  res.json({ ok: true });
});

app.post('/api/clear', needHdr, (req, res) => {
  if (!pinOk(req)) return res.status(403).json({ error: 'No autorizado' });
  queue = [];
  res.json({ ok: true });
});

app.get('/api/check-pin', (req, res) => {
  res.json({ ok: pinOk(req) });
});

// ---------- QR ----------
app.get('/api/qr.svg', async (req, res) => {
  try {
    const svg = await QRCode.toString(`${baseUrl()}/pedir.html`, { type: 'svg', margin: 1 });
    res.set('Cache-Control', 'no-store').type('image/svg+xml').send(svg);
  } catch (e) {
    res.status(500).end();
  }
});

app.get('/api/info', (req, res) => {
  res.json({ url: `${baseUrl()}/pedir.html`, internet: !!publicUrl, local: isLocal(req) });
});

// Solo desde la propia laptop: tunnel.js registra aqui la direccion publica del tunel
app.post('/api/public-url', needHdr, (req, res) => {
  if (!isLocal(req)) return res.status(403).json({ error: 'No autorizado' });
  const u = String((req.body || {}).url || '').replace(/\/$/, '');
  if (!/^https:\/\/[\w.-]+(:\d+)?$/.test(u)) return res.status(400).json({ error: 'URL invalida' });
  publicUrl = u;
  res.json({ ok: true, url: publicUrl });
});

// Errores (por ejemplo JSON mal formado): respuesta simple, sin detalles internos
app.use((err, req, res, next) => {
  res.status(err.status && err.status < 500 ? err.status : 500).json({ error: 'Peticion invalida' });
});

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
