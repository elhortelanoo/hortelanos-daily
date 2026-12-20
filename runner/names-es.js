// Nombres en español de España de especies, objetos y movimientos, calculados desde los ids
// guardados en el historial. Igual en los cuatro dailies: la tabla se elige por el lector del
// equipo (history-team.js) y, en la expansión, por la ROM exacta.
// - "gen3-party" (Red, Gold): tabla oficial de Rojo Fuego ES-ES (ids de Rojo Fuego).
// - "steven-archive" (Steven, Cintia): tabla sacada de la propia ROM, por SHA-256 de la ROM o,
//   mientras el historial no lo guarde (paso 8), por juego y versión del pack.
// Si un id no está en la tabla se usa el nombre guardado; si tampoco hay, null. No se inventa.
// Ver docs/names-es.md.

import { EXPANSION_NAMES_ES, GEN3_NAMES_ES } from './names-es-data.js';

// ROMs con el mismo texto que otra ya tabulada (el pack solo cambió gráficos).
const SAME_TEXT_AS = {
  '27cc28a775eefd7ead2a8d6b0611f461051aeb00edb4df9d40536e16b4ba78c3': '131961127d0a9963d831b9dd1fd6eb26056fecd7365548d2d8798d1a9799b929', // Cintia 0.1.4
  '44b081f8bdb86f3c519b0c2a2950d60ea5ae3c25e54d88a686c98d68fd0f4a6b': '131961127d0a9963d831b9dd1fd6eb26056fecd7365548d2d8798d1a9799b929', // Cintia 0.1.5
  'd408efbfa90fd68a34fdfec50340f053c80b4b6b028e59baecb3e7149b6dfde8': 'e17e37919fbd9b613b49e024ab4cac2aa62ac44ab2b6ca8bf3473c447d939ab5', // Steven 0.1.12
  '2caf0a79f9d7634dbe5f1600eb3970f185d7076f8cd963c3454d94d145702fce': '131961127d0a9963d831b9dd1fd6eb26056fecd7365548d2d8798d1a9799b929', // Cintia 0.1.6 (modo llorón: mismo texto)
  '112ba8e7e7b8859417f71dd06fabf4751d7851f794305df61103fa8d17c8fb6d': 'e17e37919fbd9b613b49e024ab4cac2aa62ac44ab2b6ca8bf3473c447d939ab5', // Steven 0.1.13 (modo llorón: mismo texto)
};

/** Tabla de nombres para un equipo, o null si no hay ninguna para esa ROM. */
export function namesTableFor({ reader, game = null, content = null, romSha256 = null } = {}) {
  if (reader === 'gen3-party') return GEN3_NAMES_ES;
  if (reader !== 'steven-archive') return null;
  if (romSha256) {
    const known = SAME_TEXT_AS[romSha256] ?? romSha256;
    return EXPANSION_NAMES_ES.find((t) => t.romSha256 === known) ?? null;
  }
  if (game && content) return EXPANSION_NAMES_ES.find((t) => t.game === game && t.content === content) ?? null;
  return null;
}

function lookup(table, kind, id) {
  if (!table || !Number.isInteger(id) || id <= 0) return null;
  return table[kind][id] ?? null;
}

export const speciesNameEs = (table, id) => lookup(table, 'species', id);
export const moveNameEs = (table, id) => lookup(table, 'moves', id);
export const itemNameEs = (table, id) => lookup(table, 'items', id);

// Sin nombre en español: el texto en inglés que da la ROM o la fuente (respaldo).
function fallbackName(table, kind, id) {
  if (!table?.fallback || !Number.isInteger(id) || id <= 0) return null;
  return table.fallback[kind][id] ?? null;
}

// Orden: español de la tabla → lo que guardó v1 → inglés → «#id». Nunca un hueco.
function shown(table, kind, id, legacyName) {
  return lookup(table, kind, id) ?? legacyName ?? fallbackName(table, kind, id) ?? `#${id}`;
}

/**
 * Nombres para mostrar un Pokémon del historial (v2: { id, item: id|false|null, moves: [id]|null,
 * legacy? }). Cada nombre es, por orden: el español de la tabla, el que guardó v1 (`legacy`), el
 * inglés de la ROM o de la fuente, o el número («#234»). Nunca queda en blanco.
 * item: nombre, false (sin objeto) o null (no se sabe); moves: [nombre] o null (no se leyeron).
 */
export function monNamesEs(mon, table) {
  if (!mon || !Number.isInteger(mon.id)) return null;
  const legacy = mon.legacy || {};
  let item = null;
  if (mon.item === false) item = false;
  else if (Number.isInteger(mon.item)) item = shown(table, 'items', mon.item, legacy.item);
  const moves = Array.isArray(mon.moves)
    ? mon.moves.map((id, i) => shown(table, 'moves', id, legacy.moves?.[i]))
    : null;
  return {
    species: shown(table, 'species', mon.id, legacy.name),
    item,
    moves,
  };
}
