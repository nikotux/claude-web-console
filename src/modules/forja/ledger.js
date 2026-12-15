import { createHash } from 'node:crypto';
import { createTimeContext } from './time.js';

function createPlayerIdResolver() {
  const cache = new Map();
  return (username) => {
    let id = cache.get(username);
    if (!id) {
      id = createHash('sha1').update(`forja:${username}`).digest('hex').slice(0, 12);
      cache.set(username, id);
    }
    return id;
  };
}

const sharedPlayerIdFor = createPlayerIdResolver();

export function playerIdFor(username) {
  return sharedPlayerIdFor(username);
}

export function normalizePr(pr, player, attributedFrom = 'author') {
  const number = Number(pr?.number);
  const mergedAt = typeof pr?.mergedAt === 'string' ? pr.mergedAt : null;
  const ts = Date.parse(mergedAt || '');
  if (!Number.isSafeInteger(number) || !Number.isFinite(ts)) return null;
  const createdAt = typeof pr?.createdAt === 'string' && Number.isFinite(Date.parse(pr.createdAt))
    ? pr.createdAt : mergedAt;
  return {
    number, title: String(pr?.title || ''), mergedAt, createdAt,
    additions: Math.max(0, Number(pr?.additions) || 0),
    deletions: Math.max(0, Number(pr?.deletions) || 0),
    headRefName: String(pr?.headRefName || ''),
    url: typeof pr?.url === 'string' ? pr.url : null,
    mergeCommitOid: typeof pr?.mergeCommitOid === 'string'
      ? pr.mergeCommitOid : (typeof pr?.mergeCommit?.oid === 'string' ? pr.mergeCommit.oid : null),
    headRefOid: typeof pr?.headRefOid === 'string' ? pr.headRefOid : null,
    playerLogin: player.login,
    attributedFrom,
  };
}

function addToMapArray(map, key, value) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function increment(map, key, amount = 1) {
  map.set(key, (map.get(key) || 0) + amount);
}

function xpForPosition(lines, position) {
  const bonus = lines < 50 ? 10 : (lines < 300 ? 15 : (lines < 1000 ? 25 : 35));
  const multiplier = position <= 3 ? 1 : (position <= 6 ? 0.5 : 0.25);
  return Math.round((20 + bonus) * multiplier);
}

function buildLedger(player, rawPrs, time, playerId) {
  const parsed = [];
  for (const pr of Array.isArray(rawPrs) ? rawPrs : []) {
    const ts = Date.parse(pr?.mergedAt || '');
    if (Number.isFinite(ts)) parsed.push({ pr, ts });
  }
  parsed.sort((a, b) => a.ts - b.ts || (Number(a.pr.number) || 0) - (Number(b.pr.number) || 0));
  const byDay = new Map();
  const byWeek = new Map();
  const byMonth = new Map();
  const dayCounts = new Map();
  const weekCounts = new Map();
  const monthCounts = new Map();
  const records = [];
  const prXpEvents = [];
  let prXp = 0;
  for (const { pr, ts } of parsed) {
    const keys = time.keysAt(ts);
    const lines = Math.max(0, Number(pr.additions) || 0) + Math.max(0, Number(pr.deletions) || 0);
    const createdTs = Date.parse(pr.createdAt || '');
    const record = {
      ...pr, ts, dateKey: keys.date, weekKey: keys.week, monthKey: keys.month,
      lines, minutesToMerge: Math.max(0, (ts - (Number.isFinite(createdTs) ? createdTs : ts)) / 60_000),
      localHour: keys.localHour, businessDay: keys.businessDay, playerId,
    };
    records.push(record);
    addToMapArray(byDay, keys.date, record);
    addToMapArray(byWeek, keys.week, record);
    addToMapArray(byMonth, keys.month, record);
    increment(dayCounts, keys.date);
    increment(weekCounts, keys.week);
    increment(monthCounts, keys.month);
    const xp = xpForPosition(lines, dayCounts.get(keys.date));
    prXp += xp;
    prXpEvents.push({ source: 'prs', at: record.mergedAt, ts, date: keys.date, week: keys.week, month: keys.month, xp, pr: record });
  }
  return {
    player, playerId, records, byDay, byWeek, byMonth, dayCounts, weekCounts, monthCounts,
    prXp, prXpEvents, firstEventTs: records[0]?.ts ?? Infinity,
  };
}

export function buildLedgers(players, prsByUsername, timeZone) {
  const time = createTimeContext(timeZone);
  const idFor = createPlayerIdResolver();
  const ledgers = players.map((player) => buildLedger(
    player, prsByUsername.get(player.username), time, idFor(player.username),
  ));
  return { ledgers, time, idFor };
}

