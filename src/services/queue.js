// Cola de canciones y cancion actual (estado en memoria)
const cfg = require('../config');

let queue = [];      // canciones pendientes
let current = null;  // cancion sonando
let seq = 0;         // cambia cada vez que cambia la cancion actual
let fallbackIdx = 0;
let nextId = 1;

// Videos que YouTube no deja reproducir en la tele (error 100/101/150...): se aprende de la propia tele
const blocked = new Map();   // id -> { title, at }
let lastSkipped = null;      // { title, at } ultimo video saltado por no poder reproducirse

function fallbackPick() {
  if (!cfg.fallback.length) return null;
  for (let n = 0; n < cfg.fallback.length; n++) {
    const id = cfg.fallback[fallbackIdx % cfg.fallback.length];
    fallbackIdx++;
    if (!blocked.has(id)) return { qid: 0, id, title: '(lista base del bar)', thumb: '', by: 'bar' };
  }
  return null;
}

function advance() {
  current = queue.shift() || fallbackPick() || null;
  seq++;
  return current;
}

// Lo que ven los clientes: nunca incluye quien pidio cada cancion
function pub(s) { return s ? { qid: s.qid, id: s.id, title: s.title, thumb: s.thumb } : null; }

// La tele avisa que no pudo reproducir este video: se recuerda, se saca de la cola y se anota el aviso
function reportUnplayable(id, title) {
  blocked.set(id, { title: String(title || ''), at: Date.now() });
  if (blocked.size > 500) blocked.delete(blocked.keys().next().value);
  queue = queue.filter(s => s.id !== id);
  lastSkipped = { title: String(title || ''), at: Date.now() };
}

module.exports = {
  advance,
  pub,
  reportUnplayable,
  isBlocked: (id) => blocked.has(id),
  getCurrent: () => current,
  getSeq: () => seq,
  length: () => queue.length,
  has: (id) => queue.some(s => s.id === id) || (!!current && current.id === id),
  pendingBy: (by) => queue.filter(s => s.by === by).length,
  add: (song) => { queue.push(Object.assign({ qid: nextId++ }, song)); },
  remove: (qid) => { queue = queue.filter(s => s.qid !== qid); },
  clear: () => { queue = []; },
  // si no suena nada (o solo suena la lista base) la cancion pedida pasa a sonar de inmediato
  startIfIdle: () => { if (!current || current.qid === 0) advance(); },
  snapshot: () => ({
    current: pub(current), seq, queue: queue.map(pub),
    // aviso reciente (para el panel de admin): "no se pudo reproducir X"
    skipped: lastSkipped ? { title: lastSkipped.title, ago: Math.round((Date.now() - lastSkipped.at) / 1000) } : null
  })
};
