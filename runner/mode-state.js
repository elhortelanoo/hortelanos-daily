// Estado de cada modo de una room, independiente del otro: un intento por modo y día.
// - daily: sale de las stats (las de siempre).
// - lloron (y futuros): salen del historial; sus resultados no tocan las stats.
// Lógica pura, sin DOM.

import { MODE_DAILY, normalizeMode } from './game-mode.js';
import { dayOf, pendingOf } from './history.js';

export const STATUS = { FREE: 'free', IN_PROGRESS: 'inprogress', WON: 'won', LOST: 'lost' };

/**
 * Estado del intento de un modo en una fecha: 'free' | 'inprogress' | 'won' | 'lost'.
 * `stats`: las stats del daily; `history`: el historial normalizado del juego.
 */
export function attemptStatus({ mode, date, stats = null, history = null }) {
  if (normalizeMode(mode) === MODE_DAILY) {
    if (stats?.lastPlayed === date && (stats.lastResult === 'won' || stats.lastResult === 'lost')) return stats.lastResult;
    return stats?.pending === date ? STATUS.IN_PROGRESS : STATUS.FREE;
  }
  const day = history ? dayOf(history, date, mode) : null;
  if (day?.result === 'won' || day?.result === 'lost') return day.result;
  return pendingOf(history, mode)?.date === date ? STATUS.IN_PROGRESS : STATUS.FREE;
}

/**
 * ¿Se puede empezar el modo? Daily como siempre: solo lo impide un resultado (con el intento
 * en curso se puede volver a entrar). Los demás modos: solo si no hay intento ni a medias.
 */
export function canPlay(mode, status) {
  if (status === STATUS.WON || status === STATUS.LOST) return false;
  return normalizeMode(mode) === MODE_DAILY || status === STATUS.FREE;
}

/**
 * ¿Se puede enviar esta victoria al ranking? Solo la del daily de siempre: nada de otros modos
 * (lloron), prácticas o victorias simuladas llega al ranking (ni /win ni nada de ranking-api).
 */
export function canPublishToRanking({ won, mode, practice = false, simulating = false }) {
  return Boolean(won) && normalizeMode(mode) === MODE_DAILY && !practice && !simulating;
}

/**
 * ¿Se ofrecen en este modo el archivo de días pasados y la práctica? Solo en daily: con lloron
 * seleccionado ni el archivo ni la vista previa del equipo aparecen (el equipo es otro).
 */
export function offersArchive(mode) {
  return normalizeMode(mode) === MODE_DAILY;
}
