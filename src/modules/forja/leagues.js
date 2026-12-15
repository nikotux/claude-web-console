import { LEAGUES } from './catalog.js';
import { previousMonthKey } from './time.js';

export function leagueForXp(seasonXp) {
  return LEAGUES.find((league) => league.max === null || seasonXp < league.max) || LEAGUES.at(-1);
}

export function leagueForPlayer(player, currentMonthKey) {
  const byMonth = new Map();
  for (const event of player.xpEvents) byMonth.set(event.month, (byMonth.get(event.month) || 0) + event.xp);
  const seasonXp = byMonth.get(currentMonthKey) || 0;
  const current = leagueForXp(seasonXp);
  const previousKey = previousMonthKey(currentMonthKey);
  const previous = byMonth.has(previousKey) ? leagueForXp(byMonth.get(previousKey)) : null;
  const currentIndex = LEAGUES.findIndex((item) => item.id === current.id);
  const previousIndex = previous ? LEAGUES.findIndex((item) => item.id === previous.id) : -1;
  return {
    id: current.id,
    seasonXp,
    next: current.max === null ? null : {
      id: LEAGUES[currentIndex + 1].id,
      xpNeeded: Math.max(0, current.max - seasonXp),
    },
    previous: previous?.id || null,
    trend: previous ? (currentIndex > previousIndex ? 'up' : (currentIndex < previousIndex ? 'down' : 'same')) : null,
  };
}
