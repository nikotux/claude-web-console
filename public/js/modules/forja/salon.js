import { t } from '../../ui/i18n.js';
import { achievementName } from './catalog.js';
import { characterInfo } from './personajes.js';
import { heroCanvas } from './sprites.js';
import { formatNumber, shortDate } from './ui/format.js';
import { badge, tierInfo, xpProgress } from './ui/widgets.js';
import {
  iconNode, levelName, node, percent, safeExternalUrl, staleLabel,
} from './view.js';

function heading(title, aside = '') {
  const head = node('div', 'fj-section-head');
  head.appendChild(node('h2', 'fj-section-title', title));
  if (aside) head.appendChild(node('span', 'fj-section-aside', aside));
  return head;
}

function compactNumber(value) {
  const amount = Math.max(0, Number(value) || 0);
  if (amount < 1000) return formatNumber(amount);
  return `${(amount / 1000).toFixed(amount >= 10000 ? 0 : 1).replace('.0', '')}k`;
}

function renderShowcase(data, options) {
  const showcase = node('section', 'fj-pixel-box fj-showcase');
  showcase.appendChild(node('h3', 'fj-pixel-label', t('forja.salon.showcase', 'VITRINA')));
  if (Array.isArray(data.achievements) && Array.isArray(data.showcase)) {
    const byId = new Map(data.achievements.map((achievement) => [achievement.id, achievement]));
    const achievements = data.showcase
      .map((id) => byId.get(id))
      .filter((achievement) => achievement && options.catalog?.achievementsById.has(achievement.id))
      .slice(0, 3);
    const list = node('div', 'fj-showcase-list');
    achievements.forEach((achievement) => {
      const tier = tierInfo(achievement);
      const emblem = options.catalog?.achievementsById.get(achievement.id)?.emblem ?? 0;
      const item = node('button', 'fj-showcase-achievement');
      item.type = 'button';
      item.addEventListener('click', () => options.onSwitchTab?.('achievements', achievement.id));
      const copy = node('span', 'fj-showcase-achievement__copy');
      copy.append(node('strong', '', achievementName(achievement.id, options.catalog)), node('span', '', tier.label));
      item.append(badge({
        tierIndex: tier.index, emblem, size: 1, locked: tier.index < 0,
      }), copy);
      list.appendChild(item);
    });
    if (!achievements.length) list.appendChild(node('p', 'fj-showcase-empty', t('forja.salon.showcaseEmpty', 'Todavía vacía')));
    showcase.appendChild(list);
    return showcase;
  }
  return showcase;
}

function miniStat(label, value) {
  const card = node('div', 'fj-mini-stat');
  card.append(node('span', '', label), node('strong', '', value));
  return card;
}

function renderHallSummary(data, options) {
  const { icon } = options;
  const info = characterInfo(data.character?.id);
  const hall = node('section', 'fj-hall');
  const heroSide = node('div', 'fj-hall-hero');
  heroSide.appendChild(node('h2', 'fj-pixel-heading', t('forja.salon.hallTitle', 'MI SALÓN')));
  if (info) {
    const canvas = heroCanvas({ id: info.id, scale: 2, effects: true, glow: data.character?.tier || 'novato' });
    canvas.setAttribute('aria-label', info.name);
    heroSide.appendChild(canvas);
  }
  const change = node('button', 'fj-pixel-button fj-change-hero', t('forja.salon.changeHero', 'Cambiar héroe'));
  change.type = 'button';
  change.disabled = !Array.isArray(data.characters) || !info;
  heroSide.appendChild(change);

  const statsSide = node('div', 'fj-hall-stats');
  const levelTop = node('div', 'fj-level-top');
  const badge = node('div', 'fj-level-badge');
  badge.append(node('span', '', t('forja.salon.levelShort', 'NV')), node('strong', '', Number(data.level?.number) || 1));
  const xp = xpProgress(data) || { current: 0, maximum: 1, maxed: false };
  const xpBlock = node('div', 'fj-hall-xp');
  const xpLabel = xp.maxed
    ? xp.label
    : t('forja.salon.xpValue', '{current} / {maximum} XP', { current: formatNumber(xp.current), maximum: formatNumber(xp.maximum) });
  xpBlock.appendChild(node('strong', '', xpLabel));
  const track = node('div', 'fj-pixel-progress');
  track.title = t('forja.salon.xpBreakdown', 'PRs {prs} · Misiones {missions} · Logros {achievements} · Jefe {boss} · Duelos {duels}', {
    prs: Number(data.xp?.prs) || 0,
    missions: Number(data.xp?.missions) || 0,
    achievements: Number(data.xp?.achievements) || 0,
    boss: Number(data.xp?.boss) || 0,
    duels: Number(data.xp?.duels) || 0,
  });
  track.setAttribute('role', 'progressbar');
  track.setAttribute('aria-valuenow', String(xp.current));
  track.setAttribute('aria-valuemax', String(xp.maximum));
  const fill = node('i');
  fill.style.width = `${xp.maxed ? 100 : percent(xp.current, xp.maximum)}%`;
  track.appendChild(fill);
  xpBlock.appendChild(track);
  levelTop.append(badge, xpBlock);
  statsSide.append(levelTop, node('h3', 'fj-rank-title', levelName(data.level)));

  const middle = node('div', 'fj-hall-middle');
  const streak = node('section', 'fj-pixel-box fj-streak-box');
  streak.append(node('h3', 'fj-pixel-label', t('forja.salon.streak', 'RACHA')), node('strong', '', t('forja.salon.streakDays', '🔥 {count} días', { count: data.currentStreak || 0 })));
  middle.append(streak, renderShowcase(data, options));
  statsSide.appendChild(middle);

  const week = data.week || {};
  const mini = node('div', 'fj-hall-mini-stats');
  mini.append(
    miniStat(t('forja.salon.weekPrs', 'PRs esta semana'), formatNumber(Math.max(0, Number(week.prs) || 0))),
    miniStat(t('forja.salon.weekImpact', 'Impacto'), t('forja.salon.linesValue', '+{count} líneas', { count: compactNumber(week.lines) })),
    miniStat(t('forja.salon.bestDay', 'Mejor día'), formatNumber(Math.max(0, Number(week.bestDayCount) || 0))),
  );
  statsSide.appendChild(mini);
  const missionStrip = node('button', 'fj-salon-missions', t('forja.salon.missionsStrip', '📜 Misiones {done}/3 · 🔥 Balrog {hp}/{maxHp}', {
    done: Math.max(0, Number(data.missions?.doneCount) || 0),
    hp: data.boss ? Math.max(0, Number(data.boss.hp) || 0) : '—',
    maxHp: data.boss ? Math.max(0, Number(data.boss.maxHp) || 0) : '—',
  }));
  missionStrip.type = 'button';
  missionStrip.addEventListener('click', () => options.onSwitchTab?.('missions'));
  statsSide.appendChild(missionStrip);
  hall.append(heroSide, statsSide);

  let selector = null;
  change.addEventListener('click', () => {
    if (!selector) {
      selector = renderCharacterSelector(data, options);
      hall.after(selector);
    } else {
      selector.hidden = !selector.hidden;
    }
    change.textContent = selector.hidden
      ? t('forja.salon.changeHero', 'Cambiar héroe')
      : t('forja.salon.closeSelector', 'Cerrar selector');
  });
  return hall;
}

function characterCard(info, data, choose) {
  const selected = info.id === data.character?.id;
  const card = node('button', `fj-hero-card fj-hero-card--${info.faction}${selected ? ' fj-hero-card--selected' : ''}`);
  card.type = 'button';
  card.dataset.characterId = info.id;
  card.setAttribute('aria-pressed', String(selected));
  const portrait = node('span', 'fj-hero-card__portrait');
  const canvas = heroCanvas({ id: info.id, scale: 1, effects: true, glow: data.character?.tier || 'novato' });
  canvas.setAttribute('aria-label', info.name);
  portrait.appendChild(canvas);
  if (selected) portrait.appendChild(node('span', 'fj-hero-card__selected', t('forja.pj.chosen', 'Elegido')));
  const copy = node('span', 'fj-hero-card__copy');
  copy.append(node('strong', '', info.name), node('span', '', info.lore));
  card.append(portrait, copy);
  card.addEventListener('click', () => choose(info.id));
  return card;
}

function renderCharacterSelector(data, options) {
  const section = node('section', 'fj-character-selector');
  section.appendChild(node('h2', 'fj-pixel-heading', t('forja.pj.pickTitle', 'Elegí tu héroe')));
  if (!data.character?.chosen) section.appendChild(node('p', 'fj-selector-note', t('forja.pj.autoNote', 'Mientras no elijas, la Forja te asigna uno según tu usuario de GitHub.')));
  const available = (data.characters || []).map((item) => characterInfo(item?.id)).filter(Boolean);
  const roster = node('div', 'fj-selector-roster');
  const feedback = node('p', 'fj-pj-feedback');
  feedback.hidden = true;
  feedback.setAttribute('aria-live', 'polite');
  let saving = false;
  const choose = async (id) => {
    if (saving || id === data.character?.id) return;
    saving = true;
    feedback.hidden = false;
    feedback.textContent = t('forja.pj.saving', 'Guardando tu personaje…');
    section.querySelectorAll('button').forEach((button) => { button.disabled = true; });
    try {
      const character = await options.onChooseCharacter(id);
      renderSalon(section.closest('.fj-salon').parentElement, { ...data, character }, options);
    } catch (error) {
      saving = false;
      feedback.textContent = error?.message || t('forja.pj.saveError', 'No pudimos guardar tu personaje.');
      feedback.classList.add('fj-pj-feedback--error');
      section.querySelectorAll('button').forEach((button) => { button.disabled = false; });
    }
  };
  for (const faction of ['comunidad', 'horda']) {
    const group = node('section', `fj-selector-faction fj-selector-faction--${faction}`);
    group.appendChild(node('h3', '', faction === 'comunidad'
      ? t('forja.pj.faction.comunidad', 'La Comunidad')
      : t('forja.pj.faction.horda', 'La Horda')));
    const grid = node('div', 'fj-selector-grid');
    available.filter((info) => info.faction === faction).forEach((info) => grid.appendChild(characterCard(info, data, choose)));
    group.appendChild(grid);
    roster.appendChild(group);
  }
  section.append(roster, feedback);
  return section;
}

function renderChronicle(data, icon) {
  const section = node('section', 'fj-section');
  section.appendChild(heading(t('forja.salon.chronicleTitle', 'Tu crónica')));
  const path = node('div', 'fj-chronicle');
  for (const item of data.chronicle || []) {
    const milestone = node('article', `fj-milestone${item.achieved ? '' : ' fj-milestone--future'}`);
    const rune = node('span', 'fj-rune');
    rune.setAttribute('aria-hidden', 'true');
    rune.appendChild(iconNode(icon, item.achieved ? 'flame' : 'sparkle', 17));
    milestone.appendChild(rune);
    if (item.achieved) {
      milestone.append(
        node('span', 'fj-milestone-date', shortDate(item.date)),
        node('strong', '', item.milestone === 1 ? t('forja.salon.firstRing', 'Primer anillo') : t('forja.salon.ringNumber', 'Anillo nº {count}', { count: item.milestone })),
        node('span', 'fj-milestone-pr', `#${item.number}`),
        node('p', '', item.title || ''),
      );
    } else {
      milestone.append(
        node('span', 'fj-milestone-date', t('forja.salon.nextMilestone', 'Próximo hito')),
        node('strong', '', t('forja.milestone.next', 'Anillo nº {n}', { n: item.milestone })),
        node('span', 'fj-milestone-pr', t('forja.salon.remaining', 'faltan {count}', { count: item.remaining })),
      );
    }
    path.appendChild(milestone);
  }
  if (!path.children.length) path.appendChild(node('p', 'fj-empty', t('forja.salon.emptyChronicle', 'Tu primer hito aparecerá con el próximo merge.')));
  section.appendChild(path);
  return section;
}

function recentCard(pr, index) {
  const card = node('article', `fj-recent${index === 0 ? ' fj-recent--newest' : ''}`);
  card.appendChild(node('span', 'fj-recent-number', `#${pr.number}`));
  const copy = node('div', 'fj-recent-copy');
  const href = safeExternalUrl(pr.url);
  const title = href ? node('a', '', pr.title || '') : node('strong', '', pr.title || '');
  if (href) { title.href = href; title.target = '_blank'; title.rel = 'noopener'; }
  const meta = node('p');
  meta.append(node('span', 'fj-plus', `+${Number(pr.additions) || 0}`), document.createTextNode(' / '), node('span', 'fj-minus', `−${Number(pr.deletions) || 0}`), document.createTextNode(` · ${t('forja.salon.minutes', '{count} min', { count: Number(pr.minutesOpen) || 0 })}`));
  copy.append(title, meta);
  card.append(copy, node('span', 'fj-merged', t('forja.salon.merged', 'Mergeado')));
  return card;
}

function renderRecent(data) {
  const section = node('section', 'fj-section');
  section.appendChild(heading(t('forja.salon.recentTitle', 'Anillos recién forjados'), t('forja.salon.recentAside', 'Más nuevos primero')));
  const list = node('div', 'fj-recent-list');
  (data.recent || []).forEach((pr, index) => list.appendChild(recentCard(pr, index)));
  if (!list.children.length) list.appendChild(node('p', 'fj-empty', t('forja.salon.emptyRecent', 'Todavía no hay anillos recientes.')));
  section.appendChild(list);
  return section;
}

export function renderSalon(root, data, options) {
  const { icon } = options;
  root.textContent = '';
  const panel = node('div', 'fj-salon');
  const intro = node('header', 'fj-intro');
  const title = node('div');
  title.append(node('h1', '', t('forja.salon.title', 'Mi salón')), node('p', '', t('forja.salon.subtitle', 'Tu recorrido personal en las entrañas de Orodruin')));
  const privacy = node('span', 'fj-privacy');
  privacy.append(iconNode(icon, 'lock', 13), document.createTextNode(t('forja.salon.private', 'Solo vos ves esto')));
  intro.append(title, privacy);
  panel.append(intro, renderHallSummary(data, options), renderChronicle(data, icon), renderRecent(data));
  if (data.stale) panel.appendChild(node('p', 'fj-panel-stale', staleLabel(data)));
  panel.appendChild(node('footer', 'fj-footer', t('forja.salon.footer', '1 PR mergeado = XP forjada · tu recorrido es privado')));
  root.appendChild(panel);
}
