// El combate a medias guardado en este navegador (docs/COMBATE-A-MEDIAS.md). Uno por juego, día y modo:
// - IndexedDB: el save state comprimido con sus datos y una copia del diario;
// - localStorage: el diario, que así se escribe de golpe al cerrarse la página.
// Nada de aquí lanza: con el almacén roto, bloqueado o lleno no hay combate a medias y todo sigue como antes.

import { isJournal, pickJournal } from '../runner/fight-journal.js';

export const JOURNAL_PREFIX = 'hortelano:partida-diario:';
const DB_NAME = 'hortelano-partida';
const FIGHTS = 'fights';
const JOURNALS = 'journals';
const TIMEOUT_MS = 4000;

export const fightKey = (gameId, date, mode) => `${gameId}|${date}|${mode}`;
export const lockName = (key) => `hortelano:partida:${key}`;

/** Solo se guarda la última: de un mismo intento, solo un fotograma posterior sustituye al que hay. */
export const isNewer = (old, record) => !old || old.attemptId !== record.attemptId || record.frame > old.frame;

/** `name` y `durability` (del estado) solo los cambia Mundo de Campeones; los dailies, como siempre. */
export function idbBackend(idb = globalThis.indexedDB, { name = DB_NAME, durability = null } = {}) {
  if (!idb) return null;
  let opening = null;
  let db = null;

  function open() {
    if (db) return Promise.resolve(db);
    opening ??= new Promise((resolve, reject) => {
      // `noOpen`: ni se ha podido abrir (bloqueada por el navegador), así que aquí nunca se guardó nada nuevo.
      const refused = (err) => reject(Object.assign(err ?? new Error('IndexedDB'), { noOpen: true }));
      let request;
      try { request = idb.open(name, 1); } catch (err) { refused(err); return; }
      request.onupgradeneeded = () => {
        request.result.createObjectStore(FIGHTS);
        request.result.createObjectStore(JOURNALS);
      };
      request.onsuccess = () => {
        db = request.result;
        db.onversionchange = () => { db.close(); db = null; };
        db.onclose = () => { db = null; };
        resolve(db);
      };
      request.onerror = () => refused(request.error);
      request.onblocked = () => reject(new Error('IndexedDB bloqueada')); // i18n-ok: error interno
    }).finally(() => { opening = null; });
    return opening;
  }

  /** Una transacción; con la base ya abierta se crea en el acto (antes de que la página se vaya). */
  function run(mode, work, options = null) {
    const start = (base) => new Promise((resolve, reject) => {
      const tx = options ? base.transaction([FIGHTS, JOURNALS], mode, options) : base.transaction([FIGHTS, JOURNALS], mode);
      const result = {};
      tx.oncomplete = () => resolve(result.value);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('transacción anulada')); // i18n-ok: error interno
      work(tx.objectStore(FIGHTS), tx.objectStore(JOURNALS), result);
    });
    try {
      return db ? start(db) : open().then(start);
    } catch (err) {
      return Promise.reject(err);
    }
  }

  return {
    read: (key) => run('readonly', (fights, journals, out) => {
      out.value = {};
      fights.get(key).onsuccess = (e) => { out.value.record = e.target.result ?? null; };
      journals.get(key).onsuccess = (e) => { out.value.journal = e.target.result ?? null; };
    }),
    keys: () => run('readonly', (fights, journals, out) => {
      fights.getAllKeys().onsuccess = (e) => { out.value = e.target.result; };
    }),
    write: (key, record, journal) => run('readwrite', (fights, journals, out) => {
      fights.get(key).onsuccess = (e) => {
        out.value = isNewer(e.target.result, record);
        if (!out.value) return;
        fights.put(record, key);
        journals.put(journal, key);
      };
    }, durability && { durability }),
    writeJournal: (key, journal) => run('readwrite', (fights, journals) => { journals.put(journal, key); }),
    remove: (key) => run('readwrite', (fights, journals) => { fights.delete(key); journals.delete(key); }),
  };
}

function defaultStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

export function createSavedFights({
  backend = idbBackend(), storage = defaultStorage(), timeoutMs = TIMEOUT_MS, journalPrefix = JOURNAL_PREFIX,
} = {}) {
  const writing = new Set(); // claves con una copia del diario en camino
  const next = new Map(); // el diario más nuevo que espera su turno
  const removed = new Set();

  async function safe(work, fallback) {
    if (!backend) return fallback;
    let timer;
    try {
      return await Promise.race([
        work(),
        new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), timeoutMs); }),
      ]);
    } catch (err) {
      console.warn('partida: el almacén falló', err);
      return fallback;
    } finally {
      clearTimeout(timer);
    }
  }

  function localJournal(key) {
    try {
      const value = JSON.parse(storage.getItem(journalPrefix + key));
      return isJournal(value) ? value : null;
    } catch { return null; }
  }

  async function copyJournal(key) {
    if (writing.has(key)) return;
    writing.add(key);
    while (next.has(key) && !removed.has(key)) {
      const journal = next.get(key);
      next.delete(key);
      await safe(() => backend.writeJournal(key, journal));
    }
    writing.delete(key);
  }

  /** ¿Queda el diario en localStorage? Señal de que hubo una partida aunque el almacén no conteste. */
  function hasJournal(key) {
    try { return storage.getItem(journalPrefix + key) !== null; } catch { return false; }
  }

  return {
    available: Boolean(backend),
    hasJournal,

    /**
     * { record, journal }, null si no hay partida, o undefined si no se ha podido mirar (lenta o con error).
     * `journal` null: no queda ninguna copia que sirva (partida dañada).
     */
    async load(key) {
      if (!backend) return null;
      let failure = null;
      const found = await safe(() => backend.read(key).catch((err) => { failure = err; throw err; }), undefined);
      // Bloqueada del todo y sin rastro: no hay partida, y todo se cierra como siempre.
      if (found === undefined) return failure?.noOpen && !hasJournal(key) ? null : undefined;
      if (!found?.record) return null;
      return { record: found.record, journal: pickJournal([localJournal(key), found.journal], found.record) };
    },

    /** Claves con un estado guardado; undefined si no se ha podido mirar. */
    keys: () => (backend ? safe(() => backend.keys(), undefined) : Promise.resolve([])),

    /** Estado nuevo con el diario de ese momento, en una sola transacción. true si quedó escrito. */
    async save(key, record, journal) {
      removed.delete(key);
      return (await safe(() => backend.write(key, record, journal), false)) === true;
    },

    /** El diario: de golpe en localStorage y después en IndexedDB. */
    journal(key, journal) {
      if (removed.has(key)) return;
      const copy = {
        id: journal.id, entries: journal.entries.map((e) => [e[0], e[1]]), seen: journal.seen, rev: journal.rev ?? 0,
      };
      try { storage.setItem(journalPrefix + key, JSON.stringify(copy)); } catch { /* queda la copia de IndexedDB */ }
      if (!backend) return;
      next.set(key, copy);
      void copyJournal(key);
    },

    async remove(key) {
      removed.add(key);
      next.delete(key);
      try { storage.removeItem(journalPrefix + key); } catch { /* sin almacenamiento */ }
      await safe(() => backend.remove(key));
    },
  };
}
