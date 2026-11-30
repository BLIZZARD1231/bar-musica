// API protegida: el reproductor avisa que termino una cancion; el admin salta, quita o vacia (con PIN)
const express = require('express');
const queue = require('../services/queue');
const youtube = require('../services/youtube');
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

// ---- El admin busca y agrega musica SIN limites ----
// No cuenta contra los limites por celular ni por IP, ignora el tope de la cola y de duracion.
// Siempre exige el PIN (en la nube nadie es "local") y la cabecera anti-CSRF al agregar.
router.get('/admin/search', async (req, res) => {
  if (!pinOk(req)) return res.status(403).json({ error: 'No autorizado' });
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (!q) return res.json([]);
  if (!youtube.available()) return res.status(500).json({ error: 'Busqueda no disponible' });
  try {
    res.json(await youtube.searchVideos(q, { unlimited: true }));
  } catch (e) {
    console.error('Error buscando (admin):', e.message);
    res.status(502).json({ error: 'No se pudo buscar. Intenta de nuevo.' });
  }
});

router.post('/admin/queue', needHdr, async (req, res) => {
  if (!pinOk(req)) return res.status(403).json({ error: 'No autorizado' });
  const { id } = req.body || {};
  if (typeof id !== 'string' || !/^[\w-]{11}$/.test(id)) return res.status(400).json({ error: 'Video invalido' });
  let m;
  try { m = await youtube.verifyVideo(id); }
  catch (e) { return res.status(502).json({ error: 'No pude verificar ese video. Intenta de nuevo.' }); }
  queue.add({
    id,
    title: m.title.slice(0, 120),
    thumb: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    by: 'admin'
  });
  queue.startIfIdle();
  res.json({ ok: true, position: queue.length() });
});

router.get('/check-pin', (req, res) => {
  res.json({ ok: pinOk(req) });
});

module.exports = router;
