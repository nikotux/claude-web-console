import { t } from '../../ui/i18n.js';
import { node } from './view.js';

const TIERS = new Set(['novato', 'veterano', 'leyenda']);

const CATALOG = [
  { id: 'enano', faction: 'comunidad', name: 'Enano herrero', lore: 'Forja juramentos a golpe de martillo.', effect: 'forge', x: '80%', y: '42%', color: 'rgba(255,113,38,.92)' },
  { id: 'elfo', faction: 'comunidad', name: 'Elfo explorador', lore: 'Lee el viento antes de tensar el arco.', effect: 'leaf', x: '78%', y: '43%', color: 'rgba(68,255,166,.88)' },
  { id: 'hobbit', faction: 'comunidad', name: 'Hobbit aventurero', lore: 'Pequeños pasos, coraje descomunal.', effect: 'glimmer', x: '28%', y: '34%', color: 'rgba(88,174,255,.92)' },
  { id: 'mago', faction: 'comunidad', name: 'Mago errante', lore: 'Guarda luz antigua en su cristal.', effect: 'runes', x: '29%', y: '18%', color: 'rgba(120,207,255,.9)' },
  { id: 'orco-minero', faction: 'horda', name: 'Orco minero', lore: 'Desentierra hierro bajo la montaña.', effect: 'embers', x: '52%', y: '9%', color: 'rgba(255,126,31,.92)' },
  { id: 'uruk', faction: 'horda', name: 'Uruk berserker', lore: 'Dos filos, una furia sin tregua.', effect: 'rage', x: '50%', y: '28%', color: 'rgba(255,43,20,.88)' },
  { id: 'jinete-huargo', faction: 'horda', name: 'Jinete de huargo', lore: 'Caza con colmillos y hierro negro.', effect: 'frost', x: '62%', y: '60%', color: 'rgba(210,237,255,.76)' },
  { id: 'chaman', faction: 'horda', name: 'Chamán orco', lore: 'Habla con el humo de los huesos.', effect: 'spirit', x: '71%', y: '16%', color: 'rgba(74,255,101,.9)' },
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

function signatureLayer(info) {
  const layer = node('span', 'fj-pj-signature');
  layer.setAttribute('aria-hidden', 'true');
  layer.appendChild(node('span', 'fj-pj-signature__glow'));
  if (info.effect === 'runes') layer.appendChild(node('span', 'fj-pj-signature__runes', 'ᚨ · ᚱ · ᛟ · ᚷ'));
  for (let index = 0; index < 5; index += 1) {
    const particle = node('i', 'fj-pj-particle');
    particle.style.setProperty('--fj-particle', String(index));
    layer.appendChild(particle);
  }
  return layer;
}

export function characterFigure(character, { size = 'card', effects = true } = {}) {
  const info = characterInfo(character?.id);
  if (!info) return null;
  const tier = TIERS.has(character?.tier) ? character.tier : 'novato';
  const figure = node('div', `fj-pj-figure fj-pj-figure--${size}`);
  figure.dataset.character = info.id;
  figure.dataset.effect = info.effect;
  figure.style.setProperty('--fj-pj-x', info.x);
  figure.style.setProperty('--fj-pj-y', info.y);
  figure.style.setProperty('--fj-pj-color', info.color);
  figure.append(node('span', 'fj-pj-halo'), node('span', 'fj-pj-shadow'));
  const image = document.createElement('img');
  image.className = 'fj-pj-art';
  image.src = characterImage(info.id, tier);
  image.alt = info.name;
  image.decoding = 'async';
  if (!size.startsWith('podium')) image.loading = 'lazy';
  figure.appendChild(image);
  if (effects) figure.appendChild(signatureLayer(info));
  return figure;
}

const COMMUNITY_BANNER = '<svg viewBox="0 0 136 180" aria-hidden="true"><path d="M10 16 Q68 5 126 16" fill="none" stroke="#e2b552" stroke-width="5" stroke-linecap="round"/><path d="M16 18 Q68 10 120 18 L116 151 L68 129 L20 151 Z" fill="#681d14" stroke="#e2b552" stroke-width="3"/><path d="M23 27 Q68 20 113 27 L110 139 L68 120 L26 139 Z" fill="none" stroke="#f6c866" stroke-width="1.5" opacity=".68"/><circle cx="68" cy="75" r="25" fill="none" stroke="#e2b552" stroke-width="3"/><path d="M49 66 H87 L81 72 H55 Z M59 74 H77 L75 86 H61 Z M54 87 H82 L88 94 H48 Z" fill="#f3c35d"/><circle cx="68" cy="75" r="9" fill="none" stroke="#fff0a8" stroke-width="2" opacity=".8"/></svg>';
const HORDE_BANNER = '<svg viewBox="0 0 100 150" aria-hidden="true"><path d="M7 12 Q50 4 93 12" fill="none" stroke="#7a1914" stroke-width="5" stroke-linecap="round"/><path d="M12 15 Q50 8 88 15 L86 132 L50 115 L14 132 Z" fill="#080707" stroke="#9f241b" stroke-width="3"/><path d="M20 25 Q50 19 80 25 L78 119 L50 106 L22 119 Z" fill="none" stroke="#58120f" stroke-width="2"/><path d="M25 66 Q50 43 75 66 Q50 89 25 66 Z" fill="#8f1d16" stroke="#ef4b28" stroke-width="2"/><ellipse cx="50" cy="66" rx="7" ry="17" fill="#ff5a24"/><ellipse cx="50" cy="66" rx="2.5" ry="12" fill="#160606"/></svg>';
const HORDE_EYE = '<svg viewBox="0 0 120 110" aria-hidden="true"><g class="fj-pj-throne__flames"><path d="M12 62 Q2 47 14 25 Q15 43 27 49 Q22 29 38 11 Q36 38 50 43 Q49 20 61 2 Q70 24 67 44 Q84 34 91 14 Q96 39 87 50 Q107 43 112 29 Q116 53 104 66 Z" fill="#ff481c"/><path d="M18 79 Q7 68 10 54 Q21 67 31 62 Q25 48 36 37 Q40 55 50 57 Q52 39 61 29 Q70 44 68 58 Q80 51 88 37 Q93 53 88 64 Q101 58 112 48 Q111 70 101 80 Z" fill="#ff8a22"/></g><path d="M15 68 Q60 35 105 68 Q60 101 15 68 Z" fill="#2b0705" stroke="#ff5525" stroke-width="4"/><path d="M24 68 Q60 47 96 68 Q60 89 24 68 Z" fill="#ff9b24"/><ellipse cx="60" cy="68" rx="9" ry="24" fill="#ef3518"/><ellipse cx="60" cy="68" rx="3.5" ry="19" fill="#120303"/></svg>';
const ORBIT_BACK = '<svg viewBox="0 0 210 100" preserveAspectRatio="none" aria-hidden="true"><path d="M7 50 A98 28 0 0 1 203 50"/></svg>';
const ORBIT_FRONT = '<svg viewBox="0 0 210 100" preserveAspectRatio="none" aria-hidden="true"><path d="M203 50 A98 28 0 0 1 7 50"/></svg>';

export function throneEffect(faction) {
  const safeFaction = faction === 'horda' ? 'horda' : 'comunidad';
  const effect = node('div', `fj-pj-throne fj-pj-throne--${safeFaction}`);
  effect.setAttribute('aria-hidden', 'true');
  if (safeFaction === 'comunidad') effect.appendChild(node('span', 'fj-pj-throne__rays'));
  const banner = node('span', 'fj-pj-throne__banner');
  banner.innerHTML = safeFaction === 'horda' ? HORDE_BANNER : COMMUNITY_BANNER;
  effect.appendChild(banner);
  if (safeFaction === 'horda') {
    const eye = node('span', 'fj-pj-throne__eye');
    eye.innerHTML = HORDE_EYE;
    effect.appendChild(eye);
  }
  const orbitBack = node('span', 'fj-pj-throne__orbit fj-pj-throne__orbit--back');
  const orbitFront = node('span', 'fj-pj-throne__orbit fj-pj-throne__orbit--front');
  orbitBack.innerHTML = ORBIT_BACK;
  orbitFront.innerHTML = ORBIT_FRONT;
  effect.append(orbitBack, orbitFront);
  return effect;
}
