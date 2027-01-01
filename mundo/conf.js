// MUNDOCAMP-CONF01: lo que la web le dice al juego, escrito en una copia de la ROM antes de arrancar
// (docs/MUNDO-PARTE-2.md). Como injectConfig de los dailies. Sin DOM: se prueba en scripts/test-mundo.mjs.

export const CONF_MAGIC = 'MUNDOCAMP-CONF01';
export const CONF_SIZE = 32;

const MAGIC = new TextEncoder().encode(CONF_MAGIC);

/** Dónde empieza el bloque (alineado a 4, una sola vez), o -1. */
export function findConf(rom) {
  let found = -1;
  for (let i = rom.indexOf(MAGIC[0]); i !== -1 && i + CONF_SIZE <= rom.length; i = rom.indexOf(MAGIC[0], i + 1)) {
    if (i % 4 || !MAGIC.every((byte, j) => rom[i + j] === byte)) continue;
    if (found !== -1) return -1;
    found = i;
  }
  return found;
}

/**
 * Una copia de la ROM con la configuración, o null si esta ROM no la admite (pack 0.1.5).
 * @param {{gold: number, seen: number, lostGame: number}} conf  máscaras de un bit por campeón y la partida que
 *   se retoma con una derrota (0: ninguna)
 */
export function injectConf(rom, { gold = 0, seen = 0, lostGame = 0 } = {}) {
  const at = findConf(rom);
  if (at < 0) return null;
  const patched = rom.slice();
  const view = new DataView(patched.buffer, patched.byteOffset, patched.byteLength);
  if (view.getUint32(at + 16, true) !== 1) return null;
  view.setUint32(at + 20, gold >>> 0, true);
  view.setUint32(at + 24, seen >>> 0, true);
  view.setUint32(at + 28, lostGame >>> 0, true);
  return patched;
}
