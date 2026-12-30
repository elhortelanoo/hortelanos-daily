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
import { dayOf, pendingOf } from './history.js';
import { addDays } from './daily.js';

const MODES = [MODE_DAILY, MODE_LLORON];
const LOCATE_EVERY_MS = 500;
const LOCATE_SLOW_MS = 3000; // tras LOCATE_TRIES: un PC muy lento tarda más de un minuto en arrancar
const LOCATE_TRIES = 60;
const FOUND_TRIES = 600; // siguiendo un combate, con la página a la vista: un minuto largo y se avisa
const CHECK_TRIES = 3; // al abrir, antes de decir que no se ha podido comprobar
const CHECK_RETRY_MS = 800;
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

/** ¿Ese día y modo ya tienen resultado? */
function resolved({ date, mode, attempt, stats, history }) {
  return Boolean(attempt?.result)
    || (mode === MODE_DAILY && stats?.lastPlayed === date)
    || Boolean(history?.days && dayOf(history, date, mode));
}

const pendingDate = (mode, stats, history) => (mode === MODE_DAILY ? stats?.pending : null) ?? pendingOf(history, mode)?.date ?? null;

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
 * @param {() => {date: string, lang: string, stats: object, history: object|null}} deps.context  lo de ahora,
 *   releído: la portada puede llevar horas abierta
 */
export function createResumeFight({
  gameId, attempt, symbols, emulator, onResume, onSurrender, onRestore = () => {},
  saved = createSavedFights(), locks = globalThis.navigator?.locks ?? null, roms = loadResumeRoms,
  context = null, retryMs = CHECK_RETRY_MS,
}) {
  const enabled = supported(locks) && saved.available;
  const offers = new Map(); // modo → { record, journal }
  const elsewhere = new Set(); // modos con la partida abierta en otra pestaña
  const unknown = new Map(); // modo → fecha: hay rastro de un combate y no se ha podido mirar
  const held = new Set(); // 'fecha|modo' que no se toca
  let day = null;
  let booted = null; // lo que se miró al abrir, si no hay `context`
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

  const now = () => (context ? context() : booted);

  /** Qué hay guardado: 'none', 'bad' (no vale), 'ok' o 'unknown' (no se ha podido mirar). */
  async function inspect(date, mode, { lang, stats, history }) {
    const found = await saved.load(fightKey(gameId, date, mode));
    if (found === undefined) return { status: 'unknown' };
    if (!found) return { status: 'none' };
    const known = await roms();
    if (!known) return { status: 'unknown' };
    const expected = (await symbols())?.symbols?.romSha256 ?? null;
    let problem = savedProblem({
      record: found.record, gameId, date, mode, lang, romSha: expected, attempt: attempt(date, mode), stats, history, roms: known,
    });
    if (!problem && !found.journal) problem = 'sin-diario';
    if (!problem && !(await intact(found.record))) problem = 'dañada';
    return problem ? { status: 'bad', problem } : { status: 'ok', found };
  }

  /** ¿Algo de ese día y modo se quedaría sin cerrar o se perdería? */
  function unfinished(date, mode, { stats, history }) {
    const entry = attempt(date, mode);
    if (resolved({ date, mode, attempt: entry, stats, history })) return false;
    return Boolean(entry) || pendingDate(mode, stats, history) === date || saved.hasJournal(fightKey(gameId, date, mode));
  }

  /** Días anteriores (u otros) de ese modo que aún pueden tener algo abierto. */
  function otherDays(date, mode, { stats, history }, keys = []) {
    const days = new Set([addDays(date, -1), pendingDate(mode, stats, history)]);
    for (const key of keys) {
      const [game, when, of] = String(key).split('|');
      if (game === gameId && of === mode) days.add(when);
    }
    days.delete(date);
    days.delete(null);
    return [...days];
  }

  function keepElsewhere(date, mode, keep) {
    keep.add(mode);
    elsewhere.add(mode);
    held.add(`${date}|${mode}`);
    watchRelease(fightKey(gameId, date, mode));
  }

  /**
   * Antes de dar nada por abandonado. Devuelve los modos cuya partida no se cierra: la que se puede seguir,
   * la que está abierta en otra pestaña (del día que sea) y la que no se ha podido comprobar.
   */
  async function boot({ date, lang, stats, history }) {
    const keep = new Set();
    day = date;
    booted = { date, lang, stats, history };
    if (!enabled) return keep;
    const ctx = booted;
    const listed = await saved.keys();
    const keys = listed ?? [];
    for (const mode of MODES) {
      try {
        // Otros días: si la partida sigue abierta en otra pestaña (pasó la medianoche) no se toca nada.
        let open = false;
        for (const other of otherDays(date, mode, ctx, keys)) {
          const key = fightKey(gameId, other, mode);
          if (await takenElsewhere(key)) {
            if (unfinished(other, mode, ctx)) { keepElsewhere(other, mode, keep); open = true; }
          } else if (keys.includes(key)) void saved.remove(key);
        }
        if (open) continue;
        const key = fightKey(gameId, date, mode);
        if (await takenElsewhere(key)) { keepElsewhere(date, mode, keep); continue; }
        // El almacén no contesta y no hay rastro de un combate: no se hace esperar a quien solo viene a jugar.
        if (!listed && !unfinished(date, mode, ctx)) continue;
        let result = await inspect(date, mode, ctx);
        for (let i = 1; result.status === 'unknown' && i < CHECK_TRIES; i += 1) {
          await sleep(retryMs);
          result = await inspect(date, mode, ctx);
        }
        if (result.status === 'bad') {
          console.warn(`partida a medias descartada: ${result.problem}`); // i18n-ok: consola
          void saved.remove(key);
        } else if (result.status === 'ok') {
          onRestore(result.found.record);
          offers.set(mode, result.found);
          keep.add(mode);
          held.add(`${date}|${mode}`);
        } else if (result.status === 'unknown' && unfinished(date, mode, ctx)) {
          unknown.set(mode, date);
          keep.add(mode);
          held.add(`${date}|${mode}`);
        }
      } catch (err) {
        console.warn('partida: no se pudo mirar lo guardado', err);
        if (unfinished(date, mode, ctx)) {
          unknown.set(mode, date);
          keep.add(mode);
          held.add(`${date}|${mode}`);
        }
      }
    }
    return keep;
  }

  /** Lo ofrecido sigue igual ahora (con el candado cogido): otra pestaña puede haber jugado entre medias. */
  async function revalidate(found) {
    const { date, mode, id } = found.record;
    const ctx = now();
    if (!ctx || ctx.date !== date) return false;
    const result = await inspect(date, mode, ctx);
    return result.status === 'ok' && result.found.record.id === id
      && (result.found.journal.rev ?? 0) === (found.journal.rev ?? 0) && result.found.journal.seen === found.journal.seen;
  }

  /** Red de seguridad de «Jugar»: true si empezar un combate nuevo pisaría uno sin cerrar. */
  async function blocksNewFight(date, mode) {
    const ctx = now();
    if (!ctx) return false;
    for (const other of otherDays(date, mode, ctx)) {
      if (enabled && await takenElsewhere(fightKey(gameId, other, mode)) && unfinished(other, mode, ctx)) return true;
    }
    const entry = attempt(date, mode);
    if (resolved({ date, mode, attempt: entry, ...ctx })) return false;
    if (entry || pendingDate(mode, ctx.stats, ctx.history) === date) return true;
    if (!enabled) return false;
    const key = fightKey(gameId, date, mode);
    const found = await saved.load(key);
    return found === undefined ? saved.hasJournal(key) : Boolean(found);
  }

  function paint(boss) {
    const box = $('resume');
    const other = shown && elsewhere.has(shown);
    const found = shown && !other && offers.get(shown);
    const unsure = shown && !other && unknown.has(shown);
    box.hidden = !found && !other && !unsure;
    if (box.hidden) return;
    if (boss) box.dataset.boss = boss;
    box.dataset.step = other ? 'other' : asking ? 'sure' : 'ask';
    $('resume-title').textContent = t(other ? 'runner.resumeOtherTab' : unsure ? 'runner.resumeUnknown' : 'runner.resumeTitle');
    $('resume-text').textContent = other ? '' : asking ? t('runner.resumeSure') : unsure ? t('runner.resumeUnknownText')
      : t(found.record.turn ? 'runner.resumeText' : 'runner.resumeTextNoTurn', { boss: boss ?? box.dataset.boss, n: found.record.turn });
    const go = $('resume-go');
    const label = unsure ? 'runner.resumeRetry' : 'runner.resumeGo';
    if (go?.dataset) go.dataset.i18n = label;
    if (go) go.textContent = t(label);
  }

  async function press(button, work, surrender = false) {
    const mode = shown;
    const found = offers.get(mode) ?? (unknown.has(mode) ? { record: { date: unknown.get(mode), mode }, unsure: true } : null);
    if (!found) return;
    const { date } = found.record;
    button.disabled = true;
    try {
      if (!(await claim(date, mode))) {
        offers.delete(mode);
        unknown.delete(mode);
        elsewhere.add(mode);
        watchRelease(fightKey(gameId, date, mode));
        paint();
        return;
      }
      // «Rendirme» sobre una portada vieja: si ya no es lo mismo, se recarga. («Seguir» lo mira startRun.)
      const stale = surrender && (found.unsure
        ? resolved({ date, mode, attempt: attempt(date, mode), ...now() }) : !(await revalidate(found)));
      if (stale) location.reload();
      else await work(found);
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
    on('resume-go', (b) => { if (unknown.has(shown)) location.reload(); else void press(b, onResume); });
    on('resume-quit', () => { asking = true; paint(); $('resume-no')?.focus(); });
    on('resume-no', () => { asking = false; paint(); });
    on('resume-yes', (b) => { asking = false; void press(b, onSurrender, true); });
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
    revalidate,
    blocksNewFight,
    /** Ese día y modo no se dan por abandonados. */
    holds: (date, mode) => held.has(`${date}|${mode}`),
    /** Hay algo a medias en la portada: no se cambia de idioma ni se vale una copia vieja de la página. */
    get pending() { return offers.size + elsewhere.size + unknown.size > 0; },
    /** Modo con un combate que seguir, para dejarlo elegido al abrir. */
    get offered() { return MODES.find((mode) => offers.has(mode) || unknown.has(mode)) ?? null; },
    get replaying() { return replaying; },
    /** ¿La partida en marcha se puede seguir desde lo guardado? */
    async stored() {
      const found = current && enabled ? await saved.load(current) : null;
      return Boolean(found?.record && found.journal);
    },
    /** Para medir y probar. */
    get saver() { return saver; },

    /** Pinta la portada. true: ocupa el sitio de «Jugar» (y del resultado). */
    render({ date, mode, boss, practice }) {
      // Ha cambiado el día con el aviso a la vista: se vuelve a arrancar, que lo cierra.
      if (day && date !== day && (offers.size || elsewhere.size || unknown.size)) { location.reload(); return true; }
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
      const known = enabled ? await roms() : {};
      if (current !== key) return;
      const rom = known?.[run.romSha];
      if (!rom) { if (found) (known ? onFail : onLost)(); return; }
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
          onLost,
        });
      } catch (err) {
        console.warn('partida: no se pudo poner en marcha', err);
        if (found && emulator() === run.emu) onLost(); // un fallo de aquí no es una derrota
      }
    },

    /** Hay resultado o rendición (ya apuntados): se borra. */
    clear(date, mode) {
      const key = fightKey(gameId, date, mode);
      if (current === key) stopSaver();
      offers.delete(mode);
      unknown.delete(mode);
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
