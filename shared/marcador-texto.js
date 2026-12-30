// Lo que se enseña del marcador (respuesta de GET /marcador) y las frases del final del combate.
// Puro: sin DOM ni red. Ver docs/MARCADOR.md y scripts/test-marcador-texto.mjs.
import { formatNumber, t } from './i18n.js';

/** Con menos combates no se habla de proporciones: ni «1 de cada N» ni hueso ni asequible. */
export const MIN_FIGHTS = 20;

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);

/** Un bloque de contadores, o null si no lo parece. Lo que falta de lo opcional queda en null. */
function countsOf(raw) {
  if (!isObject(raw)) return null;
  const out = { fights: count(raw.fights), rivals: count(raw.rivals), players: count(raw.players) };
  if (out.fights === null || out.rivals === null || out.players === null) return null;
  for (const key of ['fighting', 'streak', 'best_streak', 'perfect']) out[key] = count(raw[key]);
  out.best_turns = count(raw.best_turns) || null;
  return out;
}

function gamesOf(raw) {
  const out = {};
  if (!isObject(raw)) return out;
  for (const [id, value] of Object.entries(raw)) {
    const counts = countsOf(value);
    if (counts) out[id] = counts;
  }
  return out;
}

const blockOf = (raw) => {
  const total = countsOf(raw);
  return total && { total, games: gamesOf(raw.games) };
};

/**
 * La respuesta de /marcador comprobada: { today, games, allTime, chill }, o null si no tiene la forma
 * esperada. `allTime` y `chill` pueden ser null sin que se descarte lo demás.
 */
export function parseMarcador(data) {
  if (!isObject(data) || !isObject(data.games)) return null;
  const today = countsOf(data.today);
  if (!today) return null;
  const chill = isObject(data.chill) ? data.chill : null;
  const chillToday = countsOf(chill?.today);
  return {
    today,
    games: gamesOf(data.games),
    allTime: blockOf(data.all_time),
    chill: chill && { today: chillToday, games: gamesOf(chill.games), allTime: blockOf(chill.all_time) },
  };
}

const sized = (key, n) => t(key, { n, v: formatNumber(n) });

/** Los dos lados del marcador: { rivals: 'Rivales 312', players: '28 Jugadores' }. */
export function sidesOf({ rivals, players }) {
  return { rivals: sized('marcador.rivales', rivals), players: sized('marcador.jugadores', players) };
}

/** La tira del menú. */
export function stripText(counts) {
  const sides = sidesOf(counts);
  return t('marcador.hoy', { rivales: sides.rivals, jugadores: sides.players });
}

/**
 * «Gana 1 de cada N», o que no ha ganado nadie o ganan todos. null con menos de 20 combates, y también
 * cuando el redondeo da 1 sin que hayan ganado todos (decir «1 de cada 1» sería falso).
 */
export function oddsText(counts) {
  const { fights, players } = counts ?? {};
  if (!(fights >= MIN_FIGHTS)) return null;
  if (!players) return t('marcador.nadieGana');
  if (players >= fights) return t('marcador.todosGanan');
  const n = Math.round(fights / players);
  return n >= 2 ? t('marcador.unoDeCada', { v: formatNumber(n) }) : null;
}

/**
 * Ids del daily con menor y mayor proporción de victorias, entre los que llevan 20 combates o más.
 * Hacen falta dos candidatos, y un empate en un extremo lo deja sin nombrar.
 */
export function extremesOf(games, ids = Object.keys(games ?? {})) {
  const list = ids.filter((id) => games?.[id]?.fights >= MIN_FIGHTS)
    .map((id) => ({ id, players: games[id].players, fights: games[id].fights }));
  if (list.length < 2) return { hardest: null, easiest: null };
  // Se comparan las fracciones multiplicando en cruz: sin decimales, los empates son exactos.
  const compare = (a, b) => a.players * b.fights - b.players * a.fights;
  list.sort(compare);
  const only = (a, b) => (compare(a, b) !== 0 ? a.id : null);
  return { hardest: only(list[0], list[1]), easiest: only(list.at(-1), list.at(-2)) };
}

/**
 * Frase del final del combate, o null. `day` es el `day` de /win y /attempt/finish (ya con este combate
 * sumado) y `boss`, el nombre del rival tal como se enseña.
 * @param {{ won: boolean, boss: string, day: { streak: number, best_streak: number, wins: number, fights: number, cut_streak: number } | null }} input
 */
export function endPhrase({ won, boss, day } = {}) {
  if (!isObject(day) || typeof won !== 'boolean') return null;
  if (won) {
    if (count(day.cut_streak) >= 5) return t('marcador.finCorte', { v: formatNumber(day.cut_streak) });
    const wins = count(day.wins);
    if (boss && count(day.fights) >= MIN_FIGHTS && wins >= 1 && wins <= 10) {
      return t(wins === 1 ? 'marcador.finPrimero' : 'marcador.finSolo', { boss, v: formatNumber(wins) });
    }
    return null;
  }
  return boss && count(day.streak) >= 3 ? t('marcador.finRacha', { boss, v: formatNumber(day.streak) }) : null;
}
