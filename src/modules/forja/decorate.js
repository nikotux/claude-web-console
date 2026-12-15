import { resolveCharacter } from './personajes.js';
import { getCharacterChoice } from './store.js';

export function publicCharacter(character) {
  return { id: character.id, tier: character.tier, faction: character.faction };
}

export function characterMapFor(players, roster) {
  return new Map(players.map((player) => [player.playerId, resolveCharacter({
    username: player.username,
    levelNumber: player.levelNumber,
    choice: getCharacterChoice(player.username),
    roster,
  })]));
}

export function decoratePlayers(players, characters, ownerPlayerId, showcaseFor) {
  return players.map((player) => ({
    ...player,
    isMe: player.playerId === ownerPlayerId,
    ...(characters.get(player.playerId) ? { character: publicCharacter(characters.get(player.playerId)) } : {}),
    ...(showcaseFor ? { showcase: showcaseFor(player) } : {}),
  }));
}

export function decorateHitters(hitters, characters) {
  return (hitters || []).map((hitter) => {
    const character = characters.get(hitter.playerId);
    return character ? { ...hitter, character: publicCharacter(character) } : hitter;
  });
}

export function decorateFeed(feed, characters) {
  return (feed || []).map((event) => {
    const character = characters.get(event.playerId);
    return character ? { ...event, character: publicCharacter(character) } : event;
  });
}

export function decorateRival(duel, characters) {
  if (!duel?.rival?.playerId) return duel || null;
  const character = characters.get(duel.rival.playerId);
  return character ? { ...duel, rival: { ...duel.rival, character: publicCharacter(character) } } : duel;
}

