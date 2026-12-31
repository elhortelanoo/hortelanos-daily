// Dónde está el bloque en el montón del emulador. No tiene una dirección fija entre versiones de la ROM: se
// saca una vez su sitio en la EWRAM de un save state (por la fila de siempre) y después se busca la copia
// viva: la que dice lo mismo que el estado y tiene una IWRAM (256 KB más adelante) que se está moviendo.

import { unwrapSaveState } from '../runner/archive-party.js';
import { EWRAM_SIZE, IWRAM_SIZE } from '../runner/live-memory.js';
import { inTurn } from '../runner/save-state-queue.js';
import { BLOCK_SIZE, findBlocks, parseBlock } from './protocol.js';

const EWRAM = 0x02000000;
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export function createBlockReader(emu) {
  let at = -1; // posición del bloque en el montón
  let offset = -1; // posición dentro de la EWRAM
  const heap = () => emu.getEmscriptenModule().HEAPU8;

  return {
    /** Los 36 bytes de una vez; null si aún no se ha encontrado o ya no está. */
    read() {
      if (at < 0) return null;
      const block = parseBlock(heap().slice(at, at + BLOCK_SIZE));
      if (!block) at = -1;
      return block;
    },
    /** Posición en la EWRAM, para leer el bloque de un save state. */
    get offset() { return offset; },
    /** false mientras el bloque no exista (recién arrancado) o no se pueda decidir: se reintenta. */
    async locate() {
      at = -1;
      const { state } = await inTurn(emu, () => emu.saveState(), 3000);
      const mem = unwrapSaveState(new Uint8Array(await state.arrayBuffer()));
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
