// Carga lo que un pack v2 trae aparte del manifiesto y lo apunta en el registro (pack-v2.js):
//   - archive/symbols.json (direcciones de RAM y SHA-256 de la ROM) y el SHA-256 de las ROM de `locales`,
//   - archive/names-es.json (nombres en español de esa ROM, con su hash para el historial),
//   - ui.bossImage y ui.hofRoom (imágenes del propio pack).
// Con un pack v1 no hace nada. Cada pieza falla por separado y sin lanzar: lo que no llegue, se
// resuelve con las tablas legadas o no se muestra (nunca se inventa).

import { isPackV2, registerPack } from './pack-v2.js';
import { isNamesTable, rememberNames, sha256Hex } from './names-cache.js';

/** Ancho y alto de un PNG (cabecera IHDR), o null si los bytes no son un PNG. */
export function pngSize(bytes) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!bytes || bytes.length < 24 || sig.some((b, i) => bytes[i] !== b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

const warn = (what, err) => console.warn(`Pack v2: ${what}`, err?.message ?? err ?? '');

async function getBytes(fetchFn, url) {
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * `manifest`: el del pack, tal cual (sin pasar por localizedManifest).
 * @param {{ manifest: object, packBase: string, fetchFn?: typeof fetch }} opts
 * @returns {Promise<object|null>} la entrada del registro, o null si el manifiesto no es v2
 */
export async function loadPackV2({ manifest, packBase, fetchFn = globalThis.fetch }) {
  if (!isPackV2(manifest)) return null;
  const base = packBase.endsWith('/') ? packBase : `${packBase}/`;
  const at = (rel) => new URL(rel, base);

  const readSymbols = async (path) => {
    if (!path) return null;
    try { return JSON.parse(new TextDecoder().decode(await getBytes(fetchFn, at(path)))); } catch (err) { warn('sin símbolos', err); return null; } // i18n-ok: consola
  };
  const [symbols, ...localeSymbols] = await Promise.all([manifest.archive?.symbols, ...Object.values(manifest.locales ?? {}).map((l) => l?.symbols)].map(readSymbols));
  const localeRoms = localeSymbols.map((s) => s?.romSha256);

  let names = null;
  let namesHash = null;
  if (manifest.archive?.names) {
    try {
      const bytes = await getBytes(fetchFn, at(manifest.archive.names));
      const table = JSON.parse(new TextDecoder().decode(bytes));
      if (!isNamesTable(table)) throw new Error('names-es.json no tiene species, moves e items');
      names = table;
      namesHash = await sha256Hex(bytes);
      rememberNames(namesHash, table, bytes);
    } catch (err) { warn('sin nombres', err); names = null; namesHash = null; } // i18n-ok: consola
  }

  const ui = {};
  if (typeof manifest.ui?.bossImage === 'string') ui.bossImage = at(manifest.ui.bossImage).href;
  if (typeof manifest.ui?.hofRoom === 'string') {
    try {
      const size = pngSize(await getBytes(fetchFn, at(manifest.ui.hofRoom)));
      if (!size) throw new Error('la sala del Hall of Fame no es un PNG'); // i18n-ok: consola
      ui.hofRoom = { path: at(manifest.ui.hofRoom).href, ...size };
    } catch (err) { warn('sin sala del Hall of Fame (fondo liso)', err); } // i18n-ok: consola
  }

  return registerPack({ manifest, symbols, localeRoms, names, namesHash, ui, baseUrl: base });
}
