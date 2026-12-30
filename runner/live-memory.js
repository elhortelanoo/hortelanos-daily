// La RAM del juego leída directamente del montón del emulador, sin save state (un save state por fotograma no
// se puede). Se localiza por el bloque de estado que escribe la ROM, que está siempre en el mismo sitio de
// EWRAM; la IWRAM va 256 KB por detrás. En el montón hay varias copias: la viva es la única en la que el
// contador de fotogramas del juego avanza. `read(addr, len)` es como el de unwrapSaveState.

import { t } from '../shared/i18n.js';

const EWRAM = 0x02000000;
const IWRAM = 0x03000000;
export const EWRAM_SIZE = 0x40000;
export const IWRAM_SIZE = 0x8000;
export const STATUS_AT = 0xaf4;
// gMain (0x030067D0) y gBattleMainFunc, iguales en las ocho ROM.
export const ADDR = Object.freeze({
  status: EWRAM + STATUS_AT,
  frame: 0x030067f4, // gMain.vblankCounter2
  keys: 0x030067f8, // gMain.heldKeysRaw
  battleFlags: 0x03006c09, // gMain.inBattle es el bit 1
  mainFunc: 0x0300251c,
});

const MAGICS = ['DAILYMAX-STATUS1', 'DAILYRED-STATUS1']
  .map((magic) => new Uint32Array(new TextEncoder().encode(magic).buffer));

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export const u32At = (bytes, at = 0) => (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;

/** Dónde empieza la EWRAM de cada copia del bloque de estado de esta semilla. */
export function findBases(heap, seed) {
  const words = new Uint32Array(heap.buffer, heap.byteOffset, heap.byteLength >>> 2);
  const out = [];
  for (const magic of MAGICS) {
    for (let i = words.indexOf(magic[0]); i !== -1; i = words.indexOf(magic[0], i + 1)) {
      if (words[i + 1] !== magic[1] || words[i + 2] !== magic[2] || words[i + 3] !== magic[3] || words[i + 4] !== seed >>> 0) continue;
      const base = i * 4 - STATUS_AT;
      if (base >= 0 && base + EWRAM_SIZE + IWRAM_SIZE <= heap.byteLength) out.push(base);
    }
  }
  return out;
}

export function createLiveMemory(emu, seed, { wait = sleep, now = () => performance.now() } = {}) {
  let base = -1;
  let searchMs = null;
  // Se pide cada vez: el montón puede crecer y cambiar de buffer.
  const heap = () => emu.getEmscriptenModule().HEAPU8;

  function offset(addr, len) {
    if (base >= 0 && addr >= EWRAM && addr + len <= EWRAM + EWRAM_SIZE) return base + (addr - EWRAM);
    if (base >= 0 && addr >= IWRAM && addr + len <= IWRAM + IWRAM_SIZE) return base + EWRAM_SIZE + (addr - IWRAM);
    throw new Error(t('runner.outOfRam', { addr: addr.toString(16) }));
  }

  const read = (addr, len) => heap().subarray(offset(addr, len), offset(addr, len) + len);
  const u8 = (addr) => heap()[offset(addr, 1)];
  const u16 = (addr) => { const h = heap(); const at = offset(addr, 2); return h[at] | (h[at + 1] << 8); };
  const u32 = (addr) => u32At(heap(), offset(addr, 4));

  return {
    read,
    u8,
    u16,
    u32,
    get ready() { return base >= 0; },
    /** Lo que tardó la última búsqueda en el montón (ms), para medir. */
    get searchMs() { return searchMs; },
    frame: () => u32(ADDR.frame),
    keys: () => u16(ADDR.keys) & 0x3ff,
    mainFunc: () => u32(ADDR.mainFunc), // con el bit de Thumb, como en resume-roms.js
    inBattle: () => (u8(ADDR.battleFlags) & 2) !== 0,
    status: () => ({ seed: u32(ADDR.status + 16), phase: u8(ADDR.status + 20), result: u8(ADDR.status + 21) }),
    /** Busca la copia viva. false si aún no está (juego recién arrancado o en pausa). */
    async locate() {
      base = -1;
      const started = now();
      const bases = findBases(heap(), seed);
      searchMs = now() - started;
      if (!bases.length) return false;
      const counter = (b) => u32At(heap(), b + EWRAM_SIZE + (ADDR.frame - IWRAM));
      const before = bases.map(counter);
      await wait(150);
      const live = bases.filter((b, i) => counter(b) > before[i] && counter(b) - before[i] < 600);
      if (live.length !== 1) return false;
      [base] = live;
      return true;
    },
  };
}
