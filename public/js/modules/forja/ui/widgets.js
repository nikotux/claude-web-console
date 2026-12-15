import { t } from '../../../ui/i18n.js';
import { node, percent } from './dom.js';

const TIERS = ['bronce', 'plata', 'oro', 'epico'];

function safeIndex(value, maximum) {
  const parsed = Math.trunc(Number(value));
  return Number.isFinite(parsed) ? Math.max(0, Math.min(maximum, parsed)) : 0;
}

export function tierInfo(achievement = {}) {
  const raw = achievement.tierIndex;
  const parsed = Number(raw);
  const index = raw !== null && raw !== '' && Number.isInteger(parsed) && parsed >= -1 && parsed <= 3
    ? parsed
    : TIERS.indexOf(achievement.tier);
  const labels = [
    t('forja.achievements.tier.bronze', 'BRONCE'),
    t('forja.achievements.tier.silver', 'PLATA'),
    t('forja.achievements.tier.gold', 'ORO'),
    t('forja.achievements.tier.epic', 'ÉPICO'),
  ];
  return { id: TIERS[index] || null, index, label: labels[index] || t('forja.achievements.tier.locked', 'BLOQUEADO') };
}

export function badge({ tierIndex = -1, emblem = 0, size = 1, locked = false } = {}) {
  const currentTier = tierIndex === null || tierIndex === '' ? -1 : Number(tierIndex);
  const frameIndex = currentTier >= 0 && currentTier <= 3 ? Math.trunc(currentTier) : 4;
  const badgeNode = node('span', `fj-achievement-badge fj-achievement-badge--${size === 2 ? 2 : 1}`);
  badgeNode.setAttribute('aria-hidden', 'true');
  const frame = node('span', 'fj-achievement-badge__frame');
  frame.style.setProperty('--fj-frame-position', `${frameIndex * 25}%`);
  const emblemLayer = node('span', `fj-achievement-badge__emblem${locked ? ' fj-achievement-badge__emblem--locked' : ''}`);
  emblemLayer.style.setProperty('--fj-emblem-position', `${safeIndex(emblem, 10) * 10}%`);
  badgeNode.append(frame, emblemLayer);
  return badgeNode;
}

export function xpProgress(data = {}) {
  const level = data.level || {};
  const progress = level.nextLevelProgress;
  if (Number(level.number) >= 30 || progress?.label === 'MAX') {
    return { current: 1, maximum: 1, label: t('forja.salon.maxLevel', 'MAX'), maxed: true };
  }
  return progress ? { current: Math.max(0, Number(progress.cur) || 0), maximum: Math.max(1, Number(progress.max) || 1), maxed: false } : null;
}

export function segmentedBar({ current = 0, maximum = 1, segments = 10, className = '', filledClass = '', cssFill = false } = {}) {
  const track = node('div', className);
  const count = Math.max(1, Math.trunc(Number(segments)) || 1);
  const fill = percent(current, maximum) / 100 * count;
  track.setAttribute('role', 'progressbar');
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', String(maximum));
  track.setAttribute('aria-valuenow', String(Math.min(Number(current) || 0, Number(maximum) || 0)));
  for (let index = 0; index < count; index += 1) {
    const segment = node('i', index < Math.floor(fill) ? filledClass : '');
    if (cssFill) segment.style.setProperty('--fj-fill', `${Math.max(0, Math.min(1, fill - index)) * 100}%`);
    track.appendChild(segment);
  }
  return track;
}
