import { t } from '../../ui/i18n.js';
import { request } from './api.js';

export const HEROES = Object.freeze([
  { id: 'enano', faction: 'comunidad', color: '#ff8a2b', nameKey: 'forja.pj.enano.name', name: 'Enano herrero', loreKey: 'forja.pj.enano.lore', lore: 'Forja juramentos a golpe de martillo.' },
  { id: 'elfo', faction: 'comunidad', color: '#2affc1', nameKey: 'forja.pj.elfo.name', name: 'Elfo explorador', loreKey: 'forja.pj.elfo.lore', lore: 'Lee el viento antes de tensar el arco.' },
  { id: 'hobbit', faction: 'comunidad', color: '#ffc94a', nameKey: 'forja.pj.hobbit.name', name: 'Hobbit aventurero', loreKey: 'forja.pj.hobbit.lore', lore: 'Pequeños pasos, coraje descomunal.' },
  { id: 'mago', faction: 'comunidad', color: '#7fc8ff', nameKey: 'forja.pj.mago.name', name: 'Mago errante', loreKey: 'forja.pj.mago.lore', lore: 'Guarda luz antigua en su cristal.' },
  { id: 'orco-minero', faction: 'horda', color: '#ff9a3c', nameKey: 'forja.pj.orco-minero.name', name: 'Orco minero', loreKey: 'forja.pj.orco-minero.lore', lore: 'Desentierra hierro bajo la montaña.' },
  { id: 'uruk', faction: 'horda', color: '#ff3b1f', nameKey: 'forja.pj.uruk.name', name: 'Uruk berserker', loreKey: 'forja.pj.uruk.lore', lore: 'Dos filos, una furia sin tregua.' },
  { id: 'jinete-huargo', faction: 'horda', color: '#b8c4d6', nameKey: 'forja.pj.jinete-huargo.name', name: 'Jinete de huargo', loreKey: 'forja.pj.jinete-huargo.lore', lore: 'Caza con colmillos y hierro negro.' },
  { id: 'chaman', faction: 'horda', color: '#7dff5a', nameKey: 'forja.pj.chaman.name', name: 'Chamán orco', loreKey: 'forja.pj.chaman.lore', lore: 'Habla con el humo de los huesos.' },
]);

export const HEROES_BY_ID = new Map(HEROES.map((hero) => [hero.id, hero]));
const ACHIEVEMENT_NAMES = {
  'alas-nazgul': 'Alas del Nazgûl', relampago: 'Relámpago de Isengard', vigilia: 'Vigilia del Ojo',
  llama: 'Llama de Anor', trono: 'Trono de obsidiana', daga: 'Daga de Morgul', lupa: 'Ojo de lince',
  erupcion: 'Erupción de Orodruin', legion: 'Legión de Mordor', centenario: 'El Anillo Centenario',
  troll: 'Troll de las cavernas',
};
const ACHIEVEMENT_DESCRIPTIONS = {
  'alas-nazgul': 'PR mergeado en menos de {value} min',
  relampago: '{value} PRs mergeados en una hora',
  vigilia: '{value} días hábiles seguidos con merge',
  llama: '{value} semanas con al menos un merge',
  trono: '{value} temporadas terminadas en el trono',
  daga: '{value} PRs de menos de 50 líneas en un mes',
  lupa: '{value} PRs de menos de 20 líneas',
  erupcion: '{value} PRs mergeados en un día',
  legion: '{value} PRs mergeados en un mes',
  centenario: '{value} PRs mergeados en total',
  troll: 'PR de {value}+ líneas',
};
const ACHIEVEMENT_UNITS = { minutes: 'min', prs: 'PRs', days: 'días', weeks: 'semanas', seasons: 'temporadas', lines: 'líneas' };
const ACHIEVEMENT_CATEGORIES = { velocidad: 'VELOCIDAD', constancia: 'CONSTANCIA', precision: 'PRECISIÓN', volumen: 'VOLUMEN' };
const MISSION_TITLES = {
  'merge-5': 'Mergeá 5 PRs', 'combo-3': 'Combo: 3 PRs en un mismo día',
  surgical: 'Un PR quirúrgico (<50 líneas)', 'big-work': 'Una gran obra (PR de 300+ líneas)',
  'days-3': 'Mergeá en 3 días distintos', 'early-bird': 'Madrugador: un merge antes de las 10:00',
};
const LEAGUE_NAMES = { mithril: 'Mithril', oro: 'Oro', plata: 'Plata', bronce: 'Bronce' };
let catalogPromise = null;

export function getCatalog() {
  if (!catalogPromise) {
    catalogPromise = request('/api/forja/catalog').then((catalog) => ({
      ...catalog,
      achievementsById: new Map((catalog.achievements || []).map((item) => [item.id, item])),
      missionsById: new Map((catalog.missions || []).map((item) => [item.id, item])),
      leaguesById: new Map((catalog.leagues || []).map((item) => [item.id, item])),
    })).catch((error) => {
      catalogPromise = null;
      throw error;
    });
  }
  return catalogPromise;
}

export function heroInfo(id) {
  const hero = HEROES_BY_ID.get(id);
  if (!hero) return null;
  return { ...hero, name: t(hero.nameKey, hero.name), lore: t(hero.loreKey, hero.lore) };
}

export function achievementName(id, catalog) {
  if (!catalog?.achievementsById.has(id)) return t('forja.achievement.unknown', 'Logro');
  return t(`forja.achievement.${id}.name`, ACHIEVEMENT_NAMES[id] || 'Logro');
}

export function achievementDescription(id, value, catalog) {
  if (!catalog?.achievementsById.has(id)) return '';
  return t(`forja.achievement.${id}.desc`, ACHIEVEMENT_DESCRIPTIONS[id] || '{value}', { value });
}

export function achievementUnit(id) {
  return t(`forja.achievement.unit.${id}`, ACHIEVEMENT_UNITS[id] || id || '');
}

export function achievementCategory(id) {
  return t(`forja.achievement.category.${id}`, ACHIEVEMENT_CATEGORIES[id] || id || '');
}

export function missionTitle(id, catalog) {
  if (!catalog?.missionsById.has(id)) return t('forja.mission.unknown', 'Misión');
  return t(`forja.mission.${id}.title`, MISSION_TITLES[id] || 'Misión');
}

export function leagueName(id, catalog) {
  return id && catalog?.leaguesById.has(id) && LEAGUE_NAMES[id]
    ? t(`forja.league.${id}`, LEAGUE_NAMES[id])
    : t('forja.arena.league.unranked', 'Sin liga');
}
