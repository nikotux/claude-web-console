import { MISSION_GROUPS, MISSIONS_EPOCH_WEEK } from './catalog.js';
import { nextMondayResetAt } from './time.js';

export function fnv1a(value) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function weeklyMissionsFor(weekKey) {
  const hash = fnv1a(String(weekKey));
  return MISSION_GROUPS.map((group, index) => {
    const mission = group[(hash >>> index) & 1];
    return { ...mission };
  });
}

function updateValues(values, record, dayCounts, distinctDays) {
  values['merge-5'] += 1;
  const dayCount = (dayCounts.get(record.dateKey) || 0) + 1;
  dayCounts.set(record.dateKey, dayCount);
  values['combo-3'] = Math.max(values['combo-3'], dayCount);
  if (record.lines < 50) values.surgical += 1;
  if (record.lines >= 300) values['big-work'] += 1;
  distinctDays.add(record.dateKey);
  values['days-3'] = distinctDays.size;
  if (record.localHour < 10) values['early-bird'] += 1;
}

export function missionEventsForWeek(records, weekKey) {
  const pending = new Map(weeklyMissionsFor(weekKey).map((item) => [item.id, item]));
  const values = { 'merge-5': 0, 'combo-3': 0, surgical: 0, 'big-work': 0, 'days-3': 0, 'early-bird': 0 };
  const dayCounts = new Map();
  const distinctDays = new Set();
  const events = [];
  for (const record of records) {
    updateValues(values, record, dayCounts, distinctDays);
    for (const [id, mission] of pending) {
      if (values[id] < mission.max) continue;
      events.push({
        source: 'missions', at: record.mergedAt, ts: record.ts, date: record.dateKey,
        week: record.weekKey, month: record.monthKey, xp: mission.xp, mission,
      });
      pending.delete(id);
    }
  }
  return events;
}

export function evaluateMissions(records, weekKey) {
  const values = { 'merge-5': 0, 'combo-3': 0, surgical: 0, 'big-work': 0, 'days-3': 0, 'early-bird': 0 };
  const dayCounts = new Map();
  const distinctDays = new Set();
  for (const record of records) updateValues(values, record, dayCounts, distinctDays);
  return weeklyMissionsFor(weekKey).map((mission) => {
    const cur = Math.min(mission.max, values[mission.id] || 0);
    return { ...mission, cur, done: cur >= mission.max };
  });
}

export function buildMissions(ledger, currentWeekKey, today, timeZone) {
  const xpEvents = [];
  for (const [weekKey, records] of ledger.byWeek) {
    if (weekKey >= MISSIONS_EPOCH_WEEK) xpEvents.push(...missionEventsForWeek(records, weekKey));
  }
  const list = evaluateMissions(ledger.byWeek.get(currentWeekKey) || [], currentWeekKey);
  const currentXp = xpEvents.filter((event) => event.week === currentWeekKey)
    .reduce((sum, event) => sum + event.xp, 0);
  return {
    xpEvents,
    public: {
      weekKey: currentWeekKey, resetsAt: nextMondayResetAt(today, timeZone), list,
      doneCount: list.filter((item) => item.done).length,
      xpEarned: currentWeekKey >= MISSIONS_EPOCH_WEEK ? currentXp : 0,
    },
  };
}
