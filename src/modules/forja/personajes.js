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

export function isCharacterId(id) {
  return CHARACTER_IDS.has(id);
}

export function tierForLevel(levelNumber) {
  const level = Number(levelNumber);
  if (!Number.isFinite(level) || level < 1) return 'novato';
  if (level >= 5) return 'leyenda';
  if (level >= 3) return 'veterano';
  return 'novato';
}

export function defaultCharacterFor(username) {
  const hash = createHash('sha1').update(`forja-pj:${username}`).digest('hex');
  const index = Number.parseInt(hash.slice(0, 8), 16) % CHARACTERS.length;
  return CHARACTERS[index].id;
}

export function resolveCharacter({ username, levelNumber, choice } = {}) {
  const chosen = isCharacterId(choice?.id);
  const id = chosen ? choice.id : defaultCharacterFor(username);
  const character = CHARACTERS.find((candidate) => candidate.id === id);
  return {
    id,
    tier: tierForLevel(levelNumber),
    faction: character.faction,
    chosen,
  };
}
