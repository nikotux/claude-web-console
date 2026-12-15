import { createHash } from 'node:crypto';

export const CHARACTERS = [
  { id: 'enano', faction: 'comunidad' },
  { id: 'elfo', faction: 'comunidad' },
  { id: 'hobbit', faction: 'comunidad' },
  { id: 'mago', faction: 'comunidad' },
  { id: 'orco-minero', faction: 'horda' },
  { id: 'uruk', faction: 'horda' },
  { id: 'jinete-huargo', faction: 'horda' },
  { id: 'chaman', faction: 'horda' },
];

export const CHARACTER_IDS = new Set(CHARACTERS.map((character) => character.id));
const ROSTER_CHARACTER_ORDER = [
  'enano', 'uruk', 'elfo', 'orco-minero', 'hobbit', 'chaman', 'mago', 'jinete-huargo',
];

export function isCharacterId(id) {
  return CHARACTER_IDS.has(id);
}

export function tierForLevel(levelNumber) {
  const level = Number(levelNumber);
  if (!Number.isFinite(level) || level < 1) return 'novato';
  if (level >= 20) return 'leyenda';
  if (level >= 10) return 'veterano';
  return 'novato';
}

export function defaultCharacterFor(username, roster) {
  const normalizedUsername = String(username || '').toLowerCase();
  if (Array.isArray(roster)) {
    const normalizedRoster = [...new Set(roster
      .filter((entry) => typeof entry === 'string' && entry)
      .map((entry) => entry.toLowerCase()))]
      .sort();
    const rosterIndex = normalizedRoster.indexOf(normalizedUsername);
    if (rosterIndex !== -1) {
      return ROSTER_CHARACTER_ORDER[rosterIndex % ROSTER_CHARACTER_ORDER.length];
    }
  }
  const hash = createHash('sha1').update(`forja-pj:${username}`).digest('hex');
  const index = Number.parseInt(hash.slice(0, 8), 16) % CHARACTERS.length;
  return CHARACTERS[index].id;
}

export function resolveCharacter({ username, levelNumber, choice, roster } = {}) {
  const chosen = isCharacterId(choice?.id);
  const id = chosen ? choice.id : defaultCharacterFor(username, roster);
  const character = CHARACTERS.find((candidate) => candidate.id === id);
  return {
    id,
    tier: tierForLevel(levelNumber),
    faction: character.faction,
    chosen,
  };
}
