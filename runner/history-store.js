// Persistencia del historial por día: localStorage + espejo en disco (escritorio),
// igual que runner/daily.js con stats. La lógica está en ./history.js.
//
// Diferencias con stats, a propósito:
// - Al arrancar se unen las dos copias (mergeHistory) en vez de quedarse con una.
// - Si leer el disco falla, esa sesión no escribe en disco: así no se pisan días
//   que solo estén allí. Se reintenta en el siguiente arranque.
// - Si una copia es de una versión más nueva o de otro juego, no se escribe nada
//   (ni local ni disco) para no destruir datos que este launcher no entiende.
// - Si guardar en localStorage falla (lleno), su copia deja de ser fiable: se sigue
//   con la copia en memoria hasta que vuelva a poder guardarse. Si no, cada cambio
//   partiría de la copia vieja y escribiría en disco un historial con días de menos.

import {
  HistoryError,
  emptyHistory,
  normalizeHistory,
  mergeHistory,
  setPending,
  completePendingTeam,
  recordDay,
  completeTeam,
  migrateFromStats,
  completeFinal,
  completeFight,
  completeRival,
  abandonPending,
} from './history.js';

let activeKey = null;
let activeGame = null;
/** @type {{ load: () => Promise<object|null>, save: (h: object) => Promise<void> } | null} */
let diskMirror = null;
let diskWritable = false;
let diskQueue = Promise.resolve();
let memoryCopy = null;
let localStale = false;
let blocked = null;

export function configureHistory({ key, game, diskMirror: mirror = null }) {
  activeKey = key;
  activeGame = game;
  diskMirror = mirror;
  diskWritable = Boolean(mirror);
  diskQueue = Promise.resolve();
  memoryCopy = null;
  localStale = false;
  blocked = null;
}

/** Motivo por el que el historial no se está guardando (HistoryError), o null. */
export function historyBlocked() {
  return blocked;
}

function requireConfigured() {
  if (!activeKey || !activeGame) throw new Error('configureHistory() no se ha llamado.');
}

function readLocalRaw() {
  if (localStale) return memoryCopy;
  try {
    const text = localStorage.getItem(activeKey);
    return text === null ? memoryCopy : JSON.parse(text);
  } catch {
    return memoryCopy;
  }
}

// Normaliza; si los datos son de otra versión u otro juego, bloquea la escritura.
function safeNormalize(raw, where) {
  try {
    return normalizeHistory(raw, activeGame);
  } catch (err) {
    if (!(err instanceof HistoryError)) throw err;
    blocked ??= err;
    console.warn(`Historial (${where}) no se toca: ${err.message}`); // i18n-ok: consola
    return null;
  }
}

export function loadHistory() {
  requireConfigured();
  return safeNormalize(readLocalRaw(), 'local') ?? emptyHistory(activeGame);
}

function saveLocal(history) {
  memoryCopy = history;
  try {
    localStorage.setItem(activeKey, JSON.stringify(history));
    localStale = false;
  } catch (err) {
    if (!localStale) {
      console.error(
        `Historial: no se pudo guardar en localStorage (${activeKey}); ¿está lleno? ` // i18n-ok: consola
        + 'Esta sesión sigue con la copia en memoria y la de disco.', // i18n-ok: consola
        err,
      );
    }
    localStale = true;
  }
}

/** Archivo de disco correspondiente a la clave (misma regla que src-tauri/src/stats.rs). */
function diskFileName() {
  return `${activeKey.replaceAll(':', '__')}.json`;
}

function saveDisk(history) {
  if (!diskMirror || !diskWritable) return diskQueue;
  // En cola: dos guardados seguidos no pueden llegar al disco en otro orden.
  diskQueue = diskQueue
    .then(() => diskMirror.save(history))
    .catch((err) => { console.warn('No se pudo espejar el historial a disco', err); });
  return diskQueue;
}

function save(history) {
  if (blocked) return false;
  saveLocal(history);
  saveDisk(history);
  return true;
}

/** Espera a que terminen las escrituras en disco pendientes (tests y cierre). */
export function flushHistory() {
  return diskQueue;
}

/**
 * Une localStorage con la copia de disco y escribe el resultado en las dos.
 * Llamar una vez al arrancar, tras configureHistory().
 */
export async function hydrateHistoryFromDisk() {
  requireConfigured();
  const local = safeNormalize(readLocalRaw(), 'local');
  if (!diskMirror) return local ?? emptyHistory(activeGame);

  let diskRaw = null;
  try {
    diskRaw = await diskMirror.load();
  } catch (err) {
    diskWritable = false;
    if (/corrupt/i.test(String(err?.message ?? err))) {
      // Pendiente (docs/PLAN-HISTORIAL.md): hoy stats.rs no aparta el archivo dañado, así
      // que la copia de disco no se actualizará mientras siga así.
      console.error(
        `Historial: el archivo app_data/stats/${diskFileName()} está dañado. ` // i18n-ok: consola
        + 'La copia en disco del historial NO se actualizará hasta que se arregle o se aparte ese archivo; ' // i18n-ok: consola
        + 'el historial sigue guardándose en localStorage.', // i18n-ok: consola
        err,
      );
    } else {
      console.warn('No se pudo leer el historial de disco; esta sesión no escribirá en disco (se reintenta al volver a abrir)', err);
    }
  }
  const disk = diskWritable ? safeNormalize(diskRaw, 'disco') : null;

  if (blocked) return local ?? disk ?? emptyHistory(activeGame);

  const merged = mergeHistory(local ?? emptyHistory(activeGame), disk ?? emptyHistory(activeGame), { pending: 'newest' });
  saveLocal(merged);
  await saveDisk(merged);
  return merged;
}

function update(apply) {
  requireConfigured();
  const current = loadHistory();
  const result = apply(current);
  if (result.history !== current) save(result.history);
  return result;
}

/** Combate empezado: pendiente con el equipo leído al empezar (o sin él, si aún no llegó). */
export function startBattle(date, data) { // data.mode: daily por defecto
  return update((h) => setPending(h, date, data));
}

/** Resultado registrado: crea el día con el equipo del pendiente o el de `entry`. */
export function recordBattleResult(date, entry) { // entry.mode: daily por defecto
  return update((h) => recordDay(h, date, entry));
}

/**
 * Lectura del equipo que llega tarde: completa el pendiente o el día de esa fecha.
 * `rom`: SHA-256 de la ROM de la que se leyó (el de archive/symbols.json). `pack`: la referencia
 * del pack v2 (runner/pack-v2.js, packRef); null con un pack v1, y entonces no se guarda nada.
 */
export function attachTeam(date, team, teamSource, rom = null, mode = undefined, pack = null) {
  return update((h) => {
    const pending = completePendingTeam(h, date, team, teamSource, rom, mode, pack);
    if (pending.changed) return pending;
    return completeTeam(h, date, team, teamSource, rom, mode, pack);
  });
}

/** Variante del rival del combate de esa fecha (pendiente o día). */
export function attachRival(date, rival, rom = null, mode = undefined, pack = null) {
  return update((h) => completeRival(h, date, rival, rom, mode, pack));
}

/** Final del combate ganado (turnos y PS), leído al registrar el resultado. */
export function attachFinal(date, final, mode = undefined) {
  return update((h) => completeFinal(h, date, final, mode));
}

/** Resumen (turnos, vivos, rivales tumbados) del combate terminado de esa fecha. */
export function attachFight(date, fight, mode = undefined) {
  return update((h) => completeFight(h, date, fight, mode));
}

/** Partida abandonada: cierra solo el pendiente de ese modo (daily por defecto). */
export function settleAbandonedHistory(mode = undefined) {
  return update((h) => abandonPending(h, mode));
}

/** Primera vez: el último día de stats, si el historial está vacío. */
export function migrateHistoryFromStats(stats, opts) {
  return update((h) => migrateFromStats(h, stats, opts));
}
