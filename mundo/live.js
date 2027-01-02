// Dónde está el bloque en el montón del emulador. No tiene una dirección fija entre versiones de la ROM: se
// saca una vez su sitio en la EWRAM de un save state (por la fila de siempre) y después se busca la copia
// viva: la que dice lo mismo que el estado y tiene una IWRAM (256 KB más adelante) que se está moviendo.

import { unwrapSaveState } from '../runner/archive-party.js';
import { EWRAM_SIZE, IWRAM_SIZE } from '../runner/live-memory.js';
import { inTurn } from '../runner/save-state-queue.js';
import { BLOCK_SIZE, findBlocks, parseBlock } from './protocol.js';

const EWRAM = 0x02000000;
// Sin plazo en la práctica (el mayor que admite setTimeout).
const NO_LIMIT = 2 ** 31 - 1;
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Los save states de la partida, de uno en uno y solo cuando `ready()` diga que el juego corre. Con la pestaña
 * oculta o el juego en pausa el emulador no contesta, y uno abandonado a medias se sigue mirando por dentro y se
 * come el siguiente: por eso no hay plazo propio (emu.saveState se rinde solo, en un minuto o así).
 */
export function createStateTaker(emu, ready) {
  // La fila es la misma que usa el guardado del combate (runner/save-state-queue.js).
  return () => inTurn(emu, async () => {
    await ready();
    const { state } = await emu.saveState();
    return new Uint8Array(await state.arrayBuffer());
  }, NO_LIMIT);
}

export function createBlockReader(emu, takeState) {
  let at = -1; // posición del bloque en el montón
  let offset = -1; // posición dentro de la EWRAM
  const heap = () => emu.getEmscriptenModule().HEAPU8;

  return {
    /**
     * El bloque entero de una vez; null si aún no se ha encontrado o ahora no está (tras A+B+Start+Select el juego
     * borra su RAM hasta que vuelve el menú). El sitio es fijo en la ROM: no se olvida.
     */
    read() {
      return at < 0 ? null : parseBlock(heap().slice(at, at + BLOCK_SIZE));
    },
    /** Posición en la EWRAM, para leer el bloque de un save state. */
    get offset() { return offset; },
    /** Dónde empieza la EWRAM viva dentro del montón, o -1. La IWRAM va detrás. */
    get base() { return at < 0 ? -1 : at - offset; },
    /** false mientras el bloque no exista (recién arrancado) o no se pueda decidir: se reintenta. */
    async locate() {
      at = -1;
      const mem = unwrapSaveState(await takeState());
      const ewram = mem.read(EWRAM, EWRAM_SIZE).slice();
      const found = findBlocks(ewram);
      if (found.length !== 1) return false;
      [offset] = found;
      const same = ewram.slice(offset, offset + BLOCK_SIZE).join();
      const memory = heap();
      const candidates = findBlocks(memory).filter((i) => i - offset >= 0 && i - offset + EWRAM_SIZE + IWRAM_SIZE <= memory.length
        && memory.slice(i, i + BLOCK_SIZE).join() === same);
      const iwram = (i) => heap().slice(i - offset + EWRAM_SIZE, i - offset + EWRAM_SIZE + IWRAM_SIZE);
      const before = candidates.map(iwram);
      await wait(150);
      const live = candidates.filter((i, k) => iwram(i).some((byte, j) => byte !== before[k][j]));
      if (live.length !== 1) return false;
      [at] = live;
      return true;
    },
  };
}
