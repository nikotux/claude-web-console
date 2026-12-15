import {
  ACHIEVEMENTS, ACHIEVEMENTS_BY_ID, ACHIEVEMENT_TIERS, ACHIEVEMENT_XP,
} from './catalog.js';
import { achievementEpochMs, monthStartMs, nextBusinessDay } from './time.js';

function reached(spec, value, tierIndex) {
  if (!Number.isFinite(value)) return false;
  return spec.better === 'lower' ? value < spec.thresholds[tierIndex] : value >= spec.thresholds[tierIndex];
}

function progress(spec, value, tierIndex) {
  if (tierIndex >= ACHIEVEMENT_TIERS.length - 1) return { cur: 1, max: 1 };
  if (spec.better === 'higher') {
    const max = spec.thresholds[tierIndex + 1];
    return { cur: Math.min(max, Math.max(0, Number(value) || 0)), max };
  }
  if (!Number.isFinite(value)) return { cur: 0, max: 1 };
  const target = spec.thresholds[tierIndex + 1];
  const start = tierIndex >= 0 ? spec.thresholds[tierIndex] : spec.thresholds[0] * 2;
  const max = Math.max(1, start - target);
  return { cur: Math.min(max, Math.max(0, start - value)), max };
}

function stateMap() {
  return new Map(ACHIEVEMENTS.map((spec) => [spec.id, {
    value: spec.better === 'lower' ? null : 0, unlocked: [],
  }]));
}

function record(states, id, value, at) {
  const spec = ACHIEVEMENTS_BY_ID.get(id);
  const state = states.get(id);
  state.value = value;
  while (state.unlocked.length < ACHIEVEMENT_TIERS.length && reached(spec, value, state.unlocked.length)) {
    state.unlocked.push({ tier: ACHIEVEMENT_TIERS[state.unlocked.length], at });
  }
}

function scanPersonal(records) {
  const states = stateMap();
  const rolling = [];
  const weeks = new Set();
  const businessDays = new Set();
  const dayCounts = new Map();
  const monthCounts = new Map();
  const smallMonthCounts = new Map();
  let rollingStart = 0;
  let fastest = Infinity;
  let bestHour = 0;
  let lastBusinessDay = null;
  let businessRun = 0;
  let bestBusinessRun = 0;
  let tiny = 0;
  let biggest = 0;
  for (let index = 0; index < records.length; index += 1) {
    const pr = records[index];
    fastest = Math.min(fastest, pr.minutesToMerge);
    record(states, 'alas-nazgul', fastest, pr.mergedAt);
    rolling.push(pr.ts);
    while (rolling[rollingStart] < pr.ts - 3_600_000) rollingStart += 1;
    bestHour = Math.max(bestHour, rolling.length - rollingStart);
    record(states, 'relampago', bestHour, pr.mergedAt);
    if (pr.businessDay && !businessDays.has(pr.dateKey)) {
      businessDays.add(pr.dateKey);
      businessRun = lastBusinessDay && nextBusinessDay(lastBusinessDay) === pr.dateKey ? businessRun + 1 : 1;
      lastBusinessDay = pr.dateKey;
      bestBusinessRun = Math.max(bestBusinessRun, businessRun);
      record(states, 'vigilia', bestBusinessRun, pr.mergedAt);
    }
    if (!weeks.has(pr.weekKey)) {
      weeks.add(pr.weekKey);
      record(states, 'llama', weeks.size, pr.mergedAt);
    }
    if (pr.lines < 50) {
      const value = (smallMonthCounts.get(pr.monthKey) || 0) + 1;
      smallMonthCounts.set(pr.monthKey, value);
      record(states, 'daga', Math.max(value, states.get('daga').value), pr.mergedAt);
    }
    if (pr.lines < 20) record(states, 'lupa', ++tiny, pr.mergedAt);
    const day = (dayCounts.get(pr.dateKey) || 0) + 1;
    dayCounts.set(pr.dateKey, day);
    record(states, 'erupcion', Math.max(day, states.get('erupcion').value), pr.mergedAt);
    const month = (monthCounts.get(pr.monthKey) || 0) + 1;
    monthCounts.set(pr.monthKey, month);
    record(states, 'legion', Math.max(month, states.get('legion').value), pr.mergedAt);
    record(states, 'centenario', index + 1, pr.mergedAt);
    biggest = Math.max(biggest, pr.lines);
    record(states, 'troll', biggest, pr.mergedAt);
  }
  return states;
}

function nextMonthAt(month, timeZone) {
  const [year, number] = month.split('-').map(Number);
  const next = number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, '0')}`;
  return new Date(monthStartMs(next, timeZone)).toISOString();
}

export function throneWinsByUsername(ledgers, currentMonthKey, timeZone) {
  const counts = new Map();
  for (const ledger of ledgers) {
    for (const [month, records] of ledger.byMonth) {
      if (month >= currentMonthKey) continue;
      if (!counts.has(month)) counts.set(month, new Map());
      counts.get(month).set(ledger.player.username, records.length);
    }
  }
  const wins = new Map(ledgers.map((ledger) => [ledger.player.username, []]));
  for (const [month, monthCounts] of [...counts].sort(([a], [b]) => a.localeCompare(b))) {
    const top = Math.max(...monthCounts.values());
    for (const ledger of ledgers) {
      if ((monthCounts.get(ledger.player.username) || 0) === top) {
        wins.get(ledger.player.username).push({ month, at: nextMonthAt(month, timeZone) });
      }
    }
  }
  return wins;
}

export function buildAchievements(ledger, throneWins, timeZone) {
  const states = scanPersonal(ledger.records);
  for (const win of throneWins) record(states, 'trono', states.get('trono').value + 1, win.at);
  const achievements = ACHIEVEMENTS.map((spec) => {
    const state = states.get(spec.id);
    const tierIndex = state.unlocked.length - 1;
    return {
      ...spec, value: state.value, tierIndex,
      tier: tierIndex >= 0 ? ACHIEVEMENT_TIERS[tierIndex] : null,
      unlocked: state.unlocked,
      next: tierIndex < 3 ? { tier: ACHIEVEMENT_TIERS[tierIndex + 1], threshold: spec.thresholds[tierIndex + 1] } : null,
      progress: progress(spec, state.value, tierIndex),
    };
  });
  const epoch = achievementEpochMs(timeZone);
  const xpEvents = [];
  for (const achievement of achievements) {
    achievement.unlocked.forEach((unlock, tierIndex) => {
      const ts = Date.parse(unlock.at);
      if (ts >= epoch) xpEvents.push({
        source: 'achievements', at: unlock.at, ts, xp: ACHIEVEMENT_XP[tierIndex], achievement, tier: unlock.tier,
      });
    });
  }
  xpEvents.sort((a, b) => a.ts - b.ts || a.achievement.id.localeCompare(b.achievement.id));
  return { achievements, xpEvents };
}

export function addAchievementRarity(players) {
  const counts = ACHIEVEMENTS.map(() => [0, 0, 0, 0]);
  for (const player of players) player.achievements.forEach((item, index) => {
    for (let tier = 0; tier <= item.tierIndex; tier += 1) counts[index][tier] += 1;
  });
  for (const player of players) {
    player.achievements = player.achievements.map((item, index) => ({
      ...item,
      holdersPct: Object.fromEntries(ACHIEVEMENT_TIERS.map((tier, tierIndex) => [
        tier, players.length ? Math.round(100 * counts[index][tierIndex] / players.length) : 0,
      ])),
    }));
    player.showcase = player.achievements.filter((item) => item.tierIndex >= 0)
      .sort((a, b) => b.tierIndex - a.tierIndex
        || a.holdersPct[a.tier] - b.holdersPct[b.tier]
        || ACHIEVEMENTS_BY_ID.get(a.id).index - ACHIEVEMENTS_BY_ID.get(b.id).index)
      .slice(0, 3).map((item) => item.id);
  }
}
