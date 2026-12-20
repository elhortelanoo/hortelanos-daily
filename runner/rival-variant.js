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
// Las variantes van por ROM (SHA-256 de archive/symbols.json): cada compilación puede cambiar los
// equipos. Un pack nuevo con variantes necesita su entrada (docs/CONTENT_RELEASES.md). Si el
// equipo leído no coincide exactamente con una sola variante (ROM desconocida,
// lectura a medias), no hay variante: nunca se adivina.
//
// Especies: números de include/constants/species.h de pokeemerald-expansion 8fb02c6. Equipos:
// overlay/data/dailymax_rivals.party de cada repo (Cintia content-v0.1.3, Steven 0.1.11).

import { boxMonIdentity, MON_BYTES } from './mon-identity.js';

const PARTY_SIZE = 6;
const PARTY_BYTES = MON_BYTES * PARTY_SIZE;
/** Huecos de gParties con equipos rivales (OPPONENT_A y OPPONENT_B). */
const OPPONENT_PARTIES = { 'steven-archive': [1, 3] };

const S = {
  SKARMORY: 227, BLAZIKEN: 257, SWELLOW: 277, GARDEVOIR: 282, AGGRON: 306, ALTARIA: 334,
  CRADILY: 346, MILOTIC: 350, DUSCLOPS: 356, SALAMENCE: 373, METAGROSS: 376, ROSERADE: 407,
  GASTRODON: 423, SPIRITOMB: 442, GARCHOMP: 445, LUCARIO: 448, TOGEKISS: 468, GLACEON: 471,
  PORYGON_Z: 474, ARCEUS: 493,
  // Formas de la expansión (include/constants/species.h de 8fb02c6).
  DIALGA_ORIGIN: 1069, PALKIA_ORIGIN: 1070, GIRATINA_ORIGIN: 1071,
};

/**
 * Variantes por ROM. `id`: lo que se guarda en el día (corto, estable). `stamp`: qué dibuja el
 * sello (fase B): un sprite frontal (`species`) o imágenes de entrenador (`trainers`).
 */
export const RIVAL_VARIANTS_BY_ROM = {
  // Daily Cintia 0.1.3: TRAINER_HOL_CYNTHIA, _2 y _3, en el orden que elige la semilla.
  '131961127d0a9963d831b9dd1fd6eb26056fecd7365548d2d8798d1a9799b929': [
    { id: 'dp', label: 'Equipo de Diamante y Perla', stamp: { species: S.GASTRODON },
      species: [S.SPIRITOMB, S.ROSERADE, S.GASTRODON, S.LUCARIO, S.MILOTIC, S.GARCHOMP] },
    { id: 'pt', label: 'Equipo de Platino', stamp: { species: S.TOGEKISS },
      species: [S.SPIRITOMB, S.ROSERADE, S.LUCARIO, S.TOGEKISS, S.MILOTIC, S.GARCHOMP] },
    { id: 'new', label: 'Equipo nuevo', stamp: { species: S.PORYGON_Z },
      species: [S.SPIRITOMB, S.PORYGON_Z, S.GLACEON, S.TOGEKISS, S.LUCARIO, S.GARCHOMP] },
    // Variante reservada (id neutro `ev`): sello solo en el Hall of Fame, nunca en la tarjeta, y un
    // logro que no aparece hasta ganarla. Equipo: el reservado del pack de Cintia 0.1.3.
    { id: 'ev', label: 'Combate secreto', stamp: { species: S.ARCEUS }, hideOnCard: true,
      achievement: { id: 'ev', title: 'EL DÍA QUE NADIE ESPERABA', desc: 'Has ganado el combate secreto de Daily Cintia.' },
      species: [S.SPIRITOMB, S.DIALGA_ORIGIN, S.PALKIA_ORIGIN, S.TOGEKISS, S.GARCHOMP, S.GIRATINA_ORIGIN] },
  ],
  // Daily Steven 0.1.11: STEVEN (3 de sus 6, según el compañero) + AURA o BLASCO (3 cada uno).
  'e17e37919fbd9b613b49e024ab4cac2aa62ac44ab2b6ca8bf3473c447d939ab5': [
    { id: 'aura', label: 'Con AURA', stamp: { trainers: ['steven', 'aura'] },
      species: [S.SKARMORY, S.CRADILY, S.METAGROSS, S.BLAZIKEN, S.SWELLOW, S.SALAMENCE] },
    { id: 'blasco', label: 'Con BLASCO', stamp: { trainers: ['steven', 'blasco'] },
      species: [S.SKARMORY, S.METAGROSS, S.AGGRON, S.ALTARIA, S.GARDEVOIR, S.DUSCLOPS] },
  ],
};

// Packs que solo cambian gráficos: mismos equipos que la ROM anterior.
RIVAL_VARIANTS_BY_ROM['27cc28a775eefd7ead2a8d6b0611f461051aeb00edb4df9d40536e16b4ba78c3'] = RIVAL_VARIANTS_BY_ROM['131961127d0a9963d831b9dd1fd6eb26056fecd7365548d2d8798d1a9799b929']; // Cintia 0.1.4
RIVAL_VARIANTS_BY_ROM['44b081f8bdb86f3c519b0c2a2950d60ea5ae3c25e54d88a686c98d68fd0f4a6b'] = RIVAL_VARIANTS_BY_ROM['131961127d0a9963d831b9dd1fd6eb26056fecd7365548d2d8798d1a9799b929']; // Cintia 0.1.5
RIVAL_VARIANTS_BY_ROM['d408efbfa90fd68a34fdfec50340f053c80b4b6b028e59baecb3e7149b6dfde8'] = RIVAL_VARIANTS_BY_ROM['e17e37919fbd9b613b49e024ab4cac2aa62ac44ab2b6ca8bf3473c447d939ab5']; // Steven 0.1.12
RIVAL_VARIANTS_BY_ROM['2caf0a79f9d7634dbe5f1600eb3970f185d7076f8cd963c3454d94d145702fce'] = RIVAL_VARIANTS_BY_ROM['131961127d0a9963d831b9dd1fd6eb26056fecd7365548d2d8798d1a9799b929']; // Cintia 0.1.6 (modo llorón: mismos equipos)
RIVAL_VARIANTS_BY_ROM['112ba8e7e7b8859417f71dd06fabf4751d7851f794305df61103fa8d17c8fb6d'] = RIVAL_VARIANTS_BY_ROM['e17e37919fbd9b613b49e024ab4cac2aa62ac44ab2b6ca8bf3473c447d939ab5']; // Steven 0.1.13 (modo llorón: mismos equipos)

/**
 * Dónde leer los equipos rivales de este juego, o null si no tiene variantes o no se puede.
 * Las variantes pueden venir también en archive/symbols.json (`rivalVariants`), para que un pack
 * nuevo las declare sin tocar el launcher.
 */
/** ¿Sabe esta familia de ROM leer el equipo rival? (Que el daily tenga variantes es otra cosa.) */
export function supportsRivalVariants(reader) {
  return Boolean(OPPONENT_PARTIES[reader]);
}

export function rivalLayout(reader, symbols) {
  const slots = OPPONENT_PARTIES[reader];
  if (!slots || !symbols || !Number.isInteger(symbols.gPlayerParty)) return null;
  const variants = validVariants(symbols.rivalVariants) ?? RIVAL_VARIANTS_BY_ROM[symbols.romSha256] ?? null;
  if (!variants) return null;
  return { parties: slots.map((i) => symbols.gPlayerParty + i * PARTY_BYTES), variants };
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

/** Datos de una variante guardada (para el sello), o null si este juego/ROM no la conoce. */
export function variantInfo(rom, id, symbols = null) {
  const byRom = typeof rom === 'string' && Object.hasOwn(RIVAL_VARIANTS_BY_ROM, rom) ? RIVAL_VARIANTS_BY_ROM[rom] : null;
  const list = validVariants(symbols?.rivalVariants) ?? byRom;
  return list?.find((v) => v.id === id) ?? null;
}

/**
 * Ids de las variantes VISIBLES de una ROM (las que no llevan `hideOnCard`), o [] si la ROM no está
 * en la tabla. Solo lectura: la variante reservada nunca sale de aquí, para que los logros que
 * cuentan variantes no la cuenten ni la insinúen.
 */
export function visibleVariantIds(rom) {
  const list = typeof rom === 'string' && Object.hasOwn(RIVAL_VARIANTS_BY_ROM, rom) ? RIVAL_VARIANTS_BY_ROM[rom] : null;
  return (list ?? []).filter((v) => !v.hideOnCard).map((v) => v.id);
}
