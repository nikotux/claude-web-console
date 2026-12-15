import { LEVELS } from './catalog.js';

export function levelFor(totalXp, totalPrs = 0) {
  const xp = Math.max(0, Number(totalXp) || 0);
  const base = LEVELS.find((level) => level.max === null || xp <= level.max) || LEVELS.at(-1);
  const next = LEVELS[base.number] || null;
  return {
    ...base,
    isMax: !next,
    nextLevelProgress: next
      ? { cur: Math.max(0, xp - base.min), max: next.min - base.min, target: next.min, levelId: next.id, label: next.code }
      : { cur: xp, max: xp, target: xp, levelId: null, label: 'MAX' },
  };
}

function compareEvents(left, right) {
  return left.ts - right.ts || left.source.localeCompare(right.source)
    || String(left.mission?.id || left.achievement?.id || left.pr?.number || '')
      .localeCompare(String(right.mission?.id || right.achievement?.id || right.pr?.number || ''));
}

export function mergeEventStreams(streams) {
  const positions = streams.map(() => 0);
  const merged = [];
  while (true) {
    let chosen = -1;
    for (let index = 0; index < streams.length; index += 1) {
      if (positions[index] >= streams[index].length) continue;
      if (chosen < 0 || compareEvents(streams[index][positions[index]], streams[chosen][positions[chosen]]) < 0) {
        chosen = index;
      }
    }
    if (chosen < 0) return merged;
    merged.push(streams[chosen][positions[chosen]]);
    positions[chosen] += 1;
  }
}

function enrichTemporal(event, time) {
  if (event.date && event.week && event.month) return event;
  const keys = time.keysAt(event.ts);
  return { ...event, date: event.date || keys.date, week: event.week || keys.week, month: event.month || keys.month };
}

export function buildXp(ledger, missionEvents, bossEvents, achievementEvents, time, today, currentWeekKey) {
  const streams = [ledger.prXpEvents, missionEvents, bossEvents, achievementEvents]
    .map((events) => events.map((event) => enrichTemporal(event, time)));
  const events = mergeEventStreams(streams);
  const bySource = { prs: 0, missions: 0, boss: 0, achievements: 0, duels: 0 };
  let total = 0;
  let todayXp = 0;
  let weekXp = 0;
  for (const event of events) {
    total += event.xp;
    bySource[event.source] += event.xp;
    if (event.date === today) todayXp += event.xp;
    if (event.week === currentWeekKey) weekXp += event.xp;
  }
  return {
    events,
    xp: { total, today: todayXp, week: weekXp, ...bySource },
    level: levelFor(total, ledger.records.length),
  };
}

export function addDuelXp(player, events, time, today, currentWeekKey) {
  const enriched = events.map((event) => enrichTemporal(event, time));
  player.xpEvents = mergeEventStreams([player.xpEvents, enriched]);
  const earned = enriched.reduce((sum, event) => sum + event.xp, 0);
  player.xp.duels = earned;
  player.xp.total += earned;
  player.xp.today += enriched.filter((event) => event.date === today).reduce((sum, event) => sum + event.xp, 0);
  player.xp.week += enriched.filter((event) => event.week === currentWeekKey).reduce((sum, event) => sum + event.xp, 0);
  player.level = levelFor(player.xp.total, player.ledger.records.length);
}
