import { t } from '../../ui/i18n.js';
import { node } from './view.js';

const TIERS = new Set(['novato', 'veterano', 'leyenda']);

const CATALOG = [
  { id: 'enano', faction: 'comunidad', name: 'Enano herrero', lore: 'Forja juramentos a golpe de martillo.', effect: 'ember', element: 'forge', color: '#ff8a2b', rgb: '255, 138, 43' },
  { id: 'elfo', faction: 'comunidad', name: 'Elfo explorador', lore: 'Lee el viento antes de tensar el arco.', effect: 'leaf', element: 'nature', color: '#2affc1', rgb: '42, 255, 193' },
  { id: 'hobbit', faction: 'comunidad', name: 'Hobbit aventurero', lore: 'Pequeños pasos, coraje descomunal.', effect: 'spark', element: 'glimmer', color: '#ffc94a', rgb: '255, 201, 74' },
  { id: 'mago', faction: 'comunidad', name: 'Mago errante', lore: 'Guarda luz antigua en su cristal.', effect: 'frost', element: 'ice', color: '#7fc8ff', rgb: '127, 200, 255' },
  { id: 'orco-minero', faction: 'horda', name: 'Orco minero', lore: 'Desentierra hierro bajo la montaña.', effect: 'ember', element: 'cinder', color: '#ff9a3c', rgb: '255, 154, 60' },
  { id: 'uruk', faction: 'horda', name: 'Uruk berserker', lore: 'Dos filos, una furia sin tregua.', effect: 'ember', element: 'rage', color: '#ff3b1f', rgb: '255, 59, 31' },
  { id: 'jinete-huargo', faction: 'horda', name: 'Jinete de huargo', lore: 'Caza con colmillos y hierro negro.', effect: 'dust', element: 'dust', color: '#b8c4d6', rgb: '184, 196, 214' },
  { id: 'chaman', faction: 'horda', name: 'Chamán orco', lore: 'Habla con el humo de los huesos.', effect: 'wisp', element: 'spirit', color: '#7dff5a', rgb: '125, 255, 90' },
];

const BY_ID = new Map(CATALOG.map((character) => [character.id, character]));
const TRANSLATORS = {
  enano: {
    name: () => t('forja.pj.enano.name', 'Enano herrero'),
    lore: () => t('forja.pj.enano.lore', 'Forja juramentos a golpe de martillo.'),
  },
  elfo: {
    name: () => t('forja.pj.elfo.name', 'Elfo explorador'),
    lore: () => t('forja.pj.elfo.lore', 'Lee el viento antes de tensar el arco.'),
  },
  hobbit: {
    name: () => t('forja.pj.hobbit.name', 'Hobbit aventurero'),
    lore: () => t('forja.pj.hobbit.lore', 'Pequeños pasos, coraje descomunal.'),
  },
  mago: {
    name: () => t('forja.pj.mago.name', 'Mago errante'),
    lore: () => t('forja.pj.mago.lore', 'Guarda luz antigua en su cristal.'),
  },
  'orco-minero': {
    name: () => t('forja.pj.orco-minero.name', 'Orco minero'),
    lore: () => t('forja.pj.orco-minero.lore', 'Desentierra hierro bajo la montaña.'),
  },
  uruk: {
    name: () => t('forja.pj.uruk.name', 'Uruk berserker'),
    lore: () => t('forja.pj.uruk.lore', 'Dos filos, una furia sin tregua.'),
  },
  'jinete-huargo': {
    name: () => t('forja.pj.jinete-huargo.name', 'Jinete de huargo'),
    lore: () => t('forja.pj.jinete-huargo.lore', 'Caza con colmillos y hierro negro.'),
  },
  chaman: {
    name: () => t('forja.pj.chaman.name', 'Chamán orco'),
    lore: () => t('forja.pj.chaman.lore', 'Habla con el humo de los huesos.'),
  },
};

const RUNE_OUTER_SVG = '<svg viewBox="0 0 260 260" aria-hidden="true"><g fill="none" stroke="currentColor" opacity=".2" stroke-width="10"><circle cx="130" cy="130" r="112"/><circle cx="130" cy="130" r="102"/><path d="M130 8v22M130 230v22M8 130h22M230 130h22M43.7 43.7l15.6 15.6M200.7 200.7l15.6 15.6M216.3 43.7l-15.6 15.6M59.3 200.7l-15.6 15.6"/></g><g fill="none" stroke="currentColor"><circle cx="130" cy="130" r="112" stroke-width="2" stroke-dasharray="18 8 4 11"/><circle cx="130" cy="130" r="102" stroke-width="1" stroke-dasharray="2 14"/><path d="M130 8v22M130 230v22M8 130h22M230 130h22M43.7 43.7l15.6 15.6M200.7 200.7l15.6 15.6M216.3 43.7l-15.6 15.6M59.3 200.7l-15.6 15.6" stroke-width="5"/><path d="M77 22l8 16-18-3zm106 0-8 16 18-3zM238 77l-16 8 3-18zm0 106-16-8 3 18zM183 238l-8-16 18 3zM77 238l8-16-18 3zM22 183l16-8-3 18zM22 77l16 8-3-18z" fill="currentColor" stroke="none"/></g></svg>';
const RUNE_INNER_SVG = '<svg viewBox="0 0 260 260" aria-hidden="true"><g fill="none" stroke="currentColor" opacity=".2" stroke-width="10"><circle cx="130" cy="130" r="82"/><circle cx="130" cy="130" r="69"/><path d="m130 53 13 16-13 15-13-15zm77 77-16 13-15-13 15-13zm-77 77-13-16 13-15 13 15zm-77-77 16-13 15 13-15 13z"/></g><g fill="none" stroke="currentColor"><circle cx="130" cy="130" r="82" stroke-width="3" stroke-dasharray="5 7 24 9"/><circle cx="130" cy="130" r="69" stroke-width="1.5"/><path d="m130 53 13 16-13 15-13-15zm77 77-16 13-15-13 15-13zm-77 77-13-16 13-15 13 15zm-77-77 16-13 15 13-15 13z" stroke-width="3"/><path d="M94 64l7 17-16-6m81-11-7 17 16-6m21 91-17-7 6 16m-91 21 7-17-16 6M64 94l17 7-6-16m121 9-17 7 6-16m11 81-17-7 6 16M64 166l17-7-6 16" stroke-width="3"/></g></svg>';
const CROWN_SVG = '<svg viewBox="0 0 68 50" aria-hidden="true"><defs><filter id="fj-pj-crown-glow" x="-40%" y="-50%" width="180%" height="200%"><feGaussianBlur stdDeviation="4"/></filter></defs><path d="M8 38 4 13l17 12L34 5l13 20 17-12-4 25Z" fill="none" stroke="#ffc94a" stroke-width="6" opacity=".65" filter="url(#fj-pj-crown-glow)"/><path d="M8 38 4 13l17 12L34 5l13 20 17-12-4 25Z" fill="#e2b552" stroke="#ffe2a0" stroke-width="2" stroke-linejoin="round"/><path d="M9 38h50v7H9z" fill="#b47a25" stroke="#f5cf72" stroke-width="2"/><path d="m34 21 6 7-6 7-6-7Z" fill="#d9480f" stroke="#ffd38b" stroke-width="1.5"/><g class="fj-pj-throne__crown-spark" fill="#fff8cc"><path d="M59 0l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/></g><circle cx="5" cy="12" r="3" fill="#ffdfa1"/><circle cx="34" cy="5" r="3" fill="#ffdfa1"/><circle cx="63" cy="12" r="3" fill="#ffdfa1"/></svg>';

const effectTargets = new Set();
let effectObserver = null;

function pruneEffectTargets() {
  effectTargets.forEach((target) => {
    if (target.isConnected) return;
    effectObserver?.unobserve(target);
    effectTargets.delete(target);
  });
}

function observeEffectsTarget(target) {
  if (typeof IntersectionObserver === 'undefined' || !target) return;
  if (effectTargets.has(target)) return;
  requestAnimationFrame(() => {
    if (!target.isConnected) return;
    pruneEffectTargets();
    if (!effectObserver) {
      effectObserver = new IntersectionObserver((entries) => {
        pruneEffectTargets();
        entries.forEach((entry) => {
          entry.target.classList.toggle('fj-pj-figure--offscreen', !entry.isIntersecting);
        });
      }, { rootMargin: '120px' });
    }
    effectTargets.add(target);
    effectObserver.observe(target);
  });
}

function factionText(faction) {
  if (faction === 'horda') {
    return {
      label: t('forja.pj.faction.horda', 'La Horda'),
      chip: t('forja.pj.faction.hordaChip', '🔥 Horda'),
    };
  }
  return {
    label: t('forja.pj.faction.comunidad', 'La Comunidad'),
    chip: t('forja.pj.faction.comunidadChip', '🛡️ Comunidad'),
  };
}

export function characterInfo(id) {
  const source = BY_ID.get(id);
  if (!source) return null;
  const faction = factionText(source.faction);
  const translator = TRANSLATORS[source.id];
  return {
    ...source,
    name: translator?.name() || source.name,
    lore: translator?.lore() || source.lore,
    factionLabel: faction.label,
    factionChip: faction.chip,
  };
}

export function charactersCatalog() {
  return CATALOG.map(({ id }) => characterInfo(id));
}

export function characterImage(id, tier) {
  const safeTier = TIERS.has(tier) ? tier : 'novato';
  return `/img/forja/personajes/${id}-${safeTier}.webp`;
}

export function characterAuraImage(id, tier) {
  const safeTier = TIERS.has(tier) ? tier : 'novato';
  return `/img/forja/personajes/${id}-${safeTier}-aura.webp`;
}

function seedFor(value) {
  let seed = 2166136261;
  for (const character of value) {
    seed ^= character.charCodeAt(0);
    seed = Math.imul(seed, 16777619);
  }
  return seed >>> 0;
}

function seededRandom(seed) {
  let state = seed || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function imageNode(className, src, alt = '') {
  const image = document.createElement('img');
  image.className = className;
  image.src = src;
  image.alt = alt;
  image.decoding = 'async';
  return image;
}

function ambientParticles(id, count) {
  const field = node('span', 'fj-pj-particles');
  field.setAttribute('aria-hidden', 'true');
  const random = seededRandom(seedFor(`${id}:ambient`));
  for (let index = 0; index < count; index += 1) {
    const particle = node('i', 'fj-pj-particle');
    particle.style.setProperty('--x', `${Math.round(8 + random() * 84)}%`);
    particle.style.setProperty('--size', `${(3 + random() * 6).toFixed(1)}px`);
    particle.style.setProperty('--speed', `${(3.2 + random() * 3.1).toFixed(2)}s`);
    particle.style.setProperty('--delay', `${(-random() * 6.4).toFixed(2)}s`);
    particle.style.setProperty('--drift', `${Math.round(-24 + random() * 48)}px`);
    particle.style.setProperty('--rise', `${Math.round(95 + random() * 125)}px`);
    particle.style.setProperty('--turn', `${Math.round(-90 + random() * 180)}deg`);
    field.appendChild(particle);
  }
  return field;
}

function burstParticles(id, count) {
  const field = node('span', 'fj-pj-burst');
  field.setAttribute('aria-hidden', 'true');
  const random = seededRandom(seedFor(`${id}:burst`));
  for (let index = 0; index < count; index += 1) {
    const angle = (Math.PI * 2 * index) / count;
    const distance = 60 + random() * 50;
    const particle = node('i', 'fj-pj-burst__particle');
    particle.style.setProperty('--x', `${(50 + Math.cos(angle) * 7).toFixed(1)}%`);
    particle.style.setProperty('--size', `${(3 + random() * 6).toFixed(1)}px`);
    particle.style.setProperty('--burst-x', `${(Math.cos(angle) * distance).toFixed(1)}px`);
    particle.style.setProperty('--burst-y', `${(Math.sin(angle) * distance - 34).toFixed(1)}px`);
    particle.style.setProperty('--burst-offset', `${((index % 4) * 0.035).toFixed(3)}s`);
    field.appendChild(particle);
  }
  return field;
}

function effectCounts(size, effects) {
  if (!effects || size === 'thumb') return null;
  if (size === 'podium' || size === 'podium-1') return { ambient: 12, burst: 10 };
  if (size === 'panel') return { ambient: 6, burst: 6 };
  return { ambient: 8, burst: 8 };
}

export function characterFigure(character, { size = 'card', effects = true } = {}) {
  const info = characterInfo(character?.id);
  if (!info) return null;
  const tier = TIERS.has(character?.tier) ? character.tier : 'novato';
  const src = characterImage(info.id, tier);
  const counts = effectCounts(size, effects);
  const figure = node('div', `fj-pj-figure fj-pj-figure--${size}`);
  if (!counts) figure.classList.add('fj-pj-figure--static');
  figure.dataset.character = info.id;
  figure.dataset.effect = info.effect;
  figure.dataset.element = info.element;
  figure.dataset.faction = info.faction;
  figure.style.setProperty('--fj-pj-color', info.color);
  figure.style.setProperty('--fj-pj-rgb', info.rgb);
  figure.style.setProperty('--fj-pj-art', `url("${src}")`);
  figure.style.setProperty('--fj-pj-delay', `${-((seedFor(info.id) % 70) / 10).toFixed(1)}s`);

  if (counts) {
    const rune = node('span', 'fj-pj-rune');
    rune.setAttribute('aria-hidden', 'true');
    const outerRune = node('span', 'fj-pj-rune__ring fj-pj-rune__outer');
    const innerRune = node('span', 'fj-pj-rune__ring fj-pj-rune__inner');
    outerRune.innerHTML = RUNE_OUTER_SVG;
    innerRune.innerHTML = RUNE_INNER_SVG;
    rune.append(outerRune, innerRune);
    const aura = imageNode('fj-pj-aura', characterAuraImage(info.id, tier));
    aura.setAttribute('aria-hidden', 'true');
    figure.append(
      rune,
      node('span', 'fj-pj-pool'),
      node('span', 'fj-pj-shockwave'),
      ambientParticles(info.id, counts.ambient),
      burstParticles(info.id, counts.burst),
    );
    if (size === 'card') aura.loading = 'lazy';
    const body = node('span', 'fj-pj-body');
    const art = imageNode('fj-pj-art', src, info.name);
    if (size === 'card') art.loading = 'lazy';
    const shine = node('span', 'fj-pj-shine');
    shine.setAttribute('aria-hidden', 'true');
    shine.appendChild(node('span', 'fj-pj-shine__sweep'));
    body.append(aura, art, shine);
    figure.appendChild(body);
    observeEffectsTarget(figure);
    return figure;
  }

  const art = imageNode('fj-pj-art', src, info.name);
  if (size === 'card') art.loading = 'lazy';
  figure.appendChild(art);
  return figure;
}

function goldMotes() {
  const motes = node('span', 'fj-pj-throne__motes');
  const random = seededRandom(seedFor('throne:gold'));
  for (let index = 0; index < 12; index += 1) {
    const mote = node('i');
    mote.style.setProperty('--x', `${Math.round(7 + random() * 86)}%`);
    mote.style.setProperty('--size', `${Math.round(2 + random() * 3)}px`);
    mote.style.setProperty('--speed', `${(3.4 + random() * 2.4).toFixed(2)}s`);
    mote.style.setProperty('--delay', `${(-random() * 5.8).toFixed(2)}s`);
    mote.style.setProperty('--drift', `${Math.round(-11 + random() * 22)}px`);
    motes.appendChild(mote);
  }
  return motes;
}

export function throneEffect(faction) {
  const safeFaction = faction === 'horda' ? 'horda' : 'comunidad';
  const effect = node('div', 'fj-pj-throne');
  effect.dataset.faction = safeFaction;
  effect.setAttribute('aria-hidden', 'true');
  const crown = node('span', 'fj-pj-throne__crown');
  crown.innerHTML = CROWN_SVG;
  effect.append(node('span', 'fj-pj-throne__beam'), goldMotes(), crown);
  queueMicrotask(() => {
    if (effect.parentElement) observeEffectsTarget(effect.parentElement);
  });
  return effect;
}
