// «Mundo de Campeones» en la web: no es un daily, así que no está en catalog/catalog.json sino en
// catalog/extras.json, que solo leen el menú y mundo/. Con «enabled: false» o sin el pack no se enseña nada.
// Para probarlo sin publicarlo: ?mundo=1 (se recuerda en la pestaña; ?mundo=0 lo quita).

export const EXTRA_ID = 'mundodecampeones';
export const PREVIEW_KEY = 'hortelano:mundo:preview';

const ROOT = new URL('../', import.meta.url);

/** ¿Se ha pedido verlo en esta pestaña? */
export function previewOn(search = globalThis.location?.search ?? '', given = undefined) {
  const asked = new URLSearchParams(search).get('mundo');
  try {
    // Con el almacenamiento bloqueado, hasta nombrarlo lanza: dentro del try.
    const storage = given ?? globalThis.sessionStorage;
    if (asked === '1') storage.setItem(PREVIEW_KEY, '1');
    else if (asked === '0') storage.removeItem(PREVIEW_KEY);
    return storage.getItem(PREVIEW_KEY) === '1';
  } catch {
    return asked === '1';
  }
}

/** La entrada de catalog/extras.json, o null si no está o no se puede leer. */
export async function loadExtra(fetchFn = globalThis.fetch) {
  try {
    const res = await fetchFn(new URL('catalog/extras.json', ROOT));
    if (!res.ok) return null;
    const entry = (await res.json())?.extras?.find((e) => e?.id === EXTRA_ID);
    return entry && typeof entry.packPath === 'string' ? entry : null;
  } catch {
    return null;
  }
}

export const packBase = (entry) => new URL(`${entry.packPath.replace(/\/+$/, '')}/`, ROOT).href;

/**
 * El manifiesto del pack, o null si no está. La ROM se comprueba con HEAD; sin red ese HEAD falla y el
 * manifiesto viene de la copia del service worker: se da por buena y, si no lo está, lo dirá la descarga.
 */
export async function loadPack(entry, language, fetchFn = globalThis.fetch) {
  let manifest;
  try {
    const res = await fetchFn(new URL('game.manifest.json', packBase(entry)));
    if (!res.ok) return null;
    manifest = await res.json();
  } catch {
    return null;
  }
  if (manifest?.id !== EXTRA_ID || !manifest.rom?.path) return null;
  // La ROM del idioma y sus direcciones: este juego no tiene archivo de equipos. Nunca las de otra ROM.
  const own = manifest.locales?.[language]?.rom ?? null;
  const translated = language !== 'es' && Boolean(own);
  const rom = translated ? own : manifest.rom.path;
  const symbols = (translated ? manifest.locales[language].symbols : manifest.symbols) ?? null;
  try {
    const head = await fetchFn(new URL(rom, packBase(entry)), { method: 'HEAD' });
    if (!head.ok) return null;
  } catch { /* sin red */ }
  return { ...manifest, rom: { ...manifest.rom, path: rom }, symbols };
}
