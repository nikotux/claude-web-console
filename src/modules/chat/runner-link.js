// modules/chat/runner-link.js — lado SERVER del runner desacoplado: lanzar el
// proceso (detached: sobrevive al server) y hablarle por su socket Unix.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CONSOLE_ROOT } from '../../core/paths.js';
import { resolveClaudeCredential, sponsorTokenReady } from '../../core/sponsorship.js';
import { userRunnerEnv, hostUser, userClaudeDir } from '../../core/user-space.js';
import { CHATS_DIR, sockPath, logPath } from './shared.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RUNNER = path.join(__dirname, '..', '..', '..', 'bin', 'cwc-chat-runner.js');

const HELLO_TIMEOUT_MS = 5000;

// Lock SINCRÓNICO de arranque (INVARIANTE aprendido: toda función que decide
// spawnear un proceso exclusivo debe chequear Y escribir su propio lock
// DENTRO de sí misma, sin depender de guardas asíncronas del hijo — mismo
// patrón que health/shared.js writeFixLock/isFixing + health/index.js
// spawnFix/spawnOrchestrator, ver el comentario ahí sobre el TOCTOU). Antes
// spawnRunner() dependía por completo de claimSocket() (async, corre DENTRO
// del hijo bin/cwc-chat-runner.js DESPUÉS del spawn) para que un runner
// duplicado se suicide: si dos spawns para el MISMO id se disparaban casi
// juntos (p.ej. dos procesos server solapados en un restart), ambos podían
// llegar a `server.listen()` del mismo socket antes de que cualquiera se
// enterara del otro. Acá el chequeo+escritura pasa en el MISMO turno de JS
// que decide spawnear, sin ningún `await` de por medio (Node es
// single-thread: nada puede intercalarse en el medio) — cierra la ventana de
// raíz en vez de confiar en que el hijo llegue a tiempo. La ventana de
// frescura es corta a propósito: solo cubre fork+exec+bind del socket: la
// autoridad de "¿sigue vivo?" a mediano/largo plazo sigue siendo el socket
// (tryConnectRunner/claimSocket), esto no la reemplaza.
const SPAWN_LOCK_FRESH_MS = 10000;
const spawnLockPath = (id) => path.join(CHATS_DIR, `${id}.spawnlock`);
function spawnLockAlive(id) {
  try {
    const { ts } = JSON.parse(fs.readFileSync(spawnLockPath(id), 'utf8'));
    return Date.now() - ts < SPAWN_LOCK_FRESH_MS;
  } catch { return false; }
}
function writeSpawnLock(id, pid) {
  try { fs.writeFileSync(spawnLockPath(id), JSON.stringify({ pid, ts: Date.now() }), { mode: 0o600 }); }
  catch { /* best-effort: un fallo de disco acá no debe tumbar el spawn */ }
}

function abandonSpawnLock(id) {
  try {
    const lock = JSON.parse(fs.readFileSync(spawnLockPath(id), 'utf8'));
    if (lock?.pid !== 0) return;
    fs.writeFileSync(spawnLockPath(id), JSON.stringify({ pid: 0, ts: 0, released: true }), { mode: 0o600 });
  } catch { /* best-effort: no debe ocultar el error original */ }
}

// Liberación puntual del guard de arranque: cuando ya verificamos que el
// socket murió, esa es la autoridad de "vivo"; el lock solo cubría
// fork+exec+bind. Se vence ÚNICAMENTE el lock propio (match exacto por pid)
// para no ensanchar la ventana TOCTOU cross-proceso que el guard cierra. No se
// borra a propósito: src/modules/stats/index.js (pidForChat) lee este pid para
// calcular el RSS por usuario en multi-tenant, así que dejamos el archivo con
// ts:0.
export function releaseSpawnLock(id, pid) {
  try {
    if (!pid || pid <= 0) return;
    let lock;
    try { lock = JSON.parse(fs.readFileSync(spawnLockPath(id), 'utf8')); }
    catch { return; }
    if (lock?.pid !== pid) return;
    try { fs.writeFileSync(spawnLockPath(id), JSON.stringify({ pid, ts: 0, released: true }), { mode: 0o600 }); }
    catch { /* best-effort: no debe propagar nada */ }
  } catch { /* best-effort total */ }
}

// ¿La credencial OAuth del host sirve para arrancar un runner? Sirve si tiene
// accessToken O refreshToken (con refreshToken el SDK renueva solo). Ante
// cualquier duda de lectura devuelve true: esta validación es una AYUDA de
// diagnóstico, no un gate de seguridad, y jamás debe impedir arrancar un chat
// por un problema propio. Nunca lee ni expone el valor de los tokens.
function hostCredUsable() {
  try {
    const oauth = JSON.parse(
      fs.readFileSync(path.join(userClaudeDir(hostUser()), '.credentials.json'), 'utf8'),
    )?.claudeAiOauth;
    if (!oauth) return false;
    return !!(oauth.accessToken || oauth.refreshToken);
  } catch (e) {
    if (e?.code === 'ENOENT') return false;
    return true; // JSON raro o permiso: no bloqueamos por nuestra propia duda
  }
}

// Lanza el runner de una conversación como proceso INDEPENDIENTE: detached
// (sesión POSIX propia = setsid) + unref, con stdout/err a su log. Un crash
// del server no lo toca. OJO systemd: además la unidad usa KillMode=process,
// si no el cgroup entero (runners incluidos) moriría en cada restart.
export function spawnRunner({ id, cwd, model, mode, resume, sessionId, selfHandle, effort, tandem, tolkienEnvAuto, extraDir, codexModel, codexEffort, owner, oauthToken }) {
  fs.mkdirSync(CHATS_DIR, { recursive: true, mode: 0o700 });
  // Chequeo+escritura sincrónicos ANTES de spawnear (ver comentario arriba).
  if (spawnLockAlive(id)) {
    throw new Error('Ya se está lanzando (o ya corre) un runner para esta conversación.');
  }
  writeSpawnLock(id, 0); // placeholder inmediato; se pisa con el pid real abajo
  let log = null;
  try {
    log = fs.openSync(logPath(id), 'a');
    const args = [RUNNER, '--id', id, '--cwd', cwd, '--sock', sockPath(id), '--mode', mode || 'default'];
  if (model) args.push('--model', model);
  // BUG-496: exactamente uno. --session-id CREA la sesión con nuestro UUID (chat
  // nuevo); --resume RETOMA una existente. Lo decide Chat._startEngine (transcript).
  if (sessionId) args.push('--session-id', sessionId);
  else if (resume) args.push('--resume', resume);
  // Eje thinking effort (PEND-391 #3): el effort es opción de SPAWN del Agent
  // SDK (no hay q.setEffort() en vivo — ver la decisión de arquitectura en Pad),
  // así que viaja como argv al nacer el runner. Un cambio de effort a mitad de
  // vida se aplica por "Reabrir para cambios" (respawn) o al dormir/despertar.
  if (effort) args.push('--effort', effort);
  // Modelo TÁNDEM (PLAN-507): el runner agrega la tool de Codex y deniega Edit/Write.
  if (tandem) args.push('--tandem', '1');
  // Entorno Tolkien efímero: el runner avisa al server cuando detecta intención de escritura.
  if (tolkienEnvAuto) args.push('--tolkien-env-auto', '1');
  // PLAN-3236 E3: habilita el worktree Tolkien como directorio adicional del runner.
  if (typeof extraDir === 'string' && extraDir.length > 0) args.push('--extra-dir', extraDir);
  // PLAN-519 F2: ejecutor Codex configurable (modelo+esfuerzo).
  if (tandem && codexModel) args.push('--codex-model', codexModel);
  if (tandem && codexEffort) args.push('--codex-effort', codexEffort);
  // Identidad del chat en el Interfono (rediseño 2026-07-10, Fase 0.4): una Bash
  // tool que ejecute `cwc-bus.js send` hereda este env, así el mensaje sale con
  // `from: claude:<sessionId>` real en vez de `from: null` (selfIdentity de
  // bin/cwc-bus.js lo lee primero). Se pasa solo cuando ya conocemos el
  // sessionId (resume/reopen — la mayoría de los chats de larga vida que
  // coordinan); el primerísimo arranque de un chat nuevo aún no lo tiene y cae
  // al fallback (from null), sin regresión.
  // Blindaje anticonsumo cruzado (multi-tenant, PLAN-592): el HOST (admin dueño
  // de la máquina) conserva el entorno COMPLETO — necesita git push/ssh y sus
  // creds SON las del server. Un INQUILINO arranca con un env LIMPIO y aislado
  // (HOME → su root propio en ~/.cwc-users/<id>), sin heredar ~/.claude del server.
  const ownerId = owner || hostUser();
  // Multi-tenant (PLAN-592/TASK-612): el runner recibe su dueño esperado para el
  // self-check fail-closed anticonsumo (verifica que corre aislado, no con las
  // creds del server).
  args.push('--owner', ownerId);
  let env;
  if (ownerId === hostUser()) {
    env = { ...process.env }; // host: retrocompat total
    // Fail-closed simétrico al del inquilino (console:BUG-2438): si la credencial
    // del host está vaciada, el SDK falla después con un mensaje genérico que no
    // distingue "token vencido" de "archivo vacío". Preferimos frenar acá con una
    // instrucción concreta. Sólo se valida el ARCHIVO: si hay token por env, ese manda.
    if (!env.CLAUDE_CODE_OAUTH_TOKEN && !hostCredUsable()) {
      throw new Error('La credencial de Claude del host está vacía o ilegible (~/.claude/.credentials.json). Corré `claude /login` en una terminal y reintentá.');
    }
  } else {
    // Una credencial explícita del caller manda siempre. Si no vino, la fuente
    // única resuelve primero la propia y sólo después el patrocinio nominal.
    const credential = oauthToken
      ? { token: oauthToken, source: 'own', sponsor: null }
      : resolveClaudeCredential(ownerId);
    const token = credential.token;
    if (credential.source === 'sponsored') {
      args.push('--sponsored-by', credential.sponsor);
      // Riesgo aceptado explícitamente por Nico (2026-08-29): Bash permite al
      // patrocinado leer /proc/self/environ y conservar el token del sponsor.
      // Es una decisión de confianza, no un descuido; no se recortan Bash ni
      // bypassPermissions para mitigarlo (igual que la Ley 5 de Aduana).
    }
    env = userRunnerEnv(ownerId, { oauthToken: token }); // inquilino: env limpio aislado
    // fail-closed: sin token NI creds propias en su .claude, NO arrancar
    // (jamás caer a las creds del server → eso quemaría los tokens del admin).
    if (!token && !fs.existsSync(path.join(userClaudeDir(ownerId), '.credentials.json'))) {
      if (credential.sponsor && !sponsorTokenReady(credential.sponsor)) {
        throw new Error(`El usuario ${ownerId} está patrocinado por ${credential.sponsor}, pero ${credential.sponsor} no tiene un token de patrocinio. Generalo con \`claude setup-token\` y guardalo en su oauth-token.`);
      }
      throw new Error(`El usuario ${ownerId} no tiene credenciales de Claude configuradas (completá el onboarding).`);
    }
  }
  // Raíz de la consola para las skills compartidas (console: catálogo de skills).
  // El cwd de un inquilino es su workspace aislado, que NO contiene el repo: sin
  // esto, una skill del catálogo no puede invocar un CLI de bin/. No afloja el
  // aislamiento: HOME y CWC_DATA_DIR siguen siendo los del dueño.
  env.CWC_CONSOLE_ROOT = CONSOLE_ROOT;
  if (selfHandle) env.CWC_SELF_HANDLE = selfHandle;
    const child = spawn(process.execPath, args, {
      cwd, detached: true, stdio: ['ignore', log, log], env,
    });
    writeSpawnLock(id, child.pid);
    child.on('error', (err) => {
      console.error('[runner-link] spawn error', id, err?.message || err);
      releaseSpawnLock(id, child.pid);
    });
    child.unref();
    fs.closeSync(log);
    log = null;
    return child.pid;
  } catch (err) {
    if (log !== null) {
      try { fs.closeSync(log); } catch { /* best-effort */ }
    }
    abandonSpawnLock(id);
    throw err;
  }
}

// Conexión viva a un runner. Callbacks que setea el dueño (Chat):
//   link.onEvent(event)  — evento de UI en vivo
//   link.onClose()       — el runner murió o cortó el socket
export class RunnerLink {
  constructor(socket) {
    this.socket = socket;
    this.onEvent = null;
    this.onClose = null;
    this._helloWaiters = [];
    this._buf = '';
    socket.setNoDelay?.(true);
    socket.on('data', (chunk) => this._onData(chunk));
    const bye = () => {
      if (this._done) return;
      this._done = true;
      for (const w of this._helloWaiters.splice(0)) w(null);
      this.onClose?.();
    };
    socket.on('close', bye);
    socket.on('error', bye);
  }

  _onData(chunk) {
    this._buf += chunk.toString('utf8');
    let i;
    while ((i = this._buf.indexOf('\n')) >= 0) {
      const line = this._buf.slice(0, i);
      this._buf = this._buf.slice(i + 1);
      if (!line.trim()) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.t === 'hello') {
        for (const w of this._helloWaiters.splice(0)) w(msg);
      } else if (msg.t === 'event' && msg.event) {
        try { this.onEvent?.(msg.event); } catch { /* handler roto no tumba el link */ }
      }
    }
  }

  send(obj) {
    try { this.socket.write(`${JSON.stringify(obj)}\n`); return true; }
    catch { return false; }
  }

  // Pide el estado completo al runner (historial de su vida incluido).
  hello() {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), HELLO_TIMEOUT_MS);
      this._helloWaiters.push((msg) => { clearTimeout(timer); resolve(msg); });
      if (!this.send({ t: 'hello' })) { clearTimeout(timer); resolve(null); }
    });
  }

  close() {
    try { this.socket.destroy(); } catch { /* noop */ }
  }
}

// UN intento de conexión (para rehidratar: ¿sigue vivo el runner?).
export function tryConnectRunner(id, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const socket = net.connect(sockPath(id));
    const timer = setTimeout(() => { socket.destroy(); resolve(null); }, timeoutMs);
    socket.once('connect', () => { clearTimeout(timer); resolve(new RunnerLink(socket)); });
    socket.once('error', () => { clearTimeout(timer); resolve(null); });
  });
}

// Conexión con reintentos (para el arranque: el runner tarda en escuchar).
export async function connectRunner(id, { attempts = 40, delayMs = 250 } = {}) {
  for (let i = 0; i < attempts; i += 1) {
    const link = await tryConnectRunner(id, 1000);
    if (link) return link;
    await new Promise((r) => setTimeout(r, delayMs));
  }
  return null;
}
