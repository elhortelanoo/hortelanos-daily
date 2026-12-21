// Caché de las tablas de nombres (archive/names-es.json) de los packs v2.
//
// Un día del historial guarda `pack.namesHash`: el SHA-256 de los bytes del names-es.json del pack
// con el que se jugó. Si el pack se actualiza, la tabla nueva puede cambiar un nombre; para que
// los días viejos sigan mostrándose con los suyos, cada tabla instalada se guarda por su hash.
//
// - En memoria, y en localStorage (`hortelano:names:<hash>`) para la siguiente sesión. Se guardan
//   como mucho MAX_STORED tablas; al pasar de ahí se borran las más antiguas.
// - Si un día referencia un hash que no está (otro PC, historial importado), `prefetchNames` lo
//   busca en `names/<hash>.json` junto al pack (en la web, publish-pack deja ahí las versiones
//   anteriores) y solo lo acepta si los bytes dan ese hash.
// - Escritorio: la copia en `app_data/names/<hash>.json` es del bloque 6.3 (necesita un comando de
//   Rust). Hasta entonces la caché del escritorio es la de localStorage.
//
// `knownNames` es síncrona (la usa namesTableFor, que pinta equipos al momento); `prefetchNames`
// es la que espera a la red, y se llama antes de pintar el historial.

const KEY_PREFIX = 'hortelano:names:';
const INDEX_KEY = `${KEY_PREFIX}index`;
const MAX_STORED = 12;
const SHA256_RE = /^[a-f0-9]{64}$/;

const memory = new Map();

function storage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

/** ¿Es una tabla de nombres válida? { species, moves, items } como objetos id → nombre. */
export function isNamesTable(table) {
  const plain = (o) => Boolean(o) && typeof o === 'object' && !Array.isArray(o);
  if (!plain(table) || !plain(table.species) || !plain(table.moves) || !plain(table.items)) return false;
  if (table.fallback !== undefined && !plain(table.fallback)) return false;
  return true;
}

/** SHA-256 en hexadecimal de unos bytes. */
export async function sha256Hex(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function readIndex(store) {
  try {
    const list = JSON.parse(store.getItem(INDEX_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((h) => SHA256_RE.test(h)) : [];
  } catch { return []; }
}

/** Apunta una tabla (memoria y localStorage). No hace nada si el hash o la tabla no valen. */
export function rememberNames(hash, table) {
  if (!SHA256_RE.test(hash ?? '') || !isNamesTable(table)) return false;
  memory.set(hash, table);
  const store = storage();
  if (!store) return true;
  try {
    const index = readIndex(store).filter((h) => h !== hash);
    store.setItem(`${KEY_PREFIX}${hash}`, JSON.stringify(table));
    index.push(hash);
    while (index.length > MAX_STORED) store.removeItem(`${KEY_PREFIX}${index.shift()}`);
    store.setItem(INDEX_KEY, JSON.stringify(index));
  } catch { /* lleno o sin permiso: queda en memoria esta sesión */ }
  return true;
}

/** Tabla con ese hash (memoria, luego localStorage), o null. Síncrona. */
export function knownNames(hash) {
  if (!SHA256_RE.test(hash ?? '')) return null;
  if (memory.has(hash)) return memory.get(hash);
  const store = storage();
  if (!store) return null;
  try {
    const text = store.getItem(`${KEY_PREFIX}${hash}`);
    if (text === null) return null;
    const table = JSON.parse(text);
    if (!isNamesTable(table)) return null;
    memory.set(hash, table);
    return table;
  } catch { return null; }
}

/**
 * Trae las tablas que faltan (por hash) de `<baseUrl>names/<hash>.json`. Solo guarda una si el
 * SHA-256 de sus bytes es el hash pedido. Nunca lanza. Devuelve los hashes que quedaron cargados.
 */
export async function prefetchNames(hashes, { baseUrl, fetchFn = globalThis.fetch } = {}) {
  const loaded = [];
  for (const hash of new Set(hashes ?? [])) {
    if (!SHA256_RE.test(hash ?? '')) continue;
    if (knownNames(hash)) { loaded.push(hash); continue; }
    if (!baseUrl || !fetchFn) continue;
    try {
      const res = await fetchFn(new URL(`names/${hash}.json`, baseUrl));
      if (!res.ok) continue;
      const bytes = new Uint8Array(await res.arrayBuffer());
      if ((await sha256Hex(bytes)) !== hash) continue;
      if (rememberNames(hash, JSON.parse(new TextDecoder().decode(bytes)))) loaded.push(hash);
    } catch { /* sin red o archivo dañado: ese día se verá con las tablas legadas o con «#id» */ }
  }
  return loaded;
}

/** Vacía la caché en memoria (tests). */
export function forgetNames() {
  memory.clear();
}
