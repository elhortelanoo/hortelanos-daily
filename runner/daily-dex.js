// Pokédex del daily y rachas visibles (paso 11), calculadas solo desde el historial: cuentan desde
// el primer día que guarda el historial, no desde antes (los contadores de stats no se usan).
// Igual en los cuatro dailies: el lector, los nombres y los sprites salen del manifest.

import { teamView } from './history-view.js';
import { dailyOnly, historySince } from './history.js';
import { teamReaderFor } from './history-team.js';
import { frontSpriteFor } from './sprite-variant.js';
import { packForGame } from './pack-v2.js';

function addDays(date, days) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Combate empezado y aún sin cerrar (solo para mostrar, no escribe nada). Un combate abandonado
 * solo se cierra al volver a entrar en el daily (settleAbandonedGame): hasta entonces el equipo
 * vive en `history.pending` y el intento ya está gastado (`stats.pending`). Si los dos coinciden,
 * la vista lo cuenta como un día jugado provisional:
 * - con su equipo (si se leyó; sin él no se inventa nada), para la Pokédex;
 * - sin resultado (`result: null`, `provisional: true`): no es una derrota segura, el combate
 *   puede seguir en curso en otro launcher, así que nunca cuenta como derrota ni como victoria;
 * - en la racha de días (la mejor, del historial, y la actual, de los contadores); la de
 *   victorias queda en 0.
 * Si ya hay día de esa fecha (el runner lo cerró) o los contadores ya la dieron por jugada, no
 * se añade nada: no se cuenta dos veces. Devuelve { history, stats, provisional: fecha|null }.
 */
export function withPendingDay(allHistory, stats) {
  const history = dailyOnly(allHistory); // el modo lloron no cuenta en las stats ni en las rachas
  const p = history?.pending;
  if (!p || !stats || stats.pending !== p.date || (stats.lastPlayed && stats.lastPlayed >= p.date)) {
    return { history, stats, provisional: null };
  }
  // Un día cerrado de esa fecha o posterior: el pendiente ya no sirve (mismo criterio que history.js).
  const latest = Object.keys(history.days ?? {}).sort().at(-1);
  if (latest && p.date <= latest) return { history, stats, provisional: null };
  const day = {
    result: null, end: null, provisional: true, at: p.at ?? null, content: p.content ?? null,
    rom: p.rom ?? null, team: p.team ?? null, teamSource: p.teamSource ?? null, rival: p.rival ?? null,
  };
  const consecutive = stats.lastPlayed === addDays(p.date, -1);
  return {
    history: { ...history, days: { ...history.days, [p.date]: day } },
    stats: { ...stats, dayStreak: consecutive ? (stats.dayStreak || 0) + 1 : 1, winStreak: 0, lastPlayed: p.date },
    provisional: p.date,
  };
}

/**
 * Especies que te han tocado en el equipo del daily (días con equipo guardado) y con cuáles has
 * ganado. `entries`, por número de especie: { id, name, sprite, days, wins, first, lastWin }.
 */
export function dexFor(allHistory, manifest) {
  const history = dailyOnly(allHistory);
  const dates = Object.keys(history?.days ?? {}).sort();
  const reader = teamReaderFor(manifest);
  const byId = new Map();
  let daysWithTeam = 0;
  for (const date of dates) {
    const day = history.days[date];
    const team = teamView(day, manifest);
    if (!team) continue;
    daysWithTeam += 1;
    const won = day.result === 'won';
    for (const mon of new Map(team.map((m) => [m.id, m])).values()) {
      let e = byId.get(mon.id);
      if (!e) {
        // Sprite normal de la especie (sin shiny ni variantes): es la ficha de la Pokédex.
        const plain = reader ? frontSpriteFor(reader, { id: mon.id, personality: null, otId: null, shiny: null }, packForGame(manifest?.id)?.spriteSet ?? null) : null;
        e = { id: mon.id, name: mon.species, sprite: plain?.path ?? null, days: 0, wins: 0, first: date, lastWin: null };
        byId.set(mon.id, e);
      }
      e.name = mon.species || e.name;
      e.days += 1;
      if (won) { e.wins += 1; e.lastWin = date; }
    }
  }
  const entries = [...byId.values()].sort((a, b) => a.id - b.id);
  return {
    entries,
    seen: entries.length,
    wonWith: entries.filter((e) => e.wins > 0).length,
    daysWithTeam,
    since: history ? historySince(history) : null,
  };
}

/**
 * Rachas desde el historial, con las mismas reglas que las stats (daily.js): días seguidos
 * jugando (ganes o pierdas) y victorias seguidas en días seguidos. La racha actual solo sigue
 * viva si el último día jugado es hoy o ayer.
 */
export function streaksFor(allHistory, today) {
  const history = dailyOnly(allHistory);
  const dates = Object.keys(history?.days ?? {}).sort();
  let day = 0; let win = 0; let bestDay = 0; let bestWin = 0; let prev = null; let prevWon = false;
  for (const date of dates) {
    const won = history.days[date].result === 'won';
    const consecutive = prev !== null && addDays(prev, 1) === date;
    day = consecutive ? day + 1 : 1;
    win = won ? (consecutive && prevWon ? win + 1 : 1) : 0;
    bestDay = Math.max(bestDay, day);
    bestWin = Math.max(bestWin, win);
    prev = date;
    prevWon = won;
  }
  const alive = prev !== null && (prev === today || addDays(prev, 1) === today);
  return {
    day: alive ? day : 0,
    win: alive ? win : 0,
    bestDay,
    bestWin,
    lastPlayed: prev,
    since: history ? historySince(history) : null,
  };
}
