import { HEROES, HEROES_BY_ID } from './catalog.js';

const WIDTH = 160;
const HEIGHT = 176;
const FRAME = 128;
const BOSS_FRAME = 192;
const BOSS_SHEET = '/img/forja/boss/balrog.png';
const TICK_MS = 125;
const MOTION_KEY = 'cwc.forja.motion';
const MOTION_PREFS = new Set(['auto', 'on', 'off']);
const HERO_IDS = new Set(HEROES.map(({ id }) => id));
const GLOWS = {
  novato: ['#6d3518', '#c27636'], veterano: ['#6f7782', '#d7e0ea'], leyenda: ['#a85b08', '#ffd95a'],
};

const images = new Map();
const canvases = new Map();
const motionListeners = new Set();
let observer = null;
let timer = null;
let instanceSequence = 0;
let motionMedia = null;
let motionPreference = 'auto';
let motionPreferenceLoaded = false;

try {
  if (typeof matchMedia === 'function') motionMedia = matchMedia('(prefers-reduced-motion: reduce)');
} catch {
  motionMedia = null;
}

function hash(value) {
  let seed = 2166136261;
  for (const character of String(value)) {
    seed ^= character.charCodeAt(0);
    seed = Math.imul(seed, 16777619);
  }
  return seed >>> 0;
}

function randomFrom(seed) {
  let state = seed || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function imageAt(url) {
  if (!images.has(url)) {
    images.set(url, new Promise((resolve, reject) => {
      const image = new Image();
      image.decoding = 'async';
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`No se pudo cargar ${url}`));
      image.src = url;
    }));
  }
  return images.get(url);
}

export function loadHeroSheet(id) {
  if (!HERO_IDS.has(id)) return Promise.reject(new Error(`Héroe desconocido: ${id}`));
  return imageAt(`/img/forja/heroes/${id}.png`);
}

export function systemReducesMotion() {
  return Boolean(motionMedia?.matches);
}

export function getMotionPref() {
  if (motionPreferenceLoaded) return motionPreference;
  motionPreferenceLoaded = true;
  try {
    const value = localStorage.getItem(MOTION_KEY);
    motionPreference = MOTION_PREFS.has(value) ? value : 'auto';
  } catch { /* La preferencia en memoria sigue siendo válida. */ }
  return motionPreference;
}

export function motionPaused() {
  const preference = getMotionPref();
  return preference === 'off' || (preference === 'auto' && systemReducesMotion());
}

function createParticles(id, instance) {
  const random = randomFrom(hash(`${id}:${instance}:particles`));
  return Array.from({ length: 10 }, (_, index) => ({
    x: 24 + Math.floor(random() * 112),
    y: 44 + Math.floor(random() * 103),
    size: 2 + Math.floor(random() * 3),
    speed: 1 + (index % 3),
    drift: Math.floor(random() * 3) - 1,
  }));
}

function drawPixelEllipse(ctx, x, y, width, height, color, thickness = 2) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = thickness;
  ctx.beginPath();
  ctx.ellipse(Math.round(x), Math.round(y), Math.round(width / 2), Math.round(height / 2), 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawGlow(ctx, state) {
  const glow = GLOWS[state.glow];
  if (!glow) return;
  drawPixelEllipse(ctx, 80, 144, 116, 28, glow[0], 7);
  drawPixelEllipse(ctx, 80, 144, 106, 22, glow[1], 2);
}

function drawRunes(ctx, state, paused = motionPaused()) {
  if (!state.runes) return;
  if (state.runesImage) {
    const frame = paused ? 0 : state.tick % 4;
    ctx.drawImage(state.runesImage, frame * FRAME, 0, FRAME, FRAME, 16, 80, FRAME, FRAME);
    return;
  }
  drawPixelEllipse(ctx, 80, 144, 112, 26, state.color, 3);
  for (const x of [30, 78, 126]) ctx.fillRect(x, 141, 4, 4);
}

function drawParticles(ctx, state, paused) {
  if (!state.effects || paused) return;
  ctx.fillStyle = state.color;
  state.particles.forEach((particle, index) => {
    const phase = (state.tick * particle.speed + index * 11) % 100;
    const y = 148 - phase;
    const x = particle.x + Math.round(Math.sin((state.tick + index) / 4) * particle.drift * 3);
    ctx.globalAlpha = phase < 8 || phase > 92 ? 0.35 : 0.9;
    ctx.fillRect(Math.round(x), Math.round(y), particle.size, particle.size);
  });
  ctx.globalAlpha = 1;
}

function frameFor(state, paused) {
  if (paused) return 0;
  if (state.mode === 'ability') return 4 + (state.tick % 4);
  const cycleTick = state.tick % state.abilityEvery;
  if (state.ability && cycleTick >= state.abilityOffset && cycleTick < state.abilityOffset + 4) {
    return 4 + (cycleTick - state.abilityOffset);
  }
  return state.tick % 4;
}

function drawCrown(ctx, state, paused) {
  if (!state.crown) return;
  const bob = paused ? 0 : Math.floor(state.tick / 3) % 2;
  if (state.crownImage) {
    ctx.drawImage(state.crownImage, 0, 0, 128, 96, 54, 2 + bob, 52, 39);
    return;
  }
  ctx.fillStyle = '#ffd95a';
  ctx.fillRect(60, 18 + bob, 40, 8);
  ctx.fillRect(64, 10 + bob, 8, 10);
  ctx.fillRect(76, 6 + bob, 8, 14);
  ctx.fillRect(88, 10 + bob, 8, 10);
}

function drawHero(state) {
  const { ctx } = state;
  const paused = !state.animate || motionPaused();
  ctx.clearRect(0, 0, WIDTH, HEIGHT);
  ctx.imageSmoothingEnabled = false;
  drawGlow(ctx, state);
  drawRunes(ctx, state, paused);
  drawParticles(ctx, state, paused);
  if (state.sheet) {
    const frame = frameFor(state, paused);
    ctx.drawImage(state.sheet, frame * FRAME, 0, FRAME, FRAME, 16, 30, FRAME, FRAME);
  }
  drawCrown(ctx, state, paused);
}

function drawBossFallback(ctx) {
  ctx.fillStyle = '#280707';
  ctx.fillRect(34, 35, 124, 130);
  ctx.fillStyle = '#6f1510';
  ctx.fillRect(20, 68, 34, 67);
  ctx.fillRect(138, 68, 34, 67);
  ctx.fillStyle = '#ff3b1f';
  ctx.fillRect(58, 52, 18, 8);
  ctx.fillRect(116, 52, 18, 8);
  ctx.fillStyle = '#f8d878';
  ctx.font = 'bold 18px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('BALROG', 96, 113);
}

function drawDamage(ctx, damage, age) {
  const text = `-${Math.max(0, Number(damage) || 0)}`;
  const y = 48 - Math.max(0, age) * 2;
  ctx.save();
  ctx.font = 'bold 24px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#2a0907';
  ctx.strokeText(text, 96, y);
  ctx.fillStyle = '#ff3b1f';
  ctx.fillText(text, 96, y);
  ctx.restore();
}

function drawBoss(state) {
  const { ctx } = state;
  const paused = motionPaused();
  ctx.clearRect(0, 0, BOSS_FRAME, BOSS_FRAME);
  ctx.imageSmoothingEnabled = false;
  let frame;
  if (state.forcedFrame !== null) frame = state.forcedFrame;
  else if (paused) frame = state.mode === 'defeated' ? 6 : 0;
  else if (state.hurtTicks > 0) frame = 4 + (state.tick % 2);
  else if (state.mode === 'defeated') frame = 6 + (Math.floor(state.tick / 4) % 2);
  else frame = state.tick % 4;
  if (state.sheet) {
    ctx.drawImage(state.sheet, frame * BOSS_FRAME, 0, BOSS_FRAME, BOSS_FRAME, 0, 0, BOSS_FRAME, BOSS_FRAME);
  } else if (state.loadFailed) {
    drawBossFallback(ctx);
  }
  const damage = state.forcedDamage ?? (state.hurtTicks > 0 ? state.damage : null);
  if (damage !== null) drawDamage(ctx, damage, state.forcedFrame !== null ? 0 : 10 - state.hurtTicks);
  if (!state.firstDrawDone && state.visible && (state.sheet || state.loadFailed)) {
    state.firstDrawDone = true;
    state.canvas.dispatchEvent(new CustomEvent('fj:sprite-drawn'));
  }
}

function draw(state) {
  state.render(state);
}

function stopClockIfIdle() {
  if ([...canvases.values()].some((state) => state.visible && state.canvas.isConnected)) return;
  if (timer !== null) clearInterval(timer);
  timer = null;
}

function prune() {
  canvases.forEach((state, canvas) => {
    if (canvas.isConnected) {
      state.wasConnected = true;
      return;
    }
    if (!state.wasConnected && Date.now() < state.pendingUntil) return;
    observer?.unobserve(canvas);
    canvases.delete(canvas);
  });
  stopClockIfIdle();
}

function visibleForjaModal() {
  const modalRoot = document.querySelector('.fj-modal');
  return modalRoot?.isConnected && modalRoot.getClientRects().length > 0 ? modalRoot : null;
}

function tick() {
  prune();
  if (motionPaused()) {
    if (timer !== null) clearInterval(timer);
    timer = null;
    return;
  }
  if (document.hidden) return;
  const modalRoot = visibleForjaModal();
  canvases.forEach((state, canvas) => {
    if (modalRoot && !modalRoot.contains(canvas)) return;
    if (!state.visible || (!state.sheet && !state.loadFailed)) return;
    state.tick += 1;
    draw(state);
    if (state.hurtTicks > 0) {
      state.hurtTicks -= 1;
      if (state.hurtTicks === 0) state.damage = null;
    }
  });
}

function startClock() {
  if (timer !== null || motionPaused()) return;
  const modalRoot = visibleForjaModal();
  const visibleStates = [...canvases.values()].filter((state) => state.visible && state.canvas.isConnected);
  const anythingEligible = visibleStates.some((state) => !modalRoot || modalRoot.contains(state.canvas));
  // Keep one cheap wake-up clock while the modal masks otherwise-visible canvases,
  // so they resume on the first tick after the modal is removed.
  if (!anythingEligible && (!modalRoot || visibleStates.length === 0)) return;
  timer = setInterval(tick, TICK_MS);
}

function applyMotionState() {
  prune();
  if (motionPaused()) {
    if (timer !== null) clearInterval(timer);
    timer = null;
    canvases.forEach((state) => {
      if (state.canvas.isConnected) draw(state);
    });
    return;
  }
  canvases.forEach((state) => {
    if (state.canvas.isConnected && state.visible) draw(state);
  });
  startClock();
}

function notifyMotionChange() {
  motionListeners.forEach((listener) => listener());
}

export function setMotionPref(value) {
  const preference = MOTION_PREFS.has(value) ? value : 'auto';
  motionPreference = preference;
  motionPreferenceLoaded = true;
  try { localStorage.setItem(MOTION_KEY, preference); } catch { /* Se conserva en memoria. */ }
  applyMotionState();
  notifyMotionChange();
}

export function onMotionChange(fn) {
  if (typeof fn !== 'function') return () => {};
  motionListeners.add(fn);
  return () => motionListeners.delete(fn);
}

motionMedia?.addEventListener?.('change', () => {
  applyMotionState();
  notifyMotionChange();
});

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== MOTION_KEY) return;
    motionPreference = MOTION_PREFS.has(event.newValue) ? event.newValue : 'auto';
    motionPreferenceLoaded = true;
    applyMotionState();
    notifyMotionChange();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (timer !== null) clearInterval(timer);
      timer = null;
      return;
    }
    startClock();
  });
}

function ensureObserver() {
  if (observer || typeof IntersectionObserver === 'undefined') return observer;
  observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      const state = canvases.get(entry.target);
      if (!state) return;
      state.visible = entry.isIntersecting;
      if (entry.isIntersecting && (state.sheet || state.loadFailed)) draw(state);
    });
    startClock();
    stopClockIfIdle();
  }, { rootMargin: '120px' });
  return observer;
}

function register(state, attempts = 0) {
  state.pendingUntil = Date.now() + 1000;
  state.wasConnected = state.canvas.isConnected;
  canvases.set(state.canvas, state);
  const sharedObserver = ensureObserver();
  if (sharedObserver) {
    sharedObserver.observe(state.canvas);
    return;
  }
  requestAnimationFrame(() => {
    if (!state.canvas.isConnected && attempts < 5) {
      register(state, attempts + 1);
      return;
    }
    if (!state.canvas.isConnected) return;
    state.visible = true;
    if (state.sheet || state.loadFailed) draw(state);
    startClock();
  });
}

export function releaseSprites(root) {
  canvases.forEach((state, canvas) => {
    if (root && canvas.isConnected && !root.contains(canvas)) return;
    observer?.unobserve(canvas);
    canvases.delete(canvas);
  });
  stopClockIfIdle();
}

export function heroCanvas({
  id, scale = 1, effects = true, glow = null, crown = false, runes = true, ability = true, mode = 'idle', animate = true,
} = {}) {
  if (!HERO_IDS.has(id)) throw new Error(`Héroe desconocido: ${id}`);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  canvas.className = 'fj-hero-canvas';
  canvas.style.width = `${WIDTH * scale}px`;
  canvas.style.height = `${HEIGHT * scale}px`;
  canvas.style.imageRendering = 'pixelated';
  canvas.setAttribute('role', 'img');
  canvas.dataset.hero = id;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const instance = ++instanceSequence;
  const seed = hash(`${id}:${instance}`);
  const state = {
    canvas, ctx, id, effects, glow: GLOWS[glow] ? glow : null, crown, runes, ability, animate,
    mode: mode === 'ability' ? 'ability' : 'idle', color: HEROES_BY_ID.get(id).color,
    particles: createParticles(id, instance), abilityEvery: 40 + (seed % 17), abilityOffset: seed % 20,
    tick: 0, visible: false, sheet: null, runesImage: null, crownImage: null, render: drawHero,
  };
  canvas.setHeroMode = (nextMode) => {
    if (!state.animate) {
      if (state.sheet) draw(state);
      return;
    }
    state.mode = nextMode === 'ability' ? 'ability' : 'idle';
    state.tick = 0;
    if (state.sheet && (state.visible || motionPaused())) draw(state);
  };
  Promise.all([
    loadHeroSheet(id),
    runes ? imageAt('/img/forja/heroes/runes.png').catch(() => null) : null,
    crown ? imageAt('/img/forja/heroes/crown.png').catch(() => null) : null,
  ]).then(([sheet, runesImage, crownImage]) => {
    state.sheet = sheet;
    state.runesImage = runesImage;
    state.crownImage = crownImage;
    if (!state.animate || motionPaused() || state.visible) draw(state);
  }).catch(() => { drawRunes(ctx, state); });
  if (state.animate) register(state);
  return canvas;
}

export function bossCanvas({ scale = 1, state: initialState = 'idle' } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = BOSS_FRAME;
  canvas.height = BOSS_FRAME;
  canvas.className = 'fj-boss-canvas';
  canvas.style.width = `${BOSS_FRAME * scale}px`;
  canvas.style.height = `${BOSS_FRAME * scale}px`;
  canvas.style.imageRendering = 'pixelated';
  canvas.setAttribute('role', 'img');
  canvas.dataset.boss = 'balrog';
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const sprite = {
    canvas,
    ctx,
    render: drawBoss,
    mode: initialState === 'defeated' ? 'defeated' : 'idle',
    tick: 0,
    visible: false,
    sheet: null,
    loadFailed: false,
    hurtTicks: 0,
    damage: null,
    forcedFrame: null,
    forcedDamage: null,
    firstDrawDone: false,
  };
  canvas.playHurt = (damage) => {
    if (motionPaused()) {
      sprite.hurtTicks = 0;
      sprite.damage = null;
      sprite.forcedFrame = 4;
      sprite.forcedDamage = damage;
      draw(sprite);
      requestAnimationFrame(() => {
        sprite.forcedFrame = 0;
        sprite.forcedDamage = null;
        if (sprite.canvas.isConnected) draw(sprite);
        sprite.forcedFrame = null;
      });
      return;
    }
    sprite.hurtTicks = 10;
    sprite.damage = damage;
    startClock();
  };
  imageAt(BOSS_SHEET).then((sheet) => {
    sprite.sheet = sheet;
    if (motionPaused() || sprite.visible) draw(sprite);
  }).catch(() => {
    sprite.loadFailed = true;
    if (motionPaused() || sprite.visible) draw(sprite);
  });
  register(sprite);
  return canvas;
}

