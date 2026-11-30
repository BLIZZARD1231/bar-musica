// Configuracion: valores por defecto < config.json < variables de entorno / .env
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

// Credenciales: se leen de .env (en tu PC) o de las variables del sistema (en Railway).
// Las variables ya definidas en el sistema tienen prioridad sobre el archivo .env.
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch (e) { /* sin .env: se usan las variables del sistema y config.json */ }

function readConfig() {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8')); }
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
  str('brandName', e.BRAND_NAME);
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
    brandName: 'Flow Market',   // nombre del local que ven los clientes (ej. "Flow Pevas", "Flow San Juan")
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
cfg.trustProxy = process.env.TRUST_PROXY === '1' || !!process.env.RAILWAY_ENVIRONMENT;
cfg.root = ROOT;

module.exports = cfg;
