// modules/projects/index.js — contexto (CLAUDE.md) y memorias editables de
// los proyectos con los que trabaja Claude Code desde acá: el proyecto
// trackeado (Tolkien) Y esta propia consola. Alimenta la pestaña "Proyectos"
// del menú Sistema.
//
// Los proyectos visibles se resuelven por request según el principal:
// host/admin ve los repos reales; cada inquilino ve su workspace y, si existe,
// su clon aislado de Tolkien.
//
// HTTP: GET abierto a cualquier autenticado según proyectos visibles; POST
// permitido a admin o self-edit del espacio propio del inquilino:
//   GET  /api/projects                                -> [{key, name, dir}]
//   GET  /api/projects/:key/context                   -> { content } (CLAUDE.md real)
//   POST /api/projects/:key/context {content}         -> guarda
//   GET  /api/projects/:key/memory                     -> { indexExists, index, files[] }
//   GET  /api/projects/:key/memory/index               -> { content } (MEMORY.md crudo)
//   POST /api/projects/:key/memory/index {content}      -> guarda el índice
//   GET  /api/projects/:key/memory/note/:file           -> { file, content }
//   POST /api/projects/:key/memory/note/:file {content} -> guarda la nota
//
// Nota (regla 4 de CLAUDE.md): esto SÍ toca archivos fuera del propio módulo
// (CLAUDE.md y las memorias de Tolkien Y de esta consola) — es el propósito
// explícito de esta pantalla, no un efecto colateral. Ver excepción
// documentada en CLAUDE.md.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../../core/config.js';
import { isAdmin, principalOf } from '../../core/auth.js';
import { userWorkspace, hostUser } from '../../core/user-space.js';
import { systemScopeFor } from '../../core/system-scope.js';
import { getContext, saveContext, DEFAULT_CONTEXTS, verifySync, syncToTolkien } from '../tickets/context-store.js';
import {
  readContext, writeContext, listMemory, readNote, writeNote, readIndex, writeIndex,
  listContextSections, readContextSection, writeContextSection, hashOf,
} from './memory.js';
import {
  analyzeDirFor, analyzeJobId, readAnalyzeJob, writeAnalyzeJob, spawnAnalyzeRunner, jobResult, isFreshRunning,
} from './analyze-shared.js';
import { mountPersonalization } from './personalization.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONSOLE_DIR = path.resolve(__dirname, '..', '..', '..'); // raíz de este mismo repo
const MAX_ANALYZE_SIZE = 100 * 1024;
const MAX_RUNNING_ANALYSES = 3;

const displayName = (n) => (n ? n[0].toUpperCase() + n.slice(1) : 'Tolkien');

// Resuelve el set de proyectos visible para un principal (role-aware).
// admin/host -> repos reales (Mi Consola + Tolkien). inquilino -> "Mi espacio"
// (su workspace) + su clon de Tolkien SOLO si existe (aislamiento: nunca el
// Tolkien del host). Cada entrada lleva `userId` (dueño, para scopear memorias)
// y `own` (true = espacio propio del inquilino -> self-edit permitido).
export function projectsFor(principal) {
  // PLAN-2117: el token maestro/admin ES el host; sin principal no es nadie.
  if (!principal) {
    const error = new Error('projectsFor: request sin principal');
    error.statusCode = 401;
    throw error;
  }
  const username = principal.username || null;
  const admin = !!principal?.admin;
  if (principal.type === 'token' || admin) {
    // host/admin (incl. principal por token): comportamiento actual intacto.
    const host = hostUser();
    return {
      tolkien: { name: displayName(config.projectName), dir: config.projectDir, userId: host, own: false },
      console: { name: 'Mi Consola', dir: CONSOLE_DIR, userId: host, own: false },
    };
  }
  if (!username) {
    const error = new Error('projectsFor: principal sin username');
    error.statusCode = 403;
    throw error;
  }
  const out = {
    'mi-espacio': { name: 'Mi espacio', dir: userWorkspace(username), userId: username, own: true },
  };
  const tolkienClone = path.join(userWorkspace(username), 'tolkien');
  try { if (fs.existsSync(tolkienClone)) out.tolkien = { name: displayName(config.projectName), dir: tolkienClone, userId: username, own: true }; }
  catch { /* sin clon: se omite (aislamiento) */ }
  return out;
}

function project(req, res) {
  let set;
  try {
    set = projectsFor(principalOf(req));
  } catch (e) {
    const status = e.statusCode || 500;
    res.status(status).json({ error: status === 401 || status === 403 ? 'No autorizado.' : 'No se pudo resolver el proyecto.' });
    return null;
  }
  const key = req.params.key;
  const p = Object.prototype.hasOwnProperty.call(set, key) ? set[key] : null;
  if (!p) { res.status(404).json({ error: `Proyecto desconocido: ${key}` }); return null; }
  return { key, ...p };
}

// Escritura permitida si es admin (repos compartidos console/tolkien del host)
// o si el proyecto es el espacio PROPIO del inquilino (self-edit; userId saneado).
function canWrite(req, p) {
  if (isAdmin(req)) return true;
  const pr = principalOf(req);
  return !!(p.own && pr && pr.username && pr.username === p.userId);
}

function statusFor(e, fallback = 500) {
  return e?.statusCode || (e?.badRequest ? 400 : (e?.conflict ? 409 : fallback));
}

function requireHash(req, res) {
  if (typeof req.body?.hash === 'string' && req.body.hash) return true;
  res.status(400).json({ error: 'Falta el hash del contenido abierto.' });
  return false;
}

// Cuenta solo jobs cuyo runner todavía puede seguir vivo; los stale no deben
// bloquear análisis nuevos del mismo dueño.
function countFreshAnalyzeJobs(owner) {
  let files;
  try { files = fs.readdirSync(analyzeDirFor(owner)); }
  catch (e) { if (e.code === 'ENOENT') return 0; throw e; }
  return files.reduce((total, file) => {
    if (!/^[0-9a-f]{24}\.json$/.test(file)) return total;
    const job = readAnalyzeJob(file.slice(0, -5), owner);
    return total + (isFreshRunning(job, owner) ? 1 : 0);
  }, 0);
}

// ===== Análisis con IA de un cambio de contexto (guardián del CLAUDE.md) =====
// Compara la sección ANTERIOR vs la NUEVA con una corrida corta del SDK
// (sonnet, 1 turno, CERO herramientas). DESACOPLADO (regla de oro 2026-07-04):
// la corrida NO vive en el handler Express — el POST persiste el job en
// <dataDir-del-dueño>/projects-analyze/<id>.json y spawnea
// bin/cwc-projects-analyze-runner.js detached; el front encuesta el GET (solo
// lee disco, 0 tokens). Un reinicio del server (deploy) a mitad del análisis
// ya no lo pierde: el runner sobrevive y el resultado queda persistido.
// Prompt/parseo/persistencia compartidos con el runner en ./analyze-shared.js.

export default {
  name: 'projects',

  registerHttp(router) {
    const r = express.Router();

    r.get('/', (req, res) => {
      try {
        const set = projectsFor(principalOf(req));
        res.json(Object.entries(set).map(([key, p]) => ({ key, name: p.name, dir: p.dir })));
      } catch (e) {
        const status = e.statusCode || 500;
        res.status(status).json({ error: status === 401 || status === 403 ? 'No autorizado.' : 'No se pudo listar los proyectos.' });
      }
    });

    mountPersonalization(r);

    // Contextos de Tickets & Features, archivado el 2026-10-28 (console:PLAN-3480).
    r.get('/work-context', (req, res) => {
      try {
        const scope = systemScopeFor(req);
        const kind = req.query.kind === 'pr' ? 'pr' : 'work';
        const context = getContext(kind, scope);
        res.json({ kind, context, isDefault: context === DEFAULT_CONTEXTS[kind] });
      } catch (e) {
        res.status(statusFor(e)).json({ error: e.message || 'No se pudo leer el contexto de trabajo.' });
      }
    });
    r.post('/work-context', (req, res) => {
      try {
        const scope = systemScopeFor(req);
        const kind = req.body?.kind === 'pr' ? 'pr' : 'work';
        const text = String(req.body?.context ?? '');
        if (!text.trim()) return res.status(400).json({ error: 'El contexto no puede quedar vacío.' });
        saveContext(kind, text, scope);
        res.json({
          ok: true,
          kind,
          context: getContext(kind, scope),
          sync: verifySync(scope),
        });
      } catch (e) {
        res.status(statusFor(e)).json({ error: e.message || 'No se pudo guardar el contexto de trabajo.' });
      }
    });

    // Verificador del ESPEJO a Tolkien: ¿el subset work+pr en el clon propio
    // del solicitante está al día con su master? El panel lo
    // muestra como badge (✅ al día / ⚠️ desactualizado / ❌ falta) y el check
    // rápido de Salud consume el MISMO estado. 0 tokens, solo lee disco.
    r.get('/work-context/sync', (req, res) => {
      try { res.json(verifySync(systemScopeFor(req))); }
      catch (e) { res.status(statusFor(e)).json({ error: e.message || 'No se pudo verificar el espejo de Tolkien.' }); }
    });
    // Re-sincronizar a mano (botón "Re-sincronizar" del panel): re-renderiza el
    // subset desde el master y lo escribe en CLAUDE.local.md.
    r.post('/work-context/sync', (req, res) => {
      try {
        const scope = systemScopeFor(req);
        const r2 = syncToTolkien(scope);
        if (!r2.ok) return res.status(502).json({ error: `No se pudo sincronizar con Tolkien: ${r2.reason}` });
        res.json({ ok: true, sync: verifySync(scope) });
      } catch (e) {
        res.status(statusFor(e)).json({ error: e.message || 'No se pudo sincronizar con Tolkien.' });
      }
    });

    // ===== Contexto (CLAUDE.md) =====
    r.get('/:key/context', (req, res) => {
      const p = project(req, res); if (!p) return;
      try { const content = readContext(p.dir); res.json({ content, hash: hashOf(content) }); }
      catch { res.status(500).json({ error: 'No se pudo leer el contexto.' }); }
    });

    // El hash del GET es obligatorio: el archivo también cambia desde Claude
    // Code y nunca se debe guardar una copia vieja a ciegas.
    r.post('/:key/context', (req, res) => {
      const p = project(req, res); if (!p) return;
      if (!canWrite(req, p)) return res.status(403).json({ error: 'No autorizado para editar este proyecto.' });
      if (!requireHash(req, res)) return;
      try {
        writeContext(p.dir, String(req.body?.content ?? ''), req.body?.hash);
        res.json({ ok: true });
      } catch (e) {
        res.status(e.conflict ? 409 : (e.badRequest ? 400 : 500)).json({ error: e.message || 'No se pudo guardar el contexto.' });
      }
    });

    // ===== Contexto por SECCIONES (la UI edita fragmentos, nunca el archivo
    // entero — integridad: un descuido arruina UNA sección como mucho) =====
    r.get('/:key/context/sections', (req, res) => {
      const p = project(req, res); if (!p) return;
      try { res.json(listContextSections(p.dir)); }
      catch { res.status(500).json({ error: 'No se pudo leer el contexto.' }); }
    });

    r.get('/:key/context/section/:i', (req, res) => {
      const p = project(req, res); if (!p) return;
      try { res.json(readContextSection(p.dir, req.params.i)); }
      catch (e) { res.status(e.badRequest ? 400 : 500).json({ error: e.message || 'No se pudo leer la sección.' }); }
    });

    r.post('/:key/context/section/:i', (req, res) => {
      const p = project(req, res); if (!p) return;
      if (!canWrite(req, p)) return res.status(403).json({ error: 'No autorizado para editar este proyecto.' });
      try {
        writeContextSection(p.dir, req.params.i, req.body?.hash, String(req.body?.content ?? ''));
        res.json({ ok: true });
      } catch (e) {
        res.status(e.conflict ? 409 : (e.badRequest ? 400 : 500)).json({ error: e.message || 'No se pudo guardar la sección.' });
      }
    });

    // Analiza con IA el cambio propuesto sobre una sección ANTES de guardar
    // (admin: consume tokens). Valida el hash primero: si la sección ya
    // cambió, 409 sin gastar tokens. NO escribe la sección. Responde INMEDIATO
    // (patrón triage/health/desk-live): persiste el job + spawnea el runner
    // detached y devuelve {id, status:'running'}; el front encuesta el GET de
    // abajo. Id determinístico por (proyecto, sección, hash, contenido): un
    // reintento del POST (doble click, re-engancharse tras un deploy) reusa el
    // MISMO job en vez de spawnear otro runner y gastar tokens de nuevo.
    r.post('/:key/context/section/:i/analyze', (req, res) => {
      const p = project(req, res); if (!p) return;
      if (!canWrite(req, p)) return res.status(403).json({ error: 'No autorizado para editar este proyecto.' });
      try {
        const sec = readContextSection(p.dir, req.params.i);
        if (sec.hash !== String(req.body?.hash || '')) {
          return res.status(409).json({ error: 'El contexto cambió desde que abriste esta sección. Recargá y reintentá.' });
        }
        const after = String(req.body?.content ?? '');
        if (Buffer.byteLength(after) > MAX_ANALYZE_SIZE) {
          return res.status(400).json({ error: 'El contenido supera el máximo de 100 KB.' });
        }
        const owner = systemScopeFor(req).user;
        const id = analyzeJobId(req.params.key, req.params.i, sec.hash, after, owner);
        const job = readAnalyzeJob(id, owner);
        if (job && (isFreshRunning(job, owner) || job.status === 'done')) {
          return res.json({ ok: true, id, ...jobResult(job, owner) });
        }
        if (countFreshAnalyzeJobs(owner) >= MAX_RUNNING_ANALYSES) {
          return res.status(429).json({ error: 'Ya hay 3 análisis en curso. Esperá a que termine uno.' });
        }
        const pending = {
          status: 'running', key: req.params.key, section: String(req.params.i),
          before: sec.text, after, startedAt: Date.now(), updatedAt: Date.now(),
        };
        writeAnalyzeJob(id, pending, owner);
        try {
          spawnAnalyzeRunner(id, owner);
        } catch (e) {
          writeAnalyzeJob(id, {
            ...pending, status: 'error', analysis: null,
            error: String(e?.message || e).slice(0, 300), updatedAt: Date.now(),
          }, owner);
          throw e;
        }
        res.json({ ok: true, id, status: 'running', analysis: null, error: null });
      } catch (e) {
        res.status(e.badRequest ? 400 : (e.conflict ? 409 : 500)).json({ error: String(e?.message || e).slice(0, 300) });
      }
    });

    // Estado/resultado del análisis: SOLO lee el disco (0 tokens). Sobrevive a
    // un reinicio del server porque el job y el runner viven fuera del proceso;
    // si el runner murió sin escribir (kill/OOM), jobResult lo reporta como
    // error pasado el corte de staleness — el front nunca queda colgado.
    r.get('/:key/context/section/:i/analyze/:id', (req, res) => {
      try {
        const p = project(req, res); if (!p) return;
        if (!/^[0-9a-f]{24}$/.test(String(req.params.id))) {
          return res.status(400).json({ error: 'Id de análisis inválido.' });
        }
        const owner = systemScopeFor(req).user;
        const job = readAnalyzeJob(req.params.id, owner);
        if (!job) return res.status(404).json({ error: 'Análisis inexistente (¿expiró?).' });
        res.json({ ok: true, id: req.params.id, ...jobResult(job, owner) });
      } catch (e) {
        res.status(500).json({ error: String(e?.message || e).slice(0, 300) });
      }
    });

    // ===== Memorias (MEMORY.md + notas individuales) =====
    r.get('/:key/memory', (req, res) => {
      const p = project(req, res); if (!p) return;
      try { res.json(listMemory(p.dir, p.userId)); }
      catch { res.status(500).json({ error: 'No se pudo leer la memoria.' }); }
    });

    r.get('/:key/memory/index', (req, res) => {
      const p = project(req, res); if (!p) return;
      try { const content = readIndex(p.dir, p.userId); res.json({ content, hash: hashOf(content) }); }
      catch { res.status(500).json({ error: 'No se pudo leer el índice.' }); }
    });

    // El hash leído del GET/listMemory es obligatorio para no pisar cambios de
    // Claude Code ni de otra pestaña.
    r.post('/:key/memory/index', (req, res) => {
      const p = project(req, res); if (!p) return;
      if (!canWrite(req, p)) return res.status(403).json({ error: 'No autorizado para editar este proyecto.' });
      if (!requireHash(req, res)) return;
      try {
        writeIndex(p.dir, String(req.body?.content ?? ''), req.body?.hash, p.userId);
        res.json({ ok: true });
      } catch (e) {
        res.status(e.conflict ? 409 : (e.badRequest ? 400 : 500)).json({ error: e.message || 'No se pudo guardar el índice.' });
      }
    });

    r.get('/:key/memory/note/:file', (req, res) => {
      const p = project(req, res); if (!p) return;
      try {
        const content = readNote(p.dir, req.params.file, p.userId);
        res.json({ file: req.params.file, content, hash: hashOf(content) });
      } catch (e) { res.status(e.badRequest ? 400 : 500).json({ error: e.message || 'No se pudo leer la nota.' }); }
    });

    // El hash del GET es obligatorio para detectar cambios concurrentes.
    r.post('/:key/memory/note/:file', (req, res) => {
      const p = project(req, res); if (!p) return;
      if (!canWrite(req, p)) return res.status(403).json({ error: 'No autorizado para editar este proyecto.' });
      if (!requireHash(req, res)) return;
      try {
        writeNote(p.dir, req.params.file, String(req.body?.content ?? ''), req.body?.hash, p.userId);
        res.json({ ok: true });
      } catch (e) {
        res.status(e.conflict ? 409 : (e.badRequest ? 400 : 500)).json({ error: e.message || 'No se pudo guardar la nota.' });
      }
    });

    router.use('/projects', r);
  },
};
