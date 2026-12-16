import { helpBtn } from '../../ui/help.js';
import { t } from '../../ui/i18n.js';
import { icon } from '../../ui/icons.js';
import { heroInfo } from './catalog.js';
import { xpProgress } from './ui/widgets.js';
import { levelCode, levelName, node } from './view.js';

const REFRESHING_POLL_BASE_MS = 5_000;
const REFRESHING_POLL_CAP_MS = 60_000;
const REFRESHING_POLL_MAX_ATTEMPTS = 10;
let refreshingPoller = null;

const PORTRAIT_X = Object.freeze({
  enano: 0,
  elfo: 66,
  hobbit: 132,
  mago: 198,
  'orco-minero': 264,
  uruk: 330,
  'jinete-huargo': 396,
  chaman: 462,
});

function pixelIcon(name, className = '') {
  if (name === 'crown') {
    const image = document.createElement('img');
    image.className = `fj-ficha-icon fj-ficha-icon--crown${className ? ` ${className}` : ''}`;
    image.src = '/img/forja/heroes/crown.png';
    image.alt = '';
    return image;
  }
  const visual = node('span', `fj-ficha-icon fj-ficha-icon--${name}${className ? ` ${className}` : ''}`);
  visual.setAttribute('aria-hidden', 'true');
  return visual;
}

function appendStatus(container, status) {
  if (status.icon) container.appendChild(pixelIcon(status.icon, 'fj-status-icon'));
  container.appendChild(document.createTextNode(status.text));
}

function refreshingPollDelay(attempt) {
  if (!Number.isInteger(attempt) || attempt < 0 || attempt >= REFRESHING_POLL_MAX_ATTEMPTS) return null;
  return Math.min(REFRESHING_POLL_CAP_MS, REFRESHING_POLL_BASE_MS * (2 ** attempt));
}

export function __refreshingPollDelayForTests(attempt) {
  return refreshingPollDelay(attempt);
}

function clearRefreshingTimer(poller) {
  if (poller?.timer) clearTimeout(poller.timer);
  if (poller) poller.timer = null;
}

function stopRefreshingPoller(el = null) {
  if (!refreshingPoller || (el && refreshingPoller.el !== el)) return;
  clearRefreshingTimer(refreshingPoller);
  document.removeEventListener('visibilitychange', refreshingPoller.onVisibilityChange);
  refreshingPoller = null;
}

function scheduleRefreshingPoll(poller, delay = refreshingPollDelay(poller.attempts)) {
  clearRefreshingTimer(poller);
  if (delay === null || document.hidden || refreshingPoller !== poller) {
    poller.remainingMs = delay;
    return;
  }
  poller.remainingMs = delay;
  poller.startedAt = Date.now();
  poller.timer = setTimeout(() => {
    poller.timer = null;
    poller.remainingMs = null;
    if (refreshingPoller !== poller) return;
    if (!poller.el.isConnected) {
      stopRefreshingPoller(poller.el);
      return;
    }
    poller.attempts += 1;
    poller.actions.onRetry();
  }, delay);
}

function ensureRefreshingPoller(el, actions) {
  if (refreshingPoller?.el !== el) {
    stopRefreshingPoller();
    const poller = {
      el,
      actions,
      attempts: 0,
      timer: null,
      remainingMs: null,
      startedAt: 0,
      onVisibilityChange: null,
    };
    poller.onVisibilityChange = () => {
      if (refreshingPoller !== poller) return;
      if (document.hidden) {
        if (!poller.timer) return;
        poller.remainingMs = Math.max(0, poller.remainingMs - (Date.now() - poller.startedAt));
        clearRefreshingTimer(poller);
        return;
      }
      if (!poller.timer) scheduleRefreshingPoll(poller, poller.remainingMs);
    };
    document.addEventListener('visibilitychange', poller.onVisibilityChange);
    refreshingPoller = poller;
    scheduleRefreshingPoll(poller);
  } else {
    refreshingPoller.actions = actions;
    if (!refreshingPoller.timer && refreshingPoller.remainingMs === null) {
      scheduleRefreshingPoll(refreshingPoller);
    }
  }
  return refreshingPoller;
}

function restartRefreshingPoller(el, actions) {
  if (refreshingPoller?.el === el) {
    refreshingPoller.attempts = 0;
    refreshingPoller.remainingMs = null;
    refreshingPoller.actions = actions;
    scheduleRefreshingPoll(refreshingPoller);
  }
  actions.onRetry();
}

function throneTooltip(data) {
  if (data?.refreshingTerminal) return { text: t('forja.refreshing.terminal', 'No pudimos forjar tu ficha todavía. Reintentá.') };
  if (data?.refreshing) return { text: t('forja.refreshing.tooltip', 'Estamos forjando tu ficha con el nuevo usuario de GitHub') };
  if (data?.configured === false) return { text: t('forja.collapsed.tooltip.unconfigured', 'Forjá tu ficha y entrá a la arena') };
  const throne = data?.mission?.throne || {};
  if (throne.id === 'defend-throne' && throne.targetDisplayName) {
    return {
      icon: 'crown',
      text: t('forja.collapsed.tooltip.leader', 'El Ojo te observa… Seguís en el trono — {name} a {gap}', {
        name: throne.targetDisplayName, gap: throne.gap || 0,
      }),
    };
  }
  if (throne.id === 'defend-throne') {
    return { icon: 'crown', text: t('forja.collapsed.tooltip.alone', 'El Ojo te observa… Seguís en el trono — sin retadores') };
  }
  if (throne.id === 'reach-throne') {
    return {
      icon: 'duel',
      text: t('forja.collapsed.tooltip.challenger', 'El Ojo te observa… Estás a {gap} del trono', { gap: throne.gap || 0 }),
    };
  }
  return { icon: 'fire', text: t('forja.collapsed.tooltip.configured', 'El Ojo te observa… tu ficha arde en la arena') };
}

function collapsedVisual(data) {
  if (!data) {
    return {
      visual: node('span', 'cwc-spinner fj-collapsed-loading'),
      mode: 'loading',
      chip: t('forja.collapsed.loading', 'Calentando…'),
    };
  }
  if (data?.refreshingTerminal) {
    return {
      visual: node('span', 'fj-collapsed-lock', '!'),
      mode: 'refreshing-terminal',
      chip: t('forja.refreshing.terminalShort', 'No pudimos forjarla'),
    };
  }
  if (data?.refreshing) {
    return {
      visual: node('span', 'cwc-spinner fj-collapsed-loading'),
      mode: 'refreshing',
      chip: t('forja.refreshing.short', 'Forjando tu ficha…'),
    };
  }
  if (data?.configured === false) {
    const visual = node('span', 'fj-collapsed-lock');
    const image = document.createElement('img');
    image.src = '/img/forja/candado.svg';
    image.alt = '';
    visual.appendChild(image);
    return { visual, mode: 'invite', chip: t('forja.collapsed.waiting', 'Tu ficha te espera') };
  }
  const visual = node('span', 'fj-collapsed-forge');
  const anvil = document.createElement('img');
  anvil.src = '/img/forja/yunque-mini.svg';
  anvil.alt = '';
  visual.append(anvil, node('i', 'fj-collapsed-hammer'), node('i', 'fj-collapsed-sparks'));
  return {
    visual,
    mode: 'hammer',
    chip: `${levelCode(data?.level)} · ${Number(data?.season?.count ?? data?.seasonCount) || 0}`,
    chipIcon: 'fire',
  };
}

function header(el, state, actions, panelId) {
  const open = Boolean(state.open);
  const data = state.data;
  const collapsed = collapsedVisual(data);
  const tooltipStatus = throneTooltip(data);
  const tooltipId = 'fj-sidebar-tooltip';
  const head = node('header', `sec-head fj-head${open ? ' fj-head--open' : ''}`);
  const toggle = node('button', `fj-head-main fj-head--toggle${open ? '' : ` fj-collapsed-row fj-collapsed-row--${collapsed.mode}`}`);
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', String(open));
  toggle.setAttribute('aria-controls', panelId);
  toggle.setAttribute('aria-describedby', tooltipId);
  toggle.setAttribute('aria-label', open
    ? t('forja.toggle.close', 'Ocultar La Forja')
    : t('forja.toggle.open', 'Mostrar La Forja'));
  const chevron = node('span', 'btn-ghost btn--sm btn--icon fj-toggle');
  chevron.setAttribute('aria-hidden', 'true');
  chevron.innerHTML = icon(open ? 'chevronDown' : 'chevronRight', { size: 13 });
  const brand = node('span', 'sec-title fj-head-title');
  const ember = node('span', 'fj-head-ember');
  ember.setAttribute('aria-hidden', 'true');
  brand.append(ember, document.createTextNode(t('forja.title', 'La Forja')));
  toggle.append(chevron, brand);
  if (!open) {
    collapsed.visual.setAttribute('aria-hidden', 'true');
    const chip = node('span', 'fj-collapsed-chip');
    if (collapsed.chipIcon) chip.appendChild(pixelIcon(collapsed.chipIcon));
    chip.appendChild(document.createTextNode(collapsed.chip));
    toggle.append(collapsed.visual, chip);
  }
  const help = node('span');
  help.innerHTML = helpBtn('forja');
  const tooltip = node('span', 'fj-head-tooltip');
  appendStatus(tooltip, tooltipStatus);
  tooltip.id = tooltipId;
  tooltip.setAttribute('role', 'tooltip');
  head.append(toggle, help.firstElementChild, tooltip);
  toggle.addEventListener('click', () => actions.onToggle(!open));
  el.appendChild(head);
}

function renderLoading(el) {
  const box = node('div', 'cwc-loading fj-sidebar-state fj-loading');
  box.append(node('span', 'cwc-spinner'), document.createTextNode(t('forja.loading', 'Calentando la fragua…')));
  el.appendChild(box);
}

function renderConfigured(el, data, onOpen) {
  const character = heroInfo(data.character?.id);
  const portraitX = character ? PORTRAIT_X[character.id] : null;
  const heroName = character?.name || levelName(data.level);
  const progress = xpProgress(data) || { current: 0, maximum: 1 };
  const currentXp = Math.max(0, Number(progress.current) || 0);
  const maximumXp = Math.max(1, Number(progress.maximum) || 1);
  const level = Math.max(1, Number(data.level?.number) || 1);
  const summary = t(
    'forja.ficha.openSummaryAria',
    'Abrir La Forja — {hero}, NV{level}, {xp}/{max} XP',
    { hero: heroName, level, xp: currentXp, max: maximumXp },
  );
  const card = node('button', 'fj-ficha-line fj-enter');
  card.type = 'button';
  card.setAttribute('aria-label', summary);
  card.title = summary;

  const portrait = node('span', 'fj-line-portrait');
  portrait.setAttribute('aria-hidden', 'true');
  if (Number.isInteger(portraitX)) {
    portrait.style.setProperty('--fj-portrait-x', `${-portraitX / 2}px`);
  } else {
    const emblem = document.createElement('img');
    portrait.classList.add('fj-line-portrait--fallback');
    emblem.src = '/img/forja/yunque-mini.svg';
    emblem.alt = '';
    portrait.appendChild(emblem);
  }

  const copy = node('span', 'fj-line-copy');
  copy.appendChild(node('span', 'fj-line-name', heroName));
  const track = node('span', 'fj-line-xp');
  track.setAttribute('aria-hidden', 'true');
  const fill = node('span', 'fj-line-xp-fill');
  fill.style.width = `${Math.min(100, currentXp / maximumXp * 100)}%`;
  track.appendChild(fill);
  copy.appendChild(track);

  const end = node('span', 'fj-line-end');
  end.append(
    node('span', 'fj-line-level', levelCode(data.level)),
    node('span', 'fj-line-chevron', '›'),
  );
  end.setAttribute('aria-hidden', 'true');
  card.append(portrait, copy, end);
  card.addEventListener('click', onOpen);
  el.appendChild(card);
}

function renderUnconfigured(el, data, onConfigure) {
  const card = node('div', 'fj-sidebar-state fj-unconfigured');
  const emblem = document.createElement('img');
  emblem.className = 'fj-state-anvil';
  emblem.src = '/img/forja/yunque-mini.svg';
  emblem.alt = '';
  const hint = data?.invalidLogin
    ? t('forja.configure.invalidExisting', 'Tu usuario de GitHub no es válido, corregilo.')
    : t('forja.configure.hint', 'Vinculá tu usuario de GitHub y convertí tus merges en historia.');
  const copy = node('span', 'fj-state-copy');
  copy.append(
    node('strong', '', t('forja.configure.title', 'Forjá tu ficha')),
    node('span', '', hint),
  );
  card.title = hint;
  const button = node('button', 'btn fj-enter fj-state-action', t('forja.configure.action', 'Forjar'));
  button.type = 'button';
  button.addEventListener('click', onConfigure);
  card.append(emblem, copy, button);
  el.appendChild(card);
}

function renderRefreshing(el) {
  const detail = t(
    'forja.refreshing.detail',
    'Estamos trayendo tu historia con el nuevo usuario de GitHub.',
  );
  const box = node('div', 'cwc-loading fj-sidebar-state fj-loading');
  box.title = detail;
  box.append(
    node('span', 'cwc-spinner'),
    document.createTextNode(t('forja.refreshing.title', 'Forjando tu ficha…')),
  );
  el.appendChild(box);
}

function renderRefreshingTerminal(el, onRetry) {
  const message = t(
    'forja.refreshing.terminal',
    'No pudimos forjar tu ficha todavía. Reintentá.',
  );
  const box = node('div', 'fj-sidebar-state fj-error');
  box.title = message;
  box.appendChild(node('span', 'fj-state-message', message));
  const retry = node('button', 'btn-ghost btn--sm fj-state-action', t('forja.refreshing.retry', 'Reintentar'));
  retry.type = 'button';
  retry.addEventListener('click', onRetry);
  box.appendChild(retry);
  el.appendChild(box);
}

function renderError(el, error, onRetry) {
  const title = t('forja.error.title', 'La fragua se enfrió');
  const message = error?.message || t('forja.error.load', 'No pudimos cargar tu ficha.');
  const box = node('div', 'fj-sidebar-state fj-error');
  box.title = `${title}: ${message}`;
  box.appendChild(node('strong', 'fj-state-message', title));
  const retry = node('button', 'btn-ghost btn--sm fj-state-action', t('forja.error.retry', 'Reintentar'));
  retry.type = 'button';
  retry.addEventListener('click', onRetry);
  box.appendChild(retry);
  el.appendChild(box);
}

export function renderFicha(el, state, actions) {
  const poller = state.data?.refreshing ? ensureRefreshingPoller(el, actions) : null;
  if (!state.data?.refreshing) stopRefreshingPoller(el);
  const refreshingTerminal = Boolean(
    poller && poller.attempts >= REFRESHING_POLL_MAX_ATTEMPTS,
  );
  const renderState = refreshingTerminal
    ? { ...state, data: { ...state.data, refreshingTerminal: true } }
    : state;
  el.textContent = '';
  const panelId = 'fj-sidebar-panel';
  header(el, renderState, actions, panelId);
  const panel = node('div', 'fj-sidebar-panel');
  panel.id = panelId;
  panel.hidden = !renderState.open;
  el.appendChild(panel);
  if (!renderState.open) return;
  if (renderState.loading) renderLoading(panel);
  else if (renderState.error) renderError(panel, renderState.error, actions.onRetry);
  else if (refreshingTerminal) {
    renderRefreshingTerminal(panel, () => restartRefreshingPoller(el, actions));
  }
  else if (renderState.data?.refreshing) {
    renderRefreshing(panel);
  }
  else if (renderState.data?.configured === false) renderUnconfigured(panel, renderState.data, actions.onConfigure);
  else renderConfigured(panel, renderState.data || {}, actions.onOpen);
}
