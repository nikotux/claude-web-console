import express from 'express';
import { createHash } from 'node:crypto';
import { principalOf } from '../../core/auth.js';
import { hostUser } from '../../core/user-space.js';
import { githubUserExists } from '../comms/pr-read-shared.js';
import { ACHIEVEMENTS, CATALOG } from './catalog.js';
import {
  characterMapFor, decorateFeed, decorateHitters, decoratePlayers, decorateRival,
} from './decorate.js';
import { playerIdFor } from './ledger.js';
import {
  GITHUB_LOGIN_RE, githubLoginStatusForUsername, playerForUsername, resolvePlayers,
} from './players.js';
import { CHARACTERS, isCharacterId } from './personajes.js';
import { refreshOwner, startRefresher } from './refresher.js';
import {
  getArenaSnapshot, getMeSnapshot, getShowcaseChoice,
  saveCharacterChoice, saveGithubProfile, saveShowcaseChoice,
} from './store.js';

const VALIDATION_WINDOW_MS = 60 * 1000;
const VALIDATION_MAX_PER_WINDOW = 8;
const MAX_VALIDATION_BUCKETS = 500;
const AUTOMATIC_REFRESH_COOLDOWN_MS = 30 * 1000;
const MAX_AUTOMATIC_REFRESH_OWNERS = 500;
const ARENA_PLAYER_OWNERS_CACHE_MS = 60 * 1000;
const validationBuckets = new Map();
const automaticRefreshByOwner = new Map();
let arenaPlayerOwnersCache = null;
const ACHIEVEMENT_IDS = new Set(ACHIEVEMENTS.map((achievement) => achievement.id));
const CATALOG_BODY = JSON.stringify(CATALOG);
const CATALOG_ETAG = `"${createHash('sha1').update(CATALOG_BODY).digest('hex')}"`;

function ownerOf(req) {
  // El principal por token (CLI/automatización del host) no trae username:
  // equivale al host, como en health/tolkien/visado. Cualquier otro caso sin
  // usuario queda fail-closed (null ⇒ 401).
  const p = principalOf(req);
  if (p?.username) return p.username;
  return p?.type === 'token' ? hostUser() : null;
}

function setBounded(map, key, value, maxEntries, expired) {
  for (const [storedKey, storedValue] of map) {
    if (expired(storedValue)) map.delete(storedKey);
  }
  map.delete(key);
  map.set(key, value);
  while (map.size > maxEntries) map.delete(map.keys().next().value);
}

function configuredPlayer(owner) {
  return playerForUsername(owner, resolvePlayers({ warnDuplicateClaims: false }));
}

function arenaPlayerOwners(now = Date.now()) {
  if (arenaPlayerOwnersCache && now < arenaPlayerOwnersCache.expiresAt) {
    return arenaPlayerOwnersCache.value;
  }
  const value = new Map(resolvePlayers({ warnDuplicateClaims: false })
    .map((player) => [playerIdFor(player.username), player.username]));
  arenaPlayerOwnersCache = { value, expiresAt: now + ARENA_PLAYER_OWNERS_CACHE_MS };
  return value;
}

function characterRecords(ownersByPlayerId, arena = getArenaSnapshot()) {
  const levels = new Map((arena?.players || []).map((player) => [player.playerId, player.level?.number]));
  return [...ownersByPlayerId].map(([playerId, username]) => ({
    playerId, username, levelNumber: levels.get(playerId) ?? getMeSnapshot(username)?.level?.number,
  }));
}

function requestCharacters(ownersByPlayerId, arena) {
  const roster = [...ownersByPlayerId.values()];
  return characterMapFor(characterRecords(ownersByPlayerId, arena), roster);
}

function heldAchievementIds(snapshot) {
  return new Set((snapshot?.achievements || [])
    .filter((achievement) => achievement?.tierIndex >= 0)
    .map((achievement) => achievement.id));
}

function showcaseIdsFor(owner, snapshot) {
  const held = heldAchievementIds(snapshot);
  const saved = getShowcaseChoice(owner);
  const selected = saved ? saved.ids : (Array.isArray(snapshot?.showcase) ? snapshot.showcase : []);
  return selected.filter((id, index) => held.has(id) && selected.indexOf(id) === index).slice(0, 3);
}

function publicShowcaseFor(owner, snapshot, fallback = []) {
  if (!Array.isArray(snapshot?.achievements)) return fallback;
  const achievements = new Map(snapshot.achievements.map((achievement) => [achievement.id, achievement]));
  return showcaseIdsFor(owner, snapshot).map((id) => {
    const achievement = achievements.get(id);
    const spec = ACHIEVEMENTS.find((item) => item.id === id);
    return { id, tierIndex: achievement.tierIndex, emblem: spec?.emblem };
  });
}

function sameLogin(left, right) {
  return typeof left === 'string' && left.toLowerCase() === String(right || '').toLowerCase();
}

function publicMeSnapshot(snapshot) {
  const result = { ...snapshot };
  delete result.prs;
  delete result.configuredAt;
  result.achievements = (snapshot.achievements || []).map((achievement) => {
    const { name, descs, unit, category, emblem, thresholds, better, ...dynamic } = achievement;
    return dynamic;
  });
  if (snapshot.level) {
    const { title, ...level } = snapshot.level;
    result.level = level;
  }
  if (snapshot.league) {
    const { name, next, ...league } = snapshot.league;
    result.league = {
      ...league,
      next: next ? (({ name: nextName, ...value }) => value)(next) : null,
    };
  }
  if (snapshot.missions) {
    result.missions = {
      ...snapshot.missions,
      list: (snapshot.missions.list || []).map(({ title, ...mission }) => mission),
    };
  }
  result.chronicle = (snapshot.chronicle || []).map(({ label, ...milestone }) => milestone);
  return result;
}

function publicArenaSnapshot(arena) {
  const { month, label, ...season } = arena.season || {};
  return {
    season,
    players: (arena.players || []).map((player) => ({
      ...player,
      league: player.league ? (({ name, ...value }) => value)(player.league) : player.league,
      level: player.level ? (({ title, ...value }) => value)(player.level) : player.level,
    })),
    feed: (arena.feed || []).map(({ text, ...event }) => event),
  };
}

function refreshingSnapshotState({
  owner, player, snapshot, enqueue = refreshOwner, now = Date.now(),
}) {
  if (!snapshot || sameLogin(snapshot.login, player.login)) return null;
  const previous = automaticRefreshByOwner.get(owner);
  if (!Number.isFinite(previous) || now - previous >= AUTOMATIC_REFRESH_COOLDOWN_MS) {
    setBounded(
      automaticRefreshByOwner,
      owner,
      now,
      MAX_AUTOMATIC_REFRESH_OWNERS,
      (timestamp) => !Number.isFinite(timestamp) || now - timestamp >= AUTOMATIC_REFRESH_COOLDOWN_MS,
    );
    void enqueue(owner, { rateLimitMs: 0 });
  }
  return {
    configured: true,
    refreshing: true,
  };
}

export function __refreshingSnapshotStateForTests(options) {
  return refreshingSnapshotState(options);
}

function consumeValidation(owner, now = Date.now()) {
  const previous = validationBuckets.get(owner);
  const bucket = !previous || now - previous.since >= VALIDATION_WINDOW_MS
    ? { since: now, count: 0 }
    : previous;
  bucket.count += 1;
  setBounded(
    validationBuckets,
    owner,
    bucket,
    MAX_VALIDATION_BUCKETS,
    (stored) => !stored || now - stored.since >= VALIDATION_WINDOW_MS,
  );
  return bucket.count <= VALIDATION_MAX_PER_WINDOW;
}

function handlerErrorStatus(error) {
  if (error?.badRequest) return 400;
  const marked = Number(error?.statusCode ?? error?.status);
  return Number.isInteger(marked) && marked >= 400 && marked < 500 ? marked : 500;
}

function respondHandlerError(res, operation, error) {
  const status = handlerErrorStatus(error);
  console.warn(`[forja] ${operation}:`, error?.message || error);
  return res.status(status).json({
    error: status === 500
      ? 'La Forja no pudo completar la operación.'
      : String(error?.message || error),
  });
}

function catalogHandler(req, res) {
  res.set('ETag', CATALOG_ETAG);
  res.set('Cache-Control', 'private, no-cache');
  if (req.get('if-none-match') === CATALOG_ETAG) return res.status(304).end();
  return res.type('json').send(CATALOG_BODY);
}

async function meHandler(req, res) {
  try {
    const owner = ownerOf(req);
    if (!owner) return res.status(401).json({ error: 'No autenticado.' });
    const player = configuredPlayer(owner);
    if (!player) {
      const status = githubLoginStatusForUsername(owner);
      return res.json({
        configured: false,
        hint: status.configured && !status.valid ? 'identity.github.invalid' : 'identity.github',
        invalidLogin: status.configured && !status.valid,
      });
    }
    const ownersByPlayerId = arenaPlayerOwners();
    const characters = requestCharacters(ownersByPlayerId);
    const ownCharacter = characters.get(playerIdFor(owner));
    let snapshot = getMeSnapshot(owner);
    const refreshing = refreshingSnapshotState({ owner, player, snapshot });
    if (refreshing) return res.json({ ...refreshing, character: ownCharacter, characters: CHARACTERS });
    if (!snapshot) snapshot = (await refreshOwner(owner, { rateLimitMs: 0 })).snapshot;
    if (!snapshot) return res.status(503).json({
      configured: true,
      stale: true,
      error: 'La Forja todavía no tiene un snapshot.',
      character: ownCharacter,
      characters: CHARACTERS,
    });
    return res.json({
      ...publicMeSnapshot(snapshot),
      duel: decorateRival(snapshot.duel, characters),
      boss: snapshot.boss ? {
        ...snapshot.boss,
        hitters: decorateHitters(snapshot.boss.hitters, characters),
      } : null,
      showcase: showcaseIdsFor(owner, snapshot),
      character: ownCharacter,
      characters: CHARACTERS,
    });
  } catch (error) {
    return respondHandlerError(res, 'no se pudo cargar la ficha', error);
  }
}

function characterHandler(req, res) {
  try {
    const owner = ownerOf(req);
    if (!owner) return res.status(401).json({ ok: false, error: 'No autenticado.' });
    const id = req.body?.id;
    if (!isCharacterId(id)) return res.status(400).json({ ok: false, error: 'Personaje inválido.' });
    saveCharacterChoice(owner, id);
    const ownersByPlayerId = arenaPlayerOwners();
    const characters = requestCharacters(ownersByPlayerId);
    return res.json({ ok: true, character: characters.get(playerIdFor(owner)) });
  } catch (error) {
    return respondHandlerError(res, 'no se pudo guardar el personaje', error);
  }
}

function showcaseHandler(req, res) {
  try {
    const owner = ownerOf(req);
    if (!owner) return res.status(401).json({ ok: false, error: 'No autenticado.' });
    const ids = req.body?.ids;
    if (!Array.isArray(ids)) return res.status(400).json({ ok: false, error: 'La vitrina debe ser una lista de logros.' });
    if (ids.length > 3) return res.status(400).json({ ok: false, error: 'La vitrina admite hasta 3 logros.' });
    if (new Set(ids).size !== ids.length) return res.status(400).json({ ok: false, error: 'La vitrina no admite logros repetidos.' });
    if (ids.some((id) => typeof id !== 'string' || !ACHIEVEMENT_IDS.has(id))) {
      return res.status(400).json({ ok: false, error: 'Hay un logro inválido en la vitrina.' });
    }
    const held = heldAchievementIds(getMeSnapshot(owner));
    if (ids.some((id) => !held.has(id))) {
      return res.status(400).json({ ok: false, error: 'Solo podés exhibir logros desbloqueados.' });
    }
    return res.json({ ok: true, showcase: saveShowcaseChoice(owner, ids).ids });
  } catch (error) {
    return respondHandlerError(res, 'no se pudo guardar la vitrina', error);
  }
}

async function validateLoginHandler(req, res) {
  try {
    const owner = ownerOf(req);
    if (!owner) return res.status(401).json({ ok: false, error: 'No autenticado.' });
    if (!consumeValidation(owner)) {
      return res.status(429).json({ ok: false, error: 'Demasiados intentos. Esperá un minuto y probá de nuevo.' });
    }
    const login = typeof req.body?.login === 'string' ? req.body.login.trim() : '';
    if (!GITHUB_LOGIN_RE.test(login)) {
      return res.status(400).json({
        ok: false,
        exists: false,
        error: 'Es tu @usuario de GitHub, no tu nombre. Ej: rarboledaAtMordor',
      });
    }
    let profile;
    try {
      profile = await githubUserExists(login);
    } catch (error) {
      console.warn(`[forja] no se pudo validar el login de ${owner}:`, error?.message || error);
      return res.status(503).json({ ok: false, error: 'GitHub no respondió. Intentá de nuevo en un momento.' });
    }
    if (!profile || profile._stale === true) {
      return res.status(503).json({ ok: false, error: 'GitHub no respondió. Intentá de nuevo en un momento.' });
    }
    if (profile.exists) {
      try {
        saveGithubProfile(owner, { login: profile.canonicalLogin, name: profile.name });
      } catch (error) {
        console.warn(`[forja] no se pudo guardar el perfil GitHub de ${owner}:`, error?.message || error);
        return res.status(500).json({ ok: false, error: 'No se pudo guardar el perfil de GitHub.' });
      }
    }
    return res.json({
      ok: true,
      exists: Boolean(profile.exists),
      canonicalLogin: profile.canonicalLogin || null,
      name: profile.name || '',
    });
  } catch (error) {
    return respondHandlerError(res, 'no se pudo procesar la validación de GitHub', error);
  }
}

function arenaHandler(req, res) {
  try {
    const owner = ownerOf(req);
    if (!owner) return res.status(401).json({ error: 'No autenticado.' });
    const arena = getArenaSnapshot();
    if (!arena) return res.status(503).json({ error: 'La arena todavía no tiene un snapshot.' });
    const publicArena = publicArenaSnapshot(arena);
    const ownersByPlayerId = arenaPlayerOwners();
    const characters = requestCharacters(ownersByPlayerId, arena);
    const players = decoratePlayers(
      publicArena.players, characters, playerIdFor(owner),
      (publicPlayer) => {
        const username = ownersByPlayerId.get(publicPlayer.playerId);
        return username
          ? publicShowcaseFor(username, getMeSnapshot(username), publicPlayer.showcase)
          : publicPlayer.showcase;
      },
    );
    return res.json({
      generatedAt: arena.generatedAt,
      dataAsOf: arena.dataAsOf || null,
      stale: Boolean(arena.stale),
      season: publicArena.season,
      gaps: arena.gaps,
      mvp: arena.mvp,
      boss: arena.boss ? {
        ...arena.boss,
        hitters: decorateHitters(arena.boss.hitters, characters),
      } : null,
      feed: decorateFeed(publicArena.feed, characters),
      players,
    });
  } catch (error) {
    return respondHandlerError(res, 'no se pudo cargar la arena', error);
  }
}

async function refreshHandler(req, res) {
  try {
    const owner = ownerOf(req);
    if (!owner) return res.status(401).json({ ok: false, error: 'No autenticado.' });
    const player = configuredPlayer(owner);
    if (!player) return res.json({ configured: false, hint: 'identity.github' });
    const refreshing = refreshingSnapshotState({ owner, player, snapshot: getMeSnapshot(owner) });
    if (refreshing) return res.json({ ok: true, ...refreshing });
    const result = await refreshOwner(owner);
    if (!result.snapshot) return res.status(503).json({ ok: false, error: result.error || 'No se pudo refrescar La Forja.' });
    return res.json({ ok: true, ignored: result.ignored, snapshot: publicMeSnapshot(result.snapshot) });
  } catch (error) {
    return respondHandlerError(res, 'no se pudo refrescar la ficha', error);
  }
}

export default {
  name: 'forja',

  init() { startRefresher(); },

  registerHttp(router) {
    const r = express.Router();
    r.get('/catalog', catalogHandler);
    r.get('/me', meHandler);
    r.post('/character', characterHandler);
    r.post('/showcase', showcaseHandler);
    r.post('/validate-login', validateLoginHandler);
    r.get('/arena', arenaHandler);
    r.post('/refresh', refreshHandler);

    router.use('/forja', r);
  },
};
