// Sprites frontales (los de combate) de cada especie, sacados de las gráficas de la propia
// ROM: el decomp y el commit exactos con los que se compila cada content pack.
// Ver docs/front-sprites.md y runner/sprites/front/*/SOURCE.json.
//
// El id es el que guarda el historial (Mon.id): el ID interno de especie de Rojo Fuego en
// Red/Gold y el ID de la expansión en Steven/Cintia. Se elige el juego de sprites por lo que
// declara el pack v2 (`archive.spriteSet`) o, si no declara nada, por el lector del equipo
// (history-team.js), nunca por el nombre del juego.

import { SPRITE_SET_BY_READER } from './legacy/sprite-roms.js';

// Conjuntos de sprites que conoce el lanzador, por id (`archive.spriteSet` del pack v2). Los
// sprites viven dentro del lanzador; un pack solo elige uno. Un id desconocido no tiene sprites.
export const SPRITE_SETS = {
  'pokefirered-037335f': {
    dir: 'pokefirered-037335f',
    max: 411,
    // 252–276: huecos de Rojo Fuego sin especie.
    missing: (id) => id >= 252 && id <= 276,
  },
  'expansion-8fb02c6': {
    dir: 'expansion-8fb02c6',
    max: 493,
    missing: () => false,
  },
};

/**
 * Conjunto de sprites de un equipo: el que declara el pack (`spriteSet`) o, si no declara
 * ninguno (pack v1), el de la familia de su ROM (tabla legada). null si el id no se conoce.
 */
export function spriteSetFor(reader, spriteSet = null) {
  if (spriteSet) return Object.hasOwn(SPRITE_SETS, spriteSet) ? SPRITE_SETS[spriteSet] : null;
  const id = SPRITE_SET_BY_READER[reader];
  return id ? SPRITE_SETS[id] : null;
}

// Unown: la letra depende de la personalidad, que el historial no guarda.
const UNOWN = 201;

/** Ruta relativa a runner/ del sprite frontal, o null si no hay uno fiable para ese id. */
export function frontSpritePath(reader, speciesId, spriteSet = null) {
  const set = spriteSetFor(reader, spriteSet);
  if (!set || !Number.isInteger(speciesId) || speciesId < 1 || speciesId > set.max) return null;
  if (speciesId === UNOWN || set.missing(speciesId)) return null;
  return `sprites/front/${set.dir}/${speciesId}.png`;
}

/** URL del sprite frontal, o null. */
export function frontSpriteUrl(reader, speciesId, base = new URL('./', import.meta.url)) {
  const path = frontSpritePath(reader, speciesId);
  return path ? new URL(path, base).href : null;
}

export const FRONT_SPRITE_SETS = Object.freeze(
  Object.fromEntries(Object.keys(SPRITE_SET_BY_READER).map((reader) => {
    const { dir, max } = spriteSetFor(reader);
    return [reader, { dir, max }];
  })),
);
