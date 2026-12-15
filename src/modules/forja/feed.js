import { FEED_WINDOW_MS, LEVELS } from './catalog.js';

function feedType(type) {
  return type.startsWith('boss-') ? 'boss' : type;
}

export function buildFeed(players, bossWeeks, duelWins, generatedAt, idFor) {
  const end = Date.parse(generatedAt);
  const start = end - FEED_WINDOW_MS;
  const top = [];
  const add = (type, at, player, icon, params) => {
    const ts = Date.parse(at || '');
    if (!Number.isFinite(ts) || ts < start || ts > end) return;
    const event = {
      type: feedType(type), at: new Date(ts).toISOString(),
      playerId: player ? idFor(player.username) : null,
      displayName: player?.displayName || 'Equipo', icon, params,
    };
    const tieKey = `${event.type}:${event.playerId || ''}:${JSON.stringify(event.params)}`;
    let index = top.findIndex((item) => ts > item.ts
      || (ts === item.ts && tieKey < item.tieKey));
    if (index < 0) index = top.length;
    top.splice(index, 0, { ts, tieKey, event });
    if (top.length > 20) top.pop();
  };
  for (const player of players) {
    const dayCounts = new Map();
    for (const pr of player.ledger.records) {
      if (pr.minutesToMerge <= 10) add('fast-merge', pr.mergedAt, player, '⚡', { minutes: Math.round(pr.minutesToMerge) });
      const count = (dayCounts.get(pr.dateKey) || 0) + 1;
      dayCounts.set(pr.dateKey, count);
      if (count === 5 || count === 10) add('combo', pr.mergedAt, player, '🌋', { count });
    }
    for (const achievement of player.achievements) {
      for (const unlock of achievement.unlocked) add('achievement', unlock.at, player, '🎖️', {
        achievementId: achievement.id, tier: unlock.tier,
      });
    }
    for (const event of player.missionEvents) add('mission', event.at, player, '📜', {
      missionId: event.mission.id, xp: event.xp,
    });
    let cumulative = 0;
    let nextLevel = 1;
    for (const event of player.xpEvents) {
      cumulative += event.xp;
      while (nextLevel < LEVELS.length && cumulative >= LEVELS[nextLevel].min) {
        add('level-up', event.at, player, '🏆', { level: LEVELS[nextLevel].number });
        nextLevel += 1;
      }
    }
  }
  for (const boss of bossWeeks.values()) {
    if (boss.halfwayAt) add('boss-half', boss.halfwayAt, null, '👹', { hits: boss.halfwayHits, maxHp: boss.maxHp });
    if (boss.defeatedAt) add('boss-defeated', boss.defeatedAt, null, '⚔️', { bossId: 'balrog' });
  }
  for (const event of duelWins) add('duel-win', event.at, event.winner, '🤺', {
    rivalPlayerId: idFor(event.rival.username), xp: event.xp,
  });
  return top.map((item) => item.event);
}
