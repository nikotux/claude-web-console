import {
  FORJA_TIMEZONE,
} from './catalog.js';
import { addAchievementRarity, buildAchievements, throneWinsByUsername } from './achievements.js';
import { bossXpEventsFor, buildBossWeeks, publicBoss } from './boss.js';
import { buildDuels } from './duels.js';
import { buildFeed } from './feed.js';
import { buildLedgers } from './ledger.js';
import { leagueForPlayer } from './leagues.js';
import { buildMissions } from './missions.js';
import { buildArena, buildMeSnapshot, currentBusinessStreak } from './snapshots.js';
import { addDuelXp, buildXp } from './xp.js';

function seasonParts(instant, time) {
  const keys = time.keysAt(instant.getTime());
  const [year, month, day] = keys.date.split('-').map(Number);
  return {
    today: keys.date, weekKey: keys.week, monthKey: keys.month,
    public: {
      key: keys.month, year,
      daysLeft: Math.max(0, new Date(Date.UTC(year, month, 0)).getUTCDate() - day),
    },
  };
}

function bestDayCount(records) {
  const counts = new Map();
  for (const record of records) counts.set(record.dateKey, (counts.get(record.dateKey) || 0) + 1);
  return Math.max(0, ...counts.values());
}

function basePlayer(ledger, context) {
  const { season, timeZone, throneWins, bossWeeks, currentBoss, time } = context;
  const missions = buildMissions(ledger, season.weekKey, season.today, timeZone);
  const achievements = buildAchievements(ledger, throneWins.get(ledger.player.username) || [], timeZone);
  const bossEvents = bossXpEventsFor(ledger, bossWeeks);
  const xp = buildXp(ledger, missions.xpEvents, bossEvents, achievements.xpEvents, time, season.today, season.weekKey);
  const weekRecords = ledger.byWeek.get(season.weekKey) || [];
  const contributionIndex = currentBoss.hitters.findIndex((item) => item.playerId === ledger.playerId);
  return {
    ...ledger.player, playerId: ledger.playerId, ledger, xp: xp.xp, xpEvents: xp.events,
    level: xp.level, achievements: achievements.achievements, missionEvents: missions.xpEvents,
    missions: missions.public, boss: currentBoss,
    bossContribution: {
      hits: currentBoss.hitters[contributionIndex]?.hits || 0,
      rank: contributionIndex >= 0 ? contributionIndex + 1 : null,
    },
    week: {
      key: season.weekKey, prs: weekRecords.length,
      lines: weekRecords.reduce((sum, pr) => sum + pr.lines, 0), bestDayCount: bestDayCount(weekRecords),
    },
    seasonCount: ledger.monthCounts.get(season.monthKey) || 0,
    todayCount: ledger.dayCounts.get(season.today) || 0,
    currentStreak: currentBusinessStreak(ledger, season.today),
  };
}

function rankPlayers(players) {
  return players.sort((a, b) => b.seasonCount - a.seasonCount
    || b.ledger.records.length - a.ledger.records.length
    || a.displayName.localeCompare(b.displayName, 'es'))
    .map((player, index) => ({ ...player, rank: index + 1 }));
}

function arenaWatermark(players, values) {
  const dates = players.map((player) => values.get(player.username));
  if (!players.length || !dates.every((value) => typeof value === 'string' && Number.isFinite(Date.parse(value)))) return null;
  return dates.reduce((oldest, value) => (Date.parse(value) < Date.parse(oldest) ? value : oldest));
}

function addThroneMissions(players, snapshots) {
  for (const player of players) {
    const target = player.rank === 1 ? players[1] : players[0];
    snapshots.set(player.username, { ...snapshots.get(player.username), mission: { throne: {
      id: player.rank === 1 ? 'defend-throne' : 'reach-throne',
      targetDisplayName: target?.displayName || null, targetRank: target?.rank || null,
      gap: target ? Math.abs(player.seasonCount - target.seasonCount) : 0,
    } } });
  }
}

function snapshotsFor(players, season, generatedAt, options) {
  const snapshots = new Map(players.map((player) => [player.username, buildMeSnapshot(player, {
    generatedAt, currentMonthKey: season.monthKey,
    fetchedAt: options.fetchedAtByUsername?.get(player.username),
    dataAsOf: options.dataAsOfByUsername?.get(player.username),
    lastAttemptAt: options.lastAttemptAtByUsername?.get(player.username),
    stale: options.staleByUsername?.get(player.username), error: options.errorByUsername?.get(player.username),
  })]));
  addThroneMissions(players, snapshots);
  return snapshots;
}

export function computeForja(players, prsByUsername, options = {}) {
  const timeZone = options.timeZone || FORJA_TIMEZONE;
  const instant = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const generatedAt = instant.toISOString();
  const configuredPlayers = players.map((player) => ({
    ...player, configuredAt: player.configuredAt || generatedAt,
  }));
  const { ledgers, time, idFor } = buildLedgers(configuredPlayers, prsByUsername, timeZone);
  const season = seasonParts(instant, time);
  const throneWins = throneWinsByUsername(ledgers, season.monthKey, timeZone);
  const bosses = buildBossWeeks(ledgers);
  const playersByUsername = new Map(configuredPlayers.map((player) => [player.username, player]));
  const currentBoss = publicBoss(bosses.forWeek(season.weekKey), playersByUsername, idFor);
  const ranked = rankPlayers(ledgers.map((ledger) => basePlayer(ledger, {
    season, timeZone, throneWins, bossWeeks: bosses.weeks, currentBoss, time,
  })));
  const duels = buildDuels(ranked, season.weekKey, timeZone, idFor, options.duelResults);
  for (const player of ranked) {
    addDuelXp(player, duels.rewards.get(player.username), time, season.today, season.weekKey);
    player.duel = duels.byUsername.get(player.username);
    player.league = leagueForPlayer(player, season.monthKey);
  }
  addAchievementRarity(ranked);
  const feed = buildFeed(ranked, bosses.weeks, duels.wins, generatedAt, idFor);
  const snapshots = snapshotsFor(ranked, season, generatedAt, options);
  const arena = buildArena(ranked, {
    generatedAt, dataAsOf: arenaWatermark(ranked, options.dataAsOfByUsername || new Map()),
    stale: ranked.some((player) => Boolean(options.staleByUsername?.get(player.username))),
    season: season.public, boss: currentBoss, feed,
  });
  return { snapshots, arena, duelResults: duels.completed };
}
