// Estadísticas personales (vista «Estadísticas» del Hall of Fame): se calculan al abrir desde el
// historial local y los contadores; no se guarda nada. Solo el daily (el modo llorón no cuenta) y
// solo cifras de victorias: nada de lo que sale de aquí permite contar derrotas ni porcentajes.
//
// - Victorias: las de los contadores si hay más que en el historial (las anteriores a él).
// - Rachas, turnos y Pokémon: desde el historial (la racha actual, de los contadores, como la
//   pantalla del daily).
// - La racha de días jugados no está: al lado de la de victorias dejaría contar derrotas.

import { dexFor, streaksFor, withPendingDay } from './daily-dex.js';
import { streakReachDates } from './achievements.js';
import { dailyOnly, historySince } from './history.js';
import { currentStreaks } from './daily.js';
import { formatNumber, t } from '../shared/i18n.js';

export const TOP_MONS = 6;

/** De más a menos victorias; con las mismas, antes el que llegó primero a esa cifra. */
const byWins = (a, b) => b.wins - a.wins || a.reached.localeCompare(b.reached) || a.id - b.id;

const top = (mons) => mons.sort(byWins).slice(0, TOP_MONS).map(({ id, name, sprite, wins }) => ({ id, name, sprite, wins }));

/** La marca de menos turnos; con las mismas, la primera que se hizo. */
const fewest = (marks) => marks.sort((a, b) => a.turns - b.turns || a.date.localeCompare(b.date))[0] ?? null;

function gameStats(game, today) {
  const stats = game.stats ?? null;
  const shown = withPendingDay(game.history, stats);
  const history = shown.history;
  const days = history?.days ?? {};
  const wonDates = Object.keys(days).filter((d) => days[d].result === 'won').sort();
  const wins = Math.max(wonDates.length, Number(stats?.wins) || 0);
  const streaks = streaksFor(history, today);
  const now = shown.stats ? currentStreaks(shown.stats, today).winStreak || 0 : 0;
  const marks = wonDates.map((date) => ({ date, turns: days[date].final?.turns })).filter((m) => m.turns);
  // Una victoria por día aunque la especie se repita (dexFor ya lo cuenta así y junta las dos ROM).
  // Se llegó a la cifra actual el día de la última victoria.
  const mons = dexFor(history, game.manifest).entries
    .filter((e) => e.wins > 0)
    .map((e) => ({ id: e.id, name: e.name || `#${e.id}`, sprite: e.sprite, wins: e.wins, reached: e.lastWin }));
  return {
    id: game.id,
    name: game.name || game.id,
    since: streaks.since,
    wins,
    winStreak: now,
    bestWinStreak: Math.max(streaks.bestWin, now),
    // La racha en marcha pudo empezar antes que el historial: entonces no lleva «desde el…».
    bestWinSince: now > streaks.bestWin ? null : streaks.since,
    turns: marks.length ? {
      average: marks.reduce((sum, m) => sum + m.turns, 0) / marks.length,
      count: marks.length,
      best: fewest([...marks]),
    } : null,
    mons,
    wonDates,
  };
}

/** Pokémon de todos los dailies juntos: cada victoria de cada daily suma una. */
function mergeMons(list) {
  const byId = new Map();
  for (const mon of list) {
    const e = byId.get(mon.id);
    if (!e) { byId.set(mon.id, { ...mon }); continue; }
    e.wins += mon.wins;
    // Nombre, sprite y «cuándo llegó a la cifra», los de la victoria más reciente.
    if (mon.reached > e.reached) Object.assign(e, { name: mon.name, sprite: mon.sprite ?? e.sprite, reached: mon.reached });
  }
  return [...byId.values()];
}

/**
 * @param {Array<{ id: string, name?: string, manifest?: object, history?: object, stats?: object|null }>} games  dailies del catálogo
 * @param {{ today: string }} opts  'YYYY-MM-DD'
 * @returns {{ since: string|null, total: object, games: object[] }}  en cada daily y en `total`, `wins`
 *   a 0 significa que no hay nada que enseñar.
 */
export function personalStats(games, { today }) {
  const per = games.map((g) => gameStats(g, today));
  const sinces = games.map((g) => historySince(dailyOnly(g.history) ?? { days: {} })).filter(Boolean).sort();
  const marks = per.filter((g) => g.turns).map((g) => ({ ...g.turns.best, gameId: g.id, gameName: g.name }));
  return {
    since: sinces[0] ?? null,
    total: {
      wins: per.reduce((sum, g) => sum + g.wins, 0),
      // Nunca menos que la de un solo daily, que puede venir de los contadores.
      bestWinDays: Math.max(streakReachDates([...new Set(per.flatMap((g) => g.wonDates))].sort()).length, ...per.map((g) => g.bestWinStreak)),
      bestTurns: fewest(marks),
      mons: top(mergeMons(per.flatMap((g) => g.mons))),
    },
    games: per.map(({ wonDates, mons, ...g }) => ({ ...g, mons: top(mons.map((m) => ({ ...m }))) })),
  };
}

const times = (n) => t('estadisticas.wins', { n });
/** Media con un decimal y el separador del idioma. */
export const formatAverage = (n) => formatNumber(n, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/**
 * Textos de la vista, sin DOM: bloques { id, title, empty } o { id, title, tiles, mons }. `id` null
 * es «Entre todos». Sin ninguna victoria queda una sola frase. Las cifras que no hay no salen.
 * @param {ReturnType<typeof personalStats>} model
 * @param {{ gameId?: string|null, date?: (d: string) => string }} [opts]  daily de la pestaña y formato de fecha
 */
export function statsBlocks(model, { gameId = null, date = (d) => d } = {}) {
  const tile = (value, label) => ({ value: String(value), label });
  const mons = (list) => list.map((m) => ({ ...m, count: times(m.wins) }));
  const { total } = model;
  if (!total.wins) {
    return [{ id: null, title: null, empty: t('estadisticas.noneYet') }];
  }
  const all = [tile(total.wins, t('estadisticas.winsLabel', { n: total.wins }))];
  if (total.bestWinDays) all.push(tile(total.bestWinDays, t('estadisticas.bestWinDays')));
  if (total.bestTurns) {
    const b = total.bestTurns;
    all.push(tile(b.turns, t('estadisticas.fewestIn', { name: b.gameName, date: date(b.date) })));
  }
  const blocks = [{ id: null, title: null, tiles: all, mons: mons(total.mons) }];

  const g = model.games.find((x) => x.id === gameId);
  if (!g) return blocks;
  const title = g.name.toUpperCase();
  if (!g.wins) {
    blocks.push({ id: g.id, title, empty: t('estadisticas.noneIn', { name: g.name }) });
    return blocks;
  }
  const tiles = [tile(g.wins, t('estadisticas.winsLabel', { n: g.wins }))];
  if (g.winStreak) tiles.push(tile(g.winStreak, t('estadisticas.winStreak')));
  if (g.bestWinStreak) tiles.push(tile(g.bestWinStreak, g.bestWinSince ? t('estadisticas.bestWinStreakSince', { date: date(g.bestWinSince) }) : t('estadisticas.bestWinStreak')));
  if (g.turns) {
    tiles.push(tile(formatAverage(g.turns.average), t('estadisticas.average', { n: g.turns.count })));
    tiles.push(tile(g.turns.best.turns, t('estadisticas.fewest', { date: date(g.turns.best.date) })));
  }
  blocks.push({ id: g.id, title, tiles, mons: mons(g.mons) });
  return blocks;
}
