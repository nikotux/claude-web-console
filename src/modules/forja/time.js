import { FORJA_TIMEZONE, MISSIONS_EPOCH_WEEK } from './catalog.js';

const DAY_MS = 86_400_000;
const BOGOTA_OFFSET_MS = 5 * 60 * 60 * 1000;
const formatters = new Map();

function formatterFor(timeZone) {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

function partsForTimestamp(timestamp, timeZone) {
  if (timeZone === FORJA_TIMEZONE) {
    const value = new Date(timestamp - BOGOTA_OFFSET_MS);
    return {
      year: value.getUTCFullYear(), month: value.getUTCMonth() + 1, day: value.getUTCDate(),
      hour: value.getUTCHours(), minute: value.getUTCMinutes(), second: value.getUTCSeconds(),
    };
  }
  const parts = {};
  for (const part of formatterFor(timeZone).formatToParts(new Date(timestamp))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return parts;
}

export function utcDayFromKey(key) {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

export function addCalendarDays(key, amount) {
  const value = utcDayFromKey(key);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

export function isoWeekKeyFromDateKey(key) {
  const [year, month, day] = key.split('-').map(Number);
  return isoWeekKeyFromParts(year, month, day);
}

function isoWeekKeyFromParts(year, month, day) {
  const value = new Date(Date.UTC(year, month - 1, day));
  const weekday = value.getUTCDay() || 7;
  value.setUTCDate(value.getUTCDate() + 4 - weekday);
  const weekYear = value.getUTCFullYear();
  const start = Date.UTC(weekYear, 0, 1);
  const week = Math.ceil((((value.getTime() - start) / DAY_MS) + 1) / 7);
  return `${weekYear}-W${String(week).padStart(2, '0')}`;
}

export function mondayKeyForIsoWeek(weekKey) {
  const match = /^(\d{4})-W(\d{2})$/.exec(weekKey);
  if (!match) throw new Error(`Clave de semana ISO inválida: ${weekKey}`);
  const fourth = new Date(Date.UTC(Number(match[1]), 0, 4));
  fourth.setUTCDate(fourth.getUTCDate() - (fourth.getUTCDay() || 7) + 1 + ((Number(match[2]) - 1) * 7));
  return fourth.toISOString().slice(0, 10);
}

export function shiftedIsoWeekKey(weekKey, amount) {
  return isoWeekKeyFromDateKey(addCalendarDays(mondayKeyForIsoWeek(weekKey), amount * 7));
}

export function instantForDateKey(key, timeZone = FORJA_TIMEZONE) {
  const [year, month, day] = key.split('-').map(Number);
  const target = Date.UTC(year, month - 1, day);
  if (timeZone === FORJA_TIMEZONE) return target + BOGOTA_OFFSET_MS;
  let guess = target;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = partsForTimestamp(guess, timeZone);
    const represented = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    const next = guess + target - represented;
    if (next === guess) break;
    guess = next;
  }
  return guess;
}

export function weekStartMs(weekKey, timeZone = FORJA_TIMEZONE) {
  return instantForDateKey(mondayKeyForIsoWeek(weekKey), timeZone);
}

export function weekEndMs(weekKey, timeZone = FORJA_TIMEZONE) {
  return instantForDateKey(addCalendarDays(mondayKeyForIsoWeek(weekKey), 7), timeZone);
}

export function weekEndAt(weekKey, timeZone = FORJA_TIMEZONE) {
  return new Date(weekEndMs(weekKey, timeZone)).toISOString();
}

export function monthStartMs(monthKey, timeZone = FORJA_TIMEZONE) {
  return instantForDateKey(`${monthKey}-01`, timeZone);
}

export function previousMonthKey(key) {
  const [year, month] = key.split('-').map(Number);
  const value = new Date(Date.UTC(year, month - 2, 1));
  return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function isBusinessDay(key) {
  const weekday = utcDayFromKey(key).getUTCDay();
  return weekday >= 1 && weekday <= 5;
}

export function previousBusinessDay(key) {
  let cursor = addCalendarDays(key, -1);
  while (!isBusinessDay(cursor)) cursor = addCalendarDays(cursor, -1);
  return cursor;
}

export function nextBusinessDay(key) {
  let cursor = addCalendarDays(key, 1);
  while (!isBusinessDay(cursor)) cursor = addCalendarDays(cursor, 1);
  return cursor;
}

export function createTimeContext(timeZone = FORJA_TIMEZONE) {
  const cache = new Map();
  const keysAt = (timestamp) => {
    let value = cache.get(timestamp);
    if (value) return value;
    const parts = partsForTimestamp(timestamp, timeZone);
    const date = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
    const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
    value = {
      date,
      week: isoWeekKeyFromParts(parts.year, parts.month, parts.day),
      month: date.slice(0, 7),
      localHour: parts.hour,
      businessDay: weekday >= 1 && weekday <= 5,
    };
    cache.set(timestamp, value);
    return value;
  };
  return { timeZone, keysAt, cache };
}

export function dateKey(date, timeZone = FORJA_TIMEZONE) {
  return createTimeContext(timeZone).keysAt(date.getTime()).date;
}

export function monthKey(date, timeZone = FORJA_TIMEZONE) {
  return createTimeContext(timeZone).keysAt(date.getTime()).month;
}

export function nextMondayResetAt(today, timeZone = FORJA_TIMEZONE) {
  const weekday = utcDayFromKey(today).getUTCDay() || 7;
  return new Date(instantForDateKey(addCalendarDays(today, 8 - weekday), timeZone)).toISOString();
}

export function achievementEpochMs(timeZone = FORJA_TIMEZONE) {
  return weekStartMs(MISSIONS_EPOCH_WEEK, timeZone);
}
