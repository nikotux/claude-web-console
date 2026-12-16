import { t } from '../../ui/i18n.js';
import { achievementName, leagueName, missionTitle } from './catalog.js';
import { characterInfo, throneEffect } from './personajes.js';
import { heroCanvas } from './sprites.js';
import { countdownParts, relativeTime } from './ui/format.js';
import { segmentedBar, tierInfo } from './ui/widgets.js';
import { formatSeason, levelCode, levelName, node, staleLabel } from './view.js';

function leagueChip(league, catalog) {
  const id = typeof league === 'string' ? league : league?.id;
  return node('span', `fj-league-chip${id ? ` fj-league-chip--${id}` : ''}`, leagueName(id, catalog));
}

function podiumPlayer(player, rank, arena, catalog) {
  const character = characterInfo(player.character?.id);
  const card = node('article', `fj-podium-player fj-podium-player--${rank}${player.isMe ? ' fj-podium-player--me' : ''}${character ? ' fj-pj-podium-player' : ''}`);
  const mvp = arena.mvp && arena.mvp.displayName === player.displayName && arena.mvp.initials === player.initials;
  const visual = node('div', 'fj-podium-visual');
  if (character) {
    const stage = node('div', 'fj-pj-podium-stage');
    if (rank === 1) stage.appendChild(throneEffect(player.character.faction || character.faction));
    const canvas = heroCanvas({
      id: character.id,
      scale: rank === 1 ? 1.5 : 1.25,
      effects: false,
      glow: player.character?.tier || 'novato',
      crown: rank === 1,
      runes: false,
    });
    canvas.setAttribute('aria-label', character.name);
    stage.appendChild(canvas);
    stage.appendChild(node('span', 'fj-arena-level', levelCode(player.level)));
    if (player.isMe) stage.appendChild(node('span', 'fj-you', t('forja.arena.you', 'Tú')));
    visual.appendChild(stage);
  } else {
    const avatar = node('div', 'fj-arena-avatar', player.initials || '—');
    avatar.appendChild(node('span', 'fj-arena-level', levelCode(player.level)));
    if (player.isMe) avatar.appendChild(node('span', 'fj-you', t('forja.arena.you', 'Tú')));
    visual.appendChild(avatar);
  }
  visual.appendChild(node('div', 'fj-pedestal', `${rank}º`));
  const details = node('div', 'fj-podium-details');
  details.append(
    node('strong', 'fj-player-name', player.displayName || t('forja.arena.unknownPlayer', 'Jugador')),
    leagueChip(player.league, catalog),
  );
  if (character) details.appendChild(node('span', 'fj-player-faction', character.factionLabel));
  const scoreRow = node('div', 'fj-pj-score-row');
  scoreRow.appendChild(node('b', 'fj-season-score', t('forja.arena.rings', '{count} anillos', { count: player.seasonCount || 0 })));
  if (mvp) scoreRow.appendChild(node('span', 'fj-pj-mvp-chip', t('forja.arena.mvpChip', '🔥 +{count} hoy · MVP', { count: arena.mvp.count })));
  details.append(
    node('span', 'fj-player-title', levelName(player.level)),
    scoreRow,
    node('span', 'fj-total-score', player.xp !== undefined
      ? t('forja.arena.totalXp', '{count} XP total', { count: Number(player.xp) || 0 })
      : t('forja.arena.totalRings', '{count} anillos totales', { count: player.total || 0 })),
  );
  const gap = (arena.gaps || []).find((item) => item.toRank === rank);
  if (gap) details.appendChild(node('span', 'fj-gap', rank === 2
    ? t('forja.arena.behindThrone', '{count} detrás del trono', { count: gap.value })
    : t('forja.arena.behindPrevious', '{count} detrás del puesto anterior', { count: gap.value })));
  card.append(visual, details);
  return card;
}

function renderPodium(arena, catalog) {
  const section = node('section', 'fj-arena-stage');
  const byRank = new Map((arena.players || []).map((player) => [Number(player.rank), player]));
  if (characterInfo(byRank.get(1)?.character?.id)) section.classList.add('fj-podium--heroes');
  const eye = node('div', 'fj-eye');
  eye.setAttribute('aria-hidden', 'true');
  eye.append(node('span'), node('i'));
  section.appendChild(eye);
  const grid = node('div', 'fj-podium-grid');
  const podiumSize = Math.min(3, byRank.size);
  if (podiumSize) grid.classList.add(`fj-podium-grid--${podiumSize}`);
  for (const rank of [2, 1, 3]) {
    const player = byRank.get(rank);
    if (player) grid.appendChild(podiumPlayer(player, rank, arena, catalog));
  }
  if (!grid.children.length) grid.appendChild(node('p', 'fj-empty', t('forja.arena.empty', 'La arena todavía espera a sus primeros jugadores.')));
  section.appendChild(grid);
  return section;
}

function panelHeading(title) {
  const heading = node('header', 'fj-arena-panel__head');
  heading.appendChild(node('h2', '', title));
  return heading;
}

function trendLine(league, currentId, catalog) {
  if (!currentId) return `= ${t('forja.arena.league.pending', 'Clasificación pendiente')}`;
  const previous = league?.previous;
  const previousId = typeof previous === 'string' ? previous : previous?.id;
  const previousName = leagueName(previousId, catalog);
  const rawTrend = String(league?.trend ?? '').toLowerCase();
  const numericTrend = Number(league?.trend);
  const wentUp = rawTrend === 'up' || rawTrend === 'ascenso' || numericTrend > 0;
  const wentDown = rawTrend === 'down' || rawTrend === 'descenso' || numericTrend < 0;
  if (wentUp && previousId) return `▲ ${t('forja.arena.league.trendUp', 'Subiste desde {league}', { league: previousName })}`;
  if (wentDown && previousId) return `▼ ${t('forja.arena.league.trendDown', 'Bajaste desde {league}', { league: previousName })}`;
  if (previousId) return `= ${t('forja.arena.league.trendSame', 'Seguís en {league}', { league: leagueName(currentId, catalog) })}`;
  return `= ${t('forja.arena.league.firstSeason', 'Primera temporada en {league}', { league: leagueName(currentId, catalog) })}`;
}

function leaguePanel(privateData, me, catalog) {
  const league = privateData?.league || me?.league || {};
  const currentId = league.id || me?.league?.id || '';
  const panel = node('section', `fj-arena-panel fj-league-panel${currentId ? ` fj-league-panel--${currentId}` : ''}`);
  panel.appendChild(panelHeading(currentId
    ? t('forja.arena.league.title', 'Liga de {name}', { name: leagueName(currentId, catalog) })
    : t('forja.arena.league.titleUnknown', 'Tu liga')));
  const ladder = node('ol', 'fj-league-ladder');
  const leagues = [...(catalog?.leaguesById.values() || [])].sort((left, right) => Number(right.min) - Number(left.min));
  leagues.forEach(({ id }) => {
    const item = node('li', `fj-league-rank fj-league-rank--${id}${id === currentId ? ' fj-league-rank--current' : ''}`);
    const shield = node('span', 'fj-league-shield');
    shield.setAttribute('aria-hidden', 'true');
    item.append(shield, node('strong', '', leagueName(id, catalog)));
    if (id === currentId) item.appendChild(node('span', 'fj-league-marker', '◀'));
    ladder.appendChild(item);
  });
  panel.appendChild(ladder);
  panel.appendChild(node('strong', 'fj-league-xp', t('forja.arena.league.seasonXp', '{xp} XP de temporada', { xp: Number(league.seasonXp) || 0 })));
  let nextCopy = t('forja.arena.league.pending', 'Clasificación pendiente');
  if (league.next) nextCopy = t('forja.arena.league.next', 'Te faltan {xp} XP para {league}', { xp: Number(league.next.xpNeeded) || 0, league: leagueName(league.next.id, catalog) });
  else if (currentId === 'mithril') nextCopy = t('forja.arena.league.max', '¡Liga máxima!');
  panel.appendChild(node('p', 'fj-league-next', nextCopy));
  panel.appendChild(node('p', 'fj-league-trend', trendLine(league, currentId, catalog)));
  return panel;
}

function duelHero(character, initials, rival = false) {
  const figure = node('div', `fj-duel-hero${rival ? ' fj-duel-hero--rival' : ''}`);
  const info = characterInfo(character?.id);
  if (!info) {
    figure.appendChild(node('span', 'fj-duel-avatar', initials || '—'));
    return figure;
  }
  const scale = typeof matchMedia === 'function' && matchMedia('(max-width: 520px)').matches ? 0.8 : 1;
  const canvas = heroCanvas({ id: info.id, scale, effects: true, runes: false });
  canvas.setAttribute('aria-label', info.name);
  figure.appendChild(canvas);
  return figure;
}

function duelBar(value, segments, tone) {
  const track = segmentedBar({ current: value, maximum: segments, segments: 1, className: `fj-duel-bar fj-duel-bar--${tone}` });
  track.style.setProperty('--fj-duel-segments', String(segments));
  track.style.setProperty('--fj-duel-segment', `${100 / segments}%`);
  track.firstElementChild.style.width = `${Math.min(100, (value / segments) * 100)}%`;
  return track;
}

function duelCountdown(endsAt) {
  const remaining = countdownParts(endsAt);
  return remaining
    ? t('forja.arena.duel.ends', 'Termina en {d}d {h}h', remaining)
    : t('forja.arena.duel.endsUnknown', 'Final pendiente');
}

function duelPanel(privateData, me) {
  const panel = node('section', 'fj-arena-panel fj-duel-panel');
  panel.appendChild(panelHeading(t('forja.arena.duel.title', 'DUELO DE LA SEMANA')));
  const duel = privateData?.duel;
  if (!duel) {
    panel.appendChild(node('p', 'fj-duel-empty', t('forja.arena.duel.empty', 'Necesitás un rival: invitá a alguien a la Forja')));
    return panel;
  }
  const myScore = Math.max(0, Math.floor(Number(duel.me) || 0));
  const rivalScore = Math.max(0, Math.floor(Number(duel.rivalScore) || 0));
  const segments = Math.max(myScore, rivalScore, 5);
  const stage = node('div', 'fj-duel-stage');
  const mine = node('div', 'fj-duel-fighter');
  mine.append(
    duelHero(privateData.character || me?.character, privateData.initials || me?.initials),
    node('strong', '', privateData.displayName || me?.displayName || t('forja.arena.you', 'Tú')),
  );
  const rival = node('div', 'fj-duel-fighter');
  rival.append(duelHero(duel.rival?.character, duel.rival?.initials, true), node('strong', '', duel.rival?.displayName || t('forja.arena.rival', 'tu rival')));
  stage.append(mine, node('span', 'fj-duel-bolt', '⚡'), rival);
  const score = node('strong', 'fj-duel-score', t('forja.arena.duel.score', 'TÚ {me} vs {rival} RIVAL', { me: myScore, rival: rivalScore }));
  const bars = node('div', 'fj-duel-bars');
  bars.append(duelBar(myScore, segments, 'mine'), duelBar(rivalScore, segments, 'rival'));
  const statusKey = myScore > rivalScore ? 'winning' : myScore < rivalScore ? 'losing' : 'tied';
  const statusDefaults = { winning: 'Vas ganando', losing: 'Vas perdiendo', tied: 'Empate' };
  const meta = node('div', 'fj-duel-meta');
  meta.append(
    node('strong', `fj-duel-status fj-duel-status--${statusKey}`, t(`forja.arena.duel.${statusKey}`, statusDefaults[statusKey])),
    node('span', '', duelCountdown(duel.endsAt)),
    node('span', '', t('forja.arena.duel.reward', 'Premio: +{xp} XP', { xp: Number(duel.rewardXp) || 0 })),
    node('span', '', t('forja.arena.duel.record', '{wins}G · {losses}P · {ties}E', {
      wins: Number(duel.history?.wins) || 0,
      losses: Number(duel.history?.losses) || 0,
      ties: Number(duel.history?.ties) || 0,
    })),
  );
  panel.append(stage, score, bars, meta);
  return panel;
}

function feedIcon(event) {
  if (event.icon) return event.icon;
  return { merge: '⚡', level: '🏆', boss: '👹', league: '🛡️', duel: '⚔️' }[event.type] || '🔥';
}

function feedText(event, catalog) {
  const name = event.displayName || t('forja.arena.unknownPlayer', 'Jugador');
  const params = event.params || {};
  if (event.type === 'fast-merge') return t('forja.feed.fast-merge', '{name} mergeó en {minutes} min', { name, minutes: params.minutes || 0 });
  if (event.type === 'combo') return t('forja.feed.combo', '{name}: {count} PRs en un día', { name, count: params.count || 0 });
  if (event.type === 'achievement') return t('forja.feed.achievement', '{name} desbloqueó {achievement} · {tier}', {
    name, achievement: achievementName(params.achievementId, catalog), tier: tierInfo({ tier: params.tier }).label,
  });
  if (event.type === 'mission') return t('forja.feed.mission', '{name} completó «{mission}»', { name, mission: missionTitle(params.missionId, catalog) });
  if (event.type === 'level-up') return t('forja.feed.level-up', '{name} subió a NV {level}', { name, level: params.level || 1 });
  if (event.type === 'boss' && params.bossId) return t('forja.feed.boss-defeated', '¡El equipo derrotó al Balrog!');
  if (event.type === 'boss') return t('forja.feed.boss-half', 'Jefe de la semana: {hits}/{maxHp}', { hits: params.hits || 0, maxHp: params.maxHp || 0 });
  if (event.type === 'duel-win') return t('forja.feed.duel-win', '{name} ganó el duelo', { name });
  return t('forja.arena.feed.event', 'Algo se forjó en la arena');
}

function feedPanel(arena, catalog) {
  const panel = node('section', 'fj-arena-panel fj-feed-panel');
  panel.appendChild(panelHeading(t('forja.arena.feed.title', 'EN VIVO')));
  const events = (arena.feed || []).slice(0, 8);
  if (!events.length) {
    panel.appendChild(node('p', 'fj-feed-empty', t('forja.arena.feed.empty', 'La forja está en silencio… por ahora.')));
    return panel;
  }
  const list = node('ol', 'fj-live-feed');
  events.forEach((event) => {
    const item = node('li', 'fj-feed-event');
    const icon = node('span', 'fj-feed-icon', feedIcon(event));
    icon.setAttribute('aria-hidden', 'true');
    item.append(icon, node('span', 'fj-feed-text', feedText(event, catalog)), node('time', '', relativeTime(event.at)));
    list.appendChild(item);
  });
  panel.appendChild(list);
  return panel;
}

export function renderArena(root, arena = {}, privateData = {}, ctx = {}) {
  root.textContent = '';
  const panel = node('div', 'fj-arena');
  const banner = node('header', 'fj-arena-banner');
  const season = formatSeason(arena.season) || t('forja.arena.seasonUnknown', 'ACTUAL');
  const month = season.replace(/\s+(?:de\s+)?\d{4}$/iu, '');
  banner.append(
    node('h1', '', t('forja.arena.header', 'ARENA · TEMPORADA {month}', { month: String(month).toUpperCase() })),
    node('p', '', t('forja.arena.seasonInfo', 'termina en {days} días', {
      days: arena.season?.daysLeft ?? '—',
    })),
  );
  const me = (arena.players || []).find((player) => player.isMe);
  const top = node('div', 'fj-arena-top');
  top.append(renderPodium(arena, ctx.catalog), leaguePanel(privateData, me, ctx.catalog));
  const live = node('div', 'fj-arena-live-grid');
  live.append(duelPanel(privateData, me), feedPanel(arena, ctx.catalog));
  panel.append(banner, top, live);
  if (arena.stale) panel.appendChild(node('p', 'fj-panel-stale', staleLabel(arena)));
  panel.appendChild(node('footer', 'fj-footer', t('forja.arena.footer', 'Las brasas cuentan cuando el PR llega a merge.')));
  root.appendChild(panel);
}
