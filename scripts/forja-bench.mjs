// Benchmark determinista de computeForja; correrlo al cambiar sus cálculos o fechas.
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';

import { computeForja } from '../src/modules/forja/compute.js';
import { duelPairsForWeek } from '../src/modules/forja/duels.js';
import { leagueForXp } from '../src/modules/forja/leagues.js';
import { weeklyMissionsFor } from '../src/modules/forja/missions.js';

const NOW = new Date('2027-01-20T17:30:00.000Z');
const RUNS = 7;
const scenarios = [
  { name: '3×85', players: 3, prs: 85, budget: 20 },
  { name: '10×300', players: 10, prs: 300, budget: 50 },
  { name: '20×1000', players: 20, prs: 1000, budget: 150 },
  { name: '50×2000', players: 50, prs: 2000, budget: 600 },
];

function isoWeekKey(date) {
  const value = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const weekday = value.getUTCDay() || 7;
  value.setUTCDate(value.getUTCDate() + 4 - weekday);
  const year = value.getUTCFullYear();
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const week = Math.ceil((((value - yearStart) / 86_400_000) + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

function assertMissionSelection() {
  const groupIds = [
    new Set(['merge-5', 'combo-3']),
    new Set(['surgical', 'big-work']),
    new Set(['days-3', 'early-bird']),
  ];
  const monday = new Date('2026-01-05T12:00:00.000Z');
  for (let index = 0; index < 60; index += 1) {
    const date = new Date(monday.getTime() + index * 7 * 86_400_000);
    const weekKey = isoWeekKey(date);
    const first = weeklyMissionsFor(weekKey);
    const second = weeklyMissionsFor(weekKey);
    assert.deepEqual(first, second, `selección no determinística para ${weekKey}`);
    assert.equal(first.length, 3, `cantidad de misiones inválida para ${weekKey}`);
    first.forEach((mission, groupIndex) => {
      assert(groupIds[groupIndex].has(mission.id), `grupo inválido para ${mission.id}`);
    });
  }
}

function syntheticPr(number, mergedAt, additions = 20, deletions = 10, minutesOpen = 1) {
  return {
    number,
    title: `PR sintético ${number}`,
    mergedAt,
    createdAt: new Date(Date.parse(mergedAt) - minutesOpen * 60_000).toISOString(),
    additions,
    deletions,
  };
}

function achievement(snapshot, id) {
  const value = snapshot.achievements.find((item) => item.id === id);
  assert(value, `falta el logro ${id}`);
  return value;
}

function assertAchievements() {
  const players = syntheticPlayers();
  const alphaDates = [
    '2027-01-04T12:00:00.000Z', '2027-01-04T12:10:00.000Z',
    '2027-01-04T12:20:00.000Z', '2027-01-04T12:30:00.000Z',
    '2027-01-04T12:40:00.000Z', '2027-01-05T12:00:00.000Z',
    '2027-01-06T12:00:00.000Z', '2027-01-07T12:00:00.000Z',
    '2027-01-08T12:00:00.000Z', '2027-01-11T12:00:00.000Z',
    '2027-01-12T12:00:00.000Z', '2027-01-13T12:00:00.000Z',
    '2027-01-14T12:00:00.000Z', '2027-01-15T12:00:00.000Z',
    '2027-01-18T12:00:00.000Z', '2027-01-19T12:00:00.000Z',
    '2027-01-20T12:00:00.000Z', '2027-01-25T12:00:00.000Z',
    '2027-01-26T12:00:00.000Z', '2027-01-27T12:00:00.000Z',
    '2027-02-01T12:00:00.000Z', '2027-02-02T12:00:00.000Z',
    '2027-02-03T12:00:00.000Z', '2027-02-04T12:00:00.000Z',
    '2027-02-05T12:00:00.000Z',
  ];
  const speedMinutes = [90, 50, 20, 9, 4];
  const alphaPrs = alphaDates.map((mergedAt, index) => {
    const tiny = index < 10;
    const additions = index === 19 ? 1000 : (tiny ? 10 : 80);
    return syntheticPr(index + 1, mergedAt, additions, 0, speedMinutes[index] || 90);
  });
  const betaDates = [
    '2027-01-04T18:00:00.000Z', '2027-01-05T18:00:00.000Z',
    '2027-01-06T18:00:00.000Z', '2027-01-07T18:00:00.000Z',
    '2027-01-08T18:00:00.000Z', '2027-01-11T18:00:00.000Z',
    '2027-01-12T18:00:00.000Z', '2027-01-13T18:00:00.000Z',
    '2027-01-14T18:00:00.000Z', '2027-01-15T18:00:00.000Z',
    '2027-02-08T18:00:00.000Z', '2027-02-09T18:00:00.000Z',
    '2027-02-10T18:00:00.000Z', '2027-02-11T18:00:00.000Z',
    '2027-02-12T18:00:00.000Z',
  ];
  const betaPrs = betaDates.map((mergedAt, index) => (
    syntheticPr(100 + index, mergedAt, 80, 20, 120)
  ));
  const prsByUsername = new Map([['alpha', alphaPrs], ['beta', betaPrs]]);
  const result = computeForja(players, prsByUsername, { now: new Date('2027-03-01T17:00:00.000Z') });
  const alpha = result.snapshots.get('alpha');
  const beta = result.snapshots.get('beta');

  assert.equal(achievement(alpha, 'alas-nazgul').value, 4, 'métrica de velocidad incorrecta');
  assert.deepEqual(achievement(alpha, 'alas-nazgul').unlocked.map(({ at }) => at), alphaDates.slice(1, 5), 'fechas de velocidad incorrectas');
  assert.equal(achievement(alpha, 'relampago').value, 5, 'ventana rodante de una hora incorrecta');
  assert.equal(achievement(alpha, 'vigilia').value, 13, 'racha hábil incorrecta');
  assert.equal(achievement(alpha, 'llama').value, 5, 'semanas ISO incorrectas');
  assert.equal(achievement(alpha, 'trono').value, 2, 'temporadas ganadas incorrectas');
  assert.deepEqual(achievement(alpha, 'trono').unlocked, [
    { tier: 'bronce', at: '2027-02-01T05:00:00.000Z' },
    { tier: 'plata', at: '2027-03-01T05:00:00.000Z' },
  ], 'fechas del trono incorrectas');
  assert.equal(achievement(beta, 'trono').value, 1, 'el empate de temporada no contó para todos');
  assert.equal(achievement(alpha, 'daga').value, 10, 'mejor mes quirúrgico incorrecto');
  assert.equal(achievement(alpha, 'lupa').value, 10, 'total de PRs pequeños incorrecto');
  assert.equal(achievement(alpha, 'erupcion').value, 5, 'mejor día incorrecto');
  assert.equal(achievement(alpha, 'legion').value, 20, 'mejor mes incorrecto');
  assert.equal(achievement(alpha, 'centenario').value, 25, 'total de PRs incorrecto');
  assert.equal(achievement(alpha, 'troll').value, 1000, 'PR más grande incorrecto');
  assert.equal(achievement(alpha, 'trono').holdersPct.bronce, 100, 'rareza bronce incorrecta');
  assert.equal(achievement(alpha, 'trono').holdersPct.plata, 50, 'rareza plata incorrecta');
  assert.equal(achievement(alpha, 'alas-nazgul').holdersPct.epico, 50, 'rareza épica incorrecta');
  assert.deepEqual(alpha.showcase, ['alas-nazgul', 'relampago', 'vigilia'], 'orden por defecto de vitrina incorrecto');
  assert.equal(alpha.xp.achievements, 2250, 'XP por logros incorrecto');
  assert.equal(alpha.xp.today, 100, 'XP diario del desbloqueo de trono incorrecto');
  assert.equal(alpha.xp.week, 100, 'XP semanal del desbloqueo de trono incorrecto');
  for (const item of alpha.achievements) {
    for (const field of ['name', 'descs', 'unit', 'category', 'emblem', 'thresholds', 'better']) {
      assert(!Object.hasOwn(item, field), `el logro privado todavía publicó ${field}`);
    }
  }
  assert(!Object.hasOwn(alpha.level, 'title'), 'el nivel todavía publicó title');
  assert(!Object.hasOwn(alpha.league, 'name'), 'la liga todavía publicó name');
  assert(!Object.hasOwn(alpha.league.next || {}, 'name'), 'la liga siguiente todavía publicó name');
  assert(alpha.missions.list.every((mission) => !Object.hasOwn(mission, 'title')),
    'una misión todavía publicó title');
  assert(alpha.chronicle.every((milestone) => !Object.hasOwn(milestone, 'label')),
    'un hito todavía publicó label');
  assert(!Object.hasOwn(result.arena.season, 'month') && !Object.hasOwn(result.arena.season, 'label'),
    'la temporada todavía publicó month o label');
  assert.deepEqual(result.arena.players.find((player) => player.playerId)?.showcase[0], {
    id: 'alas-nazgul', tierIndex: 3, emblem: 0,
  }, 'la arena no publicó la vitrina mínima');
}

function syntheticPlayers() {
  return [
    { username: 'alpha', login: 'alpha', displayName: 'Alpha', initials: 'AL', configuredAt: '2026-12-01T00:00:00.000Z' },
    { username: 'beta', login: 'beta', displayName: 'Beta', initials: 'BE', configuredAt: '2026-12-01T00:00:00.000Z' },
  ];
}

function prsOnDistinctDays(prefix, count, numberOffset = 0) {
  const start = new Date(`${prefix}-01T12:00:00.000Z`);
  return Array.from({ length: count }, (_, index) => {
    const at = new Date(start.getTime() + index * 86_400_000).toISOString();
    return syntheticPr(numberOffset + index + 1, at, 10, 0, 20);
  });
}

function assertLeagues() {
  assert.equal(leagueForXp(0).id, 'bronce');
  assert.equal(leagueForXp(299).id, 'bronce');
  assert.equal(leagueForXp(300).id, 'plata');
  assert.equal(leagueForXp(799).id, 'plata');
  assert.equal(leagueForXp(800).id, 'oro');
  assert.equal(leagueForXp(1499).id, 'oro');
  assert.equal(leagueForXp(1500).id, 'mithril');

  const players = [
    { username: 'down', displayName: 'Baja', initials: 'BA' },
    { username: 'up', displayName: 'Sube', initials: 'SU' },
    { username: 'same', displayName: 'Igual', initials: 'IG' },
    { username: 'new', displayName: 'Nueva', initials: 'NU' },
  ];
  const prsByUsername = new Map([
    ['down', [...prsOnDistinctDays('2026-09', 10), ...prsOnDistinctDays('2026-10', 1, 100)]],
    ['up', [...prsOnDistinctDays('2026-09', 1), ...prsOnDistinctDays('2026-10', 10, 100)]],
    ['same', [...prsOnDistinctDays('2026-09', 1), ...prsOnDistinctDays('2026-10', 1, 100)]],
    ['new', prsOnDistinctDays('2026-10', 1)],
  ]);
  const result = computeForja(players, prsByUsername, { now: new Date('2026-10-28T17:00:00.000Z') });
  assert.deepEqual(result.snapshots.get('down').league, {
    id: 'bronce', seasonXp: 30,
    next: { id: 'plata', xpNeeded: 270 },
    previous: 'plata', trend: 'down',
  });
  assert.equal(result.snapshots.get('up').league.trend, 'up');
  assert.equal(result.snapshots.get('same').league.trend, 'same');
  assert.equal(result.snapshots.get('new').league.previous, null);
  assert.equal(result.snapshots.get('new').league.trend, null);
  assert.deepEqual(result.arena.players.find((player) => player.displayName === 'Sube').league, {
    id: 'plata', seasonXp: 300,
  });
}

function assertDuelPairingAndEpoch() {
  for (let count = 1; count <= 6; count += 1) {
    const players = Array.from({ length: count }, (_, index) => ({
      username: `duel-${index}`,
      displayName: `Duelista ${index}`,
      xp: { total: (count - index) * 100 },
    }));
    const first = duelPairsForWeek(players, '2027-W03').map((pair) => pair.map((player) => player.username));
    const second = duelPairsForWeek([...players].reverse(), '2027-W03').map((pair) => pair.map((player) => player.username));
    assert.deepEqual(first, second, `duelos no determinísticos para n=${count}`);
    assert.equal(first.length, count < 2 ? 0 : Math.ceil(count / 2));
    if (count > 1 && count % 2 === 1) {
      const appearances = first.flat().filter((username) => username === first.at(-1)[1]).length;
      assert.equal(appearances, 2, `el último duelista no reutilizó al rival anterior para n=${count}`);
    }
  }

  const players = syntheticPlayers();
  const prsByUsername = new Map([
    ['alpha', [
      syntheticPr(1, '2026-12-07T12:00:00.000Z', 80, 20, 20),
      syntheticPr(2, '2026-12-14T12:00:00.000Z', 80, 20, 20),
      syntheticPr(3, '2026-12-15T12:00:00.000Z', 80, 20, 20),
    ]],
    ['beta', [syntheticPr(10, '2026-12-14T13:00:00.000Z', 80, 20, 20)]],
  ]);
  const result = computeForja(players, prsByUsername, { now: new Date('2026-12-21T06:00:00.000Z') });
  assert.equal(result.snapshots.get('alpha').xp.duels, 75, 'el ganador no recibió el XP del duelo post-época');
  assert.equal(result.snapshots.get('beta').xp.duels, 0, 'el perdedor recibió XP de duelo');
  assert.deepEqual(result.snapshots.get('alpha').duel.history, { wins: 1, losses: 0, ties: 0 });
  assert(!Object.hasOwn(result.arena, 'duels'), 'la arena todavía publicó duelos');
}

function assertPastDuelsAreFrozen() {
  const players = Array.from({ length: 4 }, (_, index) => ({
    username: `frozen-${index}`, login: `frozen-${index}`,
    displayName: `Frozen ${index}`, initials: `F${index}`,
    configuredAt: '2026-12-01T00:00:00.000Z',
  }));
  const prs = new Map(players.map((player) => [player.username, []]));
  let number = 1;
  const weeks = ['2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04'];
  weeks.forEach((monday, weekIndex) => players.forEach((player, playerIndex) => {
    const count = ((weekIndex + playerIndex * 2) % 4) + 1;
    for (let offset = 0; offset < count; offset += 1) {
      const at = new Date(`${monday}T12:00:00.000Z`);
      at.setUTCMinutes(playerIndex * 10 + offset);
      prs.get(player.username).push(syntheticPr(number++, at.toISOString(), 40 + playerIndex * 300, 10, 20));
    }
  }));
  const now = new Date('2027-01-20T17:30:00.000Z');
  const before = computeForja(players, prs, { now });
  const changed = new Map([...prs].map(([username, values]) => [username, [...values]]));
  for (let offset = 0; offset < 12; offset += 1) {
    changed.get('frozen-0').push(syntheticPr(
      number++, `2027-01-20T18:${String(offset).padStart(2, '0')}:00.000Z`, 2500, 500, 1,
    ));
  }
  const newcomer = {
    username: 'frozen-new', login: 'frozen-new', displayName: 'A Renamed Player', initials: 'FN',
    configuredAt: '2027-01-20T17:00:00.000Z',
  };
  changed.set(newcomer.username, weeks.map((monday, index) => (
    syntheticPr(number + index, `${monday}T10:00:00.000Z`, 5000, 5000, 1)
  )));
  const after = computeForja([...players, newcomer], changed, {
    now, duelResults: before.duelResults,
  });
  assert.deepEqual(after.duelResults, before.duelResults,
    'agregar PRs de la semana actual reescribió resultados de duelos pasados');
  for (const player of players) {
    assert.equal(after.snapshots.get(player.username).xp.duels, before.snapshots.get(player.username).xp.duels,
      `agregar PRs actuales reescribió XP de duelos de ${player.username}`);
    assert.deepEqual(after.snapshots.get(player.username).duel.history, before.snapshots.get(player.username).duel.history,
      `agregar PRs actuales reescribió el historial de ${player.username}`);
  }
  assert.equal(after.snapshots.get(newcomer.username).xp.duels, 0,
    'el jugador nuevo recibió XP de duelos cerrados');
}

function assertFeed() {
  const solo = [{ username: 'solo', displayName: 'Solo', initials: 'SO' }];
  const soloPrs = [syntheticPr(90, '2027-01-05T16:00:00.000Z', 10, 0, 1)];
  for (let index = 0; index < 5; index += 1) {
    soloPrs.push(syntheticPr(index + 1, `2027-01-08T12:0${index}:00.000Z`, 10, 0, 1));
  }
  const soloResult = computeForja(solo, new Map([['solo', soloPrs]]), {
    now: new Date('2027-01-08T18:00:00.000Z'),
  });
  const seen = new Set(soloResult.arena.feed.map((event) => event.type));
  for (const type of ['fast-merge', 'combo', 'level-up', 'achievement', 'mission']) {
    assert(seen.has(type), `falta evento ${type}`);
  }
  assert.equal(soloResult.snapshots.get('solo').duel, null, 'un único jugador no debería tener duelo');

  const bossPlayers = Array.from({ length: 5 }, (_, index) => ({
    username: `boss-${index}`, displayName: `Boss ${index}`, initials: `B${index}`,
  }));
  let number = 1;
  const bossPrs = new Map(bossPlayers.map((player) => [player.username, []]));
  for (let hit = 0; hit < 20; hit += 1) {
    const at = new Date('2027-01-10T18:00:00.000Z');
    at.setUTCMinutes(hit);
    bossPrs.get(`boss-${hit % 5}`).push(syntheticPr(number, at.toISOString(), 80, 20, 90));
    number += 1;
  }
  const halfPrs = new Map([...bossPrs].map(([username, prs]) => [username, prs.slice(0, 2)]));
  const halfResult = computeForja(bossPlayers, halfPrs, { now: new Date('2027-01-10T18:11:00.000Z') });
  const bossResult = computeForja(bossPlayers, bossPrs, { now: new Date('2027-01-11T00:00:00.000Z') });
  assert(halfResult.arena.feed.some((event) => event.type === 'boss' && event.params.hits === 10),
    'falta el cruce de 50% del jefe');
  assert(bossResult.arena.feed.some((event) => event.type === 'boss' && event.params.bossId === 'balrog'),
    'falta la derrota del jefe');
  seen.add('boss');

  const duelPlayers = syntheticPlayers();
  const duelResult = computeForja(duelPlayers, new Map([
    ['alpha', [syntheticPr(1, '2027-01-08T12:00:00.000Z', 80, 20, 20)]],
    ['beta', []],
  ]), { now: new Date('2027-01-11T06:00:00.000Z') });
  assert(duelResult.arena.feed.some((event) => event.type === 'duel-win'), 'falta la victoria de duelo');
  seen.add('duel-win');
  assert.deepEqual([...seen].sort(), [
    'achievement', 'boss', 'combo', 'duel-win', 'fast-merge', 'level-up', 'mission',
  ]);

  const crowdedPlayers = Array.from({ length: 25 }, (_, index) => ({
    username: `feed-${index}`, displayName: `Feed ${index}`, initials: `F${index}`,
  }));
  const crowdedPrs = new Map(crowdedPlayers.map((player, index) => [
    player.username,
    [syntheticPr(index + 1, `2026-12-16T12:${String(index).padStart(2, '0')}:00.000Z`, 10, 0, 1)],
  ]));
  const crowded = computeForja(crowdedPlayers, crowdedPrs, { now: new Date('2026-12-16T18:00:00.000Z') });
  assert.equal(crowded.arena.feed.length, 20, 'el feed no respetó el máximo de 20');
  for (const result of [soloResult, halfResult, bossResult, duelResult, crowded]) {
    const cutoff = Date.parse(result.arena.generatedAt) - 72 * 60 * 60 * 1000;
    assert(result.arena.feed.every((event) => Date.parse(event.at) >= cutoff), 'el feed incluyó un evento viejo');
    assert(result.arena.feed.every((event) => !('title' in event) && !('url' in event)), 'el feed filtró datos privados');
    assert(result.arena.feed.every((event) => !('text' in event)), 'el feed todavía publicó texto');
  }
}

function assertBossAndEpoch() {
  const players = syntheticPlayers();
  const prsByUsername = new Map(players.map((player) => [player.username, []]));
  const historyMondays = ['2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07'];
  let number = 1;
  for (const monday of historyMondays) {
    for (let hit = 0; hit < 20; hit += 1) {
      const owner = hit % 2 === 0 ? 'alpha' : 'beta';
      const mergedAt = new Date(`${monday}T12:00:00.000Z`);
      mergedAt.setUTCMinutes(hit);
      prsByUsername.get(owner).push(syntheticPr(number, mergedAt.toISOString()));
      number += 1;
    }
  }
  const currentMergedAts = [];
  for (let hit = 0; hit < 22; hit += 1) {
    const owner = hit === 21 ? 'beta' : 'alpha';
    const mergedAt = new Date('2026-12-14T12:00:00.000Z');
    mergedAt.setUTCMinutes(hit);
    currentMergedAts.push(mergedAt.toISOString());
    prsByUsername.get(owner).push(syntheticPr(number, mergedAt.toISOString(), 350, 10));
    number += 1;
  }
  const result = computeForja(players, prsByUsername, { now: new Date('2026-12-16T17:00:00.000Z') });
  assert.equal(result.arena.boss.maxHp, 22, 'maxHp no usa 1,1 × promedio de cuatro semanas');
  assert.equal(result.arena.boss.hits, 22, 'hits semanales incorrectos');
  assert.equal(result.arena.boss.hp, 0, 'HP derrotado incorrecto');
  assert.equal(result.arena.boss.defeated, true, 'el Balrog debería estar derrotado');
  assert.equal(result.arena.boss.defeatedAt, currentMergedAts.at(-1), 'golpe final incorrecto');
  assert.equal(result.snapshots.get('alpha').xp.boss, 100, 'cofre faltante para Alpha');
  assert.equal(result.snapshots.get('beta').xp.boss, 100, 'cofre faltante para Beta');

  const preEpochPrs = new Map(players.map((player) => [player.username, []]));
  for (let hit = 0; hit < 20; hit += 1) {
    const owner = hit === 19 ? 'beta' : 'alpha';
    const mergedAt = new Date('2026-12-07T12:00:00.000Z');
    mergedAt.setUTCMinutes(hit);
    preEpochPrs.get(owner).push(syntheticPr(hit + 1, mergedAt.toISOString(), 350, 10));
  }
  const preEpoch = computeForja(players, preEpochPrs, { now: new Date('2026-12-09T17:00:00.000Z') });
  assert.equal(preEpoch.arena.boss.defeated, true, 'el Balrog pre-época debería poder ser derrotado');
  for (const snapshot of preEpoch.snapshots.values()) {
    assert.equal(snapshot.xp.missions, 0, 'una semana pre-época otorgó XP de misión');
    assert.equal(snapshot.xp.boss, 0, 'una semana pre-época otorgó XP de jefe');
    assert.equal(snapshot.xp.achievements, 0, 'un logro pre-época otorgó XP');
  }
}

function dataset(playerCount, prsPerPlayer) {
  const firstAt = Date.parse('2025-01-01T00:00:00.000Z');
  const availableMinutes = Math.floor((NOW.getTime() - firstAt) / 60_000) - 1;
  const players = Array.from({ length: playerCount }, (_, index) => ({
    username: `player-${index + 1}`,
    login: `forja-player-${index + 1}`,
    displayName: `Jugador ${index + 1}`,
    configuredAt: '2025-01-01T00:00:00.000Z',
  }));
  const prsByUsername = new Map(players.map((player, playerIndex) => {
    const prs = Array.from({ length: prsPerPlayer }, (_, index) => {
      const minuteOffset = Math.floor(index * availableMinutes / Math.max(1, prsPerPlayer - 1));
      const mergedAt = new Date(firstAt + minuteOffset * 60_000 + playerIndex * 1000);
      const createdAt = new Date(mergedAt.getTime() - ((index % 180) + 1) * 60_000);
      return {
        number: playerIndex * 10_000 + index + 1,
        title: index % 4 === 0 ? `TASK-${index + 1} Desk #${index + 100}` : `Cambio ${index + 1}`,
        mergedAt: mergedAt.toISOString(),
        createdAt: createdAt.toISOString(),
        additions: (index * 37 + playerIndex) % 2500,
        deletions: (index * 11 + playerIndex) % 700,
        headRefName: `feature/player-${playerIndex + 1}-${index + 1}`,
        url: `https://example.invalid/pull/${playerIndex * 10_000 + index + 1}`,
        playerLogin: player.login,
        attributedFrom: index % 9 === 0 ? 'bot-branch' : 'author',
      };
    });
    return [player.username, prs];
  }));
  assert([...prsByUsername.values()].every((prs) => prs.every((pr) => Date.parse(pr.mergedAt) <= NOW.getTime())),
    'el dataset generó PRs posteriores a NOW');
  return { players, prsByUsername };
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)];
}

function measure({ players: playerCount, prs: prsPerPlayer }) {
  const { players, prsByUsername } = dataset(playerCount, prsPerPlayer);
  computeForja(players, prsByUsername, { now: NOW });
  const durations = Array.from({ length: RUNS }, () => {
    const start = performance.now();
    const result = computeForja(players, prsByUsername, { now: NOW });
    const duration = performance.now() - start;
    if ([...result.snapshots.values()].some((snapshot) => !Number.isFinite(snapshot.xp?.total))) {
      throw new Error('El benchmark no recibió XP válido en todos los snapshots.');
    }
    return duration;
  });
  return median(durations);
}

assertMissionSelection();
assertBossAndEpoch();
assertAchievements();
assertLeagues();
assertDuelPairingAndEpoch();
assertPastDuelsAreFrozen();
assertFeed();
console.log('pruebas | misiones, Balrog, logros, ligas, duelos congelados, feed y época | OK');

const results = scenarios.map((scenario) => {
  const duration = measure(scenario);
  return { ...scenario, duration, ok: duration <= scenario.budget };
});

console.log('escenario | mediana ms | presupuesto ms | OK/EXCEDE');
console.log('----------|------------|----------------|----------');
for (const result of results) {
  console.log(`${result.name} | ${result.duration.toFixed(2)} | ${result.budget} | ${result.ok ? 'OK' : 'EXCEDE'}`);
}

if (!process.argv.includes('--no-fail') && results.some((result) => !result.ok)) {
  process.exitCode = 1;
}
