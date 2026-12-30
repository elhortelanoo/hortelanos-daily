// El combate a medias en la pantalla de juego (docs/COMBATE-A-MEDIAS.md): al abrir decide si hay uno que
// seguir, pinta el aviso de la portada, coge el candado de la partida y pone en marcha el guardado y la
// repetición (runner/fight-saver.js). Si algo de esto no se puede, el launcher sigue como antes.

import { createSavedFights, fightKey, lockName } from '../shared/saved-fight.js';
import { t } from '../shared/i18n.js';
import { createLiveMemory } from './live-memory.js';
import { loadResumeRoms, sha256Hex } from './resume-roms.js';
import { createFightSaver, gunzip, readState } from './fight-saver.js';
import { createInputGate } from './order-tip.js';
import { MODE_DAILY, MODE_LLORON } from './game-mode.js';
import { dayOf } from './history.js';

const MODES = [MODE_DAILY, MODE_LLORON];
const LOCATE_EVERY_MS = 500;
const LOCATE_SLOW_MS = 3000; // tras LOCATE_TRIES: un PC muy lento tarda más de un minuto en arrancar
const LOCATE_TRIES = 60;
const FOUND_TRIES = 600; // siguiendo un combate, con la página a la vista: un minuto largo y se avisa
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Por qué no vale lo guardado, o null si vale. Puro. */
export function savedProblem({ record, gameId, date, mode, lang, romSha, attempt, stats, history, roms }) {
  if (!record || typeof record !== 'object' || record.v !== 1) return 'formato';
  if (record.gameId !== gameId) return 'juego';
  if (record.date !== date) return 'dia';
  if (record.mode !== mode) return 'modo';
  if (record.lang !== lang) return 'idioma';
  if (!roms[record.romSha] || (romSha && record.romSha !== romSha)) return 'rom';
  // Si el navegador se apagó de golpe puede faltar el intento (o el pendiente): se reponen con lo guardado.
  // Lo que no puede haber es un resultado, ni un intento distinto.
  const known = attempt ?? record.attempt;
  if (!record.attemptId || known?.attemptId !== record.attemptId) return 'intento';
  if (attempt?.result) return 'intento-acabado';
  if ((mode === MODE_DAILY && stats?.lastPlayed === date) || (history?.days && dayOf(history, date, mode))) return 'resultado';
  if (![record.seed, record.frame, record.wins, record.battles].every(Number.isInteger)) return 'datos';
  if (typeof record.id !== 'string' || typeof record.sha !== 'string' || !(record.state instanceof Uint8Array)) return 'datos';
  return null;
}

/** El estado guardado es el que se escribió y se puede leer. */
export async function intact(record) {
  try {
    if ((await sha256Hex(record.state)) !== record.sha) return false;
    const info = readState(await gunzip(record.state));
    return info.frame === record.frame && info.seed === record.seed && info.inBattle && !info.result;
  } catch {
    return false;
  }
}

/** Sin candados, sin SHA-256 o sin compresión no hay combate a medias. */
function supported(locks) {
  return Boolean(globalThis.crypto?.subtle && locks && typeof CompressionStream === 'function');
}

/**
 * @param {object} deps
 * @param {string} deps.gameId
 * @param {(date: string, mode: string) => object|null} deps.attempt   intento guardado (attempts.peek)
 * @param {() => Promise<{symbols: object}|null>} deps.symbols
 * @param {() => object|null} deps.emulator
 * @param {(found: object) => void} deps.onResume     «Seguir el combate»
 * @param {(found: object) => void} deps.onSurrender  «Rendirme», ya confirmado
 */
export function createResumeFight({
  gameId, attempt, symbols, emulator, onResume, onSurrender, onRestore = () => {},
  saved = createSavedFights(), locks = globalThis.navigator?.locks ?? null, roms = loadResumeRoms,
}) {
  const enabled = supported(locks) && saved.available;
  const offers = new Map(); // modo → { record, journal }
  const elsewhere = new Set(); // modos con la partida abierta en otra pestaña
  let day = null;
  let lock = null; // { key, release }
  let saver = null;
  let current = null; // clave de la partida que se está guardando
  let gate = null;
  let replaying = false;
  let asking = false; // segundo paso de «Rendirme»
  let shown = null; // modo pintado
  const $ = (id) => document.getElementById(id);

  function release() {
    lock?.release();
    lock = null;
  }

  /** Candado exclusivo de la partida. false si lo tiene otra pestaña. */
  async function claim(date, mode) {
    if (!locks) return true;
    const key = fightKey(gameId, date, mode);
    if (lock?.key === key) return true;
    release();
    try {
      return await new Promise((resolve) => {
        locks.request(lockName(key), { ifAvailable: true }, (held) => {
          if (!held) { resolve(false); return undefined; }
          return new Promise((done) => { lock = { key, release: done }; resolve(true); });
        }).catch(() => resolve(true));
      });
    } catch { return true; }
  }

  async function takenElsewhere(key) {
    if (!locks) return false;
    try { return await locks.request(lockName(key), { ifAvailable: true }, (held) => !held); } catch { return false; }
  }

  /** Cuando la otra pestaña la suelte se vuelve a mirar, si aquí no se está jugando. */
  function watchRelease(key) {
    locks.request(lockName(key), () => {}).then(() => { if (!emulator()) location.reload(); }).catch(() => {});
  }

  /**
   * Antes de dar nada por abandonado. Devuelve los modos cuya partida de hoy no se cierra: la que se puede
   * seguir y la que está abierta en otra pestaña.
   */
  async function boot({ date, lang, stats, history }) {
    const keep = new Set();
    day = date;
    if (!enabled) return keep;
    try {
      const known = await roms();
      for (const key of await saved.keys()) {
        const [game, when] = String(key).split('|');
        if (game === gameId && when !== date) void saved.remove(key);
      }
      for (const mode of MODES) {
        const key = fightKey(gameId, date, mode);
        if (await takenElsewhere(key)) {
          keep.add(mode);
          elsewhere.add(mode);
          watchRelease(key);
          continue;
        }
        const found = await saved.load(key);
        if (!found) continue;
        const expected = (await symbols())?.symbols?.romSha256 ?? null;
        let problem = savedProblem({
          record: found.record, gameId, date, mode, lang, romSha: expected, attempt: attempt(date, mode), stats, history, roms: known,
        });
        if (!problem && !found.journal) problem = 'sin-diario';
        if (!problem && !(await intact(found.record))) problem = 'dañada';
        if (problem) {
          console.warn(`partida a medias descartada: ${problem}`); // i18n-ok: consola
          void saved.remove(key);
        } else {
          onRestore(found.record);
          offers.set(mode, found);
          keep.add(mode);
        }
      }
    } catch (err) {
      console.warn('partida: no se pudo mirar lo guardado', err);
    }
    return keep;
  }

  function paint(boss) {
    const box = $('resume');
    const found = shown && offers.get(shown);
    const other = shown && elsewhere.has(shown);
    box.hidden = !found && !other;
    if (box.hidden) return;
    box.dataset.step = other ? 'other' : asking ? 'sure' : 'ask';
    $('resume-title').textContent = t(other ? 'runner.resumeOtherTab' : 'runner.resumeTitle');
    $('resume-text').textContent = other ? '' : asking ? t('runner.resumeSure')
      : t(found.record.turn ? 'runner.resumeText' : 'runner.resumeTextNoTurn', { boss: boss ?? box.dataset.boss, n: found.record.turn });
    if (boss) box.dataset.boss = boss;
  }

  async function press(button, work) {
    const found = offers.get(shown);
    if (!found) return;
    button.disabled = true;
    try {
      if (await claim(found.record.date, found.record.mode)) await work(found);
      else {
        offers.delete(found.record.mode);
        elsewhere.add(found.record.mode);
        watchRelease(fightKey(gameId, found.record.date, found.record.mode));
        paint();
      }
    } finally {
      button.disabled = false;
    }
  }

  const on = (id, handler) => $(id)?.addEventListener('click', (event) => {
    event.preventDefault();
    event.currentTarget.blur();
    handler(event.currentTarget);
  });
  if (globalThis.document) {
    on('resume-go', (b) => { void press(b, onResume); });
    on('resume-quit', () => { asking = true; paint(); $('resume-no')?.focus(); });
    on('resume-no', () => { asking = false; paint(); });
    on('resume-yes', (b) => { asking = false; void press(b, onSurrender); });
  }

  function dropSaver() {
    saver?.stop();
    saver = null;
    current = null;
  }

  function stopSaver() {
    dropSaver();
    replaying = false;
    gate?.reset();
    const banner = globalThis.document && $('resume-banner');
    if (banner) banner.hidden = true;
  }

  return {
    boot,
    claim,
    /** Modo con un combate que seguir, para dejarlo elegido al abrir. */
    get offered() { return MODES.find((mode) => offers.has(mode)) ?? null; },
    get replaying() { return replaying; },
    /** Para medir y probar. */
    get saver() { return saver; },

    /** Pinta la portada. true: ocupa el sitio de «Jugar» (y del resultado). */
    render({ date, mode, boss, practice }) {
      // Ha cambiado el día con el aviso a la vista: se vuelve a arrancar, que lo cierra.
      if (day && date !== day && (offers.size || elsewhere.size)) { location.reload(); return true; }
      if (shown !== mode) asking = false;
      shown = practice ? null : mode;
      paint(boss);
      return !$('resume').hidden;
    },

    /** La página deja de recibir teclas y mando hasta que acabe la repetición. */
    closeInput() {
      gate ??= createInputGate({ onKey: (event) => event.preventDefault(), onPadConfirm: () => {} });
      replaying = true;
      gate.close();
    },

    /**
     * Partida recién lanzada: localiza la RAM (mientras se explora) y empieza a guardar. Con `found`, además
     * carga el estado y repite. No hay que esperarla para jugar.
     * @param {object} run { emu, seed, date, mode, lang, romSha, wins, battles }
     */
    async watch(run, { found = null, onLoaded = () => {}, onDone = () => {}, onFail = () => {}, onLost = () => {} } = {}) {
      dropSaver(); // sin tocar el mando cortado: lo cortó closeInput() para esta partida
      const key = fightKey(gameId, run.date, run.mode);
      current = key;
      const rom = enabled ? (await roms())[run.romSha] : null;
      if (current !== key) return;
      if (!rom) { if (found) onFail(); return; }
      try {
        const live = createLiveMemory(run.emu, run.seed);
        let ready = false;
        // Mientras la partida siga en marcha no se deja de buscar. Con la página parada no cuenta el intento.
        for (let i = 0; !ready && !(found && i >= FOUND_TRIES);) {
          await sleep(found ? 100 : i < LOCATE_TRIES ? LOCATE_EVERY_MS : LOCATE_SLOW_MS);
          if (emulator() !== run.emu || current !== key) return;
          if (document.hidden) continue;
          ready = await live.locate();
          i += 1;
        }
        const syms = (await symbols())?.symbols;
        if (emulator() !== run.emu || current !== key) return;
        if (!ready) { console.warn('partida: no se encuentra la RAM del juego'); if (found) onLost(); return; }
        offers.delete(run.mode);
        const made = createFightSaver({
          emu: run.emu,
          live,
          seed: run.seed,
          rom,
          saved,
          key,
          turnAt: Number.isInteger(syms?.gBattleResults) ? syms.gBattleResults + 21 : null,
          meta: () => {
            const entry = attempt(run.date, run.mode);
            if (!entry?.attemptId || entry.result) return null;
            return {
              gameId, date: run.date, mode: run.mode, lang: run.lang, romSha: run.romSha,
              attemptId: entry.attemptId, attempt: entry, wins: run.wins, battles: run.battles,
            };
          },
        });
        saver = made;
        saver.searchMs = live.searchMs;
        if (!found) return;
        await made.resume(found, {
          onLoaded: () => { $('resume-banner').hidden = false; onLoaded(); },
          onDone: () => { replaying = false; gate?.open(); $('resume-banner').hidden = true; onDone(); },
          onFail,
        });
      } catch (err) {
        console.warn('partida: no se pudo poner en marcha', err);
        if (found && emulator() === run.emu) onFail();
      }
    },

    /** Hay resultado o rendición (ya apuntados): se borra. */
    clear(date, mode) {
      const key = fightKey(gameId, date, mode);
      if (current === key) stopSaver();
      offers.delete(mode);
      asking = false;
      void saved.remove(key);
    },

    /** La partida se ha cerrado: fuera el gancho y el candado. Lo guardado se queda. */
    detach({ keepLock = false } = {}) {
      stopSaver();
      if (!keepLock) release();
    },
  };
}
