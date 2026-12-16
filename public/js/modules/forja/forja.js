import { helpBtn } from '../../ui/help.js';
import { t } from '../../ui/i18n.js';
import { renderArena } from './arena.js';
import { request } from './api.js';
import { getCatalog } from './catalog.js';
import { renderFicha } from './ficha.js';
import { renderLogros } from './logros.js';
import { renderMisiones } from './misiones.js';
import { characterInfo } from './personajes.js';
import { renderSalon } from './salon.js';
import {
  getMotionPref, heroCanvas, motionPaused, onMotionChange, releaseSprites, setMotionPref, systemReducesMotion,
} from './sprites.js';
import { node } from './view.js';

const POLL_MS = 60_000;
const OPEN_KEY = 'cwc.forja.open';
const GITHUB_LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const mountCleanups = new WeakMap();
let modalSequence = 0;

const SCENES = {
  salon: 'salon', missions: 'misiones', achievements: 'logros', arena: 'arena',
};

const FEED_ICONS = {
  'fast-merge': 'merge', combo: 'erupcion', 'level-up': 'level', boss: 'boss',
  'duel-win': 'duel', achievement: 'chest', mission: 'chest',
};

const TABS = [
  { id: 'salon', labelKey: 'forja.tabs.salon', labelDefault: 'Mi salón', render: (panel, ctx) => renderSalon(panel, ctx.me, ctx) },
  { id: 'missions', labelKey: 'forja.tabs.missions', labelDefault: 'Misiones', render: (panel, ctx) => renderMisiones(panel, ctx) },
  { id: 'achievements', labelKey: 'forja.tabs.achievements', labelDefault: 'Logros', render: (panel, ctx) => renderLogros(panel, ctx) },
  { id: 'arena', labelKey: 'forja.tabs.arena', labelDefault: 'Arena', render: (panel, ctx) => renderArena(panel, ctx.arena, ctx.me, ctx) },
];

function readOpen() {
  try { return localStorage.getItem(OPEN_KEY) === '1'; } catch { return false; }
}

function loadingPanel(label) {
  const loading = node('div', 'cwc-loading fj-modal-loading');
  loading.append(node('span', 'cwc-spinner'), document.createTextNode(label));
  return loading;
}

function errorPanel(error, retry) {
  const box = node('div', 'fj-modal-error');
  box.append(node('strong', '', t('forja.error.title', 'La fragua se enfrió')), node('p', '', error?.message || t('forja.error.request', 'La Forja no respondió.')));
  const button = node('button', 'btn-ghost', t('forja.error.retry', 'Reintentar'));
  button.type = 'button';
  button.addEventListener('click', retry);
  box.appendChild(button);
  return box;
}

function catalogErrorPanel(retry) {
  return errorPanel({ message: t('forja.catalog.error', 'No pudimos cargar los datos de la Forja.') }, retry);
}

function addModalHelp(modal) {
  const holder = document.createElement('span');
  holder.innerHTML = helpBtn('forja');
  modal.card.querySelector('.dlg-head')?.appendChild(holder.firstElementChild);
}

function focusForjaEntry(mountEl) {
  const entry = mountEl?.querySelector('[data-ref="forja-cta"]');
  if (entry?.isConnected) entry.focus();
}

function rememberLevel(me) {
  const username = String(me.username || me.login || 'me');
  const current = Math.max(1, Number(me.level?.number) || 1);
  try {
    const key = `cwc.forja.lastLevel.${username}`;
    const stored = localStorage.getItem(key);
    localStorage.setItem(key, String(current));
    const previous = Number(stored);
    return stored !== null && Number.isFinite(previous) && current > previous ? { previous, current } : null;
  } catch { return null; }
}

function showLevelUp(card, me, transition) {
  if (!transition) return;
  const overlay = node('section', 'fj-level-up');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', t('forja.levelUp.title', '¡Subiste de nivel!'));
  overlay.append(
    node('h2', '', t('forja.levelUp.title', '¡SUBISTE DE NIVEL!')),
    node('p', 'fj-level-up__numbers', t('forja.levelUp.transition', 'NV {from} → {to}', { from: transition.previous, to: transition.current })),
  );
  const info = characterInfo(me.character?.id);
  if (info) {
    const canvas = heroCanvas({ id: info.id, scale: 2, effects: true, glow: me.character?.tier || 'novato', mode: 'ability' });
    canvas.setAttribute('aria-label', info.name);
    overlay.appendChild(canvas);
    setTimeout(() => canvas.setHeroMode?.('idle'), 3000);
  }
  const close = node('button', 'fj-pixel-button fj-level-up__close', t('forja.levelUp.close', '¡Genial!'));
  close.type = 'button';
  close.addEventListener('click', () => overlay.remove());
  overlay.appendChild(close);
  card.appendChild(overlay);
  close.focus();
}

function createModalState(me, ctx) {
  const state = { me, sourceMe: me, appCtx: ctx, arena: null, arenaPromise: request('/api/forja/arena'), arenaVersion: 0, active: 'salon', renderVersion: 0 };
  state.arenaPromise.catch(() => {});
  void getCatalog().catch(() => {});
  return state;
}

async function chooseCharacter(state, id) {
  const result = await request('/api/forja/character', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }),
  });
  state.me = { ...state.me, character: result.character };
  state.sourceMe.character = result.character;
  state.arena = null;
  state.arenaPromise = null;
  state.arenaVersion += 1;
  return result.character;
}

function loadArena(state) {
  if (state.arena) return Promise.resolve(state.arena);
  if (!state.arenaPromise) state.arenaPromise = request('/api/forja/arena');
  const pending = state.arenaPromise;
  const version = state.arenaVersion;
  return pending.then((data) => {
    if (version !== state.arenaVersion) return null;
    state.arena = data;
    return data;
  }).catch((error) => {
    if (pending === state.arenaPromise) state.arenaPromise = null;
    throw error;
  });
}

function buildTabs(modalId) {
  const list = node('div', 'fj-tabs');
  list.setAttribute('role', 'tablist');
  const panel = node('div', 'fj-tab-panel');
  panel.id = `fj-tab-panel-${modalId}`;
  panel.setAttribute('role', 'tabpanel');
  const buttons = new Map(TABS.map((tab, index) => {
    const button = node('button', `fj-tab${index === 0 ? ' fj-tab--active' : ''}`, t(tab.labelKey, tab.labelDefault));
    button.type = 'button';
    button.dataset.scene = SCENES[tab.id];
    button.id = `fj-tab-${tab.id}-${modalId}`;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', panel.id);
    button.setAttribute('aria-selected', String(index === 0));
    button.tabIndex = index === 0 ? 0 : -1;
    list.appendChild(button);
    return [tab.id, button];
  }));
  panel.setAttribute('aria-labelledby', buttons.get('salon').id);
  return { list, panel, buttons };
}

function setActiveTab(ui, id) {
  ui.sceneRoot.dataset.scene = SCENES[id];
  ui.buttons.forEach((button, tabId) => {
    const active = tabId === id;
    button.classList.toggle('fj-tab--active', active);
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
  });
  ui.panel.setAttribute('aria-labelledby', ui.buttons.get(id).id);
}

function decorateArena(panel, arena) {
  const events = (arena?.feed || []).slice(0, 8);
  panel.querySelectorAll('.fj-feed-icon').forEach((icon, index) => {
    icon.textContent = '';
    icon.classList.add(`fj-feed-icon--${FEED_ICONS[events[index]?.type] || 'erupcion'}`);
  });
}

function decorateMissions(panel) {
  const reset = panel.querySelector('.fj-missions-reset');
  if (!reset) return;
  reset.textContent = reset.textContent.replace(/^⏳\s*/u, '');
  reset.classList.add('fj-missions-reset--icon');
}

async function renderTab(state, ui, id, selectedAchievementId, activate) {
  const version = ++state.renderVersion;
  state.active = id;
  setActiveTab(ui, id);
  ui.panel.textContent = '';
  ui.panel.appendChild(loadingPanel(id === 'arena' ? t('forja.arena.loading', 'Abriendo la arena…') : t('forja.loading', 'Calentando la fragua…')));
  let catalog;
  try {
    catalog = await getCatalog();
  } catch {
    if (version !== state.renderVersion) return;
    ui.panel.textContent = '';
    ui.panel.appendChild(catalogErrorPanel(() => activate(id, selectedAchievementId)));
    return;
  }
  try {
    const arena = id === 'arena' ? await loadArena(state) : state.arena;
    if (version !== state.renderVersion || !arena && id === 'arena') return;
    const tab = TABS.find((item) => item.id === id);
    tab.render(ui.panel, {
      ...state.appCtx, me: state.me, arena, catalog, selectedAchievementId,
      onChooseCharacter: (heroId) => chooseCharacter(state, heroId),
      onSwitchTab: activate,
      onShowcaseChange: (showcase) => {
        state.me = { ...state.me, showcase };
        state.sourceMe.showcase = showcase;
      },
    });
    if (id === 'arena') decorateArena(ui.panel, arena);
    if (id === 'missions') decorateMissions(ui.panel);
  } catch (error) {
    if (version !== state.renderVersion) return;
    ui.panel.textContent = '';
    ui.panel.appendChild(errorPanel(error, () => activate(id, selectedAchievementId)));
  }
}

function motionToggle() {
  const button = node('button', 'fj-motion-toggle');
  button.type = 'button';
  const refresh = () => {
    const paused = motionPaused();
    const bySystem = paused && getMotionPref() === 'auto' && systemReducesMotion();
    button.classList.toggle('fj-motion-toggle--paused', paused);
    button.classList.toggle('fj-motion-toggle--hint', bySystem);
    button.textContent = paused ? t('forja.motion.play', '▶ Animar héroes') : t('forja.motion.pause', '⏸ Pausar héroes');
    button.title = paused
      ? t(bySystem ? 'forja.motion.systemHint' : 'forja.motion.pausedHint', bySystem ? 'Tu sistema tiene las animaciones reducidas. Tocá para verlos moverse igual.' : 'Los héroes están en pausa.')
      : t('forja.motion.pauseHint', 'Congela los héroes para ahorrar recursos.');
  };
  button.addEventListener('click', () => setMotionPref(motionPaused() ? 'on' : 'off'));
  refresh();
  return { button, unsubscribe: onMotionChange(refresh) };
}

function loginButton(me, modal, onChangeLogin) {
  const button = node('button', 'fj-login-chip');
  button.type = 'button';
  button.setAttribute('aria-label', t('forja.modal.changeLoginAria', 'Cambiar el usuario de GitHub actual, @{login}', { login: me.login }));
  button.append(node('span', 'fj-login-chip__login', `@${me.login}`), node('span', 'fj-login-chip__action', t('forja.modal.changeLogin', 'Cambiar usuario de GitHub')));
  button.addEventListener('click', () => { modal.close(); onChangeLogin(); });
  return button;
}

function bindTabs(state, ui, activate) {
  ui.buttons.forEach((button, id) => button.addEventListener('click', () => activate(id)));
  ui.list.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const current = TABS.findIndex(({ id }) => ui.buttons.get(id) === document.activeElement);
    const delta = event.key === 'ArrowLeft' ? -1 : 1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : (current + delta + TABS.length) % TABS.length;
    activate(TABS[next].id);
    ui.buttons.get(TABS[next].id).focus();
  });
}

function openForgeModal(ctx, me, mountEl, onChangeLogin) {
  const state = createModalState(me, ctx);
  const opener = document.activeElement;
  let unsubscribeMotion = () => {};
  let modal;
  modal = ctx.dialog.openModal({
    title: t('forja.modal.title', 'La Forja'), width: 'min(1180px, 96vw)',
    onClose: () => {
      unsubscribeMotion();
      releaseSprites(modal.card);
      (opener?.isConnected ? opener : mountEl.querySelector('[data-ref="forja-cta"]'))?.focus();
    },
  });
  modal.card.classList.add('fj-modal');
  addModalHelp(modal);
  const ui = buildTabs(++modalSequence);
  ui.sceneRoot = modal.body;
  const motion = motionToggle();
  unsubscribeMotion = motion.unsubscribe;
  const toolbar = node('div', 'fj-modal-toolbar');
  toolbar.append(ui.list, motion.button, loginButton(me, modal, onChangeLogin));
  modal.body.append(toolbar, ui.panel);
  const activate = (id, selectedId = null) => void renderTab(state, ui, id, selectedId, activate);
  bindTabs(state, ui, activate);
  activate('salon');
  const levelUp = rememberLevel(me);
  showLevelUp(modal.card, me, levelUp);
  if (!levelUp) ui.buttons.get('salon').focus();
}

function configurationCopy(isChange) {
  return {
    title: isChange ? t('forja.configure.changeTitle', 'Cambiá tu usuario de GitHub') : t('forja.configure.modalTitle', 'Forjá tu ficha'),
    explanation: isChange
      ? t('forja.configure.changeExplanation', 'Corregí tu @usuario de GitHub. Tu ficha se vuelve a forjar con la nueva cuenta; los anillos de la cuenta anterior dejan de contarse.')
      : t('forja.configure.explanation', 'Escribí tu login de GitHub. Conservaremos el resto de tu identidad tal como está.'),
    save: isChange ? t('forja.configure.changeSave', 'Guardar y re-forjar') : t('forja.configure.save', 'Guardar y forjar'),
  };
}

function configurationForm(identity, copy) {
  const form = node('form', 'fj-config-form');
  form.appendChild(node('p', 'dlg-msg', copy.explanation));
  const label = node('label', 'fj-config-label');
  label.appendChild(node('span', '', t('forja.configure.githubLabel', 'Login de GitHub')));
  const input = node('input', 'dlg-input');
  Object.assign(input, { type: 'text', name: 'github', required: true, autocomplete: 'off', autocapitalize: 'off', spellcheck: false, placeholder: t('forja.configure.githubPlaceholder', 'tu-usuario'), value: identity.github || '' });
  label.appendChild(input);
  const feedback = node('p', 'fj-config-feedback');
  feedback.hidden = true;
  const actions = node('div', 'dlg-actions');
  const cancel = node('button', 'btn-ghost', t('forja.configure.cancel', 'Cancelar'));
  cancel.type = 'button';
  const save = node('button', 'btn', copy.save);
  save.type = 'submit';
  actions.append(cancel, save);
  form.append(label, feedback, actions);
  return { form, input, feedback, cancel, save };
}

function setSaving(form, saving, message = '') {
  form.input.disabled = saving;
  form.save.disabled = saving;
  form.cancel.disabled = saving;
  form.feedback.hidden = !message;
  form.feedback.textContent = message;
}

async function saveConfiguration(github) {
  const validation = await request('/api/forja/validate-login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: github }),
  });
  if (!validation.exists || !validation.canonicalLogin) throw new Error(t('forja.configure.notFound', 'No encontramos ese @usuario en GitHub. Revisalo e intentá de nuevo.'));
  const fresh = await request('/api/projects/me/identity');
  await request('/api/projects/me/identity', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identity: { ...(fresh.identity || {}), github: validation.canonicalLogin } }),
  });
  await request('/api/forja/refresh', { method: 'POST' });
}

function bindConfiguration(form, modal, identity, isChange, onSaved, mountEl) {
  form.cancel.addEventListener('click', modal.close);
  form.form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const github = form.input.value.trim();
    form.feedback.classList.remove('fj-config-feedback--error');
    if (!GITHUB_LOGIN_RE.test(github)) {
      setSaving(form, false, t('forja.configure.invalidFormat', 'Es tu @usuario de GitHub, no tu nombre. Ej: rarboledaAtMordor'));
      form.feedback.classList.add('fj-config-feedback--error');
      form.input.focus();
      return;
    }
    if (isChange && github.toLowerCase() === String(identity.github || '').toLowerCase()) return modal.close();
    setSaving(form, true, t('forja.configure.saving', 'Guardando identidad y encendiendo la fragua…'));
    try {
      await saveConfiguration(github);
      modal.close();
      await onSaved();
      focusForjaEntry(mountEl);
    } catch (error) {
      setSaving(form, false, error?.message || t('forja.configure.saveError', 'No pudimos forjar tu ficha.'));
      form.feedback.classList.add('fj-config-feedback--error');
    }
  });
}

async function openConfiguration(ctx, onSaved, { mode, mountEl } = {}) {
  const isChange = mode === 'change';
  const copy = configurationCopy(isChange);
  const opener = document.activeElement;
  const modal = ctx.dialog.openModal({
    title: copy.title, width: 440,
    onClose: () => (opener?.isConnected ? opener.focus() : focusForjaEntry(mountEl)),
  });
  modal.card.classList.add('fj-config-modal');
  modal.body.appendChild(loadingPanel(t('forja.configure.loading', 'Leyendo tu identidad…')));
  let identity;
  try { identity = (await request('/api/projects/me/identity')).identity || {}; }
  catch (error) {
    modal.body.textContent = '';
    modal.body.appendChild(errorPanel(error, () => { modal.close(); void openConfiguration(ctx, onSaved, { mode, mountEl }); }));
    return;
  }
  modal.body.textContent = '';
  const form = configurationForm(identity, copy);
  modal.body.appendChild(form.form);
  bindConfiguration(form, modal, identity, isChange, onSaved, mountEl);
  form.input.focus();
  form.input.select();
}

function mountForja(el, ctx) {
  mountCleanups.get(el)?.();
  const state = { loading: true, data: null, error: null, open: readOpen() };
  let lastLoadedAt = 0;
  let inFlight = null;
  let active = true;
  const load = ({ silent = false } = {}) => {
    if (inFlight) return inFlight;
    if (!silent) { state.loading = !state.data; state.error = null; render(); }
    inFlight = request('/api/forja/me').then((data) => {
      Object.assign(state, { data, error: null, loading: false });
      lastLoadedAt = Date.now();
      render();
      return data;
    }).catch((error) => {
      state.loading = false;
      if (!state.data) state.error = error;
      render();
      return null;
    }).finally(() => { inFlight = null; });
    return inFlight;
  };
  const render = () => {
    if (!active) return;
    const openModal = () => state.data?.configured && openForgeModal(ctx, state.data, el, () => void openConfiguration(ctx, () => load(), { mode: 'change', mountEl: el }));
    renderFicha(el, state, {
      onOpen: openModal,
      onConfigure: () => void openConfiguration(ctx, () => load(), { mountEl: el }),
      onRetry: () => void load(),
      onToggle: (open) => {
        state.open = open;
        try { localStorage.setItem(OPEN_KEY, open ? '1' : '0'); } catch { /* Puede estar bloqueado. */ }
        render();
      },
    });
    el.querySelector('.fj-enter')?.setAttribute('data-ref', 'forja-cta');
  };
  render();
  void load();
  const interval = setInterval(() => { if (!document.hidden) void load({ silent: true }); }, POLL_MS);
  const onVisibilityChange = () => { if (!document.hidden && Date.now() - lastLoadedAt >= POLL_MS) void load({ silent: true }); };
  document.addEventListener('visibilitychange', onVisibilityChange);
  mountCleanups.set(el, () => {
    active = false;
    clearInterval(interval);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  });
}

export default { name: 'forja', mount: mountForja };
