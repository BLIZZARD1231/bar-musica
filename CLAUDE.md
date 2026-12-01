# Bar Música — CLAUDE.md

## Qué es
Reproductor de música colaborativo para un bar. Los clientes escanean un **QR**, abren una página en su celular (con **datos móviles**, sin estar en el WiFi del local), buscan una canción de YouTube y la piden. El servidor mantiene una cola y la reproduce en la **tele** (navegador en pantalla completa), así nadie tiene que pedírsela al encargado de turno.

Idioma del proyecto: **español** (UI, comentarios, mensajes de error y logs). Mantener ese idioma en todo cambio.

## Estructura
La app está en la **raíz del repo** (`D:ar-musica`):

```
├── server.js              # Entrada: valida PIN y escucha. Exporta `app`
├── src/
│   ├── config.js          # defaults < config.json < .env / variables de entorno (+ trustProxy)
│   ├── app.js             # Express: cabeceras, estáticos, /tv, monta routers y errores
│   ├── routes/
│   │   ├── public.js      # /api/search, /state, /queue, /limit  (clientes)
│   │   ├── admin.js       # /api/advance, /remove, /clear, /check-pin, /unplayable, /admin/search, /admin/queue (PIN / playerKey)
│   │   └── qr.js          # /api/qr.svg, /info, /public-url
│   ├── services/
│   │   ├── queue.js       # cola, cancion actual, seq, lista base
│   │   ├── limits.js      # límites por celular/IP y de búsquedas
│   │   └── youtube.js     # yt-search + verificación de videos
│   └── lib/
│       ├── network.js     # LAN/URL pública, isLocal, realIp, clientKey
│       └── auth.js        # PIN, playerKey, bloqueo por intentos, needHdr
├── public/                # pedir.html, player.html, admin.html, qr.html + assets/ (logos, favicon)
├── scripts/               # iniciar.bat (Windows), tunnel.js (túnel de prueba)
├── docs/archivo/          # versiones antiguas (pedir.anterior.html)
├── package.json, .env.example, config.example.json, README.md
└── .env / config.json     # privados, NO versionados
```

Las **URLs públicas no cambian** (`/pedir.html`, `/tv`, `/admin.html`, `/player.html`, `/qr.html`): el QR impreso sigue sirviendo. Al agregar una función nueva: ruta en `src/routes/`, lógica en `src/services/`, utilidades de red/seguridad en `src/lib/`.

Dependencias (`package.json`): `express`, `qrcode`, `yt-search`. Sin base de datos ni build: todo el estado está **en memoria** (se pierde al reiniciar).

## Comandos
Ejecutar desde la raíz del repo (en PowerShell usar `npm.cmd` si `npm` falla por la política de scripts):

```powershell
npm install        # primera vez
npm start          # node --max-http-header-size=65536 server.js  → http://localhost:3000 (el limite evita 'Header overflow' al buscar en YouTube)
npm run tunel      # node scripts/tunnel.js  → túnel temporal de cloudflared (requiere el servidor ya corriendo)
```

Producción real en la PC del bar: doble clic en `scripts\iniciar.bat`. La URL fija es `https://musica.flowmarket.party` (túnel nombrado de Cloudflare corriendo como **servicio de Windows `Cloudflared`**, arranca con la PC). `npm run tunel` solo se usa para pruebas: su URL cambia en cada reinicio.

Rutas útiles: `/pedir.html` (clientes), `/tv` → redirige a `/player.html` (tele), `/admin.html`, `/qr.html`.

No hay tests ni linter configurados.

## Credenciales y configuración
Orden de prioridad: **variables de entorno / `.env`** > `config.json` > valores por defecto.
- **Local:** copiar `.env.example` a `.env` (se carga con `process.loadEnvFile`, Node ≥ 20.12). `config.json` sigue funcionando como respaldo.
- **Railway:** cargar las mismas claves en la pestaña *Variables*. El `.env` no se sube a git.
- Variables: `ADMIN_PIN`, `PLAYER_KEY`, `PUBLIC_URL`, `PORT` (solo la pone Railway), `MAX_SECONDS`, `MAX_QUEUE`, `MAX_REQUESTS_PER_BURST`, `MAX_REQUESTS_PER_IP`, `COOLDOWN_MINUTES`, `MAX_PENDING_PER_CLIENT`, `FALLBACK` (IDs separados por coma), `LAN_IP`, `TRUST_PROXY`, `BRAND_NAME` (nombre del local, ej. `Flow Pevas`).

El servidor **se niega a iniciar** si `adminPin` falta, tiene < 6 caracteres o es débil (`1234`, `0000`, etc.). La tabla siguiente usa los nombres de `config.json` (cada uno tiene su variable en MAYÚSCULAS).

| Clave | Default | Significado |
|---|---|---|
| `port` | 3000 | Puerto |
| `adminPin` | — | PIN del panel admin (obligatorio, ≥ 6 chars) |
| `playerKey` | — | Clave (≥ 6) para que el reproductor remoto (la tele) avise que terminó una canción |
| `maxRequestsPerBurst` | 4 | Pedidos seguidos por celular antes de la espera |
| `maxRequestsPerIp` | 12 | Tope por IP pública (varios celulares comparten IP) |
| `cooldownMinutes` | 20 | Espera tras llegar al tope |
| `maxQueue` | 40 | Máx. canciones en cola |
| `maxPendingPerClient` | 0 | Máx. pendientes por cliente (0 = desactivado) |
| `maxSeconds` | 600 | Duración máxima por canción |
| `fallback` | `[]` | IDs de YouTube de la "lista base" que suena cuando la cola está vacía |
| `publicUrl` / `lanIp` | — | Fijar URL pública o IP LAN usada en el QR |

**Nunca versionar `config.json`, `.env` ni `*.token`** (ya están en `.gitignore`). No escribir PIN ni claves reales en commits, logs o respuestas.

## Arquitectura y flujo
1. Cliente abre `pedir.html` (vía QR) → `GET /api/search?q=` (yt-search, máx. 8 resultados, filtrados por `maxSeconds`).
2. Cliente pide → `POST /api/queue {id}`. El servidor **no confía en el título/duración del celular**: re-verifica el video con YouTube (`verifyVideo`, caché 6 h), valida límites, y vuelve a revisar tras la espera async (condición de carrera).
3. Si no suena nada (o solo la lista base, `qid === 0`) la canción pasa a sonar de inmediato (`advance()`).
4. `player.html` consulta `GET /api/state` (`current`, `seq`, `queue`) y al terminar una canción llama `POST /api/advance` con el `seq`; solo avanza si coincide (evita saltos dobles).
5. Admin: `POST /api/advance` sin `seq` (saltar), `/api/remove`, `/api/clear`, `GET /api/check-pin`. **El admin también agrega música sin límites**: `GET /api/admin/search?q=` (cualquier duración, 12 resultados) y `POST /api/admin/queue {id}`; exigen PIN (+ cabecera `X-Requested-With` al agregar), ignoran los límites por celular/IP, el tope de la cola y la duración máxima, y no cuentan contra los límites de los clientes (`by: 'admin'`).
5b. **Videos que YouTube no deja reproducir fuera de su página** (error 100/101/150/153, p. ej. versiones "oficiales" de algunos sellos): `player.html` avisa con `POST /api/unplayable {id, seq}` (clave del reproductor o PIN). El servidor lo marca como bloqueado (`queue.reportUnplayable`, en memoria), lo saca de la cola, pasa a la siguiente y deja un aviso (`skipped` en `/api/state`) que el panel admin muestra 30 s. Los bloqueados no se ofrecen a clientes, el admin los ve como "No disponible" y se rechazan con 409. La lista se pierde al reiniciar.
6. `GET /api/qr.svg` genera el QR hacia `baseUrl()/pedir.html` (URL pública del túnel si existe, si no la IP LAN).
7. `scripts/tunnel.js` lanza `cloudflared` y registra la URL en `POST /api/public-url` (solo desde localhost).

## Despliegue en Railway
- **Root Directory:** la raíz del repo (no hace falta configurarlo). Sin `railway.json`: arranca con `npm start` (script de `package.json`) y la configuración vive en el panel de cada servicio (Settings → Deploy): **Healthcheck Path** `/api/state` y **Restart Policy** *On Failure* con 5 reintentos. Mantener **1 sola réplica** por servicio (la cola vive en memoria).
- **Modo nube (`TRUST_PROXY`):** se activa solo si Railway define `RAILWAY_ENVIRONMENT` (o con `TRUST_PROXY=1`). Entonces `isLocal()` siempre es `false` (admin y reproductor siempre piden PIN / `PLAYER_KEY`) y `realIp()` toma la **última** IP de `X-Forwarded-For` (la que agrega el proxy; lo anterior puede falsificarlo el cliente). Sin esto todos los clientes compartirían IP y el tope por IP bloquearía al bar entero.
- `PUBLIC_URL` se toma de la variable o, si no, de `RAILWAY_PUBLIC_DOMAIN`. En la nube no se usan `scripts/tunnel.js`, `cloudflared` ni `iniciar.bat`.
- Riesgo conocido: YouTube puede limitar `yt-search` desde IPs de centros de datos; probar la búsqueda tras desplegar.

## Varios locales (Flow Pevas, Flow San Juan)
Un **servicio de Railway por local**, todos del mismo repo y rama `main`. Cada servicio tiene sus propias variables: `BRAND_NAME`, `ADMIN_PIN` y `PLAYER_KEY` distintos, y su propio dominio (`PUBLIC_URL` / dominio personalizado). La cola es independiente por servicio (estado en memoria). Un `git push` a `main` **redespliega todos los servicios**: hacerlo con los locales cerrados.

## Seguridad — reglas que NO romper
- **Origen de la petición**: `isLocal(req)` exige IP loopback + `Host` de localhost + **sin** cabeceras de proxy (`cf-connecting-ip`, `x-forwarded-for`…). El túnel conecta desde 127.0.0.1, por eso las cabeceras de reenvío significan "viene de internet". No relajar esto.
- **IP real** (`realIp`): solo se confía en `cf-connecting-ip`/`x-forwarded-for` si la conexión viene del loopback (cloudflared). Si no, se usa `remoteAddress`.
- **Identidad del cliente** (`clientKey`): cabecera `x-cid` (id guardado en el celular) o la IP. Límites por cliente y por IP son independientes.
- **Admin**: acciones mutantes exigen la cabecera `X-Requested-With: bar-musica` (`needHdr`, anti-CSRF) **y** PIN (`x-pin`). El PIN se compara con `timingSafeEqual` y hay bloqueo por intentos (8 fallos/IP → 10 min; 40 globales → bloqueo remoto 10 min; desde la laptop siempre funciona).
- **Reproductor remoto**: `x-player-key` solo sirve para avisar fin de canción; no da acceso al admin.
- Lo público nunca expone quién pidió cada canción (`pub()` omite `by`).
- Mantener cabeceras de seguridad (`nosniff`, `X-Frame-Options: DENY`), límite de body 10 kb y respuestas de error sin detalles internos.
- Validar siempre IDs de video con `/^[\w-]{11}$/`.

## Convenciones
- JavaScript CommonJS, Node.js, sin framework en el front (HTML + JS/CSS inline en cada página).
- Texto de UI y mensajes en español, sin tildes en logs/códigos (estilo actual del código).
- Al cambiar la API, actualizar a la vez `src/routes/` y las páginas de `public/` que la consumen.
- Evitar añadir dependencias salvo necesidad real; el proyecto corre en una PC Windows de un bar.

## Cosas a tener en cuenta
- El reproductor necesita **YouTube Premium** iniciado en el navegador de la tele para no tener anuncios; la reproducción requiere un clic inicial en "Iniciar" (política de autoplay).
- No abrir el reproductor en la PC y en la tele a la vez (sonaría doble): `ABRIR_REPRODUCTOR=0` en `scripts/iniciar.bat`.
- La ventana "Servidor" de `iniciar.bat` no debe cerrarse durante el servicio; el estado en memoria se pierde si se reinicia.
- La carpeta antigua `bar-musica/` (app anidada) ya no existe: todo se subió a la raíz. Si queda una carpeta vacía `bar-musica/`, es un resto de un servidor viejo abierto; se puede borrar tras reiniciar.
