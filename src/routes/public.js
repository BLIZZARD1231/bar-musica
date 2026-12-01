// API publica (clientes): buscar, ver la cola, pedir y ver el limite propio
const express = require('express');
const cfg = require('../config');
const queue = require('../services/queue');
const youtube = require('../services/youtube');
const { limitInfo, countRequest, maxPerClient, maxPerIp, searchAllowed } = require('../services/limits');
const { realIp, clientKey } = require('../lib/network');

const router = express.Router();

router.get('/search', async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (!q) return res.json([]);
  if (!youtube.available()) return res.status(500).json({ error: 'Busqueda no disponible' });
  if (!searchAllowed(realIp(req))) return res.status(429).json({ error: 'Muchas busquedas seguidas. Espera un momento.' });
  try {
    // los videos que la tele ya demostro que no puede reproducir no se ofrecen a los clientes
    res.json((await youtube.searchVideos(q)).filter(v => !queue.isBlocked(v.id)));
  } catch (e) {
    console.error('Error buscando:', e.message);
    res.status(502).json({ error: 'No se pudo buscar. Intenta de nuevo.' });
  }
});

router.get('/state', (req, res) => {
  res.set('Cache-Control', 'no-store').json(queue.snapshot());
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
  if (queue.isBlocked(id)) {
    return { status: 409, body: { error: 'Ese video no se puede reproducir en la tele. Elige otra version.' } };
  }
  if (queue.has(id)) {
    return { status: 409, body: { error: 'Esa cancion ya esta en la cola' } };
  }
  if (queue.length() >= (Number(cfg.maxQueue) || 40)) {
    return { status: 429, body: { error: 'La cola esta llena. Intenta en unos minutos.' } };
  }
  if (cfg.maxPendingPerClient > 0) {
    const mine = queue.pendingBy(by);
    if (mine >= cfg.maxPendingPerClient) {
      return { status: 429, body: { error: `Ya tienes ${mine} canciones en cola. Espera a que suene una.` } };
    }
  }
  return null;
}

router.post('/queue', async (req, res) => {
  const { id } = req.body || {};
  if (typeof id !== 'string' || !/^[\w-]{11}$/.test(id)) return res.status(400).json({ error: 'Video invalido' });
  const by = clientKey(req);
  const ipKey = 'ipcap:' + realIp(req);

  let blocked = checkAllowed(by, ipKey, id);
  if (blocked) return res.status(blocked.status).json(blocked.body);

  let m;
  try { m = await youtube.verifyVideo(id); }
  catch (e) { return res.status(502).json({ error: 'No pude verificar ese video. Intenta de nuevo.' }); }
  if (!(m.seconds > 0 && m.seconds <= cfg.maxSeconds)) {
    return res.status(400).json({ error: 'Ese video es muy largo o no es valido.' });
  }

  // Tras la verificacion (que espera a YouTube) se revisa de nuevo: otro pedido pudo llegar en el medio
  blocked = checkAllowed(by, ipKey, id);
  if (blocked) return res.status(blocked.status).json(blocked.body);

  queue.add({
    id,
    title: m.title.slice(0, 120),
    thumb: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    by
  });
  countRequest(by, maxPerClient());
  countRequest(ipKey, maxPerIp());
  queue.startIfIdle();
  res.json({ ok: true, position: queue.length(), limit: limitInfo(by, maxPerClient()) });
});

// Estado del limite de este celular (para mostrarlo en la pagina de pedidos)
router.get('/limit', (req, res) => {
  res.set('Cache-Control', 'no-store').json(limitInfo(clientKey(req), maxPerClient()));
});

module.exports = router;
