import { DUEL_REWARD_XP, MISSIONS_EPOCH_WEEK } from './catalog.js';
import { playerIdFor } from './ledger.js';
import { fnv1a } from './missions.js';
import { shiftedIsoWeekKey, weekEndAt, weekEndMs, weekStartMs } from './time.js';

function compareRank(left, right) {
  return right.frozenXp - left.frozenXp
    || String(left.player.playerId || playerIdFor(left.player.username))
      .localeCompare(String(right.player.playerId || playerIdFor(right.player.username)));
}

function pairsFromOrdered(ordered, weekKey) {
  if (ordered.length < 2) return [];
  const offset = fnv1a(String(weekKey)) % ordered.length;
  const rotated = ordered.slice(offset).concat(ordered.slice(0, offset));
  const pairs = [];
  for (let index = 0; index + 1 < rotated.length; index += 2) pairs.push([rotated[index], rotated[index + 1]]);
  if (rotated.length % 2 === 1) pairs.push([rotated.at(-1), rotated.at(-2)]);
  return pairs;
}

export function duelPairsForWeek(players, weekKey) {
  const ranked = [...(Array.isArray(players) ? players : [])].map((player) => ({
    player,
    frozenXp: Number(player?.xp?.total ?? player?.xp) || 0,
  })).sort(compareRank);
  return pairsFromOrdered(ranked, weekKey).map(([a, b]) => [a.player, b.player]);
}

function existedBefore(state, endMs) {
  const configuredAt = Date.parse(state.player.configuredAt || '');
  if (Number.isFinite(configuredAt)) return configuredAt < endMs;
  return false;
}

function score(state, weekKey) {
  return state.ledger.weekCounts.get(weekKey) || 0;
}

function frozenRoster(states, totals, weekKey, timeZone) {
  const end = weekEndMs(weekKey, timeZone);
  return states.filter((state) => existedBefore(state, end))
    .map((state) => ({ ...state, frozenXp: totals.get(state.player.username) || 0 }))
    .sort(compareRank);
}

function recordOutcome(result, statesById, histories, rewards, wins, timeZone) {
  const a = statesById.get(result.a);
  const b = statesById.get(result.b);
  const winner = statesById.get(result.winner);
  const loser = winner === a ? b : a;
  if (!result.winner) {
    if (a) histories.get(a.player.username).ties += 1;
    if (b) histories.get(b.player.username).ties += 1;
    return;
  }
  if (winner) histories.get(winner.player.username).wins += 1;
  if (loser) histories.get(loser.player.username).losses += 1;
  if (!winner) return;
  const at = weekEndAt(result.weekKey, timeZone);
  const event = {
    source: 'duels', at, ts: Date.parse(at), xp: DUEL_REWARD_XP, weekKey: result.weekKey,
    winner: winner.player, rival: loser?.player || null,
  };
  rewards.get(winner.player.username).push(event);
  if (event.rival) wins.push(event);
}

function computeResult(pair, weekKey, idFor) {
  const [a, b] = pair;
  const aScore = score(a, weekKey);
  const bScore = score(b, weekKey);
  return {
    weekKey,
    a: idFor(a.player.username),
    b: idFor(b.player.username),
    aScore,
    bScore,
    winner: aScore === bScore ? null : idFor((aScore > bScore ? a : b).player.username),
  };
}

export function buildDuels(players, currentWeekKey, timeZone, idFor, persistedResults = []) {
  const states = players.map((player) => ({
    player, ledger: player.ledger, baseEvents: player.xpEvents,
  }));
  const statesById = new Map(states.map((state) => [idFor(state.player.username), state]));
  const persistedByWeek = new Map();
  for (const result of persistedResults) {
    if (result?.weekKey < currentWeekKey && typeof result.a === 'string' && typeof result.b === 'string') {
      if (!persistedByWeek.has(result.weekKey)) persistedByWeek.set(result.weekKey, []);
      persistedByWeek.get(result.weekKey).push(result);
    }
  }
  const histories = new Map(states.map((state) => [state.player.username, { wins: 0, losses: 0, ties: 0 }]));
  const rewards = new Map(states.map((state) => [state.player.username, []]));
  const totals = new Map(states.map((state) => [state.player.username, 0]));
  const pointers = new Map(states.map((state) => [state.player.username, 0]));
  const wins = [];
  const completed = [];
  let current = [];
  for (let weekKey = MISSIONS_EPOCH_WEEK; weekKey <= currentWeekKey; weekKey = shiftedIsoWeekKey(weekKey, 1)) {
    const start = weekStartMs(weekKey, timeZone);
    for (const state of states) {
      let pointer = pointers.get(state.player.username);
      while (pointer < state.baseEvents.length && state.baseEvents[pointer].ts < start) {
        totals.set(state.player.username, totals.get(state.player.username) + state.baseEvents[pointer].xp);
        pointer += 1;
      }
      for (const reward of rewards.get(state.player.username)) {
        if (!reward.counted && reward.ts < start) {
          totals.set(state.player.username, totals.get(state.player.username) + reward.xp);
          reward.counted = true;
        }
      }
      pointers.set(state.player.username, pointer);
    }
    if (weekKey === currentWeekKey) {
      const pairs = pairsFromOrdered(frozenRoster(states, totals, weekKey, timeZone), weekKey);
      current = pairs.map(([a, b]) => ({ a, b, aScore: score(a, weekKey), bScore: score(b, weekKey) }));
      break;
    }
    const stored = persistedByWeek.get(weekKey);
    const results = stored || pairsFromOrdered(frozenRoster(states, totals, weekKey, timeZone), weekKey)
      .map((pair) => computeResult(pair, weekKey, idFor));
    for (const result of results) {
      completed.push(result);
      recordOutcome(result, statesById, histories, rewards, wins, timeZone);
    }
  }
  const primary = new Map();
  for (const duel of current) {
    if (!primary.has(duel.a.player.username)) primary.set(duel.a.player.username, { rival: duel.b, me: duel.aScore, rivalScore: duel.bScore });
    if (!primary.has(duel.b.player.username)) primary.set(duel.b.player.username, { rival: duel.a, me: duel.bScore, rivalScore: duel.aScore });
  }
  const endsAt = weekEndAt(currentWeekKey, timeZone);
  const byUsername = new Map(states.map((state) => {
    const value = primary.get(state.player.username);
    return [state.player.username, value ? {
      weekKey: currentWeekKey, endsAt,
      rival: { playerId: idFor(value.rival.player.username), displayName: value.rival.player.displayName, initials: value.rival.player.initials },
      me: value.me, rivalScore: value.rivalScore,
      status: value.me > value.rivalScore ? 'leading' : (value.me < value.rivalScore ? 'trailing' : 'tied'),
      rewardXp: DUEL_REWARD_XP, history: histories.get(state.player.username),
    } : null];
  }));
  return {
    byUsername, rewards, wins, completed,
    current: current.map((duel) => ({
      a: idFor(duel.a.player.username), b: idFor(duel.b.player.username), aScore: duel.aScore, bScore: duel.bScore,
    })),
  };
}
