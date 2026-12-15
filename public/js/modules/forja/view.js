import { getLang, t } from '../../ui/i18n.js';
import { relativeTime } from './ui/format.js';

export { iconNode, node, percent } from './ui/dom.js';

const LEVEL_DEFAULTS = {
  nv1: 'Orco de la mina', nv2: 'Uruk-hai', nv3: 'Capitán de Minas Morgul', nv4: 'Nazgûl',
  nv5: 'Boca de Sauron', nv6: 'Señor de Barad-dûr', nv7: 'El Ojo que Todo lo Ve',
};

export function levelName(level = {}) {
  const number = Math.max(1, Number(level.number) || 1);
  const id = level.id || `nv${number >= 30 ? 7 : Math.ceil(number / 5)}`;
  const fallback = LEVEL_DEFAULTS[id] || level.code || `NV${number}`;
  return t(`forja.level.${id}.name`, fallback);
}

export function levelCode(level = {}) {
  return level.code || `NV${Number(level.number) || 1}`;
}

export function formatSeason(season = {}) {
  if (/^\d{4}-\d{2}$/.test(String(season.key || ''))) {
    const date = new Date(`${season.key}-15T12:00:00Z`);
    return new Intl.DateTimeFormat(getLang() === 'en' ? 'en-US' : 'es-CO', {
      month: 'long', year: 'numeric', timeZone: 'UTC',
    }).format(date);
  }
  return '';
}

export function staleLabel(snapshot = {}) {
  const value = Object.hasOwn(snapshot, 'dataAsOf') ? snapshot.dataAsOf : snapshot.generatedAt;
  if (!Number.isFinite(Date.parse(value || ''))) return t('forja.stale.unknown', 'Datos desactualizados');
  return relativeTime(value, {
    justNowCutoff: 2,
    nowKey: 'forja.stale.justNow', now: 'Datos de hace un momento',
    minutesKey: 'forja.stale.minutes', minutes: 'Datos de hace {count} min',
    hoursKey: 'forja.stale.hours', hours: 'Datos de hace {count} h',
    daysKey: 'forja.stale.days', days: 'Datos de hace {count} días',
    noYesterday: true,
  });
}

export function safeExternalUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:'
      && url.hostname === 'github.com'
      && /^\/Mordor-Staffing\/tolkien\/pull\/\d+$/.test(url.pathname)
      ? url.href
      : null;
  } catch { return null; }
}
