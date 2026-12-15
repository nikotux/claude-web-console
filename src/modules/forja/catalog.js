export const FORJA_TIMEZONE = 'America/Bogota';
export const MISSIONS_EPOCH_WEEK = '2026-W51';
export const ACHIEVEMENT_TIERS = ['bronce', 'plata', 'oro', 'epico'];
export const ACHIEVEMENT_XP = [50, 100, 200, 400];
export const DUEL_REWARD_XP = 75;
export const BOSS_REWARD_XP = 100;
export const FEED_WINDOW_MS = 72 * 60 * 60 * 1000;
export const CHRONICLE_MILESTONES = [1, 10, 25, 50, 75, 100, 150, 200, 300, 500, 1000];

export const ACHIEVEMENTS = [
  { id: 'alas-nazgul', category: 'velocidad', emblem: 0, unit: 'minutes', better: 'lower', thresholds: [60, 30, 10, 5] },
  { id: 'relampago', category: 'velocidad', emblem: 1, unit: 'prs', better: 'higher', thresholds: [2, 3, 5, 8] },
  { id: 'vigilia', category: 'constancia', emblem: 2, unit: 'days', better: 'higher', thresholds: [3, 5, 10, 20] },
  { id: 'llama', category: 'constancia', emblem: 3, unit: 'weeks', better: 'higher', thresholds: [4, 12, 26, 52] },
  { id: 'trono', category: 'constancia', emblem: 4, unit: 'seasons', better: 'higher', thresholds: [1, 2, 3, 5] },
  { id: 'daga', category: 'precision', emblem: 5, unit: 'prs', better: 'higher', thresholds: [3, 10, 20, 40] },
  { id: 'lupa', category: 'precision', emblem: 6, unit: 'prs', better: 'higher', thresholds: [10, 25, 50, 100] },
  { id: 'erupcion', category: 'volumen', emblem: 7, unit: 'prs', better: 'higher', thresholds: [3, 5, 10, 15] },
  { id: 'legion', category: 'volumen', emblem: 8, unit: 'prs', better: 'higher', thresholds: [10, 25, 50, 80] },
  { id: 'centenario', category: 'volumen', emblem: 9, unit: 'prs', better: 'higher', thresholds: [25, 100, 250, 500] },
  { id: 'troll', category: 'volumen', emblem: 10, unit: 'lines', better: 'higher', thresholds: [300, 1000, 2000, 5000] },
];
export const ACHIEVEMENTS_BY_ID = new Map(ACHIEVEMENTS.map((item, index) => [item.id, { ...item, index }]));

export const MISSION_GROUPS = [
  [{ id: 'merge-5', icon: '📜', max: 5, xp: 150 }, { id: 'combo-3', icon: '⚡', max: 3, xp: 120 }],
  [{ id: 'surgical', icon: '🗡️', max: 1, xp: 80 }, { id: 'big-work', icon: '🔨', max: 1, xp: 120 }],
  [{ id: 'days-3', icon: '📅', max: 3, xp: 120 }, { id: 'early-bird', icon: '🌅', max: 1, xp: 80 }],
];

export const LEAGUES = [
  { id: 'bronce', min: 0, max: 300 },
  { id: 'plata', min: 300, max: 800 },
  { id: 'oro', min: 800, max: 1500 },
  { id: 'mithril', min: 1500, max: null },
];

const LEVEL_RANGES = [
  { from: 1, to: 4, id: 'nv1' }, { from: 5, to: 9, id: 'nv2' },
  { from: 10, to: 14, id: 'nv3' }, { from: 15, to: 19, id: 'nv4' },
  { from: 20, to: 24, id: 'nv5' }, { from: 25, to: 29, id: 'nv6' },
  { from: 30, to: 30, id: 'nv7' },
];

function xpThresholdForLevel(number) {
  const completed = number - 1;
  return completed * 100 + 25 * completed * (completed - 1);
}

export const LEVELS = Array.from({ length: 30 }, (_, index) => {
  const number = index + 1;
  const range = LEVEL_RANGES.find(({ from, to }) => number >= from && number <= to);
  return {
    id: range.id,
    number,
    code: `NV${number}`,
    min: xpThresholdForLevel(number),
    max: number === 30 ? null : xpThresholdForLevel(number + 1) - 1,
  };
});

export const CATALOG = Object.freeze({
  achievementTiers: ACHIEVEMENT_TIERS,
  achievements: ACHIEVEMENTS,
  missions: MISSION_GROUPS.flat(),
  leagues: LEAGUES,
  levels: LEVELS.map(({ id, number, code, min, max }) => ({ id, number, code, min, max })),
});
