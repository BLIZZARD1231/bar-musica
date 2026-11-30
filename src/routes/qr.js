// QR para los clientes e informacion de la direccion publica
const express = require('express');
const QRCode = require('qrcode');
const cfg = require('../config');
const { needHdr } = require('../lib/auth');
const { baseUrl, getPublicUrl, setPublicUrl, isLocal } = require('../lib/network');

const router = express.Router();

router.get('/qr.svg', async (req, res) => {
  try {
    const svg = await QRCode.toString(`${baseUrl()}/pedir.html`, { type: 'svg', margin: 1 });
    res.set('Cache-Control', 'no-store').type('image/svg+xml').send(svg);
  } catch (e) {
    res.status(500).end();
  }
});

router.get('/info', (req, res) => {
  res.json({ url: `${baseUrl()}/pedir.html`, internet: !!getPublicUrl(), local: isLocal(req), name: cfg.brandName });
});

// Solo desde la propia laptop: scripts/tunnel.js registra aqui la direccion publica del tunel
router.post('/public-url', needHdr, (req, res) => {
  if (!isLocal(req)) return res.status(403).json({ error: 'No autorizado' });
  const u = String((req.body || {}).url || '').replace(/\/$/, '');
  if (!/^https:\/\/[\w.-]+(:\d+)?$/.test(u)) return res.status(400).json({ error: 'URL invalida' });
  setPublicUrl(u);
  res.json({ ok: true, url: getPublicUrl() });
});

module.exports = router;
