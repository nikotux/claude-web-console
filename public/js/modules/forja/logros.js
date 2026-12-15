import { t } from '../../ui/i18n.js';
import { request } from './api.js';
import {
  achievementCategory, achievementDescription, achievementName, achievementUnit,
} from './catalog.js';
import { formatNumber, numericValue, shortDate } from './ui/format.js';
import { badge, segmentedBar, tierInfo } from './ui/widgets.js';
import { node } from './view.js';

const TIERS = ['bronce', 'plata', 'oro', 'epico'];

function achievementProgress(achievement, tierIndex) {
  if (achievement?.spec?.better === 'lower') {
    const value = numericValue(achievement.value);
    const thresholds = Array.isArray(achievement.spec.thresholds) ? achievement.spec.thresholds.map(numericValue) : [];
    const previous = tierIndex >= 0 ? thresholds[tierIndex] : thresholds[0] * 2;
    const next = thresholds[tierIndex + 1];
    const range = previous - next;
    const fill = Number.isFinite(value) && Number.isFinite(previous) && Number.isFinite(next) && range > 0
      ? Math.max(0, Math.min(1, (previous - value) / range))
      : tierIndex >= TIERS.length - 1 ? 1 : 0;
    return { current: fill, maximum: 1, fill, value, next, lower: true };
  }
  const progress = achievement?.progress || {};
  const current = Math.max(0, Number.isFinite(Number(progress.cur)) ? Number(progress.cur) : Number(achievement?.value) || 0);
  const maximum = Math.max(0, Number.isFinite(Number(progress.max)) ? Number(progress.max) : 0);
  const fill = maximum > 0 ? Math.max(0, Math.min(1, current / maximum)) : 0;
  return { current, maximum, fill, lower: false };
}

function segmentedProgress(achievement) {
  const progress = achievementProgress(achievement, tierInfo(achievement).index);
  const {
    current, maximum, fill, value, next, lower,
  } = progress;
  const wrap = node('span', 'fj-achievement-progress');
  const segmentCount = !lower && maximum > 0 && maximum <= 10 && Number.isInteger(maximum) ? maximum : 10;
  const track = segmentedBar({ current: fill, maximum: 1, segments: segmentCount, className: 'fj-achievement-progress__track', filledClass: 'fj-achievement-progress__filled' });
  const unit = achievementUnit(achievement.spec.unit);
  const label = lower
    ? Number.isFinite(next)
      ? t('forja.achievements.progressLower', '{value} {unit} → meta {next} {unit}', { value: formatNumber(value), next: formatNumber(next), unit })
      : t('forja.achievements.threshold', '{value} {unit}', { value: formatNumber(value), unit }).trim()
    : `${formatNumber(current)}/${maximum > 0 ? formatNumber(maximum) : '—'}`;
  wrap.append(track, node('b', '', label));
  return wrap;
}

function seenTiers(me, achievements) {
  const username = String(me?.username || me?.login || 'me');
  const key = `cwc.forja.seenTiers.${username}`;
  const current = Object.fromEntries(achievements.map((achievement) => {
    return [achievement.id, tierInfo(achievement).index];
  }));
  let stored;
  try {
    stored = localStorage.getItem(key);
  } catch {
    return { fresh: new Set(), remember: () => undefined };
  }
  let previous = null;
  try { previous = stored === null ? null : JSON.parse(stored); } catch { /* Se reemplaza el valor inválido. */ }
  const fresh = !previous || typeof previous !== 'object' || Array.isArray(previous)
    ? new Set()
    : new Set(achievements
      .filter((achievement) => tierInfo(achievement).index >= 0
        && tierInfo(achievement).index > Number(previous[achievement.id] ?? -1))
      .map((achievement) => achievement.id));
  return {
    fresh,
    remember: () => { try { localStorage.setItem(key, JSON.stringify(current)); } catch { /* Puede estar bloqueado. */ } },
  };
}

function achievementCard(achievement, isNew) {
  const tier = tierInfo(achievement);
  const card = node('button', 'fj-achievement-card');
  card.type = 'button';
  card.dataset.achievementId = achievement.id || '';
  card.setAttribute('aria-label', `${achievement.displayName} · ${tier.label}`);
  card.setAttribute('aria-pressed', 'false');
  if (isNew) card.appendChild(node('span', 'fj-achievement-new', t('forja.achievements.new', '¡NUEVO!')));
  card.append(
    badge({ tierIndex: tier.index, emblem: achievement.spec.emblem, size: 1, locked: tier.index < 0 }),
    node('span', 'fj-achievement-card__tier', tier.label),
  );
  if (achievement.next || tier.index < 0) card.appendChild(segmentedProgress(achievement));
  return card;
}

function ownershipText(achievement, tierIndex) {
  const tier = TIERS[tierIndex] || TIERS[0];
  const pct = numericValue(achievement.holdersPct?.[tier]);
  if (!Number.isFinite(pct)) return '';
  if (pct >= 100) return t('forja.achievements.holders.all', 'Todo el equipo la tiene');
  if (pct === 0) return t('forja.achievements.holders.none', 'Nadie del equipo la tiene todavía');
  const formattedPct = formatNumber(pct);
  if (pct <= 50) {
    return t('forja.achievements.holders.rare', 'Solo {pct}% del equipo la tiene', { pct: formattedPct });
  }
  return t('forja.achievements.holders.common', '{pct}% del equipo la tiene', { pct: formattedPct });
}

function tierLadder(achievement, tierIndex) {
  const ladder = node('div', 'fj-achievement-ladder');
  const unlocked = new Map((Array.isArray(achievement.unlocked) ? achievement.unlocked : [])
    .map((item) => [item?.tier, item?.at]));
  TIERS.forEach((tier, index) => {
    const item = node('div', `fj-achievement-ladder__item${index <= tierIndex ? ' fj-achievement-ladder__item--unlocked' : ''}`);
    const badgeWrap = node('span', 'fj-achievement-ladder__badge');
    badgeWrap.appendChild(badge({ tierIndex: index, emblem: achievement.spec.emblem, size: 1, locked: index > tierIndex }));
    const threshold = achievement.spec.thresholds?.[index];
    const thresholdText = threshold === undefined || threshold === null
      ? '—'
      : t('forja.achievements.threshold', '{value} {unit}', { value: formatNumber(threshold), unit: achievementUnit(achievement.spec.unit) }).trim();
    const date = shortDate(unlocked.get(tier));
    item.append(
      badgeWrap,
      node('strong', '', tierInfo({ tierIndex: index }).label),
      node('span', '', thresholdText),
      node('small', '', date || t('forja.achievements.notUnlocked', 'Sin desbloquear')),
    );
    ladder.appendChild(item);
  });
  return ladder;
}

function detailDescription(achievement, tierIndex, catalog) {
  const descriptionIndex = tierIndex >= 0 ? tierIndex : 0;
  const threshold = achievement.spec.thresholds?.[descriptionIndex];
  if (threshold !== undefined) {
    return achievementDescription(achievement.id, formatNumber(threshold), catalog);
  }
  if (achievement.next) {
    return t('forja.achievements.nextGoal', 'Próxima meta: {value} {unit}', {
      value: formatNumber(achievement.spec.thresholds?.[tierIndex + 1]), unit: achievementUnit(achievement.spec.unit),
    }).trim();
  }
  return t('forja.achievements.noDescription', 'Seguí forjando para descubrir este logro.');
}

function renderDetail(root, achievement, state, ctx) {
  root.textContent = '';
  if (!achievement) {
    root.appendChild(node('p', 'fj-achievements-empty', t('forja.achievements.empty', 'Tus logros aparecerán con la próxima actualización.')));
    return;
  }
  const tier = tierInfo(achievement);
  const inShowcase = state.showcase.includes(achievement.id);
  root.append(
    badge({ tierIndex: tier.index, emblem: achievement.spec.emblem, size: 2, locked: tier.index < 0 }),
    node('h2', '', `${achievement.displayName} · ${tier.label}`),
    node('p', 'fj-achievement-detail__description', detailDescription(achievement, tier.index, ctx.catalog)),
  );
  const ownership = ownershipText(achievement, tier.index);
  if (ownership) root.appendChild(node('p', 'fj-achievement-detail__ownership', ownership));
  root.appendChild(tierLadder(achievement, tier.index));

  const action = node('button', 'fj-pixel-button fj-achievement-showcase-action');
  action.type = 'button';
  const feedback = node('p', 'fj-achievement-detail__feedback');
  feedback.setAttribute('aria-live', 'polite');
  const showcaseFull = state.showcase.length >= 3 && !inShowcase;
  if (tier.index < 0) {
    action.textContent = t('forja.achievements.showcase.add', 'Mostrar en vitrina');
    action.disabled = true;
  } else if (showcaseFull) {
    action.textContent = t('forja.achievements.showcase.full', 'Vitrina llena (3/3)');
    action.disabled = true;
  } else {
    action.textContent = inShowcase
      ? t('forja.achievements.showcase.remove', 'Quitar de vitrina')
      : t('forja.achievements.showcase.add', 'Mostrar en vitrina');
  }
  action.addEventListener('click', async () => {
    if (action.disabled) return;
    const nextIds = inShowcase
      ? state.showcase.filter((id) => id !== achievement.id)
      : [...state.showcase, achievement.id].slice(0, 3);
    action.disabled = true;
    action.textContent = t('forja.achievements.showcase.saving', 'Guardando…');
    feedback.textContent = '';
    try {
      const result = await request('/api/forja/showcase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: nextIds }),
      });
      state.showcase = Array.isArray(result?.showcase) ? result.showcase.slice(0, 3) : nextIds;
      if (ctx.me) ctx.me.showcase = state.showcase;
      ctx.onShowcaseChange?.(state.showcase);
      renderDetail(root, achievement, state, ctx);
    } catch (error) {
      action.disabled = false;
      action.textContent = inShowcase
        ? t('forja.achievements.showcase.remove', 'Quitar de vitrina')
        : t('forja.achievements.showcase.add', 'Mostrar en vitrina');
      feedback.textContent = error?.message || t('forja.achievements.showcase.error', 'No pudimos actualizar la vitrina.');
      feedback.classList.add('fj-achievement-detail__feedback--error');
    }
  });
  root.append(action, feedback);
}

export function renderLogros(root, ctx = {}) {
  const me = ctx.me || {};
  const achievements = Array.isArray(me.achievements) ? me.achievements.filter(Boolean).map((achievement) => {
    const spec = ctx.catalog?.achievementsById.get(achievement.id);
    if (!spec) return null;
    return {
      id: achievement.id,
      displayName: achievementName(achievement.id, ctx.catalog),
      spec,
      value: achievement.value,
      tierIndex: achievement.tierIndex,
      tier: achievement.tier,
      unlocked: achievement.unlocked,
      next: achievement.next,
      progress: achievement.progress,
      holdersPct: achievement.holdersPct,
    };
  }).filter(Boolean) : [];
  const showcase = Array.isArray(me.showcase) ? me.showcase.slice(0, 3) : [];
  const state = { showcase };
  const held = achievements.filter((achievement) => tierInfo(achievement).index >= 0).length;
  const goldOrEpic = achievements.filter((achievement) => tierInfo(achievement).index >= 2).length;
  const seen = seenTiers(me, achievements);
  root.textContent = '';

  const panel = node('div', 'fj-logros-tab');
  const head = node('header', 'fj-achievements-head');
  head.append(
    node('h1', '', t('forja.achievements.title', 'LOGROS')),
    node('p', '', t('forja.achievements.summary', '{held}/{total} logros · {count} de oro o épicos', {
      held: formatNumber(held), total: formatNumber(achievements.length), count: formatNumber(goldOrEpic),
    })),
  );
  panel.appendChild(head);
  if (!achievements.length) {
    panel.appendChild(node('p', 'fj-achievements-empty', t('forja.achievements.empty', 'Tus logros aparecerán con la próxima actualización.')));
    root.appendChild(panel);
    seen.remember();
    return;
  }

  const preferredId = ctx.selectedAchievementId || showcase.find((id) => achievements.some((item) => item.id === id));
  let selected = achievements.find((achievement) => achievement.id === preferredId)
    || achievements.reduce((best, achievement) => tierInfo(achievement).index > tierInfo(best).index ? achievement : best, achievements[0]);
  const layout = node('div', 'fj-achievements-layout');
  const grid = node('section', 'fj-achievement-grid');
  const detail = node('aside', 'fj-achievement-detail');
  detail.setAttribute('aria-live', 'polite');
  const categories = [...new Set([...ctx.catalog.achievementsById.values()].map((spec) => spec.category))];

  const select = (achievement) => {
    selected = achievement;
    grid.querySelectorAll('.fj-achievement-card').forEach((card) => {
      const active = card.dataset.achievementId === selected.id;
      card.classList.toggle('fj-achievement-card--selected', active);
      card.setAttribute('aria-pressed', String(active));
    });
    renderDetail(detail, selected, state, { ...ctx, me });
  };
  categories.forEach((categoryId) => {
    const column = node('div', 'fj-achievement-column');
    column.appendChild(node('h2', '', achievementCategory(categoryId)));
    achievements.filter((achievement) => achievement.spec.category === categoryId).forEach((achievement) => {
      const card = achievementCard(achievement, seen.fresh.has(achievement.id));
      card.addEventListener('click', () => select(achievement));
      column.appendChild(card);
    });
    if (column.children.length === 1) column.appendChild(node('p', 'fj-achievement-column__empty', '—'));
    grid.appendChild(column);
  });
  layout.append(grid, detail);
  panel.appendChild(layout);
  root.appendChild(panel);
  select(selected);
  seen.remember();
}
