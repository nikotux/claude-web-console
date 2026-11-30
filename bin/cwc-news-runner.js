#!/usr/bin/env node
// bin/cwc-news-runner.js — genera y publica "🆕 Novedades" en un proceso
// DESACOPLADO del server. El job y el resultado viven en ~/.cwc-data/news/.
//
// SEGURIDAD (regla 6): corrida READ-ONLY con DOS capas explícitas. El hook
// PreToolUse y canUseTool comparten la allowlist Read/Grep/Glob/ToolSearch;
// todo lo demás se deniega por defecto. settingSources queda vacío: no carga
// settings, Bash, MCP ni permisos pre-aprobados.
import { query } from '@anthropic-ai/claude-agent-sdk';
import fs from 'node:fs';
import path from 'node:path';
import {
  ROOT,
  NEWS_ID_RE,
  NEWS_TIMEOUT_MS,
  appendEntries,
  buildNewsPrompt,
  makePublishedNewsEntry,
  parseNewsResponse,
  readNews,
  readNewsJob,
  writeNewsCursor,
  writeNewsJob,
} from '../src/modules/news/news-shared.js';

const log = (...args) => console.log(`[${new Date().toISOString()}]`, ...args);
const id = String(process.argv[2] || '');
const READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'ToolSearch']);
const MAX_FICHA_LINES = 40;
const MAX_FICHA_CONTEXT_CHARS = 12_000;
const denyMessage = 'Novedades: corrida de SOLO LECTURA (Read/Grep/Glob/ToolSearch).';
const denyHook = {
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: denyMessage,
  },
};

function toolAllowed(name) {
  return READ_TOOLS.has(name);
}

function fichaExcerpt(source, touchedFiles) {
  const lines = source.split('\n');
  const whatIs = lines.findIndex((line) => line.trim() === '## Qué es');
  if (whatIs !== -1) {
    const end = lines.findIndex((line, index) => index > whatIs && /^##\s/.test(line));
    return lines.slice(whatIs, end === -1 ? whatIs + MAX_FICHA_LINES : end)
      .slice(0, MAX_FICHA_LINES)
      .join('\n');
  }

  for (const file of touchedFiles) {
    const heading = `### ${file}`;
    const start = lines.findIndex((line) => line.trim().startsWith(heading));
    if (start === -1) continue;
    const end = lines.findIndex((line, index) => index > start && /^###\s/.test(line));
    return lines.slice(start, end === -1 ? start + MAX_FICHA_LINES : end)
      .slice(0, MAX_FICHA_LINES)
      .join('\n');
  }

  return lines.slice(0, MAX_FICHA_LINES).join('\n');
}

function buildFichaContext(files) {
  const fichas = new Map();
  for (const file of Array.isArray(files) ? files : []) {
    const absolute = path.resolve(ROOT, String(file || ''));
    const relative = path.relative(ROOT, absolute);
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) continue;

    for (let dir = path.dirname(absolute);;) {
      const candidate = path.join(dir, 'CLAUDE.md');
      if (fs.existsSync(candidate)) {
        const touched = fichas.get(candidate) || [];
        touched.push(relative);
        fichas.set(candidate, touched);
        break;
      }
      if (dir === ROOT) break;
      const parent = path.dirname(dir);
      if (parent === dir || path.relative(ROOT, parent).startsWith('..')) break;
      dir = parent;
    }
  }

  let remaining = MAX_FICHA_CONTEXT_CHARS;
  const chunks = [];
  for (const [file, touchedFiles] of fichas) {
    if (remaining <= 0) break;
    try {
      const relative = path.relative(ROOT, file);
      const excerpt = fichaExcerpt(fs.readFileSync(file, 'utf8'), touchedFiles);
      const chunk = `--- ${relative} ---\n${excerpt}`.slice(0, remaining);
      chunks.push(chunk);
      remaining -= chunk.length;
    } catch { /* contexto best-effort; el modelo conserva acceso Read */ }
  }

  return chunks.length
    ? `\n\nCONTEXTO DE LAS FICHAS DE LAS CARPETAS TOCADAS (extractos acotados):\n${chunks.join('\n\n')}`
    : '';
}

function commitKeys(commits) {
  return (Array.isArray(commits) ? commits : [])
    .map((commit) => String(commit?.sha || '').trim().toLowerCase())
    .filter((sha) => /^[a-f0-9]{7,40}$/.test(sha))
    .map((sha) => sha.slice(0, 7));
}

async function generate(job) {
  let finalText = '';
  const q = query({
    prompt: `${buildNewsPrompt(job)}${buildFichaContext(job.files)}`,
    options: {
      cwd: ROOT,
      model: 'sonnet',
      maxTurns: 18,
      permissionMode: 'default',
      settingSources: [],
      // Capa 1: deny por defecto antes de evaluar permisos.
      hooks: {
        PreToolUse: [{
          hooks: [async (input) => (toolAllowed(input.tool_name) ? {} : denyHook)],
        }],
      },
      // Capa 2: allowlist idéntica para toda solicitud de herramienta.
      canUseTool: async (name, input) => (toolAllowed(name)
        ? { behavior: 'allow', updatedInput: input }
        : { behavior: 'deny', message: denyMessage }),
    },
  });

  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('La generación venció el timeout de 8 minutos.')), NEWS_TIMEOUT_MS);
  });
  const pump = (async () => {
    for await (const message of q) {
      if (message.type === 'assistant') {
        const assistantText = (message.message?.content || [])
          .filter((block) => block.type === 'text' && block.text)
          .map((block) => block.text)
          .join('');
        if (assistantText.trim()) finalText = assistantText;
      } else if (message.type === 'result') {
        log('resultado del SDK:', message.subtype || '(sin subtype)');
        if (typeof message.result === 'string' && message.result.trim()) finalText = message.result;
        break;
      }
    }
  })();
  pump.catch(() => {});

  try {
    await Promise.race([pump, timeout]);
  } finally {
    clearTimeout(timer);
    try { await Promise.resolve(q.close?.()).catch(() => {}); } catch { /* noop */ }
  }
  return finalText;
}

async function main() {
  if (!NEWS_ID_RE.test(id)) {
    log('falta un id de job válido.');
    process.exit(1);
    return;
  }
  const job = readNewsJob(id);
  if (!job) {
    log(`job ${id} inexistente (¿se podó antes de arrancar?).`);
    process.exit(0);
    return;
  }
  if (job.status !== 'running') {
    log(`job ${id} ya está en estado ${job.status}; no se repite.`);
    process.exit(0);
    return;
  }

  let text = '';
  try {
    text = await generate(job);
    const parsed = parseNewsResponse(text);
    if (!parsed) {
      const message = 'No se pudo interpretar un array JSON en la respuesta.';
      const rawTail = String(text || '').slice(-1500);
      writeNewsJob(id, {
        ...job,
        status: 'error',
        count: null,
        error: message,
        rawTail,
        updatedAt: Date.now(),
      });
      log(`FAIL job ${id}:`, message, 'rawTail:', rawTail);
      return;
    }

    // Validar el cursor ANTES de publicar: un job sin commit nunca puede dejar
    // entradas huérfanas que después se vuelvan a publicar.
    const lastCommit = [...(job.commits || [])].reverse()
      .find((commit) => /^[a-f0-9]{7,40}$/i.test(String(commit?.sha || '').trim()));
    if (!lastCommit) throw new Error('El job no contiene un commit válido para avanzar el cursor.');

    const tech = { commits: job.commits || [], files: job.files || [] };
    const entries = parsed
      .map((draft) => makePublishedNewsEntry(draft, tech))
      .filter(Boolean)
      // Un push suele reunir medio día de trabajo con varias features visibles;
      // un techo de tres recortaba novedades reales.
      .slice(0, 6);
    const publishedCommits = new Set(readNews().flatMap((entry) => commitKeys(entry.tech?.commits)));
    const pendingEntries = entries.filter((entry) => {
      const commits = commitKeys(entry.tech?.commits);
      return !commits.length || commits.some((sha) => !publishedCommits.has(sha));
    });
    if (pendingEntries.length) await appendEntries(pendingEntries);

    // El cursor avanza también cuando la respuesta válida es []; así el mismo
    // rango interno no vuelve a consumir tokens en la próxima generación.
    writeNewsCursor(lastCommit.sha);

    writeNewsJob(id, {
      ...job,
      status: 'done',
      count: pendingEntries.length,
      error: null,
      updatedAt: Date.now(),
    });
    log(`OK job ${id}: ${pendingEntries.length} novedad(es) publicada(s).`);
  } catch (error) {
    const message = String(error?.message || error).slice(0, 300);
    writeNewsJob(id, {
      ...job,
      status: 'error',
      count: null,
      error: message,
      updatedAt: Date.now(),
    });
    log(`FAIL job ${id}:`, message);
  }
}

main().catch((error) => {
  log('FALLO inesperado:', error?.message || error);
  process.exit(1);
});
