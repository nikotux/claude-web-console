import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from '../../core/atomic-write.js';
import { hostUser, userDataDir } from '../../core/user-space.js';
import { isCharacterId } from './personajes.js';

const snapshots = new Map();
const characterChoices = new Map();
const showcaseChoices = new Map();
let arena = null;
let botPrs = null;
let duelResults = null;

// Las rutas se resuelven por llamada: nunca congelar un dataDir de usuario en
// una constante de módulo (invariante multi-tenant BUG-2185).
function meFile(owner) { return path.join(userDataDir(owner), 'forja', 'me.json'); }
function githubProfileFile(owner) { return path.join(userDataDir(owner), 'forja', 'github-profile.json'); }
function characterFile(owner) { return path.join(userDataDir(owner), 'forja', 'character.json'); }
function showcaseFile(owner) { return path.join(userDataDir(owner), 'forja', 'showcase.json'); }
function arenaFile() { return path.join(userDataDir(hostUser()), 'forja', 'arena.json'); }
function botPrsFile() { return path.join(userDataDir(hostUser()), 'forja', 'bot-prs.json'); }
function duelsFile() { return path.join(userDataDir(hostUser()), 'forja', 'duels.json'); }

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return null; }
}

export function loadFromDisk(owners = []) {
  for (const owner of owners) {
    const saved = readJson(meFile(owner));
    if (saved) snapshots.set(owner, saved);
  }
  arena = readJson(arenaFile());
  const savedBotPrs = readJson(botPrsFile());
  botPrs = Array.isArray(savedBotPrs) ? savedBotPrs : [];
  const savedDuels = readJson(duelsFile());
  duelResults = Array.isArray(savedDuels) ? savedDuels : [];
  return { snapshots, arena };
}

export function getMeSnapshot(owner) {
  if (snapshots.has(owner)) return snapshots.get(owner);
  const saved = readJson(meFile(owner));
  if (saved) snapshots.set(owner, saved);
  return saved;
}

export function saveMeSnapshot(owner, snapshot) {
  writeJsonAtomic(meFile(owner), snapshot, { space: 2 });
  snapshots.set(owner, snapshot);
  return snapshot;
}

export function getGithubProfile(owner) {
  const saved = readJson(githubProfileFile(owner));
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return null;
  const login = typeof saved.login === 'string' ? saved.login.trim() : '';
  if (!login) return null;
  return {
    login,
    name: typeof saved.name === 'string' ? saved.name.trim() : '',
    validatedAt: typeof saved.validatedAt === 'string' ? saved.validatedAt : null,
  };
}

export function saveGithubProfile(owner, profile) {
  const next = {
    login: String(profile?.login || '').trim(),
    name: String(profile?.name || '').trim(),
    validatedAt: new Date().toISOString(),
  };
  writeJsonAtomic(githubProfileFile(owner), next, { space: 2 });
  return next;
}

export function getCharacterChoice(owner) {
  if (characterChoices.has(owner)) return characterChoices.get(owner);
  const saved = readJson(characterFile(owner));
  if (!saved || typeof saved !== 'object' || Array.isArray(saved) || !isCharacterId(saved.id)) {
    characterChoices.set(owner, null);
    return null;
  }
  const choice = {
    id: saved.id,
    chosenAt: typeof saved.chosenAt === 'string' ? saved.chosenAt : null,
  };
  characterChoices.set(owner, choice);
  return choice;
}

export function saveCharacterChoice(owner, id) {
  const next = { id, chosenAt: new Date().toISOString() };
  writeJsonAtomic(characterFile(owner), next, { space: 2 });
  characterChoices.delete(owner);
  return next;
}

export function getShowcaseChoice(owner) {
  if (showcaseChoices.has(owner)) return showcaseChoices.get(owner);
  const saved = readJson(showcaseFile(owner));
  if (!saved || typeof saved !== 'object' || Array.isArray(saved) || !Array.isArray(saved.ids)
    || saved.ids.length > 3 || saved.ids.some((id) => typeof id !== 'string')) {
    showcaseChoices.set(owner, null);
    return null;
  }
  const choice = {
    ids: [...saved.ids],
    chosenAt: typeof saved.chosenAt === 'string' ? saved.chosenAt : null,
  };
  showcaseChoices.set(owner, choice);
  return choice;
}

export function saveShowcaseChoice(owner, ids) {
  const next = { ids: [...ids], chosenAt: new Date().toISOString() };
  writeJsonAtomic(showcaseFile(owner), next, { space: 2 });
  showcaseChoices.delete(owner);
  return next;
}

export function getArenaSnapshot() {
  if (arena) return arena;
  arena = readJson(arenaFile());
  return arena;
}

export function saveArenaSnapshot(snapshot) {
  writeJsonAtomic(arenaFile(), snapshot, { space: 2 });
  arena = snapshot;
  return snapshot;
}

export function getBotPrs() {
  if (botPrs) return botPrs;
  const saved = readJson(botPrsFile());
  botPrs = Array.isArray(saved) ? saved : [];
  return botPrs;
}

export function saveBotPrs(prs) {
  const next = Array.isArray(prs) ? prs : [];
  writeJsonAtomic(botPrsFile(), next, { space: 2 });
  botPrs = next;
  return next;
}

export function getDuelResults() {
  if (duelResults) return duelResults;
  const saved = readJson(duelsFile());
  duelResults = Array.isArray(saved) ? saved : [];
  return duelResults;
}

export function saveDuelResults(results) {
  const next = Array.isArray(results) ? results : [];
  writeJsonAtomic(duelsFile(), next, { space: 2 });
  duelResults = next;
  return next;
}

export function snapshotAgeMs(owner, now = Date.now()) {
  const snapshot = getMeSnapshot(owner);
  const timestamps = [snapshot?.fetchedAt, snapshot?.lastAttemptAt]
    .map((value) => Date.parse(value || ''))
    .filter((value) => !Number.isNaN(value));
  return timestamps.length ? Math.max(0, now - Math.max(...timestamps)) : Infinity;
}
