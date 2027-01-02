// Lectura y escritura del progreso de todos los juegos para exportar, importar y deshacer
// (la lógica está en runner/progress-transfer.js). Lee y escribe las mismas claves y el
// mismo espejo en disco que el runner (runner/daily.js y runner/history-store.js).
//
// - Cada juego se lee de localStorage y del disco y se une igual que al arrancar el runner:
//   stats con pickRicherStats y el historial con mergeHistory (pending: "newest").
// - Si el disco no se pudo leer, no se importa: escribir sin haberlo leído podría pisar
//   días que solo están allí (misma regla que history-store.js).
// - Antes de aplicar se guarda una copia de seguridad (local y disco) con lo que había y
//   con lo que se escribió. Deshacer solo se permite si nada ha cambiado desde entonces:
//   si se ha jugado después, deshacer borraría esas partidas.

import { HistoryError, emptyHistory, historyKeyFor, mergeHistory, normalizeHistory } from '../runner/history.js';
import { pickRicherStats } from '../runner/daily.js';
import { normalizeStats } from '../runner/progress-transfer.js';
import { loadStamps, saveStamps } from '../shared/mundo-sellos.js';
import { loadMedals, loadSeen, saveMedals, saveSeen } from '../shared/mundo-medallas.js';

export const BACKUP_KEY = 'hortelano:progress:backup';
const BACKUP_FORMAT = 'hortelanos-daily-progress-backup';

/** Juegos del catálogo con sus claves: [{ id, name, statsKey, historyKey }]. */
export function gamesFromCatalog(entries) {
  const out = [];
  for (const entry of entries) {
    const manifest = entry.manifest;
    const statsKey = manifest?.client?.statsKey;
    if (!manifest?.id || typeof statsKey !== 'string') continue;
    try {
      out.push({ id: manifest.id, name: manifest.name || entry.name || manifest.id, statsKey, historyKey: historyKeyFor(manifest) });
    } catch {
      /* clave no válida: ese juego no se exporta ni se importa */
    }
  }
  return out;
}

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * @param {{ storage?: Storage, disk?: { load: (key: string) => Promise<any>, save: (key: string, value: any) => Promise<void> } | null }} deps
 */
export function createProgressStore({ storage = globalThis.localStorage, disk = null } = {}) {
  function readLocal(key) {
    try {
      const text = storage.getItem(key);
      return text === null ? null : JSON.parse(text);
    } catch {
      return null;
    }
  }

  function writeLocal(key, value) {
    storage.setItem(key, JSON.stringify(value)); // si falla (lleno), que lo vea quien llama
  }

  async function readDisk(key) {
    if (!disk) return { value: null, error: null };
    try {
      return { value: await disk.load(key), error: null };
    } catch (err) {
      return { value: null, error: err };
    }
  }

  function historyOf(raw, id) {
    try {
      return { history: raw == null ? null : normalizeHistory(raw, id), blocked: null };
    } catch (err) {
      if (!(err instanceof HistoryError)) throw err;
      return { history: null, blocked: err };
    }
  }

  /** Lo que hay en este PC para un juego: { stats, history, blocked, diskError }. */
  async function readGame(game) {
    const [statsDisk, historyDisk] = await Promise.all([readDisk(game.statsKey), readDisk(game.historyKey)]);
    const statsLocal = readLocal(game.statsKey);
    let stats = null;
    if (statsLocal != null || statsDisk.value != null) {
      stats = normalizeStats(pickRicherStats(statsLocal, statsDisk.value));
    }
    const local = historyOf(readLocal(game.historyKey), game.id);
    const fromDisk = historyOf(historyDisk.value, game.id);
    const blocked = local.blocked ?? fromDisk.blocked;
    let history = null;
    if (!blocked && (local.history || fromDisk.history)) {
      history = mergeHistory(local.history ?? emptyHistory(game.id), fromDisk.history ?? emptyHistory(game.id), { pending: 'newest' });
    }
    return { stats, history, blocked, diskError: statsDisk.error ?? historyDisk.error ?? null };
  }

  async function readAll(games) {
    const out = {};
    for (const game of games) out[game.id] = await readGame(game);
    return out;
  }

  /** Escribe stats e historial de un juego en localStorage y en disco. Devuelve el error del disco o null. */
  async function writeGame(game, { stats, history }) {
    const finalStats = normalizeStats(stats ?? {});
    const finalHistory = history ?? emptyHistory(game.id);
    writeLocal(game.statsKey, finalStats);
    writeLocal(game.historyKey, finalHistory);
    if (!disk) return null;
    try {
      await disk.save(game.statsKey, finalStats);
      await disk.save(game.historyKey, finalHistory);
      return null;
    } catch (err) {
      return err;
    }
  }

  /**
   * Vuelve a dejar un juego como `before`, escribiendo solo lo que llegó a cambiar (una
   * escritura que falló no cambió nada, y con localStorage lleno no hace falta repetirla).
   * Devuelve true si todo quedó como antes, también en disco.
   */
  async function restoreGame(game, { stats, history }) {
    const wanted = [
      [game.statsKey, normalizeStats(stats ?? {})],
      [game.historyKey, history ?? emptyHistory(game.id)],
    ];
    let ok = true;
    for (const [key, value] of wanted) {
      if (!same(readLocal(key), value)) writeLocal(key, value);
      if (disk) {
        try { await disk.save(key, value); } catch { ok = false; }
      }
    }
    return ok;
  }

  function loadBackupLocal() {
    const raw = readLocal(BACKUP_KEY);
    return raw?.format === BACKUP_FORMAT ? raw : null;
  }

  /** Copia de seguridad de la última importación, o null. */
  async function loadBackup() {
    const local = loadBackupLocal();
    if (local) return local;
    const { value } = await readDisk(BACKUP_KEY);
    return value?.format === BACKUP_FORMAT ? value : null;
  }

  async function saveBackup(backup) {
    writeLocal(BACKUP_KEY, backup);
    if (disk) await disk.save(BACKUP_KEY, backup);
  }

  async function clearBackup() {
    try { storage.removeItem(BACKUP_KEY); } catch { /* */ }
    // El disco no tiene «borrar»: se deja una marca vacía que loadBackup ignora.
    if (disk) {
      try { await disk.save(BACKUP_KEY, { format: 'none' }); } catch { /* */ }
    }
  }

  /** Sellos, medallas y anunciados como estaban. Una copia de antes de las medallas solo trae los sellos. */
  function restoreMundo(mundo) {
    saveStamps(mundo.before, storage);
    if (mundo.medals) saveMedals(mundo.medals.before, storage);
    if (mundo.seen) saveSeen(mundo.seen.before, storage);
  }

  /**
   * Aplica un plan de planImport. Antes guarda la copia de seguridad; si no se puede guardar,
   * no se aplica nada. Devuelve { applied: [ids], diskErrors: [{ id, error }] }.
   */
  async function applyImport(plan, games, { now = new Date() } = {}) {
    const byId = new Map(games.map((g) => [g.id, g]));
    const changes = plan.games.filter((g) => g.ok && g.changed && byId.has(g.id));
    const backup = {
      format: BACKUP_FORMAT,
      v: 1,
      createdAt: now.toISOString(),
      games: Object.fromEntries(changes.map((g) => [g.id, {
        before: { stats: g.stats.before, history: g.history.before },
        written: { stats: normalizeStats(g.stats.after ?? {}), history: g.history.after },
      }])),
      ...(plan.mundo?.changed ? {
        mundo: {
          before: loadStamps(storage),
          written: plan.mundo.after,
          medals: { before: loadMedals(storage), written: plan.mundo.medals.after },
          seen: { before: loadSeen(storage), written: plan.mundo.seen.after },
        },
      } : {}),
    };
    try {
      await saveBackup(backup);
    } catch (err) {
      await clearBackup(); // sin copia completa no se importa: que no quede una a medias
      throw err;
    }
    const applied = [];
    const diskErrors = [];
    const touched = [];
    try {
      for (const g of changes) {
        touched.push(g);
        const error = await writeGame(byId.get(g.id), { stats: g.stats.after, history: g.history.after });
        applied.push(g.id);
        if (error) diskErrors.push({ id: g.id, error });
      }
      // Los sellos (y medallas), al final y solo en localStorage: si fallan, se deshace lo de arriba.
      if (plan.mundo?.changed && !(saveStamps(plan.mundo.after, storage)
        && saveMedals(plan.mundo.medals.after, storage) && saveSeen(plan.mundo.seen.after, storage))) {
        throw new Error('No se han podido guardar los sellos.'); // i18n-ok: interno
      }
    } catch (err) {
      // Falló una escritura a mitad (p. ej. localStorage lleno): se deja todo como estaba,
      // también el juego que falló a medias (stats escritas, historial no). Si volver atrás
      // también falla, la copia se queda para poder deshacer a mano (checkUndo acepta los
      // juegos que ya están como antes).
      let restored = true;
      if (backup.mundo) restoreMundo(backup.mundo);
      for (const g of touched) {
        try {
          if (!(await restoreGame(byId.get(g.id), { stats: g.stats.before, history: g.history.before }))) restored = false;
        } catch { restored = false; }
      }
      if (restored) await clearBackup();
      throw err;
    }
    return { applied, diskErrors };
  }

  /**
   * ¿Se puede deshacer la última importación? Solo si lo que hay ahora es lo que escribió.
   * Devuelve { ok, backup, changed: [ids que han cambiado desde entonces] }.
   */
  async function checkUndo(games) {
    const backup = await loadBackup();
    if (!backup) return { ok: false, backup: null, changed: [] };
    const byId = new Map(games.map((g) => [g.id, g]));
    const changed = [];
    for (const [id, entry] of Object.entries(backup.games)) {
      const game = byId.get(id);
      if (!game) { changed.push(id); continue; }
      const now = await readGame(game);
      const statsNow = normalizeStats(now.stats ?? {});
      const historyNow = now.history ?? emptyHistory(id);
      // Cada parte (stats, historial) tiene que estar como se escribió o ya como antes (un
      // deshacer o una importación a medias): deshacer le vuelve a escribir lo de antes.
      const statsOk = same(statsNow, entry.written.stats) || same(statsNow, normalizeStats(entry.before.stats ?? {}));
      const historyOk = same(historyNow, entry.written.history) || same(historyNow, entry.before.history ?? emptyHistory(id));
      if (!statsOk || !historyOk) changed.push(id);
    }
    if (backup.mundo) {
      const now = loadStamps(storage);
      const untouched = (current, part) => !part || same(current, part.written) || same(current, part.before);
      // Los anunciados no cuentan: los apunta el juego solo, y volver atrás solo repite un aviso.
      if (!untouched(now, backup.mundo) || !untouched(loadMedals(storage), backup.mundo.medals)) changed.push('mundo');
    }
    return { ok: changed.length === 0, backup, changed };
  }

  /** Vuelve a lo que había antes de importar (si checkUndo lo permite) y borra la copia. */
  async function undoImport(games) {
    const check = await checkUndo(games);
    if (!check.ok) return { ok: false, changed: check.changed, diskErrors: [] };
    const byId = new Map(games.map((g) => [g.id, g]));
    const diskErrors = [];
    for (const [id, entry] of Object.entries(check.backup.games)) {
      const error = await writeGame(byId.get(id), entry.before);
      if (error) diskErrors.push({ id, error });
    }
    if (check.backup.mundo) restoreMundo(check.backup.mundo);
    // Si el disco no se pudo escribir, lo importado sigue allí y volvería al unir las copias
    // en el siguiente arranque: la copia se queda para poder repetir el deshacer.
    if (diskErrors.length) return { ok: false, incomplete: true, changed: [], diskErrors };
    await clearBackup();
    return { ok: true, changed: [], diskErrors };
  }

  return { readGame, readAll, writeGame, loadBackup, applyImport, checkUndo, undoImport, clearBackup };
}
