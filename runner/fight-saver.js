// Sigue el combate fotograma a fotograma: lleva el diario de pulsaciones, pide los save states y, al volver,
// repite el diario. Se engancha a Module.postMainLoop (se llama tras cada fotograma, también a x2).
//
// Coste por fotograma: unas lecturas del montón. El save state va por la fila de siempre; comprimir, el
// SHA-256 y el almacén quedan fuera del camino del fotograma.

import { unwrapSaveState } from './archive-party.js';
import { ADDR, u32At } from './live-memory.js';
import {
  KEY_NAMES, emptyJournal, keysAt, noteKeys, rebase, replayDone,
} from './fight-journal.js';
import { busy, inTurn } from './save-state-queue.js';
import { sha256Hex } from './resume-roms.js';

const PERIODIC_FRAMES = 1800;
const JOURNAL_MS = 250;
const RETRY_FRAMES = 30; // sin intento apuntado todavía, o si el almacén falla
export const SAVE_TIMEOUT_MS = 3000; // con las lecturas del final tiene que caber en CLOSE_WAIT_MS
const LOAD_FRAMES = 600;

const pipe = async (bytes, stream) => new Uint8Array(
  await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer(),
);
export const gzip = (bytes) => pipe(bytes, new CompressionStream('gzip'));
export const gunzip = (bytes) => pipe(bytes, new DecompressionStream('gzip'));

const u32 = (mem, addr) => u32At(mem.read(addr, 4));

/** Lo que dice un save state de sí mismo. */
export function readState(bytes) {
  const mem = unwrapSaveState(bytes);
  return {
    mem,
    frame: u32(mem, ADDR.frame),
    seed: u32(mem, ADDR.status + 16),
    result: mem.read(ADDR.status + 21, 1)[0],
    inBattle: (mem.read(ADDR.battleFlags, 1)[0] & 2) !== 0,
  };
}

/**
 * Lo propio del juego que se está siguiendo. Por defecto, los dailies (semilla y bloque de estado);
 * Mundo de Campeones trae el suyo (mundo/fight.js).
 *  - inspect(bytes)  de un save state: { ok, frame, turn }; ok: sirve para seguir desde él
 *  - canSave()       ahora se puede pedir un estado
 *  - isLoaded()      el estado cargado ya está en la RAM (además del fotograma)
 *  - result()        con valor, la repetición acaba
 *  - extra()         campos propios del registro
 */
export function dailyGame({ live, seed, turnAt = null }) {
  return {
    inspect(bytes) {
      const info = readState(bytes);
      const ok = info.seed === seed >>> 0 && !info.result && info.inBattle;
      return { ok, frame: info.frame, turn: ok && turnAt ? info.mem.read(turnAt, 1)[0] + 1 : null };
    },
    canSave() {
      if (!live.inBattle()) return false;
      const status = live.status();
      return !(status.result || status.phase < 1 || status.phase > 2);
    },
    isLoaded: () => live.inBattle() && live.status().seed === seed >>> 0,
    result: () => live.status().result,
    extra: () => ({ seed: seed >>> 0 }),
  };
}

/**
 * @param {object} opts
 * @param {object} opts.emu        emulador en marcha
 * @param {object} opts.live       createLiveMemory, ya localizada
 * @param {number} opts.seed
 * @param {{choose: number, chosen: number}} opts.rom  runner/resume-roms.js
 * @param {object} opts.saved      createSavedFights
 * @param {string} opts.key
 * @param {() => object|null} opts.meta  datos de la partida para el guardado; null: aún no se puede
 * @param {number|null} [opts.turnAt]    dirección de battleTurnCounter
 * @param {object} [opts.game]            lo propio del juego (dailyGame)
 */
export function createFightSaver({
  emu, live, seed, rom, saved, key, meta, turnAt = null, game = dailyGame({ live, seed, turnAt }),
}) {
  let mode = 'record'; // 'loading' | 'replay' | 'record' | 'off'
  let journal = emptyJournal();
  let dirty = false;
  let flushed = 0;
  let lastFrame = null;
  let prevFunc = 0;
  let wantSave = false;
  let saving = false;
  let savedFrame = null; // null: todavía no hay estado guardado
  let notBefore = 0;
  let held = 0;
  let replay = null;
  let unhook = null;
  const timings = []; // ms de cada guardado, para medir

  function press(keys) {
    for (let i = 0; i < KEY_NAMES.length; i += 1) {
      if (!(((keys ^ held) >> i) & 1)) continue;
      try { (keys >> i) & 1 ? emu.pressDown(KEY_NAMES[i]) : emu.pressUp(KEY_NAMES[i]); } catch { /* sin mapa de esa tecla */ }
    }
    held = keys;
  }

  function flush() {
    if (mode !== 'record' || savedFrame === null || !dirty) return;
    dirty = false;
    flushed = performance.now();
    journal.rev = (journal.rev ?? 0) + 1;
    saved.journal(key, journal);
  }

  async function save() {
    saving = true;
    const startedAt = performance.now();
    try {
      const data = meta();
      const { state } = await inTurn(emu, () => emu.saveState(), SAVE_TIMEOUT_MS);
      if (mode !== 'record' || !data) return;
      const bytes = new Uint8Array(await state.arrayBuffer());
      const info = game.inspect(bytes);
      if (!info.ok) return;
      const packed = await gzip(bytes);
      const record = {
        v: 1,
        ...data,
        ...game.extra(),
        id: crypto.randomUUID(),
        prevId: journal.id,
        frame: info.frame,
        turn: info.turn,
        sha: await sha256Hex(packed),
        state: packed,
      };
      if (mode !== 'record') return;
      if (!(await saved.save(key, record, journal)) || mode !== 'record') {
        notBefore = (lastFrame ?? 0) + PERIODIC_FRAMES;
        return;
      }
      journal = rebase(journal, record.id, record.frame);
      savedFrame = record.frame;
      dirty = true;
      flush();
      timings.push({ ms: Math.round(performance.now() - startedAt), bytes: bytes.length, packed: packed.length, frame: info.frame });
    } catch (err) {
      console.warn('partida: no se pudo guardar', err);
      notBefore = (lastFrame ?? 0) + RETRY_FRAMES * 10;
    } finally {
      saving = false;
    }
  }

  function record(frame) {
    if (noteKeys(journal, frame, live.keys())) dirty = true;
    journal.seen = frame;
    const func = live.mainFunc();
    if (func === rom.chosen && prevFunc !== rom.chosen) { wantSave = true; notBefore = 0; }
    prevFunc = func;
    // La pulsación se escribe en el acto; lo visto sin pulsar, cada cuarto de segundo.
    if (dirty || performance.now() - flushed >= JOURNAL_MS) {
      dirty = true;
      flush();
    }
    if (saving || frame < notBefore) return;
    if (!wantSave && savedFrame !== null && frame - savedFrame < PERIODIC_FRAMES) return;
    if (document.hidden || busy(emu) || !game.canSave()) return;
    if (!meta()) { notBefore = frame + RETRY_FRAMES; return; }
    wantSave = false;
    void save();
  }

  function finishReplay(frame) {
    journal = { ...journal, entries: journal.entries.filter(([f]) => f <= frame), seen: frame };
    press(0);
    mode = 'record';
    prevFunc = live.mainFunc();
    const { onDone } = replay;
    replay = null;
    onDone();
  }

  function frameDone() {
    if (mode === 'off') return;
    const frame = live.frame();
    if (frame === lastFrame) return; // en pausa
    lastFrame = frame;
    if (mode === 'record') { record(frame); return; }
    if (mode === 'loading') {
      // El juego recién arrancado no está en combate: cuando lo está y en ese fotograma, ya es el estado.
      if (game.isLoaded() && Math.abs(frame - replay.from) <= 3) {
        mode = 'replay';
        prevFunc = live.mainFunc();
        replay.onLoaded();
      } else {
        replay.waited += 1;
        if (replay.waited > LOAD_FRAMES) {
          const { onFail } = replay;
          mode = 'off';
          press(0);
          onFail();
        }
        return;
      }
    }
    const func = live.mainFunc();
    const menuOpened = func === rom.choose && prevFunc !== rom.choose;
    prevFunc = func;
    if (replayDone({ frame, journal, menuOpened, result: game.result() })) finishReplay(frame);
    else press(keysAt(journal, frame + 1));
  }

  const onHidden = () => { if (document.hidden) { dirty = true; flush(); } };
  const onPageHide = () => { dirty = true; flush(); };

  function attach() {
    const module = emu.getEmscriptenModule();
    const before = module.postMainLoop;
    let active = true;
    module.postMainLoop = (...args) => {
      before?.(...args);
      if (!active) return;
      try { frameDone(); /*@test*/ } catch (err) {
        console.warn('partida: fallo en el gancho', err);
        const pending = mode === 'loading' || mode === 'replay';
        mode = 'off';
        // A mitad de seguirlo: se avisa (sin derrota) y se suelta el mando.
        if (pending) { press(0); replay?.onLost(); }
      }
    };
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onPageHide);
    unhook = () => {
      active = false;
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onPageHide);
    };
  }

  attach();

  return {
    timings,
    get mode() { return mode; },
    /** Hay un estado escrito del que seguir. */
    get stored() { return savedFrame !== null; },
    /** Carga el estado y repite el diario. El diario guardado no cambia hasta que acaba. */
    async resume({ record: from, journal: kept }, {
      onLoaded, onDone, onFail, onLost,
    }) {
      mode = 'off';
      const state = await gunzip(from.state);
      if (!unhook) return; // cerrada mientras se descomprimía
      journal = rebase(kept, from.id, from.frame);
      savedFrame = from.frame;
      lastFrame = null;
      replay = {
        from: from.frame, waited: 0, onLoaded, onDone, onFail, onLost,
      };
      press(keysAt(journal, from.frame + 1));
      mode = 'loading';
      await emu.loadState(new Blob([state]));
    },
    /** Fin de la partida: no se escribe ni se pulsa nada más. */
    stop() {
      if (mode === 'loading' || mode === 'replay') press(0);
      mode = 'off';
      unhook?.();
      unhook = null;
    },
  };
}
