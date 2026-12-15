import { getLang, t } from '../../../ui/i18n.js';

function locale() {
  return getLang() === 'en' ? 'en-US' : 'es-CO';
}

export function numericValue(value) {
  if (value === null || value === '') return NaN;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : NaN;
}

export function formatNumber(value, fallback = '—') {
  const parsed = numericValue(value);
  return Number.isFinite(parsed) ? new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(parsed) : fallback;
}

export function shortDate(value) {
  if (!value) return '';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(value))
    ? new Date(`${value}T12:00:00Z`)
    : new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : new Intl.DateTimeFormat(locale(), { dateStyle: 'short', timeZone: 'UTC' }).format(date);
}

export function countdownParts(value) {
  const end = Date.parse(value || '');
  if (!Number.isFinite(end)) return null;
  const remaining = Math.max(0, end - Date.now());
  return {
    d: Math.floor(remaining / 86_400_000),
    h: Math.floor((remaining % 86_400_000) / 3_600_000),
  };
}

export function relativeTime(value, labels = {}) {
  const timestamp = Date.parse(value || '');
  if (!Number.isFinite(timestamp)) return '';
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000));
  if (minutes < (labels.justNowCutoff ?? 1)) return t(labels.nowKey || 'forja.time.now', labels.now || 'ahora');
  if (minutes < 60) return t(labels.minutesKey || 'forja.time.minutes', labels.minutes || 'hace {count} min', { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t(labels.hoursKey || 'forja.time.hours', labels.hours || 'hace {count} h', { count: hours });
  if (hours < 48 && !labels.noYesterday) return t(labels.yesterdayKey || 'forja.time.yesterday', labels.yesterday || 'ayer');
  return t(labels.daysKey || 'forja.time.days', labels.days || 'hace {count} días', { count: Math.floor(hours / 24) });
}
