// Busqueda y verificacion de videos de YouTube.
// El servidor nunca confia en el titulo/duracion que manda el celular: usa lo que dijo YouTube.
const cfg = require('../config');

let yts = null;
try { yts = require('yt-search'); } catch (e) { console.warn('yt-search no instalado: la busqueda no funcionara'); }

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

// Devuelve hasta 8 videos que cumplan la duracion maxima
async function searchVideos(q) {
  const r = await yts(q);
  const out = r.videos
    .filter(v => v.seconds > 0 && v.seconds <= cfg.maxSeconds)
    .slice(0, 8);
  out.forEach(rememberVideo);
  return out.map(v => ({
    id: v.videoId,
    title: v.title,
    thumb: v.thumbnail,
    duration: v.timestamp,
    author: v.author && v.author.name
  }));
}

module.exports = { available: () => !!yts, verifyVideo, searchVideos };
