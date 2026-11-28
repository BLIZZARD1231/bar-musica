// API protegida: el reproductor avisa que termino una cancion; el admin salta, quita o vacia (con PIN)
const express = require('express');
const queue = require('../services/queue');
const { pinOk, playerOk, needHdr } = require('../lib/auth');
const { isLocal } = require('../lib/network');

const router = express.Router();

// El reproductor avisa que termino: solo avanza si coincide el seq (evita saltos dobles)
router.post('/advance', needHdr, (req, res) => {
  const { seq: clientSeq } = req.body || {};
  // Con seq = el reproductor avisando que termino la cancion (basta ser la laptop o traer la clave del reproductor).
  // Sin seq = "saltar cancion" desde el panel de admin (exige PIN).
  const allowed = clientSeq === undefined ? pinOk(req) : (isLocal(req) || playerOk(req) || pinOk(req));
  if (!allowed) return res.status(403).json({ error: 'No autorizado' });
  if (clientSeq !== undefined && clientSeq !== queue.getSeq()) {
    return res.json({ current: queue.pub(queue.getCurrent()), seq: queue.getSeq(), ignored: true });
  }
  queue.advance();
  res.json({ current: queue.pub(queue.getCurrent()), seq: queue.getSeq() });
});

router.post('/remove', needHdr, (req, res) => {
  if (!pinOk(req)) return res.status(403).json({ error: 'No autorizado' });
  const { qid } = req.body || {};
  queue.remove(qid);
  res.json({ ok: true });
});

router.post('/clear', needHdr, (req, res) => {
  if (!pinOk(req)) return res.status(403).json({ error: 'No autorizado' });
  queue.clear();
  res.json({ ok: true });
});

router.get('/check-pin', (req, res) => {
  res.json({ ok: pinOk(req) });
});

module.exports = router;
