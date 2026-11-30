// modules/admin/index.js — administración: usuarios + mantenimiento del sistema
// (solo administradores).
//
// HTTP (todo bajo requireAdmin):
//   GET    /api/admin/users              -> lista de usuarios
//   POST   /api/admin/users             -> crea { username, password, admin }
//   GET    /api/admin/users/:username/identity -> lee identidad per-user
//   POST   /api/admin/users/:username/identity -> guarda identidad per-user
//   PUT    /api/admin/users/:username    -> { password?, admin?, oversight? }
//   POST   /api/admin/users/:username/sponsor -> revoca { sponsor:null } o deja en espera { awaiting:true }
//   DELETE /api/admin/users/:username    -> elimina
//   POST   /api/admin/restart-runners    -> recicla los runners de chat (SIGTERM)
import express from 'express';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { isAdmin, principalOf, invalidateSessionsForUser } from '../../core/auth.js';
import {
  listUsers, createUser, setPassword, setAdmin, setOversight, setAwaitingSponsor,
  setUserSponsor, deleteUser,
} from '../../core/users.js';
import { loadInstance, saveInstance } from '../../core/instance-config.js';
import { deprovisionUser } from '../../core/user-deprovision.js';
import { hostUser, sanitizeUserId, userDataDir } from '../../core/user-space.js';
import { provisionNewUser } from '../onboard/provision-user.js';
import { pickIdentity } from '../projects/personalization.js';

const execFileAsync = promisify(execFile);

function requireAdmin(req, res, next) {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Requiere administrador.' });
  next();
}

// PIDs de los runners de chat VIVOS (bin/cwc-chat-runner.js). pgrep solo arma
// la lista de candidatos: cada proceso se confirma contra /proc/<pid>/cmdline
// antes de señalarlo. Exit 1 de pgrep = sin coincidencias, no es un error.
async function liveRunnerPids() {
  let out = '';
  try {
    ({ stdout: out } = await execFileAsync('pgrep', ['-f', 'cwc-chat-runner\\.js'], { encoding: 'utf8', timeout: 5000 }));
  } catch (e) {
    if (e.signal || e.killed) throw e; // timeout/señal: no fingir que no hay runners
    if (e.code === 1 || e.status === 1) return []; // sin runners vivos
    throw e;
  }
  const candidates = out
    .split('\n')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0 && n !== process.pid);
  const checked = await Promise.all(candidates.map(async (pid) => {
    let argv;
    try {
      argv = String(await readFile(`/proc/${pid}/cmdline`)).split('\0').filter(Boolean);
    } catch (e) {
      if (e.code === 'ENOENT' || e.code === 'ESRCH') return null; // murió entre pgrep y /proc
      throw e;
    }
    const isNode = path.basename(argv[0] || '') === 'node';
    const isRunner = argv.some((arg) => arg.endsWith('bin/cwc-chat-runner.js'));
    return isNode && isRunner ? pid : null;
  }));
  return checked.filter((pid) => pid !== null);
}

export default {
  name: 'admin',

  init(ctx) { // eslint-disable-line no-unused-vars -- interfaz estándar (CLAUDE.md:162), no usado por este módulo
    return Promise.resolve();
  },

  registerWs(wss, ctx) { // eslint-disable-line no-unused-vars -- interfaz estándar (CLAUDE.md:162), no usado por este módulo
    // No-op: este módulo no usa WebSocket.
  },

  registerHttp(router, ctx) { // eslint-disable-line no-unused-vars -- ctx: interfaz estándar (CLAUDE.md:162), no usado por este módulo
    const r = express.Router();
    r.use(requireAdmin);

    r.get('/users', (req, res) => {
      try {
        res.json({ users: listUsers() });
      } catch (e) {
        res.status(500).json({ error: e.message });
      }
    });

    r.get('/users/:username/identity', (req, res) => {
      let id;
      try { id = sanitizeUserId(req.params.username); } catch { /* responde 404 abajo */ }
      try {
        if (!id || !listUsers().some((user) => user.username === id)) {
          return res.status(404).json({ error: 'Usuario no encontrado.' });
        }
        const identity = loadInstance({ dataDir: userDataDir(id) }).identity;
        res.json({ identity });
      } catch (e) {
        res.status(500).json({ error: e.message });
      }
    });

    r.post('/users/:username/identity', (req, res) => {
      let id;
      try { id = sanitizeUserId(req.params.username); } catch { /* responde 404 abajo */ }
      try {
        if (!id || !listUsers().some((user) => user.username === id)) {
          return res.status(404).json({ error: 'Usuario no encontrado.' });
        }
        const body = req.body;
        const hasNestedIdentity = body && Object.prototype.hasOwnProperty.call(body, 'identity');
        if (!body || typeof body !== 'object' || Array.isArray(body)
          || (hasNestedIdentity && (!body.identity || typeof body.identity !== 'object' || Array.isArray(body.identity)))) {
          return res.status(400).json({ error: 'El body debe ser un objeto de identidad válido.' });
        }
        const dataDir = userDataDir(id);
        const clean = pickIdentity(body);
        const next = saveInstance({ identity: clean }, { dataDir });
        res.json({ ok: true, identity: next.identity });
      } catch (e) {
        res.status(e.badRequest ? 400 : (e.conflict ? 409 : 500)).json({ error: e.message });
      }
    });

    r.post('/users', (req, res) => {
      const { username, password, admin } = req.body || {};
      if (admin !== undefined && typeof admin !== 'boolean') {
        return res.status(400).json({ error: 'admin debe ser boolean.' });
      }
      // Guard crítico: userSpace()/userFileRoot() resuelven POR STRING
      // (`if (id === HOST_USER) return config.home`), así que un usuario cuyo
      // username coincida con el del host obtendría el HOME REAL de la máquina
      // en vez de su ~/.cwc-users/<id>/workspace — bypass total del
      // confinamiento multi-tenant, aunque su fila diga admin:false. Mismo
      // guard que ya tiene DELETE /users/:username.
      if (String(username || '').trim() === hostUser()) {
        return res.status(409).json({ error: 'Ese nombre de usuario está reservado por el sistema.' });
      }
      try {
        createUser(username, password, typeof admin === 'boolean' ? admin : false);
        try {
          provisionNewUser(username);
        } catch (e) {
          console.error('[admin] provisioning inicial best-effort falló:', e?.message || e);
        }
        res.json({ ok: true });
      } catch (e) {
        res.status(e.badRequest ? 400 : 500).json({ error: e.message });
      }
    });

    r.put('/users/:username', (req, res) => {
      const { username } = req.params;
      const { password, admin, oversight } = req.body || {};
      if (admin !== undefined && typeof admin !== 'boolean') {
        return res.status(400).json({ error: 'admin debe ser boolean.' });
      }
      if (oversight !== undefined && typeof oversight !== 'boolean') {
        return res.status(400).json({ error: 'oversight debe ser boolean.' });
      }
      // setPassword no exporta su validador: replicar exactamente su regla acá
      // permite validar TODO antes de que cualquier setter persista cambios.
      if (password !== undefined && (typeof password !== 'string' || password.length < 10)) {
        return res.status(400).json({ error: 'La contraseña debe tener al menos 10 caracteres.' });
      }
      if (password === undefined && admin === undefined && oversight === undefined) {
        return res.status(400).json({ error: 'Ningún parámetro válido enviado (password, admin u oversight).' });
      }
      // Misma familia de guard que el POST y el DELETE: el usuario del sistema
      // no se administra desde acá.
      if (username === hostUser()) {
        return res.status(409).json({ error: 'El usuario del sistema no se administra desde acá.' });
      }
      const principal = principalOf(req);
      if (principal && principal.username === username) {
        return res.status(409).json({ error: 'No puedes modificar tu propio usuario.' });
      }
      if (!listUsers().some((user) => user.username === username)) {
        return res.status(400).json({ error: 'Usuario inexistente.' });
      }
      const applied = [];
      let currentChange = null;
      try {
        if (admin !== undefined) {
          currentChange = 'admin';
          setAdmin(username, admin);
          applied.push('admin');
        }
        if (oversight !== undefined) {
          currentChange = 'oversight';
          setOversight(username, oversight);
          applied.push('oversight');
          // Oversight se consulta en vivo en cada request: apagarlo no requiere
          // revocar sesiones, a diferencia de una democión de admin.
        }
        // La contraseña va ÚLTIMA: además de persistir el hash, invalida las
        // sesiones vivas para que una cookie vieja no siga válida hasta vencer.
        if (password !== undefined) {
          currentChange = 'password';
          setPassword(username, password);
          applied.push('password');
        }
        if (admin === false || password !== undefined) {
          currentChange = 'sesiones';
          invalidateSessionsForUser(username);
        }
        res.json({ ok: true, changed: true });
      } catch (e) {
        const partial = applied.length
          ? ` Cambios ya aplicados: ${applied.join(', ')}. Falló ${currentChange}; verificá su estado antes de reintentar.`
          : '';
        res.status(e.badRequest ? 400 : 500).json({ error: `${e.message}${partial}` });
      }
    });

    r.post('/users/:username/sponsor', (req, res) => {
      const { username } = req.params;
      const { sponsor, awaiting } = req.body || {};
      if (typeof sponsor === 'string') {
        return res.status(400).json({
          error: 'La adopción la decide cada sponsor desde su propia consola (POST /api/sponsorship/adopt). Un admin no puede poner a otro usuario a pagar por alguien.',
        });
      }
      const revoke = sponsor === null && awaiting === undefined;
      const waitForSponsor = awaiting === true && sponsor === undefined;
      if (!revoke && !waitForSponsor) {
        return res.status(400).json({
          error: 'Envía { sponsor: null } para revocar o { awaiting: true } para dejar al usuario esperando sponsor.',
        });
      }
      if (username === hostUser()) {
        return res.status(409).json({ error: 'El usuario del sistema no se administra desde acá.' });
      }
      const principal = principalOf(req);
      if (principal && principal.username === username) {
        return res.status(409).json({ error: 'No puedes modificar tu propio usuario.' });
      }
      try {
        if (revoke) setUserSponsor(username, null);
        else setAwaitingSponsor(username);
        const state = listUsers().find((u) => u.username === username);
        res.json({ ok: true, ...state });
      } catch (e) {
        res.status(e.badRequest ? 400 : 500).json({ error: e.message });
      }
    });

    r.delete('/users/:username', async (req, res) => {
      const { username } = req.params;
      const principal = principalOf(req);
      if (principal && principal.username === username) {
        return res.status(409).json({ error: 'No puedes eliminar tu propio usuario.' });
      }
      // El host no se da de baja por esta vía: su espacio ES el HOME real del server
      // (userSpace(host) === config.home) y su workspace de Pad es `console`, no un
      // `tenant-*`. deprovisionUser ya lo rechaza con su guard G2, pero para cuando
      // llega ahí `deleteUser` ya lo sacó de users.json y el host queda sin cuenta.
      // Por eso el corte va acá arriba: el guard viejo solo cubría la
      // autoeliminación y con el token maestro (principal sin username) no aplicaba.
      if (username === hostUser()) {
        return res.status(409).json({ error: 'No se puede eliminar al usuario host de la consola.' });
      }
      try {
        deleteUser(username);
        // Usuario eliminado ⇒ ninguna sesión suya puede seguir viva.
        try {
          invalidateSessionsForUser(username);
        } catch (e) {
          // Best-effort: la baja profunda debe intentarse aunque falle la sesión.
          console.error('[admin] no se pudieron invalidar las sesiones del usuario eliminado:', e?.message || e);
        }
        let cleanup = null;
        try {
          cleanup = await deprovisionUser(username);
        } catch (e) {
          // Un guard que salta acá significa que el username no era dado de
          // baja de forma segura (host, ruta fuera de la raíz multi-tenant).
          // El usuario ya salió de users.json: se informa sin romper la respuesta.
          cleanup = { ok: false, error: e.message };
        }
        res.json({ ok: true, cleanup });
      } catch (e) {
        res.status(e.badRequest ? 400 : 500).json({ error: e.message });
      }
    });

    // Reciclar los runners de chat: SIGTERM a cada bin/cwc-chat-runner.js vivo.
    // Al morir el runner, el server detecta el socket cerrado (RunnerLink.onClose
    // → Chat._engineDown) y lo RE-LANZA con `--resume <sessionId>` en la próxima
    // interacción del usuario, así que NO se pierde historial de la conversación.
    // Objetivo real: forzar que cada runner RE-LEA ~/.claude/.credentials.json al
    // re-inicializar sus MCP (el Agent SDK hereda la suscripción del CLI desde ese
    // archivo). Arregla el caso del MCP `pad` que queda silenciosamente sin cargar
    // en las corridas headless del SDK tras una credencial OAuth vieja: reciclar
    // los runners los hace re-leer las credenciales frescas del disco. NO reinicia
    // el servicio systemd ni el proceso principal — solo los hijos runner.
    r.post('/restart-runners', async (req, res) => {
      try {
        const killed = [];
        const failed = [];
        for (const pid of await liveRunnerPids()) {
          try {
            process.kill(pid, 'SIGTERM');
            killed.push(pid);
          } catch (err) {
            if (err.code === 'ESRCH') continue; // ya murió, no es un fallo
            // Otro error (p.ej. EPERM): no abortar todo el reciclado por un pid;
            // acumular y seguir con el resto para no dejar runners sin señal.
            failed.push({ pid, error: err.code || err.message });
          }
        }
        res.json({ killed: killed.length, pids: killed, failed });
      } catch (e) {
        res.status(500).json({ error: e.message });
      }
    });

    router.use('/admin', r);
  },
};
