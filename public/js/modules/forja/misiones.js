import { t } from '../../ui/i18n.js';
import { missionTitle } from './catalog.js';
import { characterInfo } from './personajes.js';
import { bossCanvas, heroCanvas } from './sprites.js';
import { countdownParts } from './ui/format.js';
import { segmentedBar } from './ui/widgets.js';
import { node, percent } from './view.js';

const BOSS_SEEN_KEY = 'cwc.forja.bossSeen';

function missionProgress(mission) {
  const current = Math.max(0, Number(mission.cur) || 0);
  const maximum = Math.max(1, Number(mission.max) || 1);
  const wrap = node('div', 'fj-weekly-mission__progress');
  const track = segmentedBar({
    current,
    maximum,
    segments: maximum <= 10 ? maximum : 1,
    className: `fj-weekly-mission__track${maximum <= 10 ? ' fj-weekly-mission__track--segments' : ''}`,
    filledClass: maximum <= 10 ? 'fj-weekly-mission__segment--filled' : 'fj-weekly-mission__fill',
  });
  if (maximum <= 10) {
    // La barra compartida ya creó los segmentos.
  } else {
    track.firstElementChild.style.width = `${percent(current, maximum)}%`;
  }
  wrap.append(track, node('strong', '', `${current}/${maximum}`));
  return wrap;
}

function missionCard(mission, spec, catalog) {
  const card = node('article', `fj-weekly-mission${mission.done ? ' fj-weekly-mission--done' : ''}`);
  const icon = node('span', 'fj-weekly-mission__icon', spec.icon);
  icon.setAttribute('aria-hidden', 'true');
  card.append(icon, node('h2', '', missionTitle(mission.id, catalog)));
  card.appendChild(missionProgress({ ...mission, max: spec.max }));
  if (mission.done) {
    card.append(
      node('span', 'fj-weekly-mission__check', '✓'),
      node('span', 'fj-weekly-mission__ribbon', t('forja.missions.completed', 'COMPLETADA')),
    );
  }
  card.appendChild(node('strong', 'fj-weekly-mission__xp', t('forja.missions.xp', '+{xp} XP', { xp: Number(spec.xp) || 0 })));
  return card;
}

function hitterFigure(hitter) {
  const item = node('div', 'fj-boss-hitter');
  const name = hitter.displayName || t('forja.arena.unknownPlayer', 'Jugador');
  item.title = name;
  const character = characterInfo(hitter.character?.id);
  if (character) {
    const canvas = heroCanvas({
      id: character.id, scale: 0.5, effects: false, runes: false, ability: false, animate: false,
    });
    canvas.setAttribute('aria-label', name);
    item.appendChild(canvas);
  } else {
    const initials = node('span', 'fj-boss-hitter__initials', hitter.initials || '—');
    initials.setAttribute('aria-label', name);
    item.appendChild(initials);
  }
  item.appendChild(node('strong', 'fj-boss-hitter__hits', `+${Math.max(0, Number(hitter.hits) || 0)}`));
  return item;
}

function renderHitters(root, hitters) {
  root.textContent = '';
  const list = Array.isArray(hitters) ? hitters : [];
  list.slice(0, 5).forEach((hitter) => root.appendChild(hitterFigure(hitter)));
  if (list.length > 5) {
    root.appendChild(node('span', 'fj-boss-hitters__more', t('forja.missions.moreHitters', '+{count} más', { count: list.length - 5 })));
  }
}

function rememberBossHits(canvas, boss) {
  if (!boss.weekKey) return;
  const current = Math.max(0, Number(boss.hits) || 0);
  let previous = null;
  try {
    let stored = null;
    try { stored = JSON.parse(localStorage.getItem(BOSS_SEEN_KEY) || 'null'); } catch { /* Se reemplaza el valor inválido. */ }
    if (stored?.weekKey === boss.weekKey) previous = Number(stored.hits);
    const legacyKey = `${BOSS_SEEN_KEY}.${boss.weekKey}`;
    const legacy = localStorage.getItem(legacyKey);
    if (!Number.isFinite(previous) && legacy !== null) previous = Number(legacy);
    const oldKeys = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(`${BOSS_SEEN_KEY}.`)) oldKeys.push(key);
    }
    oldKeys.forEach((key) => localStorage.removeItem(key));
    localStorage.setItem(BOSS_SEEN_KEY, JSON.stringify({ weekKey: boss.weekKey, hits: current }));
  } catch {
    return;
  }
  if (!Number.isFinite(previous) || current <= previous) return;
  canvas.addEventListener('fj:sprite-drawn', () => canvas.playHurt(current - previous), { once: true });
}

function bossSection(me) {
  const boss = me.boss;
  const section = node('section', 'fj-weekly-boss');
  const heading = node('header', 'fj-weekly-boss__head');
  heading.append(
    node('h2', '', t('forja.missions.bossTitle', 'JEFE DE LA SEMANA')),
    node('p', '', t('forja.missions.bossSubtitle', 'Cada PR mergeado del equipo le pega un golpe.')),
  );

  const stage = node('div', 'fj-weekly-boss__stage');
  const bossFigure = node('div', 'fj-weekly-boss__figure');
  const canvas = bossCanvas({ scale: 1.5, state: boss.defeated ? 'defeated' : 'idle' });
  canvas.setAttribute('aria-label', t('forja.missions.bossAlt', 'Balrog, jefe de la semana'));
  bossFigure.appendChild(canvas);
  rememberBossHits(canvas, boss);

  const fight = node('div', 'fj-weekly-boss__fight');
  const hpLabel = node('strong', 'fj-weekly-boss__hp-label', t('forja.missions.bossHp', 'HP {hp}/{maxHp}', {
    hp: Math.max(0, Number(boss.hp) || 0), maxHp: Math.max(0, Number(boss.maxHp) || 0),
  }));
  const hpTrack = node('div', 'fj-weekly-boss__hp');
  hpTrack.setAttribute('role', 'progressbar');
  hpTrack.setAttribute('aria-valuemin', '0');
  hpTrack.setAttribute('aria-valuemax', String(Math.max(0, Number(boss.maxHp) || 0)));
  hpTrack.setAttribute('aria-valuenow', String(Math.max(0, Number(boss.hp) || 0)));
  const hpFill = node('i');
  hpFill.style.width = `${percent(boss.hp, boss.maxHp)}%`;
  hpTrack.appendChild(hpFill);
  const hitters = node('div', 'fj-boss-hitters');
  renderHitters(hitters, boss.hitters);
  const contribution = me.bossContribution || {};
  const ownLine = Number(contribution.hits) > 0
    ? t('forja.missions.yourHits', 'Tus golpes: {hits} · puesto #{rank}', { hits: Number(contribution.hits) || 0, rank: contribution.rank ?? '—' })
    : t('forja.missions.noHits', 'Todavía no le pegaste: mergeá un PR esta semana');
  fight.append(hpLabel, hpTrack, hitters, node('p', 'fj-weekly-boss__contribution', ownLine));

  const chest = node('aside', 'fj-boss-chest');
  const chestSprite = node('div', `fj-boss-chest__sprite${boss.defeated ? ' fj-boss-chest__sprite--open' : ''}`);
  chestSprite.setAttribute('aria-hidden', 'true');
  const hitterCount = Array.isArray(boss.hitters) ? boss.hitters.length : 0;
  const chestCopy = boss.defeated
    ? t('forja.missions.chestDefeated', '¡Balrog derrotado! +{xp} XP para los {count} que lo golpearon', { xp: Number(boss.rewardXp) || 0, count: hitterCount })
    : t('forja.missions.chestReady', 'Cofre épico para todos · +{xp} XP para quien lo golpee', { xp: Number(boss.rewardXp) || 0 });
  chest.append(chestSprite, node('strong', '', chestCopy));
  stage.append(bossFigure, fight, chest);
  section.append(heading, stage);

  return section;
}

export function renderMisiones(root, { me, catalog } = {}) {
  root.textContent = '';
  const panel = node('div', 'fj-misiones-tab');
  const missions = me?.missions;
  const boss = me?.boss;
  if (!missions || !boss) {
    panel.appendChild(node('p', 'fj-missions-empty', t('forja.missions.empty', 'Las misiones aparecen en tu próxima actualización.')));
    root.appendChild(panel);
    return;
  }

  const reset = countdownParts(missions.resetsAt) || { d: 0, h: 0 };
  const head = node('header', 'fj-missions-head');
  head.append(
    node('h1', '', t('forja.missions.title', 'MISIONES DE LA SEMANA')),
    node('span', 'fj-missions-reset', t('forja.missions.reset', '⏳ Se reinicia en {d}d {h}h', reset)),
  );
  const cards = node('section', 'fj-weekly-missions');
  (missions.list || []).slice(0, 3).forEach((mission) => {
    const spec = catalog?.missionsById.get(mission.id);
    if (spec) cards.appendChild(missionCard(mission, spec, catalog));
  });
  if (!cards.children.length) cards.appendChild(node('p', 'fj-missions-empty', t('forja.missions.empty', 'Las misiones aparecen en tu próxima actualización.')));
  const summary = node('p', 'fj-missions-summary', t('forja.missions.summary', '{done}/3 completadas · +{xp} XP esta semana', {
    done: Math.max(0, Number(missions.doneCount) || 0), xp: Math.max(0, Number(missions.xpEarned) || 0),
  }));
  panel.append(head, cards, summary, bossSection(me));
  root.appendChild(panel);
}
