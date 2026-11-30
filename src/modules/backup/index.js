// modules/backup/index.js — backup y restauración completa de la consola.
//
// Backup = tar.gz de TODO el proyecto (código, .env, users.json, sessions.json,
// certs) excluyendo node_modules (reinstalable y pesado). Se guardan FUERA del
// proyecto (~/.cwc-backups, modo 700) para que una restauración no los pise.
//
// Restaurar sobrescribe el proyecto en caliente y luego REINICIA el server
// (el código viejo sigue en memoria hasta reiniciar). Bajo systemd basta con
// salir (Restart=on-failure); lanzado a mano, se auto-relanza con un helper
// desacoplado. OJO: restaurar también repone users.json/sessions.json viejos,
// así que puede pedir re-login.
//
// HTTP (solo administradores):
//   GET  /api/backup/list             -> { backups, padBackups, keepPerSet }
//   POST /api/backup/create           -> { ok, backup, pad }
//   POST /api/backup/restore {id}     -> { ok, restarting: true, preRestoreBackup, replacedSensitive }
//   POST /api/backup/delete  {id}     -> { ok }
//
// BACKUP DEL PAD LOCAL (2026-07-12, ROAD-257 Fase B): cada POST /create además
// corre `pad db backup` (best-effort, ver padDbBackup()) y deja un archivo
// `pad-backup-<fecha>.db` en el MISMO ~/.cwc-backups — antes ~/.pad/pad.db no
// tenía NINGUNA copia de seguridad. Si el Pad local está caído, no rompe el
// backup del proyecto: el campo `pad.ok` de la respuesta indica si funcionó.
//
// Push a GitHub — ADEMÁS del commit+push, cada push exitoso:
//   1. Actualiza la sección "## Changelog" de README.md (marcadores
//      <!-- cwc:changelog:start/end -->) con una entrada EN INGLÉS de lo
//      cambiado desde la última versión pusheada (commits locales aún no
//      subidos + los archivos recién stageados). Si no hay nada nuevo que
//      contar, el README NO se toca (sin entradas vacías).
//   2. Intenta (best-effort, vía `gh repo edit`) dejar la descripción del
//      repo en GitHub sincronizada con GITHUB_DESCRIPTION (inglés, resume
//      toda la consola + sus módulos). Si falta `gh`/auth/red, NO rompe el
//      push (que ya ocurrió) — solo se informa en la respuesta.
//   3. Encola la redacción de "🆕 Novedades" en cwc-news-runner.js, detached.
//      Su fallo tampoco demora ni convierte en error un push ya exitoso.
//
// Commit SIN push (POST /api/backup/commit, admin) — commit local descriptivo
// de los cambios trackeados (+ untracked seleccionados con la MISMA guarda de
// 3 capas del push). No toca el remote, no actualiza el changelog (eso sigue
// siendo del push), no reinicia nada; reversible con git reset --soft. El
// mensaje puede generarse con IA (POST /commit-message → job + runner
// desacoplado bin/cwc-commitmsg-runner.js, sonnet 1 turno CERO herramientas,
// regla 6; GET /commit-message/:id solo lee disco) — siempre editable, con
// fallback manual si la corrida falla.
//
// Pull desde GitHub (POST /api/backup/pull, admin) — restauración del CÓDIGO
// desde el remote `personal` (la inversa del push): mismas guardas duras,
// fetch + stash→merge --ff-only→pop (patrón de tolkien/update: NUNCA
// descarta trabajo local; si las historias divergieron falla con 409 y el
// stash se repone — nada de --force ni reset --hard). Si package(-lock).json
// cambió, corre `npm install` ANTES de reiniciar (el server nuevo puede
// necesitar deps nuevas). Con HEAD actualizado y árbol sano → scheduleRestart
// (igual que restaurar un tar.gz: el código viejo sigue en RAM). Si el pop
// del stash conflictuó o npm falló, NO se reinicia (un server que arranca
// sobre archivos con marcas de conflicto entra en crash-loop) — se avisa.
import express from 'express';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileAtomic } from '../../core/atomic-write.js';
import { isAdmin } from '../../core/auth.js';
import { PAD_DEFAULT_URL } from '../../core/pad-url.js';
import { systemScopeFor } from '../../core/system-scope.js';
import { requesterSdkEnv } from '../../core/user-space.js';
import {
  commitMsgJobId, readCommitMsgJob, writeCommitMsgJob, spawnCommitMsgRunner,
  isFreshRunning, jobResult,
} from './commitmsg-shared.js';
import {
  parseNewsGitLog, spawnNewsRunner, writeNewsJob,
} from '../news/news-shared.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = path.resolve(__dirname, '..', '..', '..');
// Excepción deliberada al estado per-user: backup es admin/host-only y guarda
// copias completas de la instancia, no datos de un inquilino lógico.
const BACKUP_DIR = path.join(os.homedir(), '.cwc-backups');
const NAME_RE = /^cwc-backup-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(?:-pre-restore)?\.tar\.gz$/;
const PAD_NAME_RE = /^pad-backup-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.db$/;

// Son cupos separados porque el código y la base del Pad tienen tamaños y
// ritmos distintos: una racha de un tipo nunca debe desalojar al otro.
export const KEEP_PER_SET = 10;

// ===== Push del CÓDIGO a GitHub personal (backup off-site, SIN secretos) =====
// Guardas duras: solo el remote llamado exactamente `personal`, cuya URL NO
// puede contener 'Mordor-Staffing'; nunca se agregan archivos untracked (así un
// secreto nuevo jamás entra); se aborta si algún secreto quedó versionado.
const REMOTE = 'personal';
const FORBIDDEN_URL_RE = /mordor-staffing/i;
// Hay DOS clases de secreto y a propósito NO se matchean igual:
//
// - SECRET_BASENAMES: secreto POR NOMBRE. Un `.env` es peligroso viva donde
//   viva, así que matchea por basename en CUALQUIER nivel (`sub/app/.env`).
//   Esto es el fix de BUG-15 y no se toca.
// - SECRET_ROOT_FILES: secreto POR LUGAR. Es el estado de runtime que el server
//   escribe en PROJECT_DIR y solo existe ahí. Sus nombres son genéricos, así que
//   matchear por basename produce falsos positivos sobre archivos legítimos
//   anidados: el diccionario i18n `public/i18n/en/sessions.json` quedaba marcado
//   como fuga y devolvía 403, tumbando el commit ENTERO. Por eso matchean SOLO
//   como ruta exacta de raíz.
// - SECRET_DIRS: secreto POR DIRECTORIO, en cualquier nivel (`app/certs/key.pem`).
//
// NO ensanchar SECRET_ROOT_FILES a match por basename: es exactamente el bug.
const SECRET_BASENAMES = ['.env'];
const SECRET_ROOT_FILES = ['users.json', 'sessions.json', 'recents.json', 'titles.json'];
const SECRET_DIRS = ['certs'];
// Nombres que viven en la RAÍZ del proyecto: es lo que se verifica contra el
// filesystem y el .gitignore, y lo que la UI lista como "queda fuera".
const SECRET_ROOT_NAMES = [...SECRET_BASENAMES, ...SECRET_ROOT_FILES, ...SECRET_DIRS];

function isSecretPath(f) {
  const rel = String(f);
  const segs = rel.split('/');
  return SECRET_BASENAMES.includes(path.basename(rel))
    || SECRET_ROOT_FILES.includes(rel)
    || SECRET_DIRS.some((d) => rel === d || segs.includes(d));
}

let busy = false; // evita crear/restaurar en paralelo

// Distingue terminación ANORMAL (matado por timeout/señal, binario ausente)
// de un exit code real del comando: devuelve un Error para RECHAZAR la
// promesa en esos casos, en vez de disfrazarlos de {code:1} (indistinguible
// de un fallo normal, p.ej. exit 1 real de git). Invariante 10.
function abnormalExec(err, cmd, timeoutMs) {
  if (!err) return null;
  if (err.killed || err.signal) {
    return new Error(`"${cmd}" interrumpido (${err.signal || 'señal'}) — probable timeout de ${Math.round(timeoutMs / 1000)}s`);
  }
  if (typeof err.code !== 'number') {
    return new Error(`"${cmd}" no se pudo ejecutar (${err.code || err.message})`);
  }
  return null;
}

function git(args, opts = {}) {
  const timeout = opts.timeout || 30000;
  return new Promise((resolve, reject) => {
    const execOpts = opts.maxBuffer ? { timeout, maxBuffer: opts.maxBuffer } : { timeout };
    execFile('git', ['-C', PROJECT_DIR, ...args], execOpts, (err, out, stderr) => {
      const bad = abnormalExec(err, `git ${args[0] || ''}`, timeout);
      if (bad) return reject(bad);
      resolve({ code: err ? err.code : 0, out: (out || '').trim(), stderr: (stderr || '').trim() });
    });
  });
}
const lines = (s) => (s || '').split('\n').map((x) => x.trim()).filter(Boolean);

// Si /push falla después de stagear, preserva lo que el usuario ya tenía en
// el index y saca únicamente los paths agregados por este handler.
async function rollbackPushStaging(stagedBefore) {
  try {
    const current = await git(['diff', '--cached', '--name-only']);
    if (current.code !== 0) return { ok: false, error: current.stderr || current.out || 'git diff --cached falló' };
    const previous = new Set(stagedBefore);
    const added = lines(current.out).filter((f) => !previous.has(f));
    if (!added.length) return { ok: true };
    const reset = await git(['reset', '-q', '--', ...added]);
    if (reset.code !== 0) return { ok: false, error: reset.stderr || reset.out || 'git reset falló' };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e?.message || String(e) };
  }
}

async function failPushAfterStaging(res, error, stagedBefore) {
  const rollback = await rollbackPushStaging(stagedBefore);
  const suffix = rollback.ok ? '' : ` No se pudo revertir el index: ${rollback.error}`;
  return res.status(500).json({ error: `${error}${suffix}` });
}

async function personalUrl() {
  const r = await git(['remote', 'get-url', REMOTE]);
  return r.code === 0 ? r.out : null;
}

// Guardas de repo + secretos (sin remote): las necesita también el commit
// local, que no toca GitHub. `verb` solo ajusta el texto del error.
async function repoSecretGuards(verb = 'Push') {
  const inside = await git(['rev-parse', '--is-inside-work-tree']);
  if (inside.code !== 0 || inside.out !== 'true') return { ok: false, error: 'El proyecto no es un repositorio git.' };

  // Ningún secreto versionado.
  const tracked = lines((await git(['ls-files'])).out);
  const leaked = tracked.filter(isSecretPath);
  if (leaked.length) return { ok: false, error: `Hay secretos versionados: ${leaked.join(', ')}. ${verb} BLOQUEADO.` };

  // Cada secreto que existe en disco DEBE seguir ignorado (atrapa regresión de .gitignore).
  for (const p of SECRET_ROOT_NAMES) {
    if (!fs.existsSync(path.join(PROJECT_DIR, p))) continue;
    const ig = await git(['check-ignore', '-q', p]);
    if (ig.code !== 0) return { ok: false, error: `"${p}" existe pero NO está en .gitignore. ${verb} BLOQUEADO.` };
  }
  return { ok: true };
}

// Valida TODAS las guardas de seguridad antes de cualquier push (repo +
// secretos + remote personal válido).
async function securityGuards() {
  const url = await personalUrl();
  if (!url) return { ok: false, needsSetup: true, error: `No existe el remote "${REMOTE}". Configuralo vos (ver comandos).` };
  if (FORBIDDEN_URL_RE.test(url)) return { ok: false, error: `El remote "${REMOTE}" apunta a Mordor-Staffing (${url}). Push BLOQUEADO.` };

  const base = await repoSecretGuards('Push');
  if (!base.ok) return base;
  return { ok: true, url };
}

// Selección de untracked (compartida por push y commit): 3 capas — (1) solo lo
// que git YA lista como untracked no-ignorado; (2) re-validación anti-secretos;
// (3) nada viaja sin selección humana explícita (la lista viene del diálogo).
function selectUntracked(requested, untrackedNow) {
  const req = Array.isArray(requested) ? requested.map(String) : [];
  const includable = req.filter((f) => untrackedNow.includes(f));
  const blockedSecrets = includable.filter(isSecretPath);
  return { includable, blockedSecrets };
}

const MAX_UNTRACKED_SELECTION = 200;
function tooManyUntracked(requested) {
  return Array.isArray(requested) && requested.length > MAX_UNTRACKED_SELECTION;
}

// Sanea el mensaje de commit: sin caracteres de control (salvo saltos de
// línea), tope de tamaño; vacío => null.
function sanitizeCommitMessage(raw) {
  const m = String(raw ?? '')
    .replace(/\r/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 2000);
  return m || null;
}

// ===== Changelog en inglés (README.md) + descripción del repo en GitHub =====
const README_PATH = path.join(PROJECT_DIR, 'README.md');
const CHANGELOG_START = '<!-- cwc:changelog:start -->';
const CHANGELOG_END = '<!-- cwc:changelog:end -->';
const MAX_CHANGELOG_ENTRIES = 60; // no-silent-cap: si se recorta, se anota en el propio README

// Resume TODA la consola + sus módulos, en inglés (la reafirmamos en cada
// push por si alguien la borró/editó a mano desde GitHub).
const GITHUB_DESCRIPTION = 'Personal web console for driving Claude Code from any browser (incl. phone) over ZeroTier: tmux-backed terminals, native Agent SDK chat, ticket triage, automated bugfix-to-PR workflow, backups, and admin/health dashboards.';

function ghCmd(args, opts = {}) {
  const timeout = opts.timeout || 20000;
  return new Promise((resolve, reject) => {
    execFile('gh', args, { timeout }, (err, out, stderr) => {
      // ENOENT (falta gh) / timeout: RECHAZA — quien lo llame decide si es
      // best-effort (updateGithubDescription lo atrapa) o error real.
      const bad = abnormalExec(err, `gh ${args[0] || ''}`, timeout);
      if (bad) return reject(bad);
      resolve({ code: err ? err.code : 0, out: (out || '').trim(), stderr: (stderr || '').trim() });
    });
  });
}

// Deriva `owner/repo` de un remote de GitHub. Acepta las tres formas que usamos:
//   https://github.com/owner/repo(.git)
//   git@github.com:owner/repo(.git)
//   git@github-ntux:owner/repo(.git)   ← alias de ~/.ssh/config
// El alias existe porque el Host `github.com` de ~/.ssh/config usa la clave de
// TRABAJO (la que necesita Tolkien) y este repo empuja con la clave PERSONAL de
// nikotux; sin aceptar el alias, updateGithubDescription() fallaba en silencio
// (2026-08-03). Sólo se admiten `github.com` y alias con prefijo `github-`:
// cualquier otro host devuelve null, para no mandarle a `gh repo edit` el slug
// de un remote que no es de GitHub.
function ownerRepoFromUrl(url) {
  const m = String(url || '').match(/(?:^|@|\/\/)(github\.com|github-[\w.-]+)[:/]([^/]+)\/(.+?)(?:\.git)?$/);
  return m ? `${m[2]}/${m[3]}` : null;
}

// "M\tpath", "A\tpath", "D\tpath", "R100\told\tnew" (salida de --name-status).
function describeFileStatus(line) {
  const [code, ...rest] = line.split('\t');
  const letter = (code || '')[0];
  const label = { A: 'Added', M: 'Modified', D: 'Deleted', R: 'Renamed', C: 'Copied' }[letter] || 'Changed';
  if ((letter === 'R' || letter === 'C') && rest.length > 1) return `${label} \`${rest[0]}\` → \`${rest[1]}\``;
  return `${label} \`${rest[0] || ''}\``;
}

function changelogTimestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// Construye UNA entrada de changelog ("### fecha — branch" + bullets). Si no
// hay nada que contar (nada nuevo desde la última versión pusheada),
// devuelve null y el README no se toca.
function buildChangelogEntry({ branch, priorSubjects, fileStatuses, initial }) {
  const bullets = [];
  if (initial) bullets.push('Initial published version.');
  bullets.push(...priorSubjects, ...fileStatuses);
  if (!bullets.length) return null;
  return [`### ${changelogTimestamp()} — ${branch}`, ...bullets.map((b) => `- ${b}`)].join('\n');
}

// Inserta `entryText` como la entrada MÁS NUEVA dentro de los marcadores
// cwc:changelog en README.md. No falla el push si el README no existe o no
// tiene los marcadores (proyecto sin ese archivo) — simplemente no actualiza.
function updateReadmeChangelog(entryText) {
  if (!entryText || !fs.existsSync(README_PATH)) return false;
  const src = fs.readFileSync(README_PATH, 'utf8');
  const si = src.indexOf(CHANGELOG_START);
  const ei = src.indexOf(CHANGELOG_END);
  if (si === -1 || ei === -1 || ei < si) return false;

  const before = src.slice(0, si + CHANGELOG_START.length);
  const after = src.slice(ei);
  const existing = src.slice(si + CHANGELOG_START.length, ei).trim();
  const entries = existing ? existing.split(/\n(?=### )/).map((e) => e.trim()).filter(Boolean) : [];
  // Round-trip: separar y re-unir el contenido EXISTENTE debe reproducirlo
  // (tolerando el trim). Si no (entrada editada a mano sin '### ', formato
  // viejo), NO tocamos el README — mejor omitir la entrada nueva que
  // escribir una fusión/pérdida de texto sobre el archivo real.
  if (existing && entries.join('\n\n') !== existing) {
    console.error('[backup] changelog README: split/join no reproduce el contenido existente — actualización omitida.');
    return false;
  }
  entries.unshift(entryText.trim());

  let trimmedNote = '';
  let kept = entries;
  if (entries.length > MAX_CHANGELOG_ENTRIES) {
    kept = entries.slice(0, MAX_CHANGELOG_ENTRIES);
    trimmedNote = '\n\n_(older entries trimmed — see `git log` for the full history)_';
  }
  writeFileAtomic(README_PATH, `${before}\n\n${kept.join('\n\n')}${trimmedNote}\n\n${after}`, { mode: 0o644 });
  return true;
}

// Best-effort: deja la descripción del repo en GitHub sincronizada. Nunca
// bloquea el push (que ya ocurrió cuando se llama esto).
async function updateGithubDescription(remoteUrl) {
  const slug = ownerRepoFromUrl(remoteUrl);
  if (!slug) return { ok: false, skipped: 'no se pudo derivar owner/repo del remote' };
  let r;
  try {
    r = await ghCmd(['repo', 'edit', slug, '--description', GITHUB_DESCRIPTION]);
  } catch (e) {
    // ghCmd rechaza si falta gh o hubo timeout: acá sigue siendo best-effort.
    return { ok: false, skipped: String(e?.message || e) };
  }
  if (r.code !== 0) return { ok: false, skipped: r.stderr || r.out || '"gh" no disponible o sin auth' };
  return { ok: true };
}

function requireAdmin(req, res, next) {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Requiere administrador.' });
  next();
}

function ensureDir() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
  // mkdirSync solo aplica `mode` al CREAR: si el directorio ya existía con
  // permisos laxos (instalación anterior), hay que forzarlos igual — los
  // backups contienen secretos (.env, certs).
  try { fs.chmodSync(BACKUP_DIR, 0o700); } catch { /* best-effort */ }
}

function listBackupSet(nameRe) {
  ensureDir();
  return fs.readdirSync(BACKUP_DIR)
    .filter((f) => nameRe.test(f))
    .map((f) => {
      const st = fs.statSync(path.join(BACKUP_DIR, f));
      return { id: f, date: st.mtimeMs, size: st.size };
    })
    .sort((a, b) => b.date - a.date);
}

function listBackups() {
  return listBackupSet(NAME_RE);
}

function listPadBackups() {
  return listBackupSet(PAD_NAME_RE);
}

// Retención por mtime real, no por el timestamp del nombre: un archivo
// renombrado o repuesto a mano conserva el lugar que le corresponde. La
// función nunca propaga un error de poda sobre un backup que ya fue creado;
// registra tanto los borrados efectivos como cualquier fallo.
function pruneBackupSet(label, nameRe, { sidecars = [] } = {}) {
  const removedBackups = [];
  const removedFiles = [];
  const errors = [];
  let freedBytes = 0;
  let expired = [];

  try {
    expired = listBackupSet(nameRe).slice(KEEP_PER_SET);
  } catch (e) {
    errors.push(`no se pudo enumerar el conjunto: ${e?.message || e}`);
  }

  for (const backup of expired) {
    const backupPath = path.join(BACKUP_DIR, backup.id);
    try {
      fs.unlinkSync(backupPath);
      removedBackups.push(backup.id);
      removedFiles.push(backup.id);
      freedBytes += backup.size;
    } catch (e) {
      errors.push(`${backup.id}: ${e?.message || e}`);
      continue;
    }

    for (const suffix of sidecars) {
      const sidecarName = `${backup.id}${suffix}`;
      const sidecarPath = path.join(BACKUP_DIR, sidecarName);
      try {
        const st = fs.statSync(sidecarPath);
        fs.unlinkSync(sidecarPath);
        removedFiles.push(sidecarName);
        freedBytes += st.size;
      } catch (e) {
        if (e?.code !== 'ENOENT') errors.push(`${sidecarName}: ${e?.message || e}`);
      }
    }
  }

  const names = removedFiles.length ? removedFiles.join(', ') : '(ninguno)';
  console.info(`[backup] poda ${label}: ${removedBackups.length} backup(s), ${removedFiles.length} archivo(s), ${freedBytes} bytes liberados; archivos: ${names}`);
  if (errors.length) console.error(`[backup] poda ${label}: errores: ${errors.join(' | ')}`);
  return { removed: removedBackups.length, files: removedFiles, freedBytes, errors };
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

function tar(args) {
  const timeout = 120000;
  return new Promise((resolve, reject) => {
    execFile('tar', args, { timeout }, (err, out, stderr) => {
      const bad = abnormalExec(err, `tar ${args[0] || ''}`, timeout);
      if (bad) return reject(bad);
      resolve({ code: err ? err.code : 0, out: (out || '').trim(), stderr: (stderr || '').trim() });
    });
  });
}

// Fuente única para el tar del proyecto: la usan tanto /create como el
// resguardo automático previo a /restore.
async function createProjectBackup(suffix = '') {
  ensureDir();
  const id = `cwc-backup-${stamp()}${suffix ? `-${suffix}` : ''}.tar.gz`;
  const out = path.join(BACKUP_DIR, id);
  try {
    const t = await tar(['-czf', out, '--exclude=./node_modules', '-C', PROJECT_DIR, '.']);
    if (t.code !== 0) throw new Error(t.stderr || 'tar error');
    const st = fs.statSync(out);
    return { id, date: st.mtimeMs, size: st.size };
  } catch (e) {
    try { fs.rmSync(out, { force: true }); } catch { /* noop */ }
    throw e;
  }
}

// Backup del Pad LOCAL self-hosted (2026-07-12, ROAD-257 Fase B): hasta ahora
// ~/.pad/pad.db no tenía NINGUNA copia de seguridad (la nube quedó solo como
// respaldo pasivo de la ventana de migración, no un espejo permanente). Se
// engancha como paso ADICIONAL best-effort del backup de siempre — mismo
// gesto (un click), mismo directorio (~/.cwc-backups), pero un archivo aparte
// (`pad-backup-*.db`, no se mete dentro del tar.gz del código). Si el Pad
// local está caído o el binario no está, NO rompe el backup del proyecto:
// solo se informa en la respuesta.
const PAD_BIN = path.join(os.homedir(), '.local', 'bin', 'pad');
const PAD_URL = PAD_DEFAULT_URL;
function padDbBackup() {
  const out = path.join(BACKUP_DIR, `pad-backup-${stamp()}.db`);
  const timeout = 30000;
  return new Promise((resolve) => {
    execFile(PAD_BIN, ['--url', PAD_URL, 'db', 'backup', '--cron', '-o', out], { timeout }, (err, _stdout, stderr) => {
      if (err) {
        // Igual que con un tar fallido: el artefacto incompleto no cuenta como
        // respaldo, pero no se toca ninguna copia anterior.
        for (const suffix of ['', '-shm', '-wal']) {
          try { fs.rmSync(`${out}${suffix}`, { force: true }); } catch { /* noop */ }
        }
        return resolve({ ok: false, error: (stderr || err.message || 'pad db backup falló').trim().slice(0, 300) });
      }
      resolve({ ok: true, file: path.basename(out) });
    });
  });
}

// Reinicio tras restaurar: bajo systemd salimos con error (Restart=on-failure
// nos relevanta); lanzado a mano, un bash desacoplado espera y relanza npm.
function scheduleRestart() {
  setTimeout(() => {
    if (process.env.INVOCATION_ID) {
      process.exit(1); // systemd nos reinicia
    }
    const cmd = `sleep 1.5 && cd '${PROJECT_DIR}' && setsid npm start >/dev/null 2>&1 < /dev/null &`;
    try {
      spawn('bash', ['-c', cmd], { detached: true, stdio: 'ignore' }).unref();
      setTimeout(() => process.exit(0), 300);
    } catch (e) {
      // Si el relanzador no pudo lanzarse (ENOENT/EMFILE), morir acá dejaría
      // el server caído SIN reemplazo: mejor quedarse vivo con el código viejo
      // en RAM y avisar — el usuario reinicia a mano.
      console.error('[backup] scheduleRestart: no se pudo lanzar el relanzador, el server sigue vivo:', e?.message || e);
    }
  }, 400);
}

export default {
  name: 'backup',

  registerHttp(router) {
    const r = express.Router();
    r.use(requireAdmin);

    r.get('/list', (req, res) => {
      try {
        res.json({
          backups: listBackups(),
          padBackups: listPadBackups(),
          keepPerSet: KEEP_PER_SET,
        });
      }
      catch { res.status(500).json({ error: 'No se pudo listar los backups.' }); }
    });

    r.post('/create', async (req, res) => {
      if (busy) return res.status(409).json({ error: 'Ya hay una operación en curso.' });
      busy = true;
      try {
        const backup = await createProjectBackup();
        const pad = await padDbBackup(); // best-effort, ver ROAD-257 Fase B
        const pruning = {
          project: pruneBackupSet('proyecto', NAME_RE),
          pad: pad.ok
            ? pruneBackupSet('Pad', PAD_NAME_RE, { sidecars: ['-shm', '-wal'] })
            : null,
        };
        res.json({ ok: true, backup, pad, pruning });
      } catch (e) {
        res.status(500).json({ error: `Falló el backup: ${e?.message || e}` });
      } finally {
        busy = false;
      }
    });

    r.post('/restore', async (req, res) => {
      const { id } = req.body || {};
      if (!NAME_RE.test(id || '')) return res.status(400).json({ error: 'Backup inválido.' });
      const file = path.join(BACKUP_DIR, id);
      if (!fs.existsSync(file)) return res.status(404).json({ error: 'Ese backup no existe.' });
      if (busy) return res.status(409).json({ error: 'Ya hay una operación en curso.' });
      busy = true;
      let preRestoreBackup = null;
      try {
        const validation = await tar(['-tzf', file]);
        if (validation.code !== 0) {
          return res.status(400).json({ error: `El backup está corrupto o no es un tar.gz válido: ${validation.stderr || 'tar error'}` });
        }
        const archiveEntries = new Set(lines(validation.out).map((entry) => entry.replace(/^\.\//, '').replace(/\/$/, '')));
        const replacedSensitive = ['.env', 'users.json', 'sessions.json'].filter((name) => archiveEntries.has(name));
        try {
          preRestoreBackup = await createProjectBackup('pre-restore');
        } catch (e) {
          return res.status(500).json({ error: `No se pudo crear el backup previo; restauración abortada: ${e?.message || e}` });
        }
        const t = await tar(['-xzf', file, '-C', PROJECT_DIR]);
        if (t.code !== 0) {
          return res.status(500).json({ error: `Falló la restauración: ${t.stderr || 'tar error'}. Backup previo: ${preRestoreBackup.id}` });
        }
        pruneBackupSet('proyecto', NAME_RE);
        res.json({ ok: true, restarting: true, preRestoreBackup: preRestoreBackup.id, replacedSensitive });
        scheduleRestart(); // el server se reinicia para cargar lo restaurado
      } catch (e) {
        const prior = preRestoreBackup ? ` Backup previo: ${preRestoreBackup.id}` : '';
        res.status(500).json({ error: `Falló la restauración: ${e?.message || e}.${prior}` });
      } finally {
        busy = false;
      }
    });

    r.post('/delete', (req, res) => {
      const { id } = req.body || {};
      if (!NAME_RE.test(id || '')) return res.status(400).json({ error: 'Backup inválido.' });
      if (busy) return res.status(409).json({ error: 'Ya hay una operación en curso.' });
      try {
        fs.rmSync(path.join(BACKUP_DIR, id), { force: true });
        res.json({ ok: true });
      } catch {
        res.status(500).json({ error: 'No se pudo eliminar.' });
      }
    });

    // ===== Push del código a GitHub personal =====
    // Estado para la UI: remote, qué queda fuera, pendientes, comandos de setup.
    r.get('/git-info', async (req, res) => {
      try {
        const inside = await git(['rev-parse', '--is-inside-work-tree']);
        if (inside.code !== 0 || inside.out !== 'true') return res.json({ isRepo: false });
        const url = await personalUrl();
        const branch = (await git(['rev-parse', '--abbrev-ref', 'HEAD'])).out || 'HEAD';
        const excluded = SECRET_ROOT_NAMES.filter((p) => fs.existsSync(path.join(PROJECT_DIR, p)));
        const untracked = lines((await git(['ls-files', '--others', '--exclude-standard'])).out);
        // Contra HEAD (no solo el working tree): incluye también lo ya
        // stageado — es lo que un commit va a llevarse. Formato name-status
        // ("M\tpath") para que el diálogo de Commit muestre QUÉ cambia.
        const dirty = lines((await git(['diff', 'HEAD', '--name-status'])).out);
        // Stash cwc pendiente (pull anterior con pop conflictuado): estado git
        // PERSISTIDO, detectable tras recargar la página o reiniciar el server.
        const pendingStash = lines((await git(['stash', 'list'])).out)
          .filter((l) => l.includes('cwc: auto antes de pull'));
        res.json({
          isRepo: true,
          branch,
          pendingStash,
          remote: url ? { name: REMOTE, url, forbidden: FORBIDDEN_URL_RE.test(url) } : null,
          excluded,
          untracked,
          dirty,
          dirtyCount: dirty.length,
          lastCommit: (await git(['log', '-1', '--format=%h %s'])).out || null,
          setupCommands: [
            'cd ~/claude-web-console',
            'git remote add personal git@github.com:<TU-USUARIO>/<TU-REPO>.git',
          ],
        });
      } catch (e) {
        res.status(500).json({ error: 'No se pudo leer el estado de git: ' + (e?.message || e) });
      }
    });

    r.post('/push', async (req, res) => {
      if (busy) return res.status(409).json({ error: 'Ya hay una operación en curso.' });
      if (tooManyUntracked(req.body?.includeUntracked)) {
        return res.status(400).json({ error: `includeUntracked admite como máximo ${MAX_UNTRACKED_SELECTION} elementos.` });
      }
      const requester = systemScopeFor(req).user;
      try { requesterSdkEnv(requester); }
      catch (e) { return res.status(e?.conflict ? 409 : 500).json({ error: `No se pudo lanzar la generación: ${e?.message || e}` }); }
      busy = true;
      let stagedBefore = null;
      try {
        const g = await securityGuards();
        if (!g.ok) return res.status(g.needsSetup ? 428 : 403).json({ error: g.error, needsSetup: !!g.needsSetup });

        const branch = (await git(['rev-parse', '--abbrev-ref', 'HEAD'])).out || 'main';
        // Los untracked NO se suben (evita filtrar un secreto nuevo sin ignorar).
        const untrackedNow = lines((await git(['ls-files', '--others', '--exclude-standard'])).out);

        // Untracked SELECCIONADOS explícitamente desde el diálogo de push
        // (checkbox por archivo). Guarda anti-secretos de 3 capas en
        // selectUntracked() — compartida con el commit sin push.
        const { includable, blockedSecrets } = selectUntracked(req.body?.includeUntracked, untrackedNow);
        if (blockedSecrets.length) {
          return res.status(403).json({ error: `Secreto(s) en la selección: ${blockedSecrets.join(', ')}. Push BLOQUEADO.` });
        }
        const stagedBeforeResult = await git(['diff', '--cached', '--name-only']);
        if (stagedBeforeResult.code !== 0) {
          return res.status(500).json({ error: `No se pudo leer el index antes del push: ${stagedBeforeResult.stderr || stagedBeforeResult.out}` });
        }
        stagedBefore = lines(stagedBeforeResult.out);
        for (const f of includable) {
          const a = await git(['add', '--', f]);
          if (a.code !== 0) return await failPushAfterStaging(res, `No se pudo agregar "${f}": ${a.stderr || a.out}`, stagedBefore);
        }
        const untrackedSkipped = untrackedNow.filter((f) => !includable.includes(f));

        // "última versión" = lo que el remote YA tiene, ANTES de este push
        // (si el branch remoto todavía no existe, es el primer push).
        const beforeRefRes = await git(['rev-parse', `${REMOTE}/${branch}`]);
        const beforeRef = beforeRefRes.code === 0 ? beforeRefRes.out : null;

        // Commit: los trackeados modificados/borrados (add -u) + los untracked
        // recién seleccionados (ya stageados arriba).
        // Un fallo real (index.lock, permisos o disco lleno) antes se ocultaba
        // como "no hay nada que commitear", dejando un git roto en silencio.
        const addU = await git(['add', '-u']);
        if (addU.code !== 0) return await failPushAfterStaging(res, `No se pudieron agregar los cambios trackeados (git add -u): ${addU.stderr || addU.out}`, stagedBefore);
        let staged = lines((await git(['diff', '--cached', '--name-only'])).out);

        // Changelog EN INGLÉS en README.md: commits locales hechos pero aún
        // no pusheados + los archivos recién stageados en este push. Si no
        // hay nada nuevo que contar, el README no se toca (sin entradas vacías).
        const priorCommits = beforeRef
          ? parseNewsGitLog((await git(['log', '--reverse', '--format=%H%x09%s%x09%b', `${beforeRef}..HEAD`])).out)
          : [];
        const priorSubjects = priorCommits.map((commit) => commit.subject);
        const fileStatuses = staged.length
          ? lines((await git(['diff', '--cached', '--name-status'])).out)
              // Excluir el README raíz (lo toca el propio changelog) mirando los
              // campos de path exactos: cubre también renombrados DESDE/HACIA él
              // y no filtra de más (p.ej. docs/README.md sí se lista).
              .filter((l) => !l.split('\t').slice(1).includes('README.md'))
              .map(describeFileStatus)
          : [];
        const entry = buildChangelogEntry({ branch, priorSubjects, fileStatuses, initial: !beforeRef });
        let changelogUpdated = false;
        if (entry) {
          try {
            changelogUpdated = updateReadmeChangelog(entry);
          } catch (e) {
            console.error('[backup] changelog README: actualización best-effort omitida:', e?.message || e);
          }
        }
        if (changelogUpdated) {
          const addReadme = await git(['add', 'README.md']);
          if (addReadme.code !== 0) return await failPushAfterStaging(res, `No se pudo agregar README.md (changelog): ${addReadme.stderr || addReadme.out}`, stagedBefore);
          staged = lines((await git(['diff', '--cached', '--name-only'])).out);
        }

        let committed = null;
        let committedFull = null;
        let committedSubject = null;
        if (staged.length) {
          committedSubject = `cwc backup ${stamp()}`;
          const c = await git(['commit', '-m', committedSubject]);
          if (c.code !== 0) return await failPushAfterStaging(res, `No se pudo commitear: ${c.stderr || c.out}`, stagedBefore);
          committed = (await git(['rev-parse', '--short', 'HEAD'])).out;
          committedFull = (await git(['rev-parse', 'HEAD'])).out;
        }

        // Push EXCLUSIVAMENTE al remote personal, rama actual. Nunca --all/--force.
        const p = await git(['push', REMOTE, `HEAD:${branch}`], { timeout: 120000 });
        if (p.code !== 0) return await failPushAfterStaging(res, `Falló el push: ${p.stderr || p.out || 'error de git'}`, stagedBefore);

        // Novedades se genera fire-and-forget DESPUÉS del push exitoso. Un
        // fallo al escribir/spawnear este job jamás convierte el push en error.
        try {
          const commits = [
            ...priorCommits,
            ...(committedFull ? [{ sha: committedFull, subject: committedSubject, body: '' }] : []),
          ];
          // El redactor necesita el mapa REAL de archivos del rango pusheado.
          // `staged` son solo los del commit de backup y suele quedar en
          // ["README.md"] cuando el trabajo ya venía commiteado, dejando al
          // redactor sin dónde mirar (por eso publicaba de menos).
          let newsFiles = staged;
          if (beforeRef) {
            const diffRange = await git(['diff', '--name-only', `${beforeRef}..HEAD`]);
            if (diffRange.code === 0) {
              const ranged = lines(diffRange.out);
              if (ranged.length) newsFiles = ranged;
            }
          }
          if (commits.length) {
            const newsJobId = crypto.randomBytes(12).toString('hex');
            writeNewsJob(newsJobId, {
              status: 'running',
              startedAt: Date.now(),
              commits,
              files: newsFiles,
              count: null,
              error: null,
            });
            spawnNewsRunner(newsJobId, { requester });
          }
        } catch (newsError) {
          console.error('[backup] no se pudo lanzar Novedades (el push sí salió):', newsError?.message || newsError);
        }

        // Descripción del repo en GitHub: best-effort, NO rompe el push si falla.
        const description = await updateGithubDescription(g.url);

        res.json({
          ok: true, branch, remoteUrl: g.url, committed, staged,
          includedUntracked: includable,
          untrackedSkipped,
          changelogUpdated,
          description,
          output: (p.stderr || p.out || '').slice(0, 600),
        });
      } catch (e) {
        // Rechazo de git()/ghCmd() (timeout/señal/binario ausente): el motivo
        // real llega al usuario en vez de un genérico indistinguible.
        if (stagedBefore) return await failPushAfterStaging(res, `Falló el push: ${e?.message || e}`, stagedBefore);
        res.status(500).json({ error: `Falló el push: ${e?.message || e}` });
      } finally {
        busy = false;
      }
    });

    // ===== Commit SIN push (ver bloque de decisiones en la cabecera) =====
    // Generación IA del mensaje: el POST captura el estado del árbol (diff +
    // archivos) EN NODE, escribe el job y spawnea el runner desacoplado
    // (regla de oro — sobrevive a un reinicio); el GET solo lee disco.
    r.post('/commit-message', async (req, res) => {
      if (busy) return res.status(409).json({ error: 'Ya hay una operación en curso.' });
      if (tooManyUntracked(req.body?.includeUntracked)) {
        return res.status(400).json({ error: `includeUntracked admite como máximo ${MAX_UNTRACKED_SELECTION} elementos.` });
      }
      try {
        const requester = systemScopeFor(req).user;
        requesterSdkEnv(requester);
        const g = await repoSecretGuards('Commit');
        if (!g.ok) return res.status(403).json({ error: g.error });

        const files = lines((await git(['diff', 'HEAD', '--name-status'])).out);
        const untrackedNow = lines((await git(['ls-files', '--others', '--exclude-standard'])).out);
        const { includable } = selectUntracked(req.body?.includeUntracked, untrackedNow);
        if (!files.length && !includable.length) {
          return res.status(409).json({ error: 'No hay cambios para describir.' });
        }

        // La identidad usa el diff COMPLETO; solo el texto que viaja al prompt
        // se recorta a 30k chars.
        const diffResult = await git(['diff', 'HEAD'], { maxBuffer: 64 * 1024 * 1024 });
        if (diffResult.code !== 0) throw new Error(diffResult.stderr || diffResult.out || 'git diff HEAD falló');
        const fullDiff = diffResult.out;
        const diffSha1 = crypto.createHash('sha1').update(fullDiff).digest('hex');
        const diff = fullDiff.slice(0, 30000);

        // Identidad determinística por estado del árbol: doble click o retry
        // apuntan al MISMO job (sin runner duplicado); si ya terminó, se reusa.
        const id = commitMsgJobId(`${files.join('|')}::${includable.join('|')}::${diffSha1}`);
        const existing = readCommitMsgJob(id);
        if (existing && (isFreshRunning(existing) || existing.status === 'done')) {
          return res.json({ ok: true, id, reused: true });
        }
        writeCommitMsgJob(id, {
          status: 'running', startedAt: Date.now(),
          files, untracked: includable, diff,
        });
        spawnCommitMsgRunner(id, { requester });
        res.json({ ok: true, id });
      } catch (e) {
        res.status(e?.conflict ? 409 : 500).json({ error: `No se pudo lanzar la generación: ${e?.message || e}` });
      }
    });

    r.get('/commit-message/:id', (req, res) => {
      try {
        const id = String(req.params.id || '');
        if (!/^[a-f0-9]{24}$/.test(id)) return res.status(400).json({ error: 'Id inválido.' });
        const job = readCommitMsgJob(id);
        if (!job) return res.status(404).json({ error: 'Ese job no existe (¿se limpió?).' });
        res.json(jobResult(job));
      } catch (e) {
        res.status(500).json({ error: `No se pudo leer el job: ${e?.message || e}` });
      }
    });

    r.post('/commit', async (req, res) => {
      if (busy) return res.status(409).json({ error: 'Ya hay una operación en curso.' });
      if (tooManyUntracked(req.body?.includeUntracked)) {
        return res.status(400).json({ error: `includeUntracked admite como máximo ${MAX_UNTRACKED_SELECTION} elementos.` });
      }
      busy = true;
      try {
        const g = await repoSecretGuards('Commit');
        if (!g.ok) return res.status(403).json({ error: g.error });

        const message = sanitizeCommitMessage(req.body?.message);
        if (!message) return res.status(400).json({ error: 'Falta el mensaje del commit.' });

        // Untracked seleccionados: mismas 3 capas anti-secretos que el push.
        const untrackedNow = lines((await git(['ls-files', '--others', '--exclude-standard'])).out);
        const { includable, blockedSecrets } = selectUntracked(req.body?.includeUntracked, untrackedNow);
        if (blockedSecrets.length) {
          return res.status(403).json({ error: `Secreto(s) en la selección: ${blockedSecrets.join(', ')}. Commit BLOQUEADO.` });
        }
        for (const f of includable) {
          const a = await git(['add', '--', f]);
          if (a.code !== 0) return res.status(500).json({ error: `No se pudo agregar "${f}": ${a.stderr || a.out}` });
        }

        // Trackeados modificados/borrados + untracked recién stageados.
        const addUCommit = await git(['add', '-u']);
        if (addUCommit.code !== 0) return res.status(500).json({ error: `No se pudieron agregar los cambios trackeados (git add -u): ${addUCommit.stderr || addUCommit.out}` });
        const staged = lines((await git(['diff', '--cached', '--name-only'])).out);
        if (!staged.length) return res.status(409).json({ error: 'No hay cambios para commitear.' });

        const c = await git(['commit', '-m', message]);
        if (c.code !== 0) return res.status(500).json({ error: `No se pudo commitear: ${c.stderr || c.out}` });
        const committed = (await git(['rev-parse', '--short', 'HEAD'])).out;
        res.json({ ok: true, committed, staged, includedUntracked: includable });
      } catch (e) {
        res.status(500).json({ error: `Falló el commit: ${e?.message || e}` });
      } finally {
        busy = false;
      }
    });

    // Pull desde GitHub: restauración del código desde el remote personal.
    // Ver el bloque de decisiones en la cabecera del archivo.
    r.post('/pull', async (req, res) => {
      if (busy) return res.status(409).json({ error: 'Ya hay una operación en curso.' });
      busy = true;
      const log = [];
      try {
        const g = await securityGuards();
        if (!g.ok) return res.status(g.needsSetup ? 428 : 403).json({ error: g.error, needsSetup: !!g.needsSetup });

        const branch = (await git(['rev-parse', '--abbrev-ref', 'HEAD'])).out || 'main';
        const f = await git(['fetch', REMOTE], { timeout: 120000 });
        if (f.code !== 0) return res.status(500).json({ error: `Falló el fetch: ${f.stderr || 'error de red o de git'}` });

        const local = (await git(['rev-parse', 'HEAD'])).out;
        const remoteRef = await git(['rev-parse', `${REMOTE}/${branch}`]);
        if (remoteRef.code !== 0) {
          return res.status(409).json({ error: `El remote no tiene la rama "${branch}" — nada desde donde restaurar.` });
        }
        // "Nada que traer" = el remote es ancestro de HEAD (mismo commit O el
        // local va adelante con commits sin pushear). Comparar solo HEAD ==
        // remote NO alcanza: con el local adelante, el merge --ff-only diría
        // "Already up to date" y reiniciaríamos el server para nada.
        const isAncestor = await git(['merge-base', '--is-ancestor', remoteRef.out, local]);
        if (isAncestor.code === 0) {
          const ahead = parseInt((await git(['rev-list', '--count', `${remoteRef.out}..${local}`])).out, 10) || 0;
          return res.json({ ok: true, upToDate: true, head: local.slice(0, 7), ahead });
        }

        // Cambios locales sin commitear: a salvo en el stash antes de mover HEAD.
        // Si status falla, NO asumir árbol limpio (saltearía el stash de resguardo).
        const status = await git(['status', '--porcelain']);
        if (status.code !== 0) {
          return res.status(500).json({ error: `No se pudo verificar el estado del árbol (git status): ${status.stderr || status.out || 'error de git'}`, log });
        }
        const dirty = status.out.length > 0;
        let stashed = false;
        if (dirty) {
          const s = await git(['stash', 'push', '-u', '-m', 'cwc: auto antes de pull desde GitHub']);
          log.push({ step: 'stash', code: s.code, out: (s.out || s.stderr).slice(0, 200) });
          stashed = s.code === 0 && !/No local changes/i.test(s.out + s.stderr);
        }

        // Solo fast-forward: si las historias divergieron NO se fuerza nada.
        const merge = await git(['merge', '--ff-only', `${REMOTE}/${branch}`], { timeout: 60000 });
        log.push({ step: 'merge', code: merge.code, out: (merge.out || merge.stderr).slice(0, 200) });

        let popConflict = false;
        if (stashed) {
          const pop = await git(['stash', 'pop']);
          log.push({ step: 'stash-pop', code: pop.code, out: (pop.out || pop.stderr).slice(0, 200) });
          popConflict = pop.code !== 0; // conflicto al reaplicar: queda en el stash
        }

        if (merge.code !== 0) {
          return res.status(409).json({
            error: 'El historial local divergió del de GitHub (hay commits locales que el remote no tiene). No se fuerza nada: resolvelo a mano (push primero, o rebase).',
            log,
          });
        }

        // Pop conflictuado: la rama YA avanzó pero los cambios locales quedaron
        // atrapados en el stash sin reaplicar. NUNCA responder 200 acá (un
        // cliente que solo mire ok/status lo trataría como éxito pleno): 409
        // documentando el estado, sin npm install ni restart.
        if (popConflict) {
          const headNow = (await git(['rev-parse', 'HEAD'])).out;
          return res.status(409).json({
            error: 'El pull avanzó la rama pero tus cambios locales NO se pudieron reaplicar (conflicto en el stash pop). Siguen a salvo en el stash: resolvelo a mano con `git stash pop` y arreglá los conflictos. El servicio NO se reinicia.',
            updated: true,
            from: local.slice(0, 7), to: headNow.slice(0, 7),
            stashed, popConflict: true, restarting: false, log,
          });
        }

        const to = (await git(['rev-parse', 'HEAD'])).out;
        const changed = lines((await git(['diff', '--name-only', `${local}..${to}`])).out);

        // Deps nuevas: npm install ANTES del restart (el server nuevo puede requerirlas).
        let npm = null;
        if (changed.includes('package.json') || changed.includes('package-lock.json')) {
          const NPM_TIMEOUT_MS = 300000;
          npm = await new Promise((resolve) => {
            execFile('npm', ['install'], { cwd: PROJECT_DIR, timeout: NPM_TIMEOUT_MS }, (err, _o, stderr) => {
              // Mismo criterio que git()/ghCmd()/tar() (invariante 10): una
              // terminación anormal (timeout/señal/binario ausente) se reporta como tal.
              const bad = abnormalExec(err, 'npm install', NPM_TIMEOUT_MS);
              if (bad) return resolve({ ok: false, error: bad.message.slice(0, 300) });
              resolve({ ok: !err, error: err ? String(stderr || err.message).slice(0, 300) : null });
            });
          });
          log.push({ step: 'npm-install', code: npm.ok ? 0 : 1, out: npm.error || 'ok' });
        }

        // Reinicio SOLO con árbol sano: con conflicto del pop o npm roto, un
        // restart puede dejar el server en crash-loop — mejor avisar.
        const restarting = !popConflict && (!npm || npm.ok);
        res.json({
          ok: true, updated: true,
          from: local.slice(0, 7), to: to.slice(0, 7),
          files: changed.length, stashed, popConflict,
          npmRan: !!npm, npmOk: npm ? npm.ok : null,
          restarting, log,
        });
        if (restarting) scheduleRestart(); // el server viejo sigue en RAM hasta reiniciar
      } catch (e) {
        res.status(500).json({ error: `Falló el pull: ${e?.message || e}`, log });
      } finally {
        busy = false;
      }
    });

    router.use('/backup', r);
  },
};
