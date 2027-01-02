// Los sellos de campeón de «Mundo de Campeones»: uno por campeón al acabar un Arcade, dorado sin continuar y
// plateado con «continuar». Solo en este navegador (y en la copia del progreso): nada va a ningún servidor.
//
//   localStorage['hortelano:mundo:sellos'] = { v: 1, sellos: { "<número de campeón>": { sello, fecha } } }

export const STAMPS_KEY = 'hortelano:mundo:sellos';
export const STAMPS_VERSION = 1;
export const CHAMPION_COUNT = 21;
export const GOLD = 'oro';
export const SILVER = 'plata';

const RANK = { [SILVER]: 1, [GOLD]: 2 };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const emptyStamps = () => ({ v: STAMPS_VERSION, sellos: {} });

/** Solo lo que vale; con algo de otra forma (o nada), vacío. */
export function normalizeStamps(raw) {
  const out = emptyStamps();
  if (!raw || typeof raw !== 'object' || raw.v !== STAMPS_VERSION || !raw.sellos || typeof raw.sellos !== 'object') return out;
  for (let n = 0; n < CHAMPION_COUNT; n += 1) {
    const stamp = raw.sellos[n];
    if (stamp && Object.hasOwn(RANK, stamp.sello)) {
      out.sellos[n] = { sello: stamp.sello, fecha: DATE_RE.test(stamp.fecha) ? stamp.fecha : null };
    }
  }
  return out;
}

/** El mejor de los dos: un dorado nunca baja a plateado; a igualdad se queda el primero que se ganó. */
function better(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (RANK[a.sello] !== RANK[b.sello]) return RANK[a.sello] > RANK[b.sello] ? a : b;
  return !a.fecha || (b.fecha && b.fecha < a.fecha) ? b : a;
}

export function mergeStamps(local, incoming) {
  const a = normalizeStamps(local);
  const b = normalizeStamps(incoming);
  const out = emptyStamps();
  for (let n = 0; n < CHAMPION_COUNT; n += 1) {
    const stamp = better(a.sellos[n], b.sellos[n]);
    if (stamp) out.sellos[n] = stamp;
  }
  return out;
}

export const addStamp = (stamps, champion, sello, fecha) => mergeStamps(stamps, {
  v: STAMPS_VERSION, sellos: { [champion]: { sello, fecha } },
});

export const stampCount = (stamps) => Object.keys(normalizeStamps(stamps).sellos).length;

/** Campeones abiertos sin haber desbloqueado nada. */
export const BASE_CHAMPIONS = 16;

/**
 * Cuántos campeones tiene abiertos el jugador. La misma regla que el juego: con los 16 primeros en dorado se
 * abre el siguiente, y de ahí en adelante cada dorado abre uno más, en orden. Un plateado no abre nada, y un
 * dorado suelto (de una copia) no salta la cadena.
 */
export function unlockedCount(stamps) {
  const { sellos } = normalizeStamps(stamps);
  const gold = (n) => sellos[n]?.sello === GOLD;
  for (let n = 0; n < BASE_CHAMPIONS; n += 1) if (!gold(n)) return BASE_CHAMPIONS;
  let count = BASE_CHAMPIONS + 1;
  while (count < CHAMPION_COUNT && gold(count - 1)) count += 1;
  return count;
}

// Con el almacenamiento bloqueado, hasta nombrar localStorage lanza: siempre dentro del try.
export function loadStamps(storage = undefined) {
  try {
    return normalizeStamps(JSON.parse((storage ?? globalThis.localStorage).getItem(STAMPS_KEY)));
  } catch {
    return emptyStamps();
  }
}

/** false si no se pudo guardar, o si lo guardado es de una versión más nueva (no se pisa). */
export function saveStamps(stamps, given = undefined) {
  try {
    const storage = given ?? globalThis.localStorage;
    let old = null;
    try { old = JSON.parse(storage.getItem(STAMPS_KEY)); } catch { /* ilegible: se puede sustituir */ }
    if (old && Number.isInteger(old.v) && old.v > STAMPS_VERSION) return false;
    storage.setItem(STAMPS_KEY, JSON.stringify(normalizeStamps(stamps)));
    return true;
  } catch {
    return false;
  }
}
