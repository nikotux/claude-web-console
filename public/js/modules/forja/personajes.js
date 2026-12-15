import { t } from '../../ui/i18n.js';
import { heroInfo } from './catalog.js';
import { heroCanvas } from './sprites.js';
import { node } from './view.js';

const TIERS = new Set(['novato', 'veterano', 'leyenda']);
const SCALES = { podium: 1.25, 'podium-1': 1.5 };

function factionText(faction) {
  if (faction === 'horda') {
    return { label: t('forja.pj.faction.horda', 'La Horda'), chip: t('forja.pj.faction.hordaChip', '🔥 Horda') };
  }
  return { label: t('forja.pj.faction.comunidad', 'La Comunidad'), chip: t('forja.pj.faction.comunidadChip', '🛡️ Comunidad') };
}

export function characterInfo(id) {
  const source = heroInfo(id);
  if (!source) return null;
  const faction = factionText(source.faction);
  return {
    ...source,
    factionLabel: faction.label,
    factionChip: faction.chip,
  };
}

export function characterFigure(character, { size = 'podium', effects = true } = {}) {
  const info = characterInfo(character?.id);
  if (!info) return null;
  const tier = TIERS.has(character?.tier) ? character.tier : 'novato';
  const figure = node('div', `fj-pj-figure fj-pj-figure--${size}`);
  figure.dataset.character = info.id;
  figure.dataset.faction = info.faction;
  const canvas = heroCanvas({
    id: info.id,
    scale: SCALES[size] || 1,
    effects,
    glow: tier,
    crown: size === 'podium-1',
    runes: true,
  });
  canvas.setAttribute('aria-label', info.name);
  figure.appendChild(canvas);
  return figure;
}

export function throneEffect(faction) {
  const beam = node('div', 'fj-pj-throne');
  beam.dataset.faction = faction === 'horda' ? 'horda' : 'comunidad';
  beam.setAttribute('aria-hidden', 'true');
  beam.appendChild(node('span', 'fj-pj-throne__beam'));
  return beam;
}
