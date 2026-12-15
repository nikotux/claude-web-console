import { BOSS_REWARD_XP, MISSIONS_EPOCH_WEEK } from './catalog.js';
import { shiftedIsoWeekKey } from './time.js';

export function buildBossWeeks(ledgers) {
  const raw = new Map();
  for (const ledger of ledgers) {
    for (const [weekKey, records] of ledger.byWeek) {
      let week = raw.get(weekKey);
      if (!week) {
        week = { hits: 0, hitsByUsername: new Map(), records: [] };
        raw.set(weekKey, week);
      }
      week.hits += records.length;
      week.hitsByUsername.set(ledger.player.username, records.length);
      for (const record of records) week.records.push({ ...record, username: ledger.player.username });
    }
  }
  const result = new Map();
  const forWeek = (weekKey) => {
    if (result.has(weekKey)) return result.get(weekKey);
    const week = raw.get(weekKey) || { hits: 0, hitsByUsername: new Map(), records: [] };
    const history = Array.from({ length: 4 }, (_, index) => raw.get(shiftedIsoWeekKey(weekKey, -index - 1))?.hits || 0);
    const maxHp = history.some(Boolean) ? Math.max(20, Math.round(1.1 * history.reduce((a, b) => a + b, 0) / 4)) : 20;
    week.records.sort((a, b) => a.ts - b.ts || a.number - b.number || a.username.localeCompare(b.username));
    const halfwayHits = Math.ceil(maxHp / 2);
    const boss = {
      weekKey, maxHp, hits: week.hits, hp: Math.max(0, maxHp - week.hits),
      defeated: week.hits >= maxHp,
      halfwayHits, halfwayAt: week.records[halfwayHits - 1]?.mergedAt || null,
      defeatedAt: week.records[maxHp - 1]?.mergedAt || null,
      hitsByUsername: week.hitsByUsername,
    };
    result.set(weekKey, boss);
    return boss;
  };
  for (const weekKey of raw.keys()) forWeek(weekKey);
  return { weeks: result, forWeek };
}

export function publicBoss(boss, playersByUsername, idFor) {
  const hitters = [...boss.hitsByUsername].map(([username, hits]) => {
    const player = playersByUsername.get(username);
    return player ? { playerId: idFor(username), displayName: player.displayName, initials: player.initials, hits } : null;
  }).filter(Boolean).sort((a, b) => b.hits - a.hits || a.displayName.localeCompare(b.displayName, 'es'));
  return {
    id: 'balrog', weekKey: boss.weekKey, maxHp: boss.maxHp, hits: boss.hits, hp: boss.hp,
    defeated: boss.defeated, defeatedAt: boss.defeatedAt, rewardXp: BOSS_REWARD_XP, hitters,
  };
}

export function bossXpEventsFor(ledger, bossWeeks) {
  const events = [];
  for (const weekKey of ledger.byWeek.keys()) {
    if (weekKey < MISSIONS_EPOCH_WEEK) continue;
    const boss = bossWeeks.get(weekKey);
    if (!boss?.defeatedAt) continue;
    const ts = Date.parse(boss.defeatedAt);
    events.push({ source: 'boss', at: boss.defeatedAt, ts, xp: BOSS_REWARD_XP, weekKey });
  }
  return events.sort((a, b) => a.ts - b.ts);
}
