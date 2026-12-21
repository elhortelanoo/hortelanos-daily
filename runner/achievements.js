// Logros (paso 12), calculados solo desde el historial al abrir la ventana (no se guarda nada).
// Cuentan desde que existe la función.
// - Ganar al primer intento a un jefe: la victoria de un día guardado con dayNumber 1 (tu primer
//   combate en ese daily). Los días anteriores al paso 10 no guardan dayNumber: no cuentan.
// - Completar todos los dailies: haber ganado al menos una vez a cada daily del catálogo. El total
//   sale de la lista del catálogo, no está escrito: vale para cuatro dailies o para seis.
// - Cada logro lleva un `key` estable (`firstTry:<daily>`, `complete`, `secret:<id>`), por si un día
//   el servidor los enlaza con insignias. Con niveles, una clave por nivel (`familia:param:n`).
// «Sin bajas» y «Por los pelos» leen `final.hp` y solo cuentan desde FINAL_SINCE (13/12/2026), cuando
// existe `final`; antes no hay dato y no se inventa.
// Las variantes del rival cuentan solo las visibles (nunca la reservada con `hideOnCard`).
//
// Estructura (tabla declarativa):
//   buildContext(games, histories, { today })  precalcula una vez lo que comparten los logros.
//   ACHIEVEMENTS                               definiciones { family, scope, tiers?, hidden?, since?,
//                                              subjects?, key, evaluate, progress?, extra? }.
//   evaluateAll(ctx)                           lista plana y estable, sin los ocultos no conseguidos.
//   achievementsFor(games, histories)          la forma que consume la pantalla (hall-of-fame-ui.js).
// Nada de ids de daily en el código: todo sale de `games`.

import { variantInfo, visibleVariantIds } from './rival-variant.js';
import { rivalStampView } from './rival-stamp.js';
import { dexFor, streaksFor } from './daily-dex.js';
import { dailyOnly } from './history.js';
import { teamView } from './history-view.js';
// Umbrales de los logros que dependen del tamaño del pool de equipos (especies distintas, victorias
// con la misma especie), calibrados con el tamaño de los pools de hoy (unas 400-500 especies por daily).
// FIJADOS: el umbral forma parte de la clave (`dex:<daily>:<n>`), así que no se cambian.
// Las definiciones leen estas constantes (no hay copias de los números).
export const DEX_TIERS = [{ n: 25, tier: 'bronze' }, { n: 100, tier: 'silver' }, { n: 250, tier: 'gold' }, { n: 300, tier: 'master', hidden: true }];
export const LOYAL_TIERS = [{ n: 3, tier: 'bronze' }, { n: 5, tier: 'silver' }, { n: 10, tier: 'gold' }];

// Desde este día existe `final` (turnos y PS al terminar) en el historial: los logros que lo leen
// (`noLoss`, `lastStand`) solo cuentan desde aquí; antes no hay dato y no se inventa.
export const FINAL_SINCE = '2026-12-13';

/** Hoy en 'YYYY-MM-DD', con la fecha local (la misma que usa el daily). */
function localToday() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function addDays(date, days) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Semana de lunes a domingo que contiene la fecha. Solo aritmética sobre el texto 'YYYY-MM-DD'
 * (UTC a mediodía, sin zonas horarias ni `at`): la misma fecha da siempre la misma semana.
 * @returns {{ start: string, end: string, dates: string[] }} lunes, domingo y los siete días
 */
export function weekOf(date) {
  const dow = (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7; // lunes = 0 … domingo = 6
  const start = addDays(date, -dow);
  return { start, end: addDays(start, 6), dates: Array.from({ length: 7 }, (_, i) => addDays(start, i)) };
}

/**
 * Fecha en que un contador acumulado llega a `n`: la n-ésima de una lista ordenada de fechas (una
 * por suceso; si hay varios el mismo día, la fecha se repite). null si aún no se llega o n < 1.
 * Es la regla de los niveles: la fecha es el día en que se cruza el umbral.
 * @param {string[]} sortedDates fechas 'YYYY-MM-DD' de menor a mayor
 */
export function dateAtCount(sortedDates, n) {
  if (!Number.isInteger(n) || n < 1) return null;
  return sortedDates[n - 1] ?? null;
}

/** ¿Son `a` y `b` dos días seguidos? Misma aritmética de mediodía UTC que las rachas del Pokédex. */
const nextDay = (a, b) => addDays(a, 1) === b;

/**
 * Fechas en que la mejor racha alcanza 1, 2, 3…: el elemento k-1 es el primer día en que una racha
 * llega a k (la racha que bate el récord, no la anterior). Sirve con `dateAtCount`, y la longitud de
 * la lista es la mejor racha. Una racha es una tanda de fechas seguidas unidas por `isLinked(anterior,
 * actual)`; si no, empieza otra de 1.
 * @param {string[]} sortedDates fechas 'YYYY-MM-DD' de menor a mayor y sin repetir
 * @param {(prev: string, date: string) => boolean} isLinked ¿encadena `date` con la anterior?
 */
export function streakReachDates(sortedDates, isLinked = nextDay) {
  const reach = [];
  let run = 0;
  let prev = null;
  for (const date of sortedDates) {
    run = prev !== null && isLinked(prev, date) ? run + 1 : 1;
    if (run > reach.length) reach.push(date);
    prev = date;
  }
  return reach;
}

/** Las victorias de todos los dailies, una fecha por victoria (repetida si hay varias el mismo día). */
const allWinDates = (ctx) => ctx.games.flatMap((g) => g.wonDates).sort();
/** Fechas en que se ganaron TODOS los dailies del catálogo. */
const fullHouseDates = (ctx) => (ctx.games.length > 0
  ? [...ctx.wonByDate].filter(([, ids]) => ids.size === ctx.games.length).map(([d]) => d)
  : []);

/**
 * Por especie, las fechas de las victorias en que estaba en el equipo (una por día, aunque el
 * equipo la repita). Misma lectura que dexFor: teamView con el manifest; un día sin equipo leído no
 * aporta nada. Devuelve { byId: Map id → fechas, dexDates, loyalDates }:
 * - dexDates: fecha en que cada especie nueva se gana por primera vez (ordenada; sirve con dateAtCount);
 * - loyalDates: el elemento k-1 es el primer día en que alguna especie llega a k victorias.
 */
function speciesWins(days, wonDates, manifest) {
  const byId = new Map();
  for (const date of wonDates) {
    const team = teamView(days[date], manifest);
    if (!team) continue;
    for (const id of new Set(team.map((m) => m.id))) {
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push(date);
    }
  }
  const lists = [...byId.values()];
  const dexDates = lists.map((l) => l[0]).sort();
  const loyalDates = [];
  for (let k = 1; lists.some((l) => l.length >= k); k += 1) {
    loyalDates.push(lists.filter((l) => l.length >= k).map((l) => l[k - 1]).sort()[0]);
  }
  return { byId, dexDates, loyalDates };
}

const cache = new WeakMap();
/** Cálculo caro compartido por varios niveles de un logro: una vez por contexto. */
function cached(ctx, name, fn) {
  let m = cache.get(ctx);
  if (!m) cache.set(ctx, (m = new Map()));
  if (!m.has(name)) m.set(name, fn());
  return m.get(name);
}

/**
 * Semanas (lunes-domingo, sobre la fecha del historial) en que se ganó cada daily del catálogo al
 * menos una vez. Fecha de la semana = el día en que se completa (la última primera victoria de un
 * daily dentro de ella). Devuelve las fechas de completado, ordenadas.
 */
function tourWeekDates(ctx) {
  return cached(ctx, 'weekTour', () => {
    if (ctx.games.length === 0) return [];
    const weeks = new Map(); // lunes → Map(id → primera victoria de esa semana)
    for (const g of ctx.games) {
      for (const d of g.wonDates) {
        const start = ctx.weekOf(d).start;
        if (!weeks.has(start)) weeks.set(start, new Map());
        if (!weeks.get(start).has(g.id)) weeks.get(start).set(g.id, d);
      }
    }
    return [...weeks.values()].filter((m) => m.size === ctx.games.length).map((m) => [...m.values()].sort().at(-1)).sort();
  });
}

/** Domingo de la primera semana lunes-domingo con victoria en los siete días de ese daily. */
function perfectWeekDate(ctx, g) {
  const won = new Set(g.wonDates);
  for (const d of g.wonDates) {
    const w = ctx.weekOf(d);
    if (d === w.start && w.dates.every((x) => won.has(x))) return w.end;
  }
  return null;
}

/**
 * Todo lo que los logros leen del historial, calculado una sola vez.
 * Por juego: { id, name, boss, manifest, history, days, dates (orden), wonDates, firstWin, streaks, dex }
 * (`dex` se calcula al pedirlo la primera vez: es lo más caro y no todos los logros lo usan).
 * Global: { today, games, byId, playedDates, wonByDate (fecha → Set de ids ganados), weekOf }.
 * @param {Array<{ id: string, name?: string, boss?: string, manifest?: object }>} games dailies del catálogo
 * @param {Record<string, object>} histories historial normalizado de cada daily, por id
 * @param {{ today?: string }} [opts] `today` en 'YYYY-MM-DD' (por defecto, la fecha local de hoy)
 */
export function buildContext(games, histories, { today = localToday() } = {}) {
  const perGame = games.map((g) => {
    const history = dailyOnly(histories?.[g.id] ?? null); // los logros solo cuentan el daily
    const days = history?.days ?? {};
    const dates = Object.keys(days).sort();
    const wonDates = dates.filter((d) => days[d].result === 'won');
    const manifest = g.manifest ?? null;
    let dex;
    let species;
    return {
      id: g.id,
      name: g.name || g.id,
      boss: g.boss || '',
      manifest,
      history,
      days,
      dates,
      wonDates,
      firstWin: wonDates[0] ?? null,
      streaks: streaksFor(history, today),
      get dex() { return (dex ??= dexFor(history, manifest)); },
      // Especies de los equipos ganadores (misma lectura que dexFor), perezosa como `dex`.
      get species() { return (species ??= speciesWins(days, wonDates, manifest)); },
    };
  });
  const wonByDate = new Map();
  const played = new Set();
  for (const g of perGame) {
    for (const d of g.dates) played.add(d);
    for (const d of g.wonDates) {
      if (!wonByDate.has(d)) wonByDate.set(d, new Set());
      wonByDate.get(d).add(g.id);
    }
  }
  const playedDates = [...played].sort();
  return {
    today,
    games: perGame,
    byId: new Map(perGame.map((g) => [g.id, g])),
    playedDates,
    wonByDate: new Map([...wonByDate].sort((a, b) => a[0].localeCompare(b[0]))),
    weekOf,
  };
}

/**
 * Logros ocultos (los que declara una variante del rival con `achievement`): solo existen cuando
 * ya se han conseguido (una victoria guardada con esa variante). Un día sin la variante guardada
 * (de antes de la fase A) no cuenta: no se inventa. Un sujeto por logro, con el día más antiguo
 * (a igualdad de fecha, el primero que se encuentra).
 */
function discoverSecrets(ctx) {
  const found = new Map();
  for (const g of ctx.games) {
    for (const [date, day] of Object.entries(g.days)) {
      if (day.result !== 'won' || !day.rival?.v) continue;
      const variant = variantInfo(day.rom ?? null, day.rival.v, null, g.id);
      const a = variant?.achievement;
      if (!a) continue;
      const prev = found.get(a.id);
      if (prev && prev.date <= date) continue;
      found.set(a.id, { game: g, variant, date, day });
    }
  }
  return [...found.values()];
}

/** Fecha del logro «a la primera» de un daily (la primera victoria con dayNumber 1), o null. */
const firstTryDate = (g) => g.dates.find((d) => g.days[d].result === 'won' && g.days[d].dayNumber === 1) ?? null;

/**
 * Variantes VISIBLES del rival de un daily: la unión de las de las ROM que aparecen en su historial
 * (nunca la que lleva `hideOnCard`), cada una con el primer día en que se ganó.
 * Devuelve { ids, won: Map id → fecha }. Sin variantes visibles conocidas, ids es [].
 */
function visibleVariants(ctx, g) {
  return cached(ctx, `variants:${g.id}`, () => {
    const ids = new Set();
    for (const d of g.dates) for (const id of visibleVariantIds(g.days[d].rom, g.id)) ids.add(id);
    const won = new Map();
    for (const d of g.wonDates) {
      const v = g.days[d].rival?.v;
      if (ids.has(v) && !won.has(v)) won.set(v, d);
    }
    return { ids: [...ids], won };
  });
}

/** Fecha en que se gana la última variante visible que faltaba, o null si falta alguna (o no hay). */
function variantsDate(ctx, g) {
  const { ids, won } = visibleVariants(ctx, g);
  return ids.length > 0 && ids.every((id) => won.has(id)) ? [...won.values()].sort().at(-1) : null;
}

/** Dailies a los que aplican las variantes: los que tienen alguna variante visible conocida. */
const variantGames = (ctx) => ctx.games.filter((g) => visibleVariants(ctx, g).ids.length > 0);

/** PS completos del final de un día ganado (misma longitud que el equipo, sin huecos ni max 0), o null. */
function fullFinalHp(day) {
  const hp = day.final?.hp;
  if (day.result !== 'won' || !Array.isArray(day.team) || day.team.length === 0) return null;
  if (!Array.isArray(hp) || hp.length !== day.team.length) return null;
  return hp.every((m) => m && Number.isFinite(m.hp) && Number.isFinite(m.max) && m.max > 0) ? hp : null;
}

/** Fechas de las victorias en que no cayó ningún Pokémon del equipo (con `final`, desde FINAL_SINCE). */
function noLossDates(ctx, g) {
  return cached(ctx, `noLoss:${g.id}`, () => g.wonDates.filter((d) => {
    const hp = d >= FINAL_SINCE ? fullFinalHp(g.days[d]) : null;
    return hp !== null && hp.every((m) => m.hp > 0);
  }));
}

/** Primera victoria que terminó con un solo Pokémon en pie y con un cuarto de PS o menos. */
function lastStandDate(g) {
  return g.wonDates.find((d) => {
    const hp = d >= FINAL_SINCE ? fullFinalHp(g.days[d]) : null;
    if (!hp) return false;
    const alive = hp.filter((m) => m.hp > 0);
    return alive.length === 1 && alive[0].hp * 4 <= alive[0].max;
  }) ?? null;
}

/**
 * Primera fecha (la CLAVE 'YYYY-MM-DD' del día del historial, nunca derivada de `at`) de una victoria
 * cuya hora local de inicio está entre `from` y `to` (horas enteras, ambas incluidas). Ignora los días
 * migrados y los que no traen `at` numérico: sin dato de hora no se inventa.
 */
function winHourDate(ctx, from, to) {
  let best = null;
  for (const g of ctx.games) {
    for (const d of g.wonDates) {
      const day = g.days[d];
      if (day.end === 'migrated' || typeof day.at !== 'number' || !Number.isFinite(day.at)) continue;
      const h = new Date(day.at).getHours();
      if (h >= from && h <= to && (best === null || d < best)) best = d;
    }
  }
  return best;
}

/** Primera fecha de victoria (de cualquier daily) que cumple `test(fecha)`, o null. */
const firstWinDateWhere = (ctx, test) => allWinDates(ctx).find(test) ?? null;
/** Día de la semana (0 = domingo) de 'YYYY-MM-DD', con la misma aritmética UTC a mediodía que weekOf. */
const weekdayOf = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();
/** Fechas (ordenadas) de los logros conseguidos, sin contar ninguna entrada `meta:*`. */
const metaDates = (prior) => prior.filter((e) => e.done && !e.key.startsWith('meta:')).map((e) => e.date).sort();

/**
 * Definiciones.
 * - family: nombre de la familia (primer trozo de la clave).
 * - scope: 'game' (un logro por daily; subject = el juego del contexto), 'global' (subject = null) o
 *   'variant' (subject = lo que devuelve `subjects(ctx)`, p. ej. { game, variant, ... }).
 * - tiers: [{ n, tier: 'bronze'|'silver'|'gold'|'master', hidden? }]; una clave por nivel.
 * - applies?(ctx, subject): false salta ese sujeto (p. ej. un daily sin variantes). total?(ctx, subject):
 *   tope de la barra «x/y» (progress nunca lo supera).
 * - hidden: no sale mientras no esté conseguido. since: 'YYYY-MM-DD'; una fecha anterior no vale
 *   (para datos que antes no existían; si un contador cruza el umbral, que cuente solo desde ahí).
 * - afterAll: true → se evalúa tras el resto de la tabla y recibe, como cuarto argumento de evaluate y
 *   progress, las entradas ya evaluadas de las definiciones que no son afterAll.
 * - key(subject, tierDef?) → clave estable; name/desc(subject, tierDef?) → texto en español para la UI; evaluate(ctx, subject, tierDef?) → fecha|null;
 *   progress?(ctx, subject) → número para la barra; extra?(ctx, subject) → campos que acompañan.
 * El orden de la tabla es el orden de salida.
 */
export const ACHIEVEMENTS = [
  {
    family: 'firstTry',
    scope: 'game',
    key: (g) => `firstTry:${g.id}`,
    name: (g) => `A la primera: ${g.boss || g.name}`,
    desc: (g) => `Gana a ${g.boss || g.name} la primera vez que juegas su daily.`,
    evaluate: (ctx, g) => firstTryDate(g),
  },
  {
    family: 'complete',
    scope: 'global',
    key: () => 'complete',
    name: () => 'Todos los jefes',
    desc: () => 'Gana al menos una vez a cada daily del catálogo.',
    evaluate: (ctx) => {
      const wins = ctx.games.map((g) => g.firstWin).filter(Boolean);
      return ctx.games.length > 0 && wins.length === ctx.games.length ? wins.sort().at(-1) : null;
    },
    progress: (ctx) => ctx.games.filter((g) => g.firstWin).length,
  },
  {
    family: 'secret',
    scope: 'variant',
    hidden: true,
    subjects: discoverSecrets,
    key: (s) => `secret:${s.variant.achievement.id}`,
    name: (s) => s.variant.achievement.title,
    desc: (s) => s.variant.achievement.desc,
    evaluate: (ctx, s) => s.date,
    extra: (ctx, s) => ({
      title: s.variant.achievement.title,
      desc: s.variant.achievement.desc,
      gameId: s.game.id,
      stamp: rivalStampView(s.day, s.game.manifest),
    }),
  },
  {
    family: 'wins',
    scope: 'global',
    tiers: [{ n: 10, tier: 'bronze' }, { n: 50, tier: 'silver' }, { n: 150, tier: 'gold' }, { n: 365, tier: 'master', hidden: true }],
    key: (_, t) => `wins:${t.n}`,
    name: () => 'Cosecha',
    desc: (_, t) => `Suma ${t.n} victorias entre todos los dailies.`,
    evaluate: (ctx, _, t) => dateAtCount(allWinDates(ctx), t.n),
    progress: (ctx) => ctx.games.reduce((sum, g) => sum + g.wonDates.length, 0),
  },
  {
    family: 'winsIn',
    scope: 'game',
    tiers: [{ n: 10, tier: 'bronze' }, { n: 50, tier: 'silver' }, { n: 100, tier: 'gold' }],
    key: (g, t) => `winsIn:${g.id}:${t.n}`,
    name: (g) => `Veterano de ${g.boss || g.name}`,
    desc: (g, t) => `Gana ${t.n} veces a ${g.boss || g.name}.`,
    evaluate: (ctx, g, t) => dateAtCount(g.wonDates, t.n),
    progress: (ctx, g) => g.wonDates.length,
  },
  {
    family: 'firstWin',
    scope: 'global',
    key: () => 'firstWin',
    name: () => 'Primera cosecha',
    desc: () => 'Gana tu primer daily, el que sea.',
    evaluate: (ctx) => allWinDates(ctx)[0] ?? null,
  },
  {
    family: 'winStreak',
    scope: 'game',
    tiers: [{ n: 3, tier: 'bronze' }, { n: 7, tier: 'silver' }, { n: 14, tier: 'gold' }, { n: 30, tier: 'master', hidden: true }],
    key: (g, t) => `winStreak:${g.id}:${t.n}`,
    name: (g) => `En racha: ${g.boss || g.name}`,
    desc: (g, t) => `Gana ${t.n} días seguidos a ${g.boss || g.name}.`,
    // Misma regla que streaksFor: solo cuentan victorias en días consecutivos; un día sin ganar o un hueco la cortan.
    evaluate: (ctx, g, t) => dateAtCount(streakReachDates(g.wonDates), t.n),
    progress: (ctx, g) => g.streaks.bestWin,
  },
  {
    family: 'playDays',
    scope: 'global',
    tiers: [{ n: 7, tier: 'bronze' }, { n: 30, tier: 'silver' }, { n: 100, tier: 'gold' }, { n: 365, tier: 'master', hidden: true }],
    key: (_, t) => `playDays:${t.n}`,
    name: () => 'Constancia',
    desc: (_, t) => `Juega algún daily en ${t.n} días distintos.`,
    evaluate: (ctx, _, t) => dateAtCount(ctx.playedDates, t.n),
    progress: (ctx) => ctx.playedDates.length,
  },
  {
    family: 'playStreak',
    scope: 'global',
    tiers: [{ n: 7, tier: 'bronze' }, { n: 30, tier: 'silver' }, { n: 100, tier: 'gold' }, { n: 365, tier: 'master', hidden: true }],
    key: (_, t) => `playStreak:${t.n}`,
    name: () => 'Ni un día sin huerto',
    desc: (_, t) => `Juega algún daily ${t.n} días seguidos.`,
    evaluate: (ctx, _, t) => dateAtCount(streakReachDates(ctx.playedDates), t.n),
    progress: (ctx) => streakReachDates(ctx.playedDates).length,
  },
  {
    family: 'anyWinStreak',
    scope: 'global',
    tiers: [{ n: 7, tier: 'bronze' }, { n: 30, tier: 'silver' }, { n: 100, tier: 'gold' }],
    key: (_, t) => `anyWinStreak:${t.n}`,
    name: () => 'Racha de cosecha',
    desc: (_, t) => `Gana algún daily ${t.n} días seguidos.`,
    evaluate: (ctx, _, t) => dateAtCount(streakReachDates([...ctx.wonByDate.keys()]), t.n),
    progress: (ctx) => streakReachDates([...ctx.wonByDate.keys()]).length,
  },
  {
    family: 'fullHouse',
    scope: 'global',
    tiers: [{ n: 1, tier: 'bronze' }, { n: 5, tier: 'silver' }, { n: 25, tier: 'gold' }, { n: 100, tier: 'master', hidden: true }],
    key: (_, t) => `fullHouse:${t.n}`,
    name: () => 'Pleno al huerto',
    desc: (_, t) => (t.n === 1 ? 'Gana todos los dailies el mismo día.' : `Gana todos los dailies el mismo día, ${t.n} veces.`),
    evaluate: (ctx, _, t) => dateAtCount(fullHouseDates(ctx), t.n),
    progress: (ctx) => fullHouseDates(ctx).length,
  },
  {
    family: 'weekTour',
    scope: 'global',
    tiers: [{ n: 1, tier: 'bronze' }, { n: 4, tier: 'silver' }, { n: 12, tier: 'gold' }],
    key: (_, t) => `weekTour:${t.n}`,
    name: () => 'Gira semanal',
    desc: (_, t) => (t.n === 1
      ? 'Gana a todos los jefes en una misma semana, de lunes a domingo.'
      : `Gana a todos los jefes en una misma semana, de lunes a domingo, en ${t.n} semanas distintas.`),
    evaluate: (ctx, _, t) => dateAtCount(tourWeekDates(ctx), t.n),
    progress: (ctx) => tourWeekDates(ctx).length,
  },
  {
    family: 'perfectWeek',
    scope: 'game',
    key: (g) => `perfectWeek:${g.id}`,
    name: (g) => `Semana redonda: ${g.boss || g.name}`,
    desc: (g) => `Gana a ${g.boss || g.name} los siete días de una semana, de lunes a domingo.`,
    evaluate: (ctx, g) => perfectWeekDate(ctx, g),
  },
  {
    family: 'dex',
    scope: 'game',
    tiers: DEX_TIERS,
    key: (g, t) => `dex:${g.id}:${t.n}`,
    name: (g) => `Pokédex de ${g.boss || g.name}`,
    desc: (g, t) => `Gana a ${g.boss || g.name} con ${t.n} especies distintas.`,
    evaluate: (ctx, g, t) => dateAtCount(g.species.dexDates, t.n),
    progress: (ctx, g) => g.species.dexDates.length,
  },
  {
    family: 'loyal',
    scope: 'game',
    tiers: LOYAL_TIERS,
    key: (g, t) => `loyal:${g.id}:${t.n}`,
    name: (g) => `Compañero fiel: ${g.boss || g.name}`,
    desc: (g, t) => `Gana ${t.n} veces a ${g.boss || g.name} con la misma especie en el equipo.`,
    evaluate: (ctx, g, t) => dateAtCount(g.species.loyalDates, t.n),
    progress: (ctx, g) => g.species.loyalDates.length,
  },
  {
    family: 'variants',
    scope: 'game',
    applies: (ctx, g) => visibleVariants(ctx, g).ids.length > 0,
    key: (g) => `variants:${g.id}`,
    name: (g) => `Todos los caminos: ${g.boss || g.name}`,
    desc: (g) => `Gana a ${g.boss || g.name} contra cada variante de su ficha.`,
    evaluate: (ctx, g) => variantsDate(ctx, g),
    progress: (ctx, g) => visibleVariants(ctx, g).won.size,
    total: (ctx, g) => visibleVariants(ctx, g).ids.length,
  },
  {
    family: 'allVariants',
    scope: 'global',
    applies: (ctx) => variantGames(ctx).length > 0,
    key: () => 'allVariants',
    name: () => 'Coleccionista de sellos',
    desc: () => 'Gana a cada rival contra cada variante de su ficha, en todos los dailies que las tienen.',
    evaluate: (ctx) => {
      const dates = variantGames(ctx).map((g) => variantsDate(ctx, g));
      return dates.length > 0 && dates.every(Boolean) ? dates.sort().at(-1) : null;
    },
    progress: (ctx) => variantGames(ctx).filter((g) => variantsDate(ctx, g)).length,
    total: (ctx) => variantGames(ctx).length,
  },
  {
    family: 'allFirstTry',
    scope: 'global',
    key: () => 'allFirstTry',
    name: () => 'A la primera, en todos',
    desc: () => 'Gana a todos los jefes la primera vez que juegas su daily.',
    evaluate: (ctx) => {
      const dates = ctx.games.map(firstTryDate);
      return dates.length > 0 && dates.every(Boolean) ? dates.sort().at(-1) : null;
    },
    progress: (ctx) => ctx.games.filter((g) => firstTryDate(g)).length,
    total: (ctx) => ctx.games.length,
  },
  {
    family: 'noLoss',
    scope: 'game',
    since: FINAL_SINCE,
    tiers: [{ n: 1, tier: 'bronze' }, { n: 5, tier: 'silver' }, { n: 20, tier: 'gold' }],
    key: (g, t) => `noLoss:${g.id}:${t.n}`,
    name: (g) => `Sin bajas: ${g.boss || g.name}`,
    desc: (g, t) => (t.n === 1
      ? `Gana a ${g.boss || g.name} sin que se debilite ningún Pokémon de tu equipo.`
      : `Gana ${t.n} veces a ${g.boss || g.name} sin que se debilite ningún Pokémon de tu equipo.`),
    evaluate: (ctx, g, t) => dateAtCount(noLossDates(ctx, g), t.n),
    progress: (ctx, g) => noLossDates(ctx, g).length,
  },
  {
    family: 'lastStand',
    scope: 'game',
    since: FINAL_SINCE,
    key: (g) => `lastStand:${g.id}`,
    name: (g) => `Por los pelos: ${g.boss || g.name}`,
    desc: (g) => `Gana a ${g.boss || g.name} con un solo Pokémon en pie y con un cuarto de sus PS o menos.`,
    evaluate: (ctx, g) => lastStandDate(g),
  },
  {
    family: 'early',
    scope: 'global',
    key: () => 'early',
    name: () => 'Madrugador',
    desc: () => 'Gana un combate que hayas empezado entre las 05:00 y las 08:59 de la mañana. El huerto no se riega solo.',
    evaluate: (ctx) => winHourDate(ctx, 5, 8),
  },
  {
    family: 'nightOwl',
    scope: 'global',
    key: () => 'nightOwl',
    name: () => 'Noctámbulo',
    desc: () => 'Gana un combate que hayas empezado entre las 00:00 y las 04:59. Dormir es de cobardes, o eso dicen tus ojeras.',
    evaluate: (ctx) => winHourDate(ctx, 0, 4),
  },
  {
    family: 'dateXmas',
    scope: 'global',
    hidden: true,
    key: () => 'date:xmas',
    name: () => 'Turrón y Poké Balls',
    desc: () => 'Gana un daily el día de Navidad. Entre el turrón y el cuñado, tú te quedas con el combate.',
    evaluate: (ctx) => firstWinDateWhere(ctx, (d) => d.slice(5) === '12-25'),
  },
  {
    family: 'dateTuesday13',
    scope: 'global',
    hidden: true,
    key: () => 'date:tuesday13',
    name: () => 'Martes y 13',
    desc: () => 'Gana un daily un martes y 13. Dicen que da mala suerte, pero a ti te ha salido redondo.',
    evaluate: (ctx) => firstWinDateWhere(ctx, (d) => d.slice(8, 10) === '13' && weekdayOf(d) === 2),
  },
  {
    family: 'meta',
    scope: 'global',
    afterAll: true,
    tiers: [{ n: 10, tier: 'bronze' }, { n: 25, tier: 'silver' }, { n: 50, tier: 'gold' }, { n: 100, tier: 'master', hidden: true }],
    key: (_, t) => `meta:${t.n}`,
    name: () => 'Vitrina',
    desc: (_, t) => `Consigue ${t.n} logros. Ya no te caben en la estantería.`,
    evaluate: (ctx, _, t, prior) => dateAtCount(metaDates(prior), t.n),
    progress: (ctx, _, t, prior) => metaDates(prior).length,
  },
];

/**
 * Evalúa toda la tabla. Una entrada por logro (y por nivel, si tiene):
 * { key, family, scope, gameId?, tier?, n?, hidden, done, date, since?, progress?, total?, ...extra }.
 * Los ocultos no conseguidos no se devuelven (ni se cuentan).
 */
export function evaluateAll(ctx) {
  const evalDef = (def, prior) => {
    const out = [];
    const subjects = def.scope === 'game' ? ctx.games
      : def.scope === 'variant' ? def.subjects(ctx)
        : [null];
    for (const subject of subjects) {
      if (def.applies && !def.applies(ctx, subject)) continue;
      for (const tierDef of def.tiers ?? [undefined]) {
        let date = def.evaluate(ctx, subject, tierDef, prior) ?? null;
        if (date && def.since && date < def.since) date = null;
        const hidden = Boolean(tierDef?.hidden ?? def.hidden);
        if (hidden && !date) continue;
        const entry = { key: def.key(subject, tierDef), family: def.family, scope: def.scope, hidden, done: Boolean(date), date };
        const gameId = subject?.game?.id ?? (def.scope === 'game' ? subject.id : null);
        if (gameId) entry.gameId = gameId;
        if (tierDef) { entry.tier = tierDef.tier; entry.n = tierDef.n; }
        if (def.since) entry.since = def.since;
        if (def.progress) entry.progress = def.progress(ctx, subject, tierDef, prior);
        if (def.total) entry.total = def.total(ctx, subject);
        out.push(Object.assign(entry, def.extra?.(ctx, subject)));
      }
    }
    return out;
  };
  // Primero las definiciones normales; las `afterAll` ven sus entradas. La salida sigue el orden de la tabla.
  const slots = ACHIEVEMENTS.map((def) => (def.afterAll ? null : evalDef(def, [])));
  const prior = slots.flat().filter(Boolean);
  return ACHIEVEMENTS.flatMap((def, i) => slots[i] ?? evalDef(def, prior));
}

/**
 * La forma que pinta la pantalla de logros (hall-of-fame-ui.js), derivada de evaluateAll.
 * @param {Array<{ id: string, name?: string, boss?: string, manifest?: object }>} games dailies del catálogo
 * @param {Record<string, object>} histories historial normalizado de cada daily, por id
 */
export function achievementsFor(games, histories) {
  const ctx = buildContext(games, histories);
  const all = evaluateAll(ctx);
  const of = (family) => all.filter((a) => a.family === family);
  const [complete] = of('complete');
  return {
    secret: of('secret')
      .map((a) => ({ key: a.key, title: a.title, desc: a.desc, date: a.date, gameId: a.gameId, stamp: a.stamp }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    firstTry: of('firstTry').map((a) => {
      const g = ctx.byId.get(a.gameId);
      return { key: a.key, id: g.id, name: g.name, boss: g.boss, done: a.done, date: a.date };
    }),
    complete: {
      key: complete.key,
      done: complete.done,
      date: complete.date,
      beaten: complete.progress,
      total: ctx.games.length,
      games: ctx.games.map((g) => ({ id: g.id, name: g.name, done: Boolean(g.firstWin), date: g.firstWin })),
    },
  };
}
