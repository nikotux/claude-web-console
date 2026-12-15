import { CHRONICLE_MILESTONES } from './catalog.js';
import { previousBusinessDay, isBusinessDay } from './time.js';

export function deskNumbers(title) {
  return [...String(title).matchAll(/Desk\s*#?(\d+)/gi)].map((match) => Number(match[1]));
}

export function taskNumbers(title) {
  return [...String(title).matchAll(/TASK-(\d+)/g)].map((match) => Number(match[1]));
}

export function currentBusinessStreak(ledger, today) {
  const days = new Set(ledger.byDay.keys());
  let cursor = isBusinessDay(today) && days.has(today) ? today : previousBusinessDay(today);
  let streak = 0;
  while (days.has(cursor)) {
    streak += 1;
    cursor = previousBusinessDay(cursor);
  }
  return streak;
}

function recentPrs(records) {
  return records.slice(-4).reverse().map((pr) => ({
    number: pr.number, title: pr.title, additions: pr.additions, deletions: pr.deletions,
    minutesOpen: Math.round(pr.minutesToMerge), desk: deskNumbers(pr.title)[0] || null,
    mergedAt: pr.mergedAt, url: pr.url,
  }));
}

function chronicleFor(records) {
  const chronicle = CHRONICLE_MILESTONES.filter((value) => value <= records.length).map((value) => {
    const pr = records[value - 1];
    return { milestone: value, achieved: true, date: pr.dateKey, number: pr.number, title: pr.title };
  });
  const pending = CHRONICLE_MILESTONES.find((value) => value > records.length);
  if (pending) chronicle.push({
    milestone: pending, achieved: false, remaining: pending - records.length,
  });
  return chronicle;
}

export function buildMeSnapshot(player, context) {
  const { generatedAt, fetchedAt, dataAsOf, lastAttemptAt, stale, error, currentMonthKey } = context;
  return {
    configured: true, generatedAt, fetchedAt: fetchedAt || null, dataAsOf: dataAsOf || null,
    lastAttemptAt: lastAttemptAt || null, stale: Boolean(stale),
    ...(error ? { lastError: String(error).slice(0, 300) } : {}),
    username: player.username, login: player.login, displayName: player.displayName, initials: player.initials,
    configuredAt: player.configuredAt,
    total: player.ledger.records.length, xp: player.xp, league: player.league, duel: player.duel,
    week: player.week, missions: player.missions, boss: player.boss, bossContribution: player.bossContribution,
    season: { key: currentMonthKey, count: player.seasonCount }, recent: recentPrs(player.ledger.records),
    level: player.level,
    achievements: player.achievements.map((achievement) => {
      const {
        category, emblem, unit, better, thresholds, name, descs, ...dynamic
      } = achievement;
      return dynamic;
    }),
    showcase: player.showcase,
    chronicle: chronicleFor(player.ledger.records), rank: player.rank, currentStreak: player.currentStreak,
    prs: player.ledger.records.map((record) => {
      const {
        ts, dateKey, weekKey, monthKey, lines, minutesToMerge, localHour, businessDay, playerId, ...pr
      } = record;
      return pr;
    }),
  };
}

function publicPlayers(players) {
  return players.map((player) => ({
    playerId: player.playerId, displayName: player.displayName, initials: player.initials,
    seasonCount: player.seasonCount, total: player.ledger.records.length, xp: player.xp.total,
    league: { id: player.league.id, seasonXp: player.league.seasonXp },
    level: { id: player.level.id, number: player.level.number }, rank: player.rank,
    showcase: player.showcase.map((id) => {
      const item = player.achievements.find((achievement) => achievement.id === id);
      return { id, tierIndex: item.tierIndex, emblem: item.emblem };
    }),
  }));
}

export function buildArena(players, context) {
  const { generatedAt, dataAsOf, stale, season, boss, feed } = context;
  const publicRoster = publicPlayers(players);
  const gaps = publicRoster.slice(0, 2).map((player, index) => {
    const next = publicRoster[index + 1];
    return next ? { fromRank: player.rank, toRank: next.rank, value: Math.max(0, player.seasonCount - next.seasonCount) } : null;
  }).filter(Boolean);
  const mvp = [...players].sort((a, b) => b.todayCount - a.todayCount || a.rank - b.rank)[0];
  return {
    generatedAt, dataAsOf, stale, season, players: publicRoster, boss, feed, gaps,
    mvp: mvp?.todayCount > 0 ? { displayName: mvp.displayName, initials: mvp.initials, count: mvp.todayCount } : null,
  };
}
