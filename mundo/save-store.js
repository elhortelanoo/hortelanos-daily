// La partida guardada: una como mucho, en IndexedDB `hortelano-mundo`. Si el almacén está lleno o bloqueado,
// se juega igual y no se guarda. Con dos pestañas solo guarda la que tiene el candado.

import { mergeRuns } from './marks.js';

export const DB_NAME = 'hortelano-mundo';
const STORE = 'partida';
const KEY = 'actual';
const MARKS = 'marcas';
export const LOCK_NAME = 'hortelano:mundo:partida';

const asPromise = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

export function createSaveStore(idb = undefined) {
  let opening = null;
  function open() {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        // Bloqueado, hasta nombrar indexedDB lanza: aquí dentro se convierte en un rechazo.
        const request = (idb ?? globalThis.indexedDB).open(DB_NAME, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(STORE);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('blocked')); // i18n-ok: error interno
      }).catch((err) => { opening = null; throw err; });
    }
    return opening;
  }

  async function run(mode, action, options = undefined) {
    const db = await open();
    const tx = options ? db.transaction(STORE, mode, options) : db.transaction(STORE, mode);
    const done = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    const [value] = await Promise.all([asPromise(action(tx.objectStore(STORE))), done]);
    return value;
  }

  return {
    /** La partida guardada, o null (también si no se puede leer). */
    async get() {
      try { return (await run('readonly', (s) => s.get(KEY))) ?? null; } catch { return null; }
    },
    /** false si no se ha podido guardar. */
    async put(record) {
      // Estricta: «escrita» quiere decir en disco, que de esto depende dar por detrás un combate.
      try { await run('readwrite', (s) => s.put(record, KEY), { durability: 'strict' }); return true; } catch (err) { console.warn('partida: no se pudo guardar', err); return false; }
    },
    /** Las marcas de las partidas (mundo/marks.js), o {} si no se pueden leer. */
    async getMarks() {
      try { return (await run('readonly', (s) => s.get(MARKS))) ?? {}; } catch { return {}; }
    },
    /** Junta estas marcas con las guardadas, en la misma transacción. false si no se ha podido. */
    async mergeMarks(runs) {
      try {
        await run('readwrite', (s) => {
          const request = s.get(MARKS);
          request.addEventListener('success', () => s.put(mergeRuns(request.result, runs), MARKS));
          return request;
        }, { durability: 'strict' });
        return true;
      } catch (err) {
        console.warn('partida: no se pudo apuntar la marca', err);
        return false;
      }
    },
    async remove() {
      try { await run('readwrite', (s) => s.delete(KEY)); return true; } catch { return false; }
    },
  };
}

/** El candado de la partida. Como en runner/resume-fight.js: sin candados no se guarda. */
export function createSaveLock(locks = globalThis.navigator?.locks ?? null) {
  let release = null;
  let asked = null; // la petición en curso: se cumple cuando el navegador ya ha soltado el candado
  let letting = null; // soltándose: hasta que acabe, el candado aún parece cogido (por esta misma pestaña)
  return {
    get held() { return Boolean(release); },
    async claim() {
      if (release) return true;
      if (!locks) return false;
      await letting;
      try {
        return await new Promise((resolve) => {
          asked = locks.request(LOCK_NAME, { ifAvailable: true }, (lock) => {
            if (!lock) { resolve(false); return undefined; }
            return new Promise((done) => { release = done; resolve(true); });
          }).catch(() => resolve(false));
        });
      } catch { return false; }
    },
    /** ¿Lo tiene otra pestaña? */
    async busy() {
      if (release || !locks?.query) return false;
      await letting;
      try {
        return (await locks.query()).held.some((l) => l.name === LOCK_NAME);
      } catch { return false; }
    },
    release() {
      if (release) { release(); letting = asked; }
      release = null;
    },
  };
}

/** Vale para seguir: misma versión del registro, misma ROM y mismo idioma. */
export function savedProblem(record, { romSha, lang }) {
  if (!record) return 'none';
  if (record.v !== 1 || !(record.state instanceof Uint8Array) || !Number.isInteger(record.game)) return 'format';
  if (record.lang !== lang) return 'lang';
  if (record.romSha !== romSha) return 'rom';
  return null;
}
