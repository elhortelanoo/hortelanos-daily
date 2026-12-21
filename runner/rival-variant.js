// Variante del rival de un día (qué equipo de CINTIA, qué compañero de STEVEN), leída de la RAM al
// empezar el combate. Se identifica por el EQUIPO ENTERO del rival (las especies de todos sus
// Pokémon, con repeticiones), nunca por una sola especie: Togekiss está en dos equipos de CINTIA y
// también en la variante reservada `ev`.
//
// - Familia pokeemerald-expansion (lector 'steven-archive'): gParties[MAX_BATTLE_TRAINERS][6] con
//   B_TRAINER_PLAYER = 0, OPPONENT_A = 1, PARTNER = 2, OPPONENT_B = 3 (include/constants/battle.h
//   de 8fb02c6), así que los equipos rivales están a +600 y +1800 bytes de gPlayerParty. Se leen
//   los dos (en el combate doble de STEVEN el compañero puede ir en cualquiera) y se juntan.
// - Familia pokefirered (Red, Gold): sin variantes, no se lee nada.
//
// De dónde salen las variantes y los huecos de gParties, por orden:
//   1. el pack v2: `rival.variants` y `battle.opponentParties` de su manifiesto (runner/pack-v2.js);
//   2. las que declare archive/symbols.json (`rivalVariants`);
//   3. las tablas legadas por ROM (SHA-256 de archive/symbols.json), congeladas en
//      runner/legacy/rival-variants.js: solo para packs v1 y días ya guardados;
//   4. para un día cuya ROM no está en ninguna parte, las del pack actual del juego.
// Si el equipo leído no coincide exactamente con una sola variante (ROM desconocida,
// lectura a medias), no hay variante: nunca se adivina.

import { boxMonIdentity, MON_BYTES } from './mon-identity.js';
import { RIVAL_VARIANTS_BY_ROM, OPPONENT_PARTIES_BY_READER } from './legacy/rival-variants.js';
import { isPackV2, packForGame, packForRom, packOpponentParties, packRivalVariants } from './pack-v2.js';

const PARTY_SIZE = 6;
const PARTY_BYTES = MON_BYTES * PARTY_SIZE;
/**
 * ¿Sabe esta familia de ROM leer el equipo rival? (Que el daily tenga variantes es otra cosa.)
 * Con el manifiesto de un pack v2, lo declara `battle.opponentParties`.
 */
export function supportsRivalVariants(reader, manifest = null) {
  return Boolean(packOpponentParties(manifest) ?? OPPONENT_PARTIES_BY_READER[reader]);
}

/**
 * Dónde leer los equipos rivales de este juego, o null si no tiene variantes o no se puede.
 * Las variantes pueden venir también en archive/symbols.json (`rivalVariants`), para que un pack
 * nuevo las declare sin tocar el launcher.
 */
export function rivalLayout(reader, symbols, manifest = null) {
  const slots = packOpponentParties(manifest) ?? OPPONENT_PARTIES_BY_READER[reader];
  if (!slots || !symbols || !Number.isInteger(symbols.gPlayerParty)) return null;
  const variants = validVariants(packRivalVariants(manifest))
    ?? validVariants(symbols.rivalVariants)
    ?? RIVAL_VARIANTS_BY_ROM[symbols.romSha256]
    ?? null;
  if (!variants) return null;
  return { parties: slots.map((i) => symbols.gPlayerParty + i * PARTY_BYTES), variants };
}

/** ¿Declara este manifiesto v2 variantes del rival? (Para no avisar de «sin tabla» a un pack que no las tiene.) */
export function declaresRivalVariants(manifest) {
  return isPackV2(manifest) && packRivalVariants(manifest) !== null;
}

// Las declaradas por un pack: ids únicos, al menos dos especies (un equipo, no una especie suelta)
// y equipos distintos entre sí. Si algo no cuadra, se ignoran todas.
function validVariants(raw) {
  if (!Array.isArray(raw) || !raw.length) return null;
  const ok = raw.every((v) => v && isVariantId(v.id) && Array.isArray(v.species) && v.species.length >= 2
    && v.species.length <= 12 && v.species.every((s) => Number.isInteger(s) && s > 0));
  if (!ok) return null;
  if (new Set(raw.map((v) => v.id)).size !== raw.length) return null;
  if (new Set(raw.map((v) => key(v.species))).size !== raw.length) return null;
  return raw;
}

export function isVariantId(id) {
  return typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,23}$/.test(id);
}

const key = (list) => [...list].sort((a, b) => a - b).join(',');

/** Variante cuyo equipo coincide exactamente con estas especies, o null (ninguna o varias). */
export function matchVariant(species, variants) {
  if (!species.length || !variants) return null;
  const k = key(species);
  const hits = variants.filter((v) => key(v.species) === k);
  return hits.length === 1 ? hits[0].id : null;
}

/** Especies de los equipos rivales en la RAM (solo Pokémon con la suma de control correcta). */
export function rivalSpecies(mem, layout) {
  const out = [];
  for (const base of layout.parties) {
    let bytes;
    try { bytes = mem.read(base, PARTY_BYTES); } catch { return null; }
    if (!bytes || bytes.length < PARTY_BYTES) return null;
    for (let i = 0; i < PARTY_SIZE; i++) {
      const id = boxMonIdentity(bytes.subarray(i * MON_BYTES, (i + 1) * MON_BYTES));
      if (id) out.push(id.species);
    }
  }
  return out;
}

/** `{ v }` de la variante leída, o null. */
export function readRivalFromMemory(mem, layout) {
  if (!layout) return null;
  const species = rivalSpecies(mem, layout);
  const v = species ? matchVariant(species, layout.variants) : null;
  return v ? { v } : null;
}

const legacyList = (rom) => (typeof rom === 'string' && Object.hasOwn(RIVAL_VARIANTS_BY_ROM, rom) ? RIVAL_VARIANTS_BY_ROM[rom] : null);

/**
 * Variantes que corresponden a un día: las del pack v2 de esa ROM, las tablas legadas por ROM y,
 * si la ROM no se conoce, las del pack actual del juego (`game`). null si no hay ninguna.
 */
function variantsForDay(rom, game) {
  return validVariants(packForRom(rom)?.variants)
    ?? legacyList(rom)
    ?? validVariants(packForGame(game)?.variants)
    ?? null;
}

/** Datos de una variante guardada (para el sello), o null si este juego/ROM no la conoce. */
export function variantInfo(rom, id, symbols = null, game = null) {
  const list = validVariants(symbols?.rivalVariants) ?? variantsForDay(rom, game);
  return list?.find((v) => v.id === id) ?? null;
}

/**
 * Ids de las variantes VISIBLES de una ROM (las que no llevan `hideOnCard`), o [] si la ROM no está
 * en ninguna fuente. Solo lectura: la variante reservada nunca sale de aquí, para que los logros que
 * cuentan variantes no la cuenten ni la insinúen.
 */
export function visibleVariantIds(rom, game = null) {
  return (variantsForDay(rom, game) ?? []).filter((v) => !v.hideOnCard).map((v) => v.id);
}
