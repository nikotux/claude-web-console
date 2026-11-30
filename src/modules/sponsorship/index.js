// modules/sponsorship/index.js — adopción self-service de perfiles patrocinados.
//
// HTTP (autenticado):
//   GET  /api/sponsorship/candidates -> perfiles que esperan sponsor si puede patrocinar
//   GET  /api/sponsorship/mine       -> capacidad, token y patrocinados propios
//   POST /api/sponsorship/adopt      -> adopta { username } con token propio listo
//   POST /api/sponsorship/release    -> suelta { username }
//   POST /api/sponsorship/token/start  -> inicia setup-token propio
//   GET  /api/sponsorship/token/status -> consulta el estado sin exponer secretos
//   POST /api/sponsorship/token/code   -> entrega { code } al runner propio que lo espera
//   POST /api/sponsorship/token/cancel -> cancela el setup-token propio
//   POST /api/sponsorship/admin/assign   -> admin asigna { username, sponsor? }
//   POST /api/sponsorship/admin/release  -> admin suelta { username }
//   GET  /api/sponsorship/admin/overview -> admin lista estado y sponsors aptos
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { isAdmin, principalOf } from '../../core/auth.js';
import { sponsorTokenReady } from '../../core/sponsorship.js';
import { sanitizeUserId, userDataDir } from '../../core/user-space.js';
import {
  listUsers,
  setAwaitingSponsor,
  setUserSponsor,
  sponsorshipState,
} from '../../core/users.js';
import { withLocalUsage } from '../tokens/index.js';

const DEFAULT_WARN_USD = 10;
const RUNNER = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..', '..', '..', 'bin', 'cwc-sponsor-token-runner.js',
);

function safeUser(username) {
  const user = sanitizeUserId(username);
  if (user === '.' || user === '..') throw new Error('Usuario inválido.');
  return user;
}

function jobsDirFor(username) {
  return path.join(userDataDir(safeUser(username)), 'sponsor-token-jobs');
}

function contained(dir, file) {
  const rel = path.relative(dir, file);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Ruta fuera del directorio de jobs.');
  }
  return file;
}

function jobPaths(dir, username) {
  const user = safeUser(username);
  return {
    job: contained(dir, path.join(dir, `${user}.json`)),
    code: contained(dir, path.join(dir, `${user}.code`)),
    cancel: contained(dir, path.join(dir, `${user}.cancel`)),
  };
}

function readJobFile(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return { status: 'idle' }; }
}

function locateJob(username) {
  const user = safeUser(username);
  const dir = jobsDirFor(user);
  const { job } = jobPaths(dir, user);
  if (fs.existsSync(job)) return { dir, job: readJobFile(job) };
  return { dir, job: { status: 'idle' } };
}

function jobSnapshot(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const stat = fs.fstatSync(fd);
    const content = fs.readFileSync(fd, 'utf8');
    let job;
    try { job = JSON.parse(content); } catch { job = { status: 'idle' }; }
    return { content, ino: stat.ino, mtimeMs: stat.mtimeMs, job };
  } catch (err) {
    if (err?.code === 'ENOENT') return null;
    throw err;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function sameSnapshot(left, right) {
  return !!left && !!right
    && left.ino === right.ino
    && left.mtimeMs === right.mtimeMs
    && left.content === right.content;
}

function jobAlive(job) {
  if (['done', 'error'].includes(job?.status)) return false;
  if (!job?.pid && job?.status === 'starting') {
    const age = Date.now() - Number(job?.ts);
    return Number.isFinite(age) && age >= 0 && age < 15000;
  }
  const pid = Number(job?.pid);
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ');
    return cmdline.includes('cwc-sponsor-token-runner');
  } catch {
    return false;
  }
}

function publicJob(job) {
  return {
    status: job?.status || null,
    url: job?.url || null,
    note: job?.note || null,
    error: job?.error || null,
  };
}

function statusFor(err) {
  if (err?.badRequest) return 400;
  if (err?.conflict) return 409;
  if (err?.notFound) return 404;
  return 500;
}

function writeReservationError(file, reservation, user, message) {
  const job = readJobFile(file);
  if (job.reservation !== reservation || job.status !== 'starting') return;
  fs.writeFileSync(
    file,
    JSON.stringify({ status: 'error', error: message, user, ts: Date.now() }),
    { mode: 0o600 },
  );
}

function unlinkIfExists(file) {
  try { fs.unlinkSync(file); } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }
}

function warnThresholdUsd() {
  const raw = process.env.CWC_SPONSORED_USAGE_WARN_USD;
  if (typeof raw !== 'string' || !raw.trim()) return DEFAULT_WARN_USD;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_WARN_USD;
}

function principalUsername(req, res) {
  const principal = principalOf(req);
  if (!principal) {
    res.status(401).json({ error: 'No autorizado.' });
    return null;
  }
  if (typeof principal.username !== 'string' || !principal.username) {
    res.status(400).json({ error: 'El token maestro no tiene un perfil de usuario que pueda patrocinar.' });
    return null;
  }
  return principal.username;
}

// withLocalUsage() es la puerta exportada al summary con TTL y deduplicación
// concurrente de tokens. Un fallo queda aislado en este usuario.
async function usageFor(username, thresholdUsd) {
  try {
    const result = await withLocalUsage({ unavailable: true }, username);
    const todayUsd = result?.localUsage?.todayCost;
    if (typeof todayUsd !== 'number' || !Number.isFinite(todayUsd)) {
      throw new Error('consumo diario no disponible');
    }
    return { username, todayUsd, thresholdUsd };
  } catch {
    return { username, todayUsd: null, thresholdUsd };
  }
}

export default {
  name: 'sponsorship',

  init(ctx) { // eslint-disable-line no-unused-vars -- interfaz estándar
    return Promise.resolve();
  },

  registerHttp(router, ctx) { // eslint-disable-line no-unused-vars -- interfaz estándar
    const r = express.Router();

    r.post('/token/start', (req, res) => {
      let reservedJobFile = null;
      let reservedReservation = null;
      let reservedUser = null;
      try {
        const username = principalUsername(req, res);
        if (!username) return;
        let user;
        try { user = safeUser(username); } catch {
          return res.status(400).json({ error: 'Usuario inválido.' });
        }
        const dir = jobsDirFor(user);
        const paths = jobPaths(dir, user);
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

        const reservation = randomUUID();
        let reserved = false;
        for (let attempt = 0; attempt < 2 && !reserved; attempt += 1) {
          let fd;
          try {
            fd = fs.openSync(paths.job, 'wx', 0o600);
            reservedJobFile = paths.job;
            reservedReservation = reservation;
            reservedUser = user;
            fs.writeFileSync(
              fd,
              JSON.stringify({ status: 'starting', user, reservation, ts: Date.now() }),
            );
            reserved = true;
          } catch (err) {
            if (err?.code !== 'EEXIST') throw err;
            const snapshot = jobSnapshot(paths.job);
            if (!snapshot) continue;
            if (jobAlive(snapshot.job)) {
              return res.json({ ...publicJob(snapshot.job), alreadyRunning: true });
            }
            if (attempt > 0) {
              return res.json({ ...publicJob(snapshot.job), alreadyRunning: true });
            }
            const latest = jobSnapshot(paths.job);
            if (!sameSnapshot(snapshot, latest)) {
              return res.json({ ...publicJob(latest?.job), alreadyRunning: true });
            }
            unlinkIfExists(paths.job);
          } finally {
            if (fd !== undefined) fs.closeSync(fd);
          }
        }
        if (!reserved) return res.json({ status: 'starting', alreadyRunning: true });

        unlinkIfExists(paths.code);
        unlinkIfExists(paths.cancel);

        const child = spawn(process.execPath, [RUNNER, '--user', user], {
          detached: true,
          stdio: 'ignore',
        });
        child.on('error', (err) => {
          try {
            writeReservationError(
              paths.job,
              reservation,
              user,
              'No se pudo lanzar el runner: ' + err.message,
            );
          } catch { /* el error de spawn nunca puede tumbar el server */ }
        });
        child.unref();

        const job = readJobFile(paths.job);
        if (child.pid && job.reservation === reservation && job.status === 'starting' && !job.pid) {
          fs.writeFileSync(paths.job, JSON.stringify({ ...job, pid: child.pid }), { mode: 0o600 });
        } else if (!child.pid) {
          writeReservationError(paths.job, reservation, user, 'No se pudo lanzar el runner.');
        }
        res.json({ status: 'starting' });
      } catch (err) {
        if (reservedJobFile && reservedReservation) {
          try {
            writeReservationError(
              reservedJobFile,
              reservedReservation,
              reservedUser,
              err.message || 'No se pudo iniciar la generación del token.',
            );
          } catch { /* best-effort después de reservar */ }
        }
        res.status(statusFor(err)).json({ error: err.message || 'No se pudo iniciar la generación del token.' });
      }
    });

    r.get('/token/status', (req, res) => {
      try {
        const username = principalUsername(req, res);
        if (!username) return;
        let user;
        try { user = safeUser(username); } catch {
          return res.status(400).json({ error: 'Usuario inválido.' });
        }
        const { job } = locateJob(user);
        res.json({
          status: job.status,
          url: job.url || null,
          note: job.note || null,
          error: job.error || null,
          ready: sponsorTokenReady(user),
        });
      } catch (err) {
        res.status(statusFor(err)).json({ error: err.message || 'No se pudo consultar la generación del token.' });
      }
    });

    r.post('/token/code', (req, res) => {
      try {
        const username = principalUsername(req, res);
        if (!username) return;
        let user;
        try { user = safeUser(username); } catch {
          return res.status(400).json({ error: 'Usuario inválido.' });
        }
        const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
        if (!code) return res.status(400).json({ error: 'code debe ser un string no vacío.' });
        if (code.length > 512) {
          return res.status(400).json({ error: 'code demasiado largo (máx. 512).' });
        }
        const { dir, job } = locateJob(user);
        if (!jobAlive(job) || !['awaiting-code', 'exchanging'].includes(job.status)) {
          return res.status(409).json({
            error: 'No hay un flujo de autorización esperando un código.',
          });
        }
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        fs.writeFileSync(jobPaths(dir, user).code, code, { mode: 0o600 });
        res.json({ ok: true });
      } catch (err) {
        res.status(statusFor(err)).json({ error: err.message || 'No se pudo guardar el código.' });
      }
    });

    r.post('/token/cancel', (req, res) => {
      try {
        const username = principalUsername(req, res);
        if (!username) return;
        let user;
        try { user = safeUser(username); } catch {
          return res.status(400).json({ error: 'Usuario inválido.' });
        }
        const { dir, job } = locateJob(user);
        if (job.status === 'done') return res.json({ ok: true });
        const paths = jobPaths(dir, user);
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        fs.writeFileSync(paths.cancel, String(Date.now()), { mode: 0o600 });
        if (jobAlive(job) && job.pid) {
          try { process.kill(Number(job.pid), 'SIGTERM'); } catch { /* ya terminó */ }
        }
        unlinkIfExists(paths.code);
        fs.writeFileSync(
          paths.job,
          JSON.stringify({ status: 'error', error: 'cancelado', user, ts: Date.now() }),
          { mode: 0o600 },
        );
        res.json({ ok: true });
      } catch (err) {
        res.status(statusFor(err)).json({ error: err.message || 'No se pudo cancelar la generación del token.' });
      }
    });

    r.get('/candidates', (req, res) => {
      const principal = principalUsername(req, res);
      if (!principal) return;
      try {
        if (sponsorshipState(principal) !== 'none' || !sponsorTokenReady(principal)) {
          return res.json({ candidates: [] });
        }
        const candidates = listUsers()
          .filter((user) => user.sponsorshipState === 'awaiting-sponsor')
          .map((user) => ({ username: user.username }));
        res.json({ candidates });
      } catch (err) {
        res.status(statusFor(err)).json({ error: err.message || 'No se pudieron listar los candidatos.' });
      }
    });

    r.get('/mine', async (req, res) => {
      const principal = principalUsername(req, res);
      if (!principal) return;
      try {
        const thresholdUsd = warnThresholdUsd();
        const ownUsers = listUsers().filter((user) => user.sponsor === principal);
        const sponsored = await Promise.all(
          ownUsers.map((user) => usageFor(user.username, thresholdUsd)),
        );
        res.json({
          canSponsor: sponsorshipState(principal) === 'none',
          tokenReady: sponsorTokenReady(principal),
          sponsored,
        });
      } catch (err) {
        res.status(statusFor(err)).json({ error: err.message || 'No se pudo consultar el patrocinio.' });
      }
    });

    r.post('/adopt', (req, res) => {
      const principal = principalUsername(req, res);
      if (!principal) return;
      const target = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      if (!target) return res.status(400).json({ error: 'username debe ser un string no vacío.' });

      try {
        const user = listUsers().find((item) => item.username === target);
        if (!user || user.sponsorshipState !== 'awaiting-sponsor') {
          return res.status(400).json({ error: 'Ese usuario no está disponible para adopción.' });
        }
        if (target === principal) {
          return res.status(400).json({ error: 'No puedes patrocinarte a ti mismo.' });
        }
        if (sponsorshipState(principal) !== 'none') {
          return res.status(400).json({ error: 'Un usuario patrocinado no puede patrocinar a otro usuario.' });
        }
        if (!sponsorTokenReady(principal)) {
          return res.status(400).json({
            error: 'Primero generá tu token propio de patrocinio para poder adoptar.',
          });
        }

        setUserSponsor(target, principal);
        res.json({ ok: true, username: target });
      } catch (err) {
        res.status(statusFor(err)).json({ error: err.message });
      }
    });

    r.post('/release', (req, res) => {
      const principal = principalUsername(req, res);
      if (!principal) return;
      const target = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      if (!target) return res.status(400).json({ error: 'username debe ser un string no vacío.' });

      try {
        const user = listUsers().find((item) => item.username === target);
        if (!user || user.sponsor !== principal) {
          return res.status(403).json({ error: 'No puedes soltar el patrocinio de ese usuario.' });
        }
        setAwaitingSponsor(target);
        res.json({ ok: true, username: target, sponsorshipState: 'awaiting-sponsor' });
      } catch (err) {
        res.status(statusFor(err)).json({ error: err.message });
      }
    });

    r.post('/admin/assign', (req, res) => {
      if (!isAdmin(req)) return res.status(403).json({ error: 'Requiere administrador.' });

      const target = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      if (!target) return res.status(400).json({ error: 'username debe ser un string no vacío.' });
      if (!listUsers().some((user) => user.username === target)) {
        return res.status(404).json({ error: 'Usuario inexistente.' });
      }

      const requestedSponsor = req.body?.sponsor;
      let sponsor;
      if (requestedSponsor === undefined) {
        const principal = principalOf(req);
        sponsor = typeof principal?.username === 'string' ? principal.username.trim() : '';
        if (!sponsor) {
          return res.status(400).json({
            error: 'El token maestro no identifica un usuario; indicá sponsor explícitamente.',
          });
        }
      } else {
        sponsor = typeof requestedSponsor === 'string' ? requestedSponsor.trim() : '';
        if (!sponsor) return res.status(400).json({ error: 'sponsor debe ser un string no vacío.' });
      }

      // La autoridad es del admin que ejecuta la acción; el sponsor designado
      // no necesita ser admin, pero sí tener listo su setup-token propio.
      if (!sponsorTokenReady(sponsor)) {
        return res.status(400).json({
          error: `El sponsor ${sponsor} no tiene listo su token propio de patrocinio.`,
        });
      }

      try {
        if (target === sponsor) {
          return res.status(400).json({ error: 'Un usuario no puede patrocinarse a sí mismo.' });
        }
        if (sponsorshipState(sponsor) !== 'none') {
          return res.status(400).json({
            error: 'Un usuario patrocinado no puede patrocinar a otro usuario.',
          });
        }
        setUserSponsor(target, sponsor);
        const user = listUsers().find((item) => item.username === target);
        res.json({
          ok: true,
          username: user.username,
          tier: user.tier,
          sponsorshipState: user.sponsorshipState,
          sponsor: user.sponsor,
        });
      } catch (err) {
        res.status(statusFor(err)).json({ error: err.message });
      }
    });

    r.post('/admin/release', (req, res) => {
      if (!isAdmin(req)) return res.status(403).json({ error: 'Requiere administrador.' });

      const target = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      if (!target) return res.status(400).json({ error: 'username debe ser un string no vacío.' });
      if (!listUsers().some((user) => user.username === target)) {
        return res.status(404).json({ error: 'Usuario inexistente.' });
      }

      try {
        // Un usuario sponsored sin sponsor queda awaiting-sponsor y NO arranca:
        // ese fail-closed es el comportamiento correcto, no un estado roto.
        setAwaitingSponsor(target);
        const user = listUsers().find((item) => item.username === target);
        res.json({
          ok: true,
          username: user.username,
          tier: user.tier,
          sponsorshipState: user.sponsorshipState,
          sponsor: user.sponsor,
        });
      } catch (err) {
        res.status(statusFor(err)).json({ error: err.message });
      }
    });

    r.get('/admin/overview', (req, res) => {
      if (!isAdmin(req)) return res.status(403).json({ error: 'Requiere administrador.' });

      try {
        // El panel recibe la aptitud ya resuelta para no ofrecer sponsors que
        // fallarían después por falta de token propio o por estar patrocinados.
        const users = listUsers().map((user) => ({
          username: user.username,
          tier: user.tier,
          sponsorshipState: user.sponsorshipState,
          sponsor: user.sponsor,
          canSponsor: user.sponsorshipState === 'none' && sponsorTokenReady(user.username),
        }));
        res.json({ users });
      } catch (err) {
        res.status(statusFor(err)).json({ error: err.message || 'No se pudo consultar el estado de patrocinio.' });
      }
    });

    router.use('/sponsorship', r);
  },
};
