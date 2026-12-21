// Qué sprite frontal le toca a un Pokémon guardado en el historial (paso 10d), igual que lo
// elige el juego, a partir de lo que guarda el esquema v2: especie, personalidad, id de
// entrenador original y, en Steven/Cintia, el campo `shiny` del bloque de archivo.
//
// - Shiny: en Rojo Fuego (Red/Gold), IsShinyOtIdPersonality: (otId alto ^ otId bajo ^
//   personalidad alta ^ personalidad baja) < 8. En la expansión (Steven/Cintia) eso va con
//   XOR `shinyModifier`, que el historial no tiene: manda el campo `shiny` que escribe la ROM.
//   Si no se sabe (null), paleta normal.
// - Hembra (solo la expansión, P_GENDER_DIFFERENCES): GetGenderFromSpeciesAndPersonality,
//   hembra si genderRatio > (personalidad & 0xFF). Sin personalidad, sprite por defecto.
// - Unown: GetUnownLetterByPersonality. Sin personalidad, la A (el sprite de SPECIES_UNOWN).
// - Spinda: las manchas se dibujan con la personalidad (spindaPixels). Sin ella, sin manchas.
//
// Las imágenes y los datos salen de scripts/extract-front-sprites.py (docs/front-sprites.md).

import pfrVariants from './sprites/front/pokefirered-037335f/variants.js';
import expVariants from './sprites/front/expansion-8fb02c6/variants.js';
import { frontSpritePath, spriteSetFor } from './front-sprites.js';

const SHINY_ODDS = 8;
const UNOWN = 201;

const VARIANTS = {
  'gen3-party': { data: pfrVariants, shinyFromIds: true, female: false },
  'steven-archive': { data: expVariants, shinyFromIds: false, female: true },
};

const u32 = (v) => (Number.isInteger(v) && v >= 0 && v <= 0xFFFFFFFF ? v : null);

/** Shiny según los dos u32, como Rojo Fuego; null si falta alguno. */
export function shinyFromIds(personality, otId) {
  const p = u32(personality);
  const o = u32(otId);
  if (p === null || o === null) return null;
  return ((o >>> 16) ^ (o & 0xFFFF) ^ (p >>> 16) ^ (p & 0xFFFF)) < SHINY_ODDS;
}

/** Letra de Unown (0 = A … 25 = Z, 26 = !, 27 = ?), o null sin personalidad. */
export function unownLetter(personality) {
  const p = u32(personality);
  if (p === null) return null;
  return (((p & 0x3000000) >>> 18) | ((p & 0x30000) >>> 12) | ((p & 0x300) >>> 6) | (p & 3)) % 28;
}

/** ¿Hembra? true/false según la proporción de la especie, o null si no se sabe. */
export function isFemale(genderRatio, personality) {
  const p = u32(personality);
  if (!Number.isInteger(genderRatio)) return null;
  if (genderRatio === 0) return false;      // MON_MALE
  if (genderRatio === 254) return true;     // MON_FEMALE
  if (genderRatio === 255) return false;    // MON_GENDERLESS
  if (p === null) return null;
  return genderRatio > (p & 0xFF);
}

/**
 * Sprite de un Pokémon guardado. Devuelve null si no hay sprite fiable para esa especie, o
 * { path, shiny, female, letter, spinda, unknown: [qué no se pudo determinar] }.
 * `spinda`: { personality, shiny } cuando hay que dibujar las manchas (spindaPixels); `path`
 * es entonces el sprite sin manchas, para cuando no se pueda dibujar.
 */
export function frontSpriteFor(reader, mon, spriteSet = null) {
  const set = spriteSetFor(reader, spriteSet);
  const conf = VARIANTS[reader];
  if (!set || !conf || !mon || !Number.isInteger(mon.id)) return null;
  const unknown = [];
  const base = `sprites/front/${set.dir}`;

  let shiny = conf.shinyFromIds ? shinyFromIds(mon.personality, mon.otId) : (typeof mon.shiny === 'boolean' ? mon.shiny : null);
  if (shiny === null) { unknown.push('shiny'); shiny = false; }

  if (mon.id === UNOWN) {
    let letter = unownLetter(mon.personality);
    if (letter === null) { unknown.push('letter'); letter = 0; }
    if (letter >= conf.data.unownLetters) return null;
    return { path: `${base}/unown${shiny ? '-shiny' : ''}/${letter}.png`, shiny, female: null, letter, spinda: null, unknown };
  }

  const normal = frontSpritePath(reader, mon.id, spriteSet);
  if (!normal) return null;

  let female = null;
  const ratio = conf.female ? conf.data.genderRatio[String(mon.id)] : undefined;
  if (ratio !== undefined) {
    female = isFemale(ratio, mon.personality);
    if (female === null) { unknown.push('female'); female = false; }
  }

  let path;
  if (female) path = `${base}/female${shiny ? '-shiny' : ''}/${mon.id}.png`;
  else if (shiny) path = `${base}/shiny/${mon.id}.png`;
  else path = normal;

  let spinda = null;
  if (mon.id === conf.data.spinda.id) {
    if (u32(mon.personality) === null) unknown.push('spots');
    else spinda = { personality: u32(mon.personality), shiny };
  }
  return { path, shiny, female, letter: null, spinda, unknown };
}

/**
 * Índices de color (64×64) de Spinda con sus manchas, como DrawSpindaSpots: el byte k de la
 * personalidad (del bajo al alto) mueve la mancha k; x = base + (nibble bajo) − 8,
 * y = base + (nibble alto) − 8; donde la mancha cae sobre los índices 1–3 se suma 4.
 */
export function spindaIndices(reader, personality) {
  const conf = VARIANTS[reader];
  const sp = conf?.data.spinda;
  const p = u32(personality);
  if (!sp || p === null) return null;
  const px = Uint8Array.from(sp.pixels, (c) => parseInt(c, 16));
  sp.spots.forEach((spot, k) => {
    const byte = (p >>> (8 * k)) & 0xFF;
    const x0 = spot.x + (byte & 0x0F) - 8;
    const y0 = spot.y + (byte >>> 4) - 8;
    for (let r = 0; r < 16; r += 1) {
      const row = spot.rows[r];
      const y = y0 + r;
      for (let c = 0; c < 16; c += 1) {
        if (!((row >>> c) & 1)) continue;
        const x = x0 + c;
        if (x < 0 || x >= 64 || y < 0 || y >= 64) continue;
        const i = y * 64 + x;
        if (px[i] >= sp.firstColor && px[i] <= sp.lastColor) px[i] += sp.colorAdjust;
      }
    }
  });
  return px;
}

/** RGBA (64×64×4) de Spinda con manchas y la paleta normal o shiny; índice 0 transparente. */
export function spindaPixels(reader, personality, shiny = false) {
  const idx = spindaIndices(reader, personality);
  if (!idx) return null;
  const pal = VARIANTS[reader].data.spinda[shiny ? 'shiny' : 'normal'];
  const out = new Uint8ClampedArray(64 * 64 * 4);
  idx.forEach((v, i) => {
    if (!v) return;
    const [r, g, b] = pal[v];
    out.set([r, g, b, 255], i * 4);
  });
  return out;
}
