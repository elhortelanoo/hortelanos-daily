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
  for (const key of ['fighting', 'streak', 'best_streak', 'perfect', 'people']) out[key] = count(raw[key]);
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

const hardestOf = (raw) => {
  const day = isObject(raw) ? { id: raw.game_id, fights: count(raw.fights), players: count(raw.players) } : null;
  return day && typeof day.id === 'string' && day.fights >= MIN_FIGHTS && day.players !== null && day.players <= day.fights ? day : null;
};

const blockOf = (raw) => {
  const total = countsOf(raw);
  return total && { total, games: gamesOf(raw.games), hardest: hardestOf(raw.hardest_day) };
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
 * Las fichas de hoy: [{ key, value, label }]. Cada una sale solo si se sabe; la de «1 de cada N», además,
 * con 20 combates o más, y no si el redondeo da 1 sin que hayan ganado todos («1 de 1» sería falso).
 */
export function factsOf(total, games = {}) {
  if (!total?.fights) return [];
  const out = [{ key: 'fights', value: formatNumber(total.fights), label: t('marcador.fichaCombates', { n: total.fights }) }];
  const { fights, players } = total;
  if (fights >= MIN_FIGHTS) {
    const n = players ? Math.round(fights / players) : null;
    if (n === null) out.push({ key: 'odds', value: t('marcador.fichaNadie'), label: t('marcador.fichaNadieGana') });
    else if (players >= fights) out.push({ key: 'odds', value: t('marcador.fichaTodos'), label: t('marcador.fichaTodosGanan') });
    else if (n >= 2) out.push({ key: 'odds', value: t('marcador.fichaUnoDe', { v: formatNumber(n) }), label: t('marcador.fichaGana') });
  }
  if (count(total.people)) out.push({ key: 'people', value: formatNumber(total.people), label: t('marcador.fichaPersonas', { n: total.people }) });
  const perfect = Object.values(games).reduce((sum, g) => sum + (count(g?.perfect) ?? 0), 0);
  out.push({ key: 'perfect', value: formatNumber(perfect), label: t('marcador.fichaEnteros', { n: perfect }) });
  return out;
}

/** La única frase de un daily de hoy, o ''. `easiest`: si es el más asequible. */
export function gamePhrase(counts, { easiest = false } = {}) {
  if (!counts?.fights) return t('marcador.sinCombates');
  if (easiest) return t('marcador.asequibleHoy');
  if (counts.streak >= 5) return t('marcador.llevaSeguidos', { v: formatNumber(counts.streak) });
  if (counts.best_turns) return t('marcador.masRapido', { n: counts.best_turns, v: formatNumber(counts.best_turns) });
  if (counts.streak >= 2) return t('marcador.llevaSeguidos', { v: formatNumber(counts.streak) });
  return '';
}

/** Las filas de «Desde que empezó la cuenta»: [{ key, label, value }]. `nameOf`: nombre de un daily por su id. */
export function allTimeRows(all, ids, nameOf) {
  if (!all?.total?.fights) return [];
  const { rivals, players } = all.total;
  const rows = [{ key: 'total', label: t('marcador.rivalesJugadores'), value: `${formatNumber(rivals)} – ${formatNumber(players)}` }];
  const known = ids.filter((id) => all.games[id]);
  const longest = Math.max(0, ...known.map((id) => all.games[id].best_streak ?? 0));
  if (longest >= 2) {
    // Si empatan varios rivales, salen todos.
    const names = known.filter((id) => all.games[id].best_streak === longest).map(nameOf).join(', ');
    rows.push({ key: 'streak', label: t('marcador.rachaLarga'), value: `${names}, ${formatNumber(longest)}` });
  }
  if (all.hardest && ids.includes(all.hardest.id)) {
    const { id, fights, players: wins } = all.hardest;
    const odds = wins ? t('marcador.fichaUnoDe', { v: formatNumber(Math.round(fights / wins)) }) : t('marcador.ceroDe', { v: formatNumber(fights) });
    if (!wins || Math.round(fights / wins) >= 2) rows.push({ key: 'hardest', label: t('marcador.diaDuro'), value: `${nameOf(id)}, ${odds}` });
  }
  const turns = known.map((id) => all.games[id].best_turns).filter(Boolean);
  if (turns.length) {
    const n = Math.min(...turns);
    rows.push({ key: 'turns', label: t('marcador.masRapida'), value: t('marcador.turnos', { n, v: formatNumber(n) }) });
  }
  return rows;
}

/**
 * «Después de pelear», en el menú: { title, text } del daily que se acaba de terminar, con los números de
 * hoy, o null si no hay nada que contar. No dice «eres»: esta victoria puede no estar en el marcador.
 */
export function afterFight({ won, boss, counts } = {}) {
  if (!counts || counts.fights < MIN_FIGHTS || typeof won !== 'boolean' || !boss) return null;
  const v = formatNumber(counts.players);
  const text = t('marcador.trasTexto', { n: counts.players, v, total: formatNumber(counts.fights) });
  if (won) return counts.players >= 1 && counts.players <= 10 ? { title: t('marcador.trasSolo', { n: counts.players, v, boss }), text } : null;
  return counts.streak >= 3 ? { title: t('marcador.finRacha', { boss, v: formatNumber(counts.streak) }), text } : null;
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
