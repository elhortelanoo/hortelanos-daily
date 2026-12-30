// Lector del contrato v2 del pack (docs/PACK-V2.md, sección 3 de DISENO-MOTOR-COMUN.md).
//
// Regla para todos los consumidores (tabla 3.3): leer primero los campos v2 del pack y, solo si no
// los hay, las tablas legadas por SHA de runner/legacy/. Un manifiesto con manifestVersion < 2 (o
// sin él) no pasa nunca por aquí: el lanzador se comporta exactamente como antes.
//
// - Funciones puras sobre el manifiesto: isPackV2, packEngineFamily, packTurnOffset, …
// - Registro de los packs v2 cargados (por juego y por SHA de la ROM), para que las funciones
//   que reciben un día del historial (con `rom` y quizá `pack`) puedan resolver sus datos sin
//   tener el manifiesto delante.
//
// Para resolver un día pasado, el orden es: 1) la referencia `pack` que guarda el día,
// 2) las tablas legadas por SHA, 3) los datos del pack actual del juego.

import { LEGACY_EXPANSION_GAMES } from './legacy/games.js';

export const PACK_MANIFEST_VERSION = 2;

const SHA256_RE = /^[a-f0-9]{64}$/;
const FAMILIES = new Set(['pokefirered', 'hol-expansion']);

/** ¿Es un manifiesto v2? Los v1 no llevan `manifestVersion`. */
export function isPackV2(manifest) {
  return Number.isInteger(manifest?.manifestVersion) && manifest.manifestVersion >= PACK_MANIFEST_VERSION;
}

/** `pokefirered` | `hol-expansion` según el pack v2, o null (v1 o sin dato). */
export function packEngineFamily(manifest) {
  const family = isPackV2(manifest) ? manifest.engine?.family : null;
  return FAMILIES.has(family) ? family : null;
}

/**
 * ¿Está el juego hecho sobre pokeemerald-expansion (equipo del archivo leído de la RAM, sin
 * vista previa en JavaScript)? v2: por familia. v1: la lista legada de dos juegos.
 */
export function isExpansionPack(manifest) {
  if (isPackV2(manifest)) return manifest.engine?.family === 'hol-expansion';
  return Boolean(manifest?.id) && LEGACY_EXPANSION_GAMES.has(manifest.id);
}

/** Desplazamiento del contador de turnos dentro de gBattleResults, o null si el pack no lo declara. */
export function packTurnOffset(manifest) {
  const n = isPackV2(manifest) ? manifest.battle?.turnCountOffset : null;
  return Number.isInteger(n) && n >= 0 && n < 256 ? n : null;
}

/** Huecos de gParties con los equipos del rival, o null. */
export function packOpponentParties(manifest) {
  const list = isPackV2(manifest) ? manifest.battle?.opponentParties : null;
  if (!Array.isArray(list) || !list.length || !list.every((n) => Number.isInteger(n) && n >= 0 && n < 8)) return null;
  return list;
}

/** Variantes del rival declaradas por el pack v2 (sin validar), o null. */
export function packRivalVariants(manifest) {
  const list = isPackV2(manifest) ? manifest.rival?.variants : null;
  return Array.isArray(list) && list.length ? list : null;
}

/** Conjunto de sprites frontales que declara el pack v2, o null. */
export function packSpriteSet(manifest) {
  const set = isPackV2(manifest) ? manifest.archive?.spriteSet : null;
  return typeof set === 'string' && set ? set : null;
}

/** ¿Trae el pack la ROM en ese idioma? (`locales`; la española es siempre `rom.path`). */
export function packHasLocale(manifest, language) {
  const own = isPackV2(manifest) && Object.hasOwn(manifest.locales ?? {}, language) ? manifest.locales[language] : null;
  return Boolean(own?.rom && own.symbols);
}

/** ¿Hay algún daily del catálogo sin ROM en ese idioma? Los que no tienen el pack leído no cuentan. */
export function someWithoutLocale(games, language) {
  return games.some(({ manifest }) => manifest && !packHasLocale(manifest, language));
}

/** El manifiesto con la ROM y los símbolos de ese idioma. Sin ellos en `locales`, el mismo manifiesto. */
export function localizedManifest(manifest, language) {
  if (!packHasLocale(manifest, language)) return manifest;
  const { rom, symbols } = manifest.locales[language];
  return { ...manifest, rom: { ...manifest.rom, path: rom }, archive: { ...manifest.archive, symbols } };
}

/** Referencia del pack que se guarda en cada día del historial: nunca datos, solo de qué pack salen. */
export function packRef(manifest, namesHash = null) {
  if (!isPackV2(manifest) || typeof manifest.id !== 'string' || typeof manifest.contentVersion !== 'string') return null;
  return {
    game: manifest.id,
    contentVersion: manifest.contentVersion,
    spriteSet: packSpriteSet(manifest),
    namesHash: SHA256_RE.test(namesHash ?? '') ? namesHash : null,
  };
}

/** Referencia guardada, o null si no es una referencia válida (historial antiguo o dañado). */
export function normalizePackRef(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const { game, contentVersion, spriteSet, namesHash } = raw;
  if (typeof game !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(game)) return null;
  if (typeof contentVersion !== 'string' || !contentVersion || contentVersion.length > 32) return null;
  return {
    game,
    contentVersion,
    spriteSet: typeof spriteSet === 'string' && /^[a-z0-9][a-z0-9.-]{0,63}$/.test(spriteSet) ? spriteSet : null,
    namesHash: typeof namesHash === 'string' && SHA256_RE.test(namesHash) ? namesHash : null,
  };
}

// --- Registro de los packs v2 cargados ----------------------------------------------------------

const byRom = new Map();
const byGame = new Map();

/**
 * Apunta un pack v2 ya leído. `names` es el contenido de archive/names-es.json, `namesHash` el
 * SHA-256 de sus bytes, `baseUrl` la carpeta del pack (para resolver sus imágenes) y `ui` lo que
 * el lanzador leyó de `manifest.ui`: { bossImage: URL, hofRoom: { path: URL, width, height } }.
 * `localeRoms`: SHA-256 de sus ROM en otros idiomas; un día jugado con cualquiera es del mismo pack.
 * Devuelve la entrada, o null si el manifiesto no es v2.
 */
export function registerPack({ manifest, symbols = null, localeRoms = [], names = null, namesHash = null, ui = null, baseUrl = null }) {
  if (!isPackV2(manifest) || typeof manifest.id !== 'string') return null;
  const rom = typeof symbols?.romSha256 === 'string' && SHA256_RE.test(symbols.romSha256) ? symbols.romSha256 : null;
  const entry = {
    game: manifest.id,
    contentVersion: manifest.contentVersion ?? null,
    rom,
    family: packEngineFamily(manifest),
    spriteSet: packSpriteSet(manifest),
    variants: packRivalVariants(manifest),
    names: names && typeof names === 'object' ? names : null,
    namesHash: SHA256_RE.test(namesHash ?? '') ? namesHash : null,
    ui: ui && typeof ui === 'object' ? ui : null,
    baseUrl: baseUrl ? String(baseUrl) : null,
    ref: packRef(manifest, namesHash),
  };
  byGame.set(entry.game, entry);
  for (const sha of [rom, ...localeRoms]) if (SHA256_RE.test(sha ?? '')) byRom.set(sha, entry);
  return entry;
}

/**
 * URL absoluta de un archivo del pack (`ui.bossImage`, `stamp.image`…), o null si no es una ruta
 * relativa limpia dentro del pack o el pack no está cargado (nunca sale de su carpeta).
 */
export function packAssetUrl(game, relPath) {
  const base = packForGame(game)?.baseUrl ?? null;
  if (!base || typeof relPath !== 'string' || !relPath || relPath.startsWith('/') || relPath.includes('\\')) return null;
  if (relPath.split('/').some((part) => part === '..' || part === '.' || part === '')) return null;
  try {
    const url = new URL(relPath, base);
    return url.href.startsWith(new URL('.', base).href) ? url.href : null;
  } catch { return null; }
}

export const packForRom = (rom) => (typeof rom === 'string' ? byRom.get(rom) ?? null : null);
export const packForGame = (game) => (typeof game === 'string' ? byGame.get(game) ?? null : null);

/** Vacía el registro (tests). */
export function forgetPacks() {
  byRom.clear();
  byGame.clear();
}
