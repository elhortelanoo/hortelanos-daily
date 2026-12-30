// Historial por día de cada daily: lógica pura, sin localStorage ni disco.
// Esquema (v2), una clave por juego:
//   { v: 2, game: "<manifest.id>", days: { "YYYY-MM-DD": Day }, pending, pendings? }
//   Day = { result: "won"|"lost", end: "battle"|"left"|"abandoned"|"migrated"|null,
//           at: <ms epoch>|null  (cuándo empezó el combate; si no se sabe, cuándo se registró),
//           content: "<contentVersion>"|null, rom: "<sha256 de la ROM>"|null,
//           pack?: { game, contentVersion, spriteSet|null, namesHash|null }  (solo packs v2),
//           team: [Mon]|null, teamSource: "preview"|"rom"|null,
//           dayNumber?, streak?, final?, fight? }
//     final (solo victorias) = { turns: int|null, hp: [{ hp, max }|null]|null }: turnos del
//     combate y PS de cada Pokémon del equipo (mismo orden que `team`) al ganar, leídos de la RAM
//     al registrar el resultado (runner/battle-end.js). Salen en la tarjeta.
//     fight (victorias y derrotas con end "battle") = { turns, alive, rivals }, cada uno int|null:
//     turnos, Pokémon propios en pie y rivales tumbados (runner/battle-end.js). Sin ningún dato
//     no se guarda. Un launcher anterior lo ignora.
//     dayNumber y streak (paso 10): número de combate del jugador en ese daily (victorias +
//     derrotas de las stats) y racha de días tras registrar ese día. Se guardan al registrar
//     el resultado; solo están si se supieron (los días anteriores no los tienen).
//     pack (lector v2): de qué pack salen los ids del día. Solo lo guardan los packs v2; un día de un
//     pack v1 no lo lleva. `namesHash` es el SHA-256 de su names-es.json (runner/names-cache.js) y
//     `spriteSet` el conjunto de sprites. Para resolver un día: 1) esta referencia, 2) las tablas
//     legadas por `rom`, 3) los datos del pack actual (runner/pack-v2.js).
//   Mon = { id, level|null, item: <id>|false|null, moves: [<id>]|null,
//           personality: u32|null, otId: u32|null, shiny: boolean|null, legacy? }
//     shiny: el campo del bloque de archivo de Steven/Cintia; null en Red/Gold (se deriva de
//     personality y otId) o si no se pudo leer.
//     Solo ids: el nombre y la imagen se calculan al mostrar (names-es.js, front-sprites.js) con
//     el lector del juego y `rom`. false = sin objeto; null = no se pudo leer. personality y otId
//     salen de gPlayerParty con la suma de control comprobada.
//     legacy = { name, icon, item, moves } solo en días migrados de v1: los nombres e icono que
//     se guardaron entonces, para no perder nada; no se escribe en días nuevos.
//   Modo (mode): cada Day y el pending llevan mode "daily" | "lloron" (runner/game-mode.js). Sin el
//     campo se lee como "daily". Un día es único por (fecha, modo): la clave de `days` es la fecha
//     para daily (como siempre) y "YYYY-MM-DD#lloron" para lloron. Quien solo quiere el daily de
//     siempre (stats, rachas, Pleno, Pokédex, Hall of Fame, logros, ranking) usa dailyOnly(history).
//   pending = { date, mode, at, content, rom, pack?, team, teamSource } | null
//     Hay un hueco por modo, para que daily y lloron puedan estar en curso a la vez sin pisarse:
//     `pending` es el de daily (como siempre) y `pendings` = { lloron: Pending } el de los demás
//     modos (solo existe si hay alguno). Un pending guardado con mode lloron en `pending` (ramas
//     de desarrollo) se mueve a `pendings`; sin mode, es daily.
//     combate empezado sin resultado; guarda el equipo leído al empezar para que
//     salir a medias o abandonar la partida también deje equipo.
// v1 (nombres guardados junto a los ids) se migra a v2 al leer. Ver docs/PLAN-HISTORIAL.md.

import { t } from '../shared/i18n.js';
import { MODE_DAILY, MODE_LLORON, normalizeMode } from './game-mode.js';
import { normalizePackRef } from './pack-v2.js';

export const HISTORY_VERSION = 2;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Misma regla que validate_stats_key en src-tauri/src/stats.rs.
const KEY_RE = /^[A-Za-z0-9:\-_.]{1,128}$/;
const RESULTS = new Set(['won', 'lost']);
const ENDS = new Set(['battle', 'left', 'abandoned', 'migrated']);
const TEAM_SOURCES = new Set(['preview', 'rom']);
const ROM_RE = /^[a-f0-9]{64}$/;
const MAX_TEAM = 6;

export class HistoryError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'HistoryError';
    this.code = code;
  }
}

/** Clave del historial: client.historyKey, o statsKey con ":history" en vez de ":stats". */
export function historyKeyFor(manifest) {
  const client = manifest?.client || {};
  let key = client.historyKey;
  if (!key && typeof client.statsKey === 'string' && client.statsKey.endsWith(':stats')) {
    key = `${client.statsKey.slice(0, -':stats'.length)}:history`;
  }
  if (!key && manifest?.id) key = `hortelano:${manifest.id}:history`;
  if (typeof key !== 'string' || !KEY_RE.test(key)) {
    throw new HistoryError('bad-key', t('runner.historyBadKey', { id: manifest?.id ?? '?' }));
  }
  return key;
}

export function isValidDate(date) {
  if (typeof date !== 'string' || !DATE_RE.test(date)) return false;
  const d = new Date(`${date}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}

/** Clave de `days` para una fecha y un modo: la fecha sola para daily, "fecha#modo" para los demás. */
export function dayKey(date, mode = MODE_DAILY) {
  const m = normalizeMode(mode);
  return m === MODE_DAILY ? date : `${date}#${m}`;
}

/** { date, mode } de una clave de `days`, o null si no es una clave válida. */
export function parseDayKey(key) {
  if (typeof key !== 'string') return null;
  const [date, suffix, ...rest] = key.split('#');
  if (rest.length || !isValidDate(date)) return null;
  if (suffix === undefined) return { date, mode: MODE_DAILY };
  return suffix === MODE_LLORON ? { date, mode: MODE_LLORON } : null;
}

/** Días de un modo, por fecha: { "YYYY-MM-DD": Day }. Es lo que ven las estadísticas (daily por defecto). */
export function daysOf(history, mode = MODE_DAILY) {
  const out = {};
  for (const [key, day] of Object.entries(history?.days ?? {})) {
    const parsed = parseDayKey(key);
    if (parsed && parsed.mode === mode) out[parsed.date] = day;
  }
  return out;
}

/**
 * Historial como lo ve el daily de siempre: solo los días mode "daily" y el pendiente si es daily.
 * Si ya no hay nada de otro modo devuelve el mismo objeto.
 */
export function dailyOnly(history) {
  if (!history || typeof history !== 'object') return history;
  const keys = Object.keys(history.days ?? {});
  const daily = daysOf(history, MODE_DAILY);
  if (Object.keys(daily).length === keys.length && !history.pendings) return history;
  const { pendings, ...rest } = history;
  return { ...rest, days: daily };
}

/** Pendiente de un modo (daily por defecto) o null. */
export function pendingOf(history, mode = MODE_DAILY) {
  const m = normalizeMode(mode);
  return (m === MODE_DAILY ? history?.pending : history?.pendings?.[m]) ?? null;
}

/** Día de una fecha y un modo (daily por defecto) o undefined. */
export function dayOf(history, date, mode = MODE_DAILY) {
  return history?.days?.[dayKey(date, mode)];
}

// Copia del historial con el pendiente de ese modo cambiado (null lo vacía). `pendings` solo existe si hay alguno.
function withPending(history, mode, pending) {
  const m = normalizeMode(mode);
  if (m === MODE_DAILY) return { ...history, pending };
  const pendings = { ...(history.pendings ?? {}) };
  if (pending) pendings[m] = pending;
  else delete pendings[m];
  const { pendings: _old, ...rest } = history;
  return Object.keys(pendings).length ? { ...rest, pendings } : rest;
}

export function emptyHistory(game) {
  if (typeof game !== 'string' || !game) throw new HistoryError('bad-game', t('runner.historyNoGame'));
  return { v: HISTORY_VERSION, game, days: {}, pending: null };
}

const MAX_MOVES = 4;

const positiveId = (raw) => (Number.isInteger(raw) && raw > 0 ? raw : null);

// Objeto: su id si lleva uno, false si se sabe que no lleva, null si no se pudo leer.
function normalizeItem(raw) {
  if (raw === false) return false;
  return positiveId(raw);
}

// Movimientos: 1–4 ids, o null si no se pudieron leer. No se guardan a medias.
function normalizeMoves(raw) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_MOVES) return null;
  const moves = raw.map(positiveId);
  return moves.every(Boolean) ? moves : null;
}

// Entero sin signo de 32 bits, o null si falta o está mal formado (nunca se inventa).
function u32OrNull(raw) {
  return Number.isInteger(raw) && raw >= 0 && raw <= 0xffffffff ? raw : null;
}

const realName = (raw) => (typeof raw === 'string' && raw && !/^#\d+$/.test(raw) ? raw : null);

// Lo que guardó v1 además de los ids. Se conserva tal cual (sin los huecos «#id»).
function normalizeLegacy(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const icon = Number.isInteger(raw.icon) || (typeof raw.icon === 'string' && raw.icon) ? raw.icon : null;
  const moves = Array.isArray(raw.moves) && raw.moves.length <= MAX_MOVES ? raw.moves.map(realName) : null;
  const legacy = {
    name: realName(raw.name),
    icon,
    item: realName(raw.item),
    moves: moves && moves.some(Boolean) ? moves : null,
  };
  return Object.values(legacy).some((v) => v !== null) ? legacy : null;
}

// Especie obligatoria; nivel, objeto y movimientos se guardan si se pudieron leer
// y quedan en null si no (nunca se rellenan).
function normalizeMon(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = positiveId(Number(raw.id));
  if (!id) return null;
  const level = Number.isInteger(raw.level) && raw.level >= 1 && raw.level <= 255 ? raw.level : null;
  const mon = {
    id, level, item: normalizeItem(raw.item), moves: normalizeMoves(raw.moves),
    personality: u32OrNull(raw.personality), otId: u32OrNull(raw.otId),
    shiny: typeof raw.shiny === 'boolean' ? raw.shiny : null,
  };
  const legacy = normalizeLegacy(raw.legacy);
  if (legacy) mon.legacy = legacy;
  return mon;
}

// v1 → v2: los objetos { id, name } pasan a id, y los nombres e icono a `legacy`.
function monFromV1(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  const refId = (r) => (r && typeof r === 'object' ? Number(r.id) : null);
  return {
    id: raw.id,
    level: raw.level,
    item: raw.item === false ? false : refId(raw.item),
    moves: Array.isArray(raw.moves) ? raw.moves.map(refId) : null,
    personality: raw.personality,
    otId: raw.otId,
    legacy: {
      name: raw.name,
      icon: raw.icon,
      item: raw.item && typeof raw.item === 'object' ? raw.item.name : null,
      moves: Array.isArray(raw.moves) ? raw.moves.map((m) => (m && typeof m === 'object' ? m.name : null)) : null,
    },
  };
}

function teamFromV1(raw) {
  return Array.isArray(raw) ? raw.map(monFromV1) : raw;
}

const normalizeRom = (raw) => (typeof raw === 'string' && ROM_RE.test(raw) ? raw : null);

// Hora en ms epoch. Mal formada → null (se conserva el resto del día; no se inventa la hora).
function normalizeAt(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const at = Number(raw);
  return Number.isFinite(at) && at >= 0 ? at : null;
}

/** Equipo válido (1–6 Pokémon bien formados) o null. Nunca se rellena a medias. */
export function normalizeTeam(raw) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_TEAM) return null;
  const team = raw.map(normalizeMon);
  return team.every(Boolean) ? team : null;
}

/** Día válido o null (se descarta). */
export function normalizeDay(raw) {
  if (!raw || typeof raw !== 'object' || !RESULTS.has(raw.result)) return null;
  const at = normalizeAt(raw.at);
  const team = normalizeTeam(raw.team);
  return {
    mode: normalizeMode(raw.mode),
    result: raw.result,
    end: ENDS.has(raw.end) ? raw.end : null,
    at,
    content: typeof raw.content === 'string' && raw.content ? raw.content : null,
    rom: normalizeRom(raw.rom),
    team,
    teamSource: team && TEAM_SOURCES.has(raw.teamSource) ? raw.teamSource : null,
    ...(positiveInt(raw.dayNumber) ? { dayNumber: raw.dayNumber } : {}),
    ...(positiveInt(raw.streak) ? { streak: raw.streak } : {}),
    ...withFinal(raw, team),
    ...withFight(raw),
    ...withRival(raw),
    ...withPack(raw),
  };
}

/** Variante del rival (qué equipo o qué compañero): solo un id corto, nunca nombres ni imágenes. */
export function normalizeRival(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.v !== 'string') return null;
  return /^[a-z0-9][a-z0-9-]{0,23}$/.test(raw.v) ? { v: raw.v } : null;
}

// Referencia del pack (solo v2). Sin ella no se añade la clave: un historial de packs v1 queda igual.
function withPack(raw) {
  const pack = normalizePackRef(raw?.pack);
  return pack ? { pack } : {};
}

// `pack` solo si hay referencia válida, para no escribir claves vacías en historiales de packs v1.
const packEntry = (pack) => {
  const clean = normalizePackRef(pack);
  return clean ? { pack: clean } : {};
};

function withRival(raw) {
  const rival = normalizeRival(raw?.rival);
  return rival ? { rival } : {};
}

function withFinal(raw, team) {
  if (raw.result !== 'won') return {};
  // Sin equipo solo pueden quedar los turnos: los PS van emparejados con él.
  const final = normalizeFinal(raw.final, team ? team.length : 0);
  return final ? { final } : {};
}

function withFight(raw) {
  if (raw.end !== 'battle') return {};
  const fight = normalizeFight(raw.fight);
  return fight ? { fight } : {};
}

const intIn = (n, min, max) => (Number.isInteger(n) && n >= min && n <= max ? n : null);
const MAX_RIVALS = 12;

/** Resumen de un combate terminado, o null si no trae ningún dato válido. */
export function normalizeFight(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const fight = {
    turns: intIn(raw.turns, 1, MAX_TURNS),
    alive: intIn(raw.alive, 0, MAX_TEAM),
    rivals: intIn(raw.rivals, 0, MAX_RIVALS),
  };
  return Object.values(fight).some((v) => v !== null) ? fight : null;
}

function positiveInt(n) {
  return Number.isSafeInteger(n) && n > 0;
}

const MAX_TURNS = 255;

function normalizeHp(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const { hp, max } = raw;
  if (!Number.isInteger(hp) || !Number.isInteger(max) || max < 1 || max > 0xffff || hp < 0 || hp > max) return null;
  return { hp, max };
}

/**
 * Final del combate ganado, o null. `teamSize`: los PS van en el orden del equipo y con su
 * mismo número de Pokémon; si no cuadran, se descartan (nunca se recolocan).
 */
export function normalizeFinal(raw, teamSize) {
  if (!raw || typeof raw !== 'object') return null;
  const turns = Number.isInteger(raw.turns) && raw.turns >= 1 && raw.turns <= MAX_TURNS ? raw.turns : null;
  let hp = null;
  if (Array.isArray(raw.hp) && raw.hp.length === teamSize) {
    const list = raw.hp.map(normalizeHp);
    hp = list.some(Boolean) ? list : null;
  }
  return turns === null && hp === null ? null : { turns, hp };
}

/** Pendiente válido o null. */
export function normalizePending(raw) {
  if (!raw || typeof raw !== 'object' || !isValidDate(raw.date)) return null;
  const at = normalizeAt(raw.at);
  const team = normalizeTeam(raw.team);
  return {
    date: raw.date,
    mode: normalizeMode(raw.mode),
    at,
    content: typeof raw.content === 'string' && raw.content ? raw.content : null,
    rom: normalizeRom(raw.rom),
    team,
    teamSource: team && TEAM_SOURCES.has(raw.teamSource) ? raw.teamSource : null,
    ...withRival(raw),
    ...withPack(raw),
  };
}

function latestDay(history, mode = MODE_DAILY) {
  const dates = Object.keys(daysOf(history, mode)).sort();
  return dates[dates.length - 1] ?? null;
}

// Un pendiente de una fecha igual o anterior a un día ya registrado ya no sirve.
function withoutStalePending(history) {
  let out = history;
  for (const mode of [MODE_DAILY, MODE_LLORON]) {
    const pending = pendingOf(out, mode);
    if (!pending) continue;
    const latest = latestDay(out, mode);
    if (latest && pending.date <= latest) out = withPending(out, mode, null);
  }
  return out;
}

/**
 * Normaliza un historial guardado o importado.
 * - Lo que no es un objeto, o no trae `v`, se trata como historial vacío.
 * - `v` mayor que el soportado o `game` distinto lanzan HistoryError: quien llama
 *   no debe sobrescribir esos datos.
 */
export function normalizeHistory(raw, game) {
  const out = emptyHistory(game);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.v === undefined) return out;
  if (!Number.isInteger(raw.v) || raw.v < 1) return out;
  if (raw.v > HISTORY_VERSION) {
    throw new HistoryError('newer-version', t('runner.historyNewer', { v: raw.v }));
  }
  if (raw.game !== undefined && raw.game !== game) {
    throw new HistoryError('wrong-game', t('runner.historyWrongGame', { other: raw.game, game }));
  }
  const fromV1 = raw.v === 1;
  const upgrade = (entry) => (fromV1 && entry && typeof entry === 'object' ? { ...entry, team: teamFromV1(entry.team) } : entry);
  const days = raw.days && typeof raw.days === 'object' && !Array.isArray(raw.days) ? raw.days : {};
  for (const key of Object.keys(days).sort()) {
    const parsed = parseDayKey(key);
    if (!parsed) continue;
    const day = normalizeDay(upgrade(days[key]));
    // El modo lo manda la clave: así no puede haber dos entradas del mismo (fecha, modo).
    if (day) out.days[key] = { ...day, mode: parsed.mode };
  }
  // Un hueco por modo. Un `pending` con mode lloron (formato de desarrollo) pasa a `pendings`.
  const rawPendings = raw.pendings && typeof raw.pendings === 'object' && !Array.isArray(raw.pendings) ? raw.pendings : {};
  const legacy = normalizePending(upgrade(raw.pending));
  let result = out;
  if (legacy) result = withPending(result, legacy.mode, legacy);
  for (const mode of [MODE_LLORON]) {
    const p = normalizePending(rawPendings[mode] && typeof rawPendings[mode] === 'object' ? { ...rawPendings[mode], mode } : null);
    if (p) result = withPending(result, mode, p);
  }
  return withoutStalePending(result);
}

/**
 * Añade un día. Si esa fecha ya existe en ese modo (`entry.mode`, daily por defecto) no cambia
 * nada (un solo intento por día y modo): devuelve { history, added: false } con el mismo objeto.
 */
export function addDay(history, date, entry) {
  if (!isValidDate(date)) throw new HistoryError('bad-date', t('runner.historyBadDate', { date }));
  const key = dayKey(date, entry?.mode);
  if (history.days[key]) return { history, added: false };
  const day = normalizeDay(entry);
  if (!day) throw new HistoryError('bad-day', t('runner.historyBadDay', { date }));
  return { history: { ...history, days: { ...history.days, [key]: day } }, added: true };
}

/**
 * Completa el equipo de un día que no lo tenía. No sustituye un equipo ya guardado.
 * `rom` es la ROM de la que se leyó (el equipo y sus ids son de esa compilación).
 */
export function completeTeam(history, date, team, teamSource, rom = null, mode = MODE_DAILY, pack = null) {
  const key = dayKey(date, mode);
  const day = history.days[key];
  const clean = normalizeTeam(team);
  if (!day || day.team || !clean || !TEAM_SOURCES.has(teamSource) || otherRom(day, { rom: normalizeRom(rom), pack })) {
    return { history, changed: false };
  }
  const next = { ...day, team: clean, teamSource, rom: normalizeRom(rom) ?? day.rom, ...(day.pack ? {} : packEntry(pack)) };
  return { history: { ...history, days: { ...history.days, [key]: next } }, changed: true };
}

/**
 * Añade el final del combate (turnos y PS) a un día ganado que no lo tenía. No sustituye uno
 * ya guardado. Los PS solo se aceptan si el día tiene equipo con el mismo número de Pokémon.
 */
export function completeFinal(history, date, final, mode = MODE_DAILY) {
  const key = dayKey(date, mode);
  const day = history.days[key];
  if (!day || day.result !== 'won' || day.final) return { history, changed: false };
  const clean = normalizeFinal(final, day.team ? day.team.length : 0);
  if (!clean) return { history, changed: false };
  return { history: { ...history, days: { ...history.days, [key]: { ...day, final: clean } } }, changed: true };
}

/** Añade el resumen del combate a un día acabado en combate que no lo tenía. No sustituye. */
export function completeFight(history, date, fight, mode = MODE_DAILY) {
  const key = dayKey(date, mode);
  const day = history.days[key];
  const clean = normalizeFight(fight);
  if (!day || day.end !== 'battle' || day.fight || !clean) return { history, changed: false };
  return { history: { ...history, days: { ...history.days, [key]: { ...day, fight: clean } } }, changed: true };
}

// El primer intento manda. Un `at` desconocido (null, días migrados) pierde frente a uno conocido.
// Con la misma hora se queda `a`.
export function firstAttempt(a, b) {
  if (a.at === null && b.at !== null) return b;
  if (b.at !== null && b.at < a.at) return b;
  return a;
}

function sameContent(a, b) {
  return a.content === null || b.content === null || a.content === b.content;
}

/** Mismo intento: misma hora de empezar y mismo resultado (dos copias del mismo combate). */
function sameAttempt(a, b) {
  return a.at !== null && a.at === b.at && a.result === b.result && sameContent(a, b);
}

/**
 * ¿Consta que son de ROM distintas (otro SHA u otra versión del pack)? Entonces el equipo de una no
 * vale para la otra: en Daily Red y Daily Gold el mismo id es otro Pokémon. Lo que no se sabe no
 * contradice a nadie.
 */
function otherRom(a, b) {
  if (a.rom && b.rom && a.rom !== b.rom) return true;
  const [va, vb] = [a, b].map((x) => x.pack?.contentVersion ?? x.content ?? null);
  return va !== null && vb !== null && va !== vb;
}

function teamKey(team) {
  return Array.isArray(team) ? JSON.stringify(team.map((m) => [m?.species ?? null, m?.personality ?? null, m?.level ?? null])) : null;
}

function sameTeam(a, b) {
  return teamKey(a) !== null && teamKey(a) === teamKey(b);
}

function newestPending(a, b) {
  if (!a) return b ?? null;
  if (!b) return a;
  if (b.date > a.date) return b;
  if (b.date === a.date && !a.team && b.team) return a.rival && !b.rival ? { ...b, rival: a.rival } : b;
  if (b.date === a.date && !a.rival && b.rival) {
    // Si `a` ya tiene equipo, su ROM es la de ese equipo: no se le cambia por la referencia de `b`.
    const pack = a.pack ?? (a.team ? null : b.pack);
    return { ...a, rival: b.rival, rom: a.rom ?? b.rom, ...(pack ? { pack } : {}) };
  }
  return a;
}

/**
 * Unión por fecha de dos historiales del mismo juego.
 * Conflicto: se queda el primer intento (`at` más antiguo); si el otro tiene el mismo
 * resultado, un equipo que al primero le falta y no consta que sea de otra ROM, se completa.
 * Pendiente: `pending: "ours"` (por defecto, importar de otro PC) conserva el de `a`;
 * `pending: "newest"` (disco ↔ localStorage del mismo PC) se queda con el más reciente.
 */
export function mergeHistory(a, b, { pending = 'ours' } = {}) {
  if (a.game !== b.game) {
    throw new HistoryError('wrong-game', t('runner.historyNoMerge', { a: a.game, b: b.game }));
  }
  const days = { ...a.days };
  for (const [date, theirs] of Object.entries(b.days)) {
    const ours = days[date];
    if (!ours) {
      days[date] = theirs;
      continue;
    }
    const winner = firstAttempt(ours, theirs);
    const loser = winner === ours ? theirs : ours;
    if (!winner.team && loser.team && winner.result === loser.result && !otherRom(winner, loser)) {
      // El equipo es de la versión del pack del otro intento: si el ganador no la sabía, se copia.
      days[date] = {
        ...winner,
        team: loser.team,
        teamSource: loser.teamSource,
        content: winner.content ?? loser.content,
        rom: winner.rom ?? loser.rom,
        // La referencia del pack va con el equipo (sus ids son de ese pack).
        ...(winner.pack ?? loser.pack ? { pack: winner.pack ?? loser.pack } : {}),
        // El final va con el equipo: es del mismo intento. Si el ganador solo tenía turnos (sin
        // equipo no puede tener PS), manda el del otro, que trae los PS de ese equipo.
        ...(loser.final || winner.final ? { final: loser.final ?? winner.final } : {}),
      };
    } else if (!winner.final && loser.final && winner.result === 'won' && sameAttempt(winner, loser)) {
      // El mismo combate guardado en dos copias (p. ej. el otro PC sí leyó el final): se completa.
      // Los PS solo valen si el equipo es el mismo; si no, solo los turnos.
      days[date] = {
        ...winner,
        final: { turns: loser.final.turns ?? null, hp: sameTeam(winner.team, loser.team) ? loser.final.hp ?? null : null },
      };
    } else {
      days[date] = winner;
    }
    // Variante del rival: solo del mismo combate (misma hora de empezar y resultado), como el final.
    if (!days[date].rival && loser.rival && sameAttempt(winner, loser)) {
      days[date] = { ...days[date], rival: loser.rival };
    }
    // Resumen del combate: del mismo intento, como el final.
    if (!days[date].fight && loser.fight && days[date].end === 'battle' && sameAttempt(winner, loser)) {
      days[date] = { ...days[date], fight: loser.fight };
    }
    // «DÍA N» y racha: si el intento que gana no los guardó (launcher anterior al paso 10) y el
    // otro es el mismo combate (mismo resultado), se toman de él en vez de perderlos.
    if (winner.result === loser.result) {
      for (const key of ['dayNumber', 'streak']) {
        if (days[date][key] == null && loser[key] != null) days[date] = { ...days[date], [key]: loser[key] };
      }
    }
  }
  const sorted = Object.fromEntries(Object.keys(days).sort().map((d) => [d, days[d]]));
  const keep = (mode) => (pending === 'newest' ? newestPending(pendingOf(a, mode), pendingOf(b, mode)) : pendingOf(a, mode));
  let merged = { v: HISTORY_VERSION, game: a.game, days: sorted, pending: keep(MODE_DAILY) };
  merged = withPending(merged, MODE_LLORON, keep(MODE_LLORON));
  return withoutStalePending(merged);
}

/**
 * Combate empezado: guarda el pendiente con el equipo leído al empezar.
 * No crea uno si la fecha ya tiene resultado (o hay días posteriores). Si ya hay uno de
 * esa fecha no lo sustituye: solo completa el equipo si le faltaba.
 */
export function setPending(history, date, {
  at = null, content = null, rom = null, team = null, teamSource = null, mode = MODE_DAILY, pack = null,
} = {}) {
  if (!isValidDate(date)) throw new HistoryError('bad-date', t('runner.historyBadDate', { date }));
  const m = normalizeMode(mode);
  const latest = latestDay(history, m);
  if (latest && date <= latest) return { history, changed: false };
  const current = pendingOf(history, m);
  if (current && current.date > date) return { history, changed: false };
  if (current && current.date === date) return completePendingTeam(history, date, team, teamSource, rom, m, pack);
  const next = normalizePending({ date, at, content, rom, team, teamSource, mode: m, pack });
  if (!next) throw new HistoryError('bad-pending', t('runner.historyBadPending', { date }));
  return { history: withPending(history, m, next), changed: true };
}

/**
 * Variante del rival leída de la RAM: completa el pendiente de esa fecha o, si ya hay resultado,
 * el día. Nunca sustituye una ya guardada.
 */
export function completeRival(history, date, rival, rom = null, mode = MODE_DAILY, pack = null) {
  const m = normalizeMode(mode);
  const key = dayKey(date, m);
  const clean = normalizeRival(rival);
  if (!clean) return { history, changed: false };
  // El id solo se entiende con la ROM de la que se leyó: si el destino no la sabía, se apunta.
  const withRom = (target) => ({ ...target, rival: clean, rom: target.rom ?? normalizeRom(rom), ...(target.pack ? {} : packEntry(pack)) });
  const current = pendingOf(history, m);
  if (current && current.date === date && !history.days[key]) {
    if (current.rival) return { history, changed: false };
    return { history: withPending(history, m, withRom(current)), changed: true };
  }
  const day = history.days[key];
  if (!day || day.rival) return { history, changed: false };
  return { history: { ...history, days: { ...history.days, [key]: withRom(day) } }, changed: true };
}

/** Completa el equipo del pendiente de esa fecha si le faltaba (lectura que llega tarde). */
export function completePendingTeam(history, date, team, teamSource, rom = null, mode = MODE_DAILY, pack = null) {
  const m = normalizeMode(mode);
  const current = pendingOf(history, m);
  const clean = normalizeTeam(team);
  if (!current || current.date !== date || current.team || !clean || !TEAM_SOURCES.has(teamSource)
    || otherRom(current, { rom: normalizeRom(rom), pack })) {
    return { history, changed: false };
  }
  const next = { ...current, team: clean, teamSource, rom: normalizeRom(rom) ?? current.rom, ...(current.pack ? {} : packEntry(pack)) };
  return { history: withPending(history, m, next), changed: true };
}

/**
 * Registra el resultado de una fecha. Usa el equipo del pendiente de esa fecha; si no lo
 * tiene, el que se pase en `entry` (lectura al final, respaldo). Borra el pendiente.
 * Devuelve { history, added, changed }: `added` si se creó el día, `changed` si cambió algo.
 */
export function recordDay(history, date, entry) {
  const mode = normalizeMode(entry?.mode);
  const slot = pendingOf(history, mode);
  const pending = slot?.date === date ? slot : null;
  const merged = {
    ...entry,
    mode,
    // «Cuenta el primer intento»: la hora es la de empezar el combate, no la de registrar el
    // resultado (una partida abandonada se registra al volver a abrir, quizá días después).
    at: pending?.at ?? entry?.at ?? null,
    content: pending?.content ?? entry?.content ?? null,
    ...(pending?.team
      ? { team: pending.team, teamSource: pending.teamSource, rom: pending.rom }
      : { rom: entry?.rom ?? pending?.rom ?? null }),
    rival: pending?.rival ?? entry?.rival ?? null,
    // Con pendiente manda el suyo, también si no tiene (se empezó con un pack v1): si el juego se
    // actualizó entre medias, `entry.pack` es el del pack nuevo y no el del equipo guardado.
    pack: (pending ? pending.pack : entry?.pack) ?? null,
  };
  const { history: next, added } = addDay(history, date, merged);
  const cleaned = withoutStalePending(next);
  return { history: cleaned, added, changed: cleaned !== history };
}

/**
 * Cierra como derrota abandonada el pendiente de ese modo (partida que se dejó a medias).
 * Un pendiente de otro modo no se toca: abandonar lloron no cierra el pendiente de daily.
 */
export function abandonPending(history, mode = MODE_DAILY) {
  const m = normalizeMode(mode);
  const pending = pendingOf(history, m);
  if (!pending) return { history, added: false, changed: false };
  const key = dayKey(pending.date, m);
  if (history.days[key]) return { history: withPending(history, m, null), added: false, changed: true };
  return recordDay(history, pending.date, { mode: m, result: 'lost', end: 'abandoned', at: pending.at });
}

/**
 * Primera vez: crea la única entrada que se puede saber a partir de stats (el último día).
 * Solo si el historial está vacío. `at` queda en null porque stats no guarda la hora.
 */
export function migrateFromStats(history, stats, {
  content = null, rom = null, team = null, teamSource = null,
} = {}) {
  if (Object.keys(daysOf(history)).length > 0) return { history, added: false };
  if (!isValidDate(stats?.lastPlayed) || !RESULTS.has(stats?.lastResult)) return { history, added: false };
  return addDay(history, stats.lastPlayed, {
    result: stats.lastResult,
    end: 'migrated',
    at: null,
    content,
    rom,
    team,
    teamSource,
  });
}

/** Primer día del historial (para decir «desde …» en la interfaz) o null. */
export function historySince(history) {
  const dates = Object.keys(daysOf(history)).sort();
  return dates[0] ?? null;
}
