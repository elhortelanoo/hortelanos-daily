// Hall of Fame (paso 10): las victorias del historial de un daily, la más reciente primero,
// con su equipo listo para mostrar. Solo victorias: las derrotas no aparecen nunca.
// Igual en los cuatro dailies (el lector del equipo sale del manifest).
//
// - firstWin: la primera victoria de verdad contra el jefe de ese daily. Solo se marca si se sabe
//   que no hubo otras antes del historial: el historial empieza en tu primer combate (dayNumber 1
//   en su primer día) o los contadores no tienen más victorias que las del historial. Si no se
//   sabe, no se marca ninguna.
// - dayNumber («DÍA N» de la tarjeta, número de combate del jugador en ese daily) y streak
//   (racha de días): los que se guardaron en el día al registrar la victoria. Un día que no
//   los tiene (guardado antes) da null: la tarjeta pone «VICTORIA» y no pone racha.
//
// - rival: qué dibuja el sello (runner/rival-stamp.js), o null: Red y Gold no tienen variantes y los
//   días guardados antes de la fase A no traen el dato; salen sin sello.
//
// Las victorias anteriores al historial están en los contadores pero no tienen equipo:
// `withoutTeam` las cuenta para avisarlo en pantalla.

import { teamView } from './history-view.js';
import { rivalStampView } from './rival-stamp.js';
import { dailyOnly, daysOf, historySince } from './history.js';
import { MODE_DAILY, normalizeMode } from './game-mode.js';
import { coverageWarnings } from './rom-coverage.js';

/**
 * @param {object} history  historial normalizado (normalizeHistory)
 * @param {object} manifest manifest del daily
 * @param {object|null} stats stats del daily ({ wins, losses, dayStreak, lastPlayed, … })
 * @returns {{ entries: Array, since: string|null, wins: number, withoutTeam: number, countedWins: number }}
 */
export function hallOfFame(allHistory, manifest, stats = null, { mode = MODE_DAILY } = {}) {
  // Solo el daily: lloron no entra en el Hall of Fame. Con `mode` distinto se piden las victorias de
  // ese modo (solo para la tarjeta de compartir): sin número de día, racha ni primera victoria.
  const m = normalizeMode(mode);
  const history = m === MODE_DAILY ? dailyOnly(allHistory) : (allHistory ? { ...allHistory, days: daysOf(allHistory, m) } : allHistory);
  const dates = Object.keys(history?.days ?? {}).sort();
  const wins = dates.filter((d) => history.days[d].result === 'won');
  const fromFirstBattle = dates.length > 0 && history.days[dates[0]].dayNumber === 1;
  const noWinsOutside = stats != null && Number.isInteger(stats.wins) && stats.wins === wins.length;
  const firstKnown = fromFirstBattle || noWinsOutside;
  const entries = wins.map((date) => {
    const day = history.days[date];
    return {
      date,
      mode: m,
      at: day.at,
      firstWin: m === MODE_DAILY && firstKnown && date === wins[0],
      streak: m === MODE_DAILY && Number.isInteger(day.streak) ? day.streak : null,
      dayNumber: m === MODE_DAILY && Number.isInteger(day.dayNumber) ? day.dayNumber : null,
      team: teamView(day, manifest),
      // Sello de la variante del rival (fase B): null si el día no tiene el dato o este juego no lo usa.
      rival: rivalStampView(day, manifest),
    };
  }).reverse();
  const statsWins = stats?.wins || 0;
  return {
    entries,
    since: history ? historySince(history) : null,
    wins: entries.length,
    countedWins: statsWins,
    withoutTeam: Math.max(0, statsWins - entries.filter((e) => e.team).length),
  };
}

/**
 * Avisos de lectura para la pantalla del Hall of Fame, Pokédex y logros.
 * @param {Array<{ name: string, history?: object, diskError?: any, blocked?: any }>} games  lo leído de cada daily
 * @returns {string[]}
 */
export function readWarnings(games, { web = false } = {}) {
  const out = [];
  const newer = games.filter((g) => g.blocked);
  const disk = games.filter((g) => !g.blocked && g.diskError);
  const names = (list) => list.map((g) => g.name).join(', ');
  if (newer.length) {
    out.push(`El historial de ${names(newer)} es de una versión más nueva del launcher: no se muestra ni se ha cambiado nada. ${web ? 'Recarga la página para verlo.' : 'Actualiza el launcher para verlo.'}`);
  }
  if (disk.length) {
    out.push(`No se ha podido leer la copia en disco de ${names(disk)}: se muestra solo lo guardado en este launcher y puede faltar algún día.`);
  }
  // ROM instalada que el launcher no conoce (sin turnos o sin variante del rival): rom-coverage.js.
  out.push(...coverageWarnings(games.filter((g) => !g.blocked), { web }));
  return out;
}
