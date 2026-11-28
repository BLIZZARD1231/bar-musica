// Cola de canciones y cancion actual (estado en memoria)
const cfg = require('../config');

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

module.exports = {
  advance,
  pub,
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
  snapshot: () => ({ current: pub(current), seq, queue: queue.map(pub) })
};
