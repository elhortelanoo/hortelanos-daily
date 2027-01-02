// Las medallas de la Liga de «Mundo de Campeones» y los desbloqueos que el juego ya ha anunciado. Solo en este
// navegador (y en la copia del progreso).
//
//   localStorage['hortelano:mundo:medallas'] = { v: 1, medallas: { "<número>": "AAAA-MM-DD" } }
//   localStorage['hortelano:mundo:vistos']   = { v: 1, vistos: [<número>…] }

export const MEDALS_KEY = 'hortelano:mundo:medallas';
export const SEEN_KEY = 'hortelano:mundo:vistos';
const VERSION = 1;
const MEDAL_CHAMPIONS = 20; // 0 a 19
const FIRST_UNLOCK = 16;
const LAST_UNLOCK = 20;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const emptyMedals = () => ({ v: VERSION, medallas: {} });
export const emptySeen = () => ({ v: VERSION, vistos: [] });

export function normalizeMedals(raw) {
  const out = emptyMedals();
  if (raw?.v !== VERSION || !raw.medallas || typeof raw.medallas !== 'object') return out;
  for (let n = 0; n < MEDAL_CHAMPIONS; n += 1) {
    const date = raw.medallas[n];
    if (date !== undefined) out.medallas[n] = DATE_RE.test(date) ? date : null;
  }
  return out;
}

/** Las de los dos; de cada una, la fecha más antigua. */
export function mergeMedals(local, incoming) {
  const a = normalizeMedals(local).medallas;
  const b = normalizeMedals(incoming).medallas;
  const out = emptyMedals();
  for (const n of Object.keys({ ...a, ...b })) {
    const dates = [a[n], b[n]].filter(Boolean).sort();
    out.medallas[n] = dates[0] ?? null;
  }
  return out;
}

export const addMedal = (medals, champion, date) => mergeMedals(medals, { v: VERSION, medallas: { [champion]: date } });

export function normalizeSeen(raw) {
  const list = raw?.v === VERSION && Array.isArray(raw.vistos) ? raw.vistos : [];
  const vistos = [...new Set(list.filter((n) => Number.isInteger(n) && n >= FIRST_UNLOCK && n <= LAST_UNLOCK))];
  return { v: VERSION, vistos: vistos.sort((a, b) => a - b) };
}

export const mergeSeen = (a, b) => normalizeSeen({
  v: VERSION, vistos: [...normalizeSeen(a).vistos, ...normalizeSeen(b).vistos],
});

/**
 * El juego dice el último que ha anunciado. Los desbloqueos van en cadena y en orden, así que los anteriores
 * también lo están (si salieron varios seguidos, la web puede haber llegado a ver solo el último).
 */
export const announced = (seen, champion) => (champion >= FIRST_UNLOCK && champion <= LAST_UNLOCK
  ? mergeSeen(seen, { v: VERSION, vistos: Array.from({ length: champion - FIRST_UNLOCK + 1 }, (_, i) => FIRST_UNLOCK + i) })
  : normalizeSeen(seen));

// Con el almacenamiento bloqueado, hasta nombrar localStorage lanza: siempre dentro del try.
function load(key, normalize, storage) {
  try {
    return normalize(JSON.parse((storage ?? globalThis.localStorage).getItem(key)));
  } catch {
    return normalize(null);
  }
}

/** false si no se pudo guardar, o si lo guardado es de una versión más nueva (no se pisa). */
function save(key, value, given) {
  try {
    const storage = given ?? globalThis.localStorage;
    let old = null;
    try { old = JSON.parse(storage.getItem(key)); } catch { /* ilegible: se puede sustituir */ }
    if (old && Number.isInteger(old.v) && old.v > VERSION) return false;
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export const loadMedals = (storage = undefined) => load(MEDALS_KEY, normalizeMedals, storage);
export const saveMedals = (medals, storage = undefined) => save(MEDALS_KEY, normalizeMedals(medals), storage);
export const loadSeen = (storage = undefined) => load(SEEN_KEY, normalizeSeen, storage);
export const saveSeen = (seen, storage = undefined) => save(SEEN_KEY, normalizeSeen(seen), storage);

/** Un bit por campeón. */
export const mask = (numbers) => numbers.reduce((bits, n) => (bits | (1 << Number(n))) >>> 0, 0);
