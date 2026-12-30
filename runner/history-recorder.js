// Conecta los avisos de runner/daily.js con el historial por día.
// - Al empezar el combate: guarda el pendiente y lee el equipo de la RAM (con reintentos).
// - Al registrar el resultado: crea el día con el equipo del pendiente; si no lo tenía,
//   intenta leerlo en ese momento (respaldo).
// - Al registrar un resultado de combate: lee su final (runner/battle-end.js) en ese momento,
//   antes de que el juego cierre la partida, y lo guarda en el día: turnos, vivos y rivales
//   tumbados (ganado o perdido) y, si se ha ganado, los PS finales.
// Igual para todos los dailies: el lector sale del manifest (runner/history-team.js).
// - Variante del rival (runner/rival-variant.js): al empezar el combate, con reintentos; si no
//   llegó, al registrar el resultado, solo del mismo emulador.
// Un fallo aquí nunca afecta a stats ni a la partida.

import { dayOf, historyKeyFor, pendingOf } from './history.js';
import { MODE_DAILY, normalizeMode } from './game-mode.js';
import {
  configureHistory,
  hydrateHistoryFromDisk,
  migrateHistoryFromStats,
  startBattle,
  recordBattleResult,
  attachTeam,
  attachFinal,
  attachFight,
  attachRival,
  settleAbandonedHistory,
  loadHistory,
} from './history-store.js';
import { teamReaderFor, readTeamFromEmulator } from './history-team.js';
import { unwrapSaveState } from './archive-party.js';
import { battleEndLayout, readBattleEndFromMemory, readFightFromMemory, rivalsLayout } from './battle-end.js';
import { rivalLayout, readRivalFromMemory } from './rival-variant.js';
import { warnRomCoverage } from './rom-coverage.js';

async function snapshotFromEmulator(emu) {
  const { state } = await emu.saveState();
  return unwrapSaveState(new Uint8Array(await state.arrayBuffer()));
}

/**
 * Lo más que se espera al save state del final antes de cerrar el emulador o de enviar el resultado sin
 * sus datos. Cubre el peor caso: una lectura anterior colgada y dos intentos del final (3 s cada uno).
 * En un equipo normal el final llega mucho antes y no se espera nada.
 */
export const CLOSE_WAIT_MS = 10_000;
const FINAL_TRIES = 2;

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// El emulador no admite dos save states a la vez: uno de los dos no responde nunca. Las lecturas de una misma
// partida van en fila y con tiempo límite, para que una que se cuelgue no se lleve por delante a las demás.
const queues = new WeakMap();
function inTurn(emu, read, ms) {
  const job = (queues.get(emu) ?? Promise.resolve()).then(() => withTimeout(read(), ms));
  queues.set(emu, job.catch(() => null));
  return job;
}

/**
 * @param {object} opts
 * @param {object} opts.manifest            manifest del juego
 * @param {() => object|null} opts.getEmulator  emulador en marcha (o null)
 * @param {(date: string) => number} opts.seedFor  semilla del daily de esa fecha
 * @param {() => Promise<object|null>} opts.loadSymbols  símbolos de RAM del pack
 * @param {object|null} [opts.diskMirror]   espejo en disco (escritorio)
 * @param {() => object|null} [opts.getPackRef]  referencia del pack v2 (packRef) para guardar en cada día;
 *   null o ausente con un pack v1: no se guarda nada y el historial queda como siempre
 * @param {(e: {date: string}) => void} [opts.onTeamSaved]  se guardó el equipo de un día (puede llegar tarde)
 */
function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`sin respuesta en ${ms} ms`)), ms); }), // i18n-ok: error interno, solo consola
  ]).finally(() => clearTimeout(timer));
}

export function createHistoryRecorder({
  manifest,
  getEmulator,
  seedFor,
  loadSymbols,
  diskMirror = null,
  getPackRef = null,
  readTeam = readTeamFromEmulator,
  snapshotMemory = snapshotFromEmulator,
  now = () => Date.now(),
  retries = 5,
  retryMs = 1000,
  onTeamSaved = null,
  finalTimeoutMs = 3000,
}) {
  const content = manifest?.contentVersion || null;
  const reader = teamReaderFor(manifest);
  let enabled = false;
  let symbolsPromise = null;
  const capturing = new Map();
  const packOf = () => {
    try { return getPackRef?.() ?? null; } catch { return null; }
  };

  function symbols() {
    symbolsPromise ??= Promise.resolve()
      .then(() => loadSymbols?.())
      .then((syms) => {
        // ROM que el launcher no conoce: se avisa en consola en vez de dejar turnos y rival en
        // null en silencio (rom-coverage.js; nunca lanza).
        warnRomCoverage(reader, syms, manifest?.name || manifest?.id || '', undefined, manifest);
        if (!syms) symbolsPromise = null; // no se da por perdido: la próxima lectura los vuelve a pedir
        return syms;
      })
      .catch((err) => {
        console.warn('Historial: sin símbolos para leer el equipo', err);
        symbolsPromise = null;
        return null;
      });
    return symbolsPromise;
  }

  // Clave de las lecturas en curso: la fecha sola para daily (como siempre), con el modo para los demás.
  const slot = (date, mode) => (mode === MODE_DAILY ? date : `${mode}:${date}`);

  async function capture(date, mode) {
    // Siempre el mismo emulador: si entre reintentos se cerró la partida y se abrió otra
    // (p. ej. una práctica del archivo), no se lee: ese equipo no es el del día.
    const emu = getEmulator();
    if (!emu) return null;
    const syms = await symbols();
    if (!syms) return null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (getEmulator() !== emu) return null;
      let team = null;
      try {
        team = await inTurn(emu, async () => readTeam(emu, { reader, symbols: syms, seed: seedFor(date) }), finalTimeoutMs);
      } catch (err) {
        console.warn('Historial: no se pudo leer el equipo', err);
      }
      if (getEmulator() !== emu) return null; // cambió mientras se leía
      if (team) {
        attachTeam(date, team, 'rom', syms.romSha256 ?? null, mode, packOf());
        try { onTeamSaved?.({ date }); } catch (err) { console.warn('Historial: aviso de equipo guardado', err); }
        return team;
      }
      if (attempt < retries) await sleep(retryMs);
    }
    return null;
  }

  // Final del combate. La memoria se copia nada más llegar el resultado (el juego cierra
  // la partida poco después); el emparejamiento con el equipo se hace luego, cuando esté.
  async function captureFinal(date, mode, { won, withFight }) {
    const emu = getEmulator();
    if (!emu) return null;
    const syms = await symbols();
    const layout = battleEndLayout(reader, syms, manifest);
    if (!layout || getEmulator() !== emu) return null;
    // La copia sale de este emulador: vale aunque su partida se haya cerrado mientras llegaba (PC lento).
    let mem = null;
    for (let attempt = 0; !mem && attempt < FINAL_TRIES && getEmulator() === emu; attempt++) {
      try {
        // Con tiempo límite: si el emulador se cierra a mitad del save state y este no responde,
        // la captura no debe quedarse colgada (bloquearía idle()). Un save state anterior que siga
        // colgado puede quedarse con la respuesta de este: por eso se pide una segunda vez.
        mem = await inTurn(emu, async () => snapshotMemory(emu), finalTimeoutMs);
      } catch (err) {
        console.warn('Historial: no se pudo leer el final del combate', err);
      }
    }
    const current = getEmulator();
    if (!mem || (current && current !== emu)) return null; // con otra partida ya en marcha no se toca nada
    await capturing.get(slot(date, mode))?.catch(() => null);
    let final = null;
    if (won) {
      const team = dayOf(loadHistory(), date, mode)?.team ?? null;
      try {
        final = readBattleEndFromMemory(mem, layout, team);
      } catch (err) {
        console.warn('Historial: final del combate ilegible', err);
      }
      if (final) attachFinal(date, final, mode);
    }
    if (withFight) {
      try {
        const fight = readFightFromMemory(mem, layout, { won, rivalParties: rivalsLayout(syms, manifest) });
        if (fight) attachFight(date, fight, mode);
      } catch (err) {
        console.warn('Historial: resumen del combate ilegible', err);
      }
    }
    return final;
  }

  // Variante del rival: el equipo rival entra en la RAM al empezar el combate, quizá un poco
  // después del aviso; se reintenta como el equipo propio. Siempre el mismo emulador.
  async function captureRival(date, mode) {
    const emu = getEmulator();
    if (!emu) return null;
    const syms = await symbols();
    const layout = rivalLayout(reader, syms, manifest);
    if (!layout) return null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (getEmulator() !== emu) return null;
      let rival = null;
      try {
        const mem = await inTurn(emu, async () => snapshotMemory(emu), finalTimeoutMs);
        if (getEmulator() !== emu) return null;
        rival = readRivalFromMemory(mem, layout);
      } catch (err) {
        console.warn('Historial: no se pudo leer el rival', err);
      }
      if (rival) {
        attachRival(date, rival, syms?.romSha256 ?? null, mode, packOf());
        return rival;
      }
      if (attempt < retries) await sleep(retryMs);
    }
    return null;
  }

  function trackRival(date, mode) {
    if (!enabled || !reader) return Promise.resolve(null);
    const key = `rival:${slot(date, mode)}`;
    if (!capturing.has(key)) {
      const job = captureRival(date, mode)
        .catch((err) => { console.warn('Historial: no se pudo guardar el rival', err); return null; })
        .finally(() => capturing.delete(key));
      capturing.set(key, job);
    }
    return capturing.get(key);
  }

  function trackFinal(date, mode, what) {
    const key = `final:${slot(date, mode)}`;
    if (!capturing.has(key)) {
      const job = captureFinal(date, mode, what)
        .catch((err) => { console.warn('Historial: no se pudo guardar el final del combate', err); return null; })
        .finally(() => capturing.delete(key));
      capturing.set(key, job);
    }
    return capturing.get(key);
  }

  /** Lee el equipo de esa fecha una sola vez a la vez; las llamadas repetidas comparten la lectura. */
  function captureTeam(date, mode) {
    if (!enabled || !reader) return Promise.resolve(null);
    const key = slot(date, mode);
    if (!capturing.has(key)) {
      const job = capture(date, mode)
        .catch((err) => { console.warn('Historial: no se pudo guardar el equipo', err); return null; })
        .finally(() => capturing.delete(key));
      capturing.set(key, job);
    }
    return capturing.get(key);
  }

  // Espera (con tope) a las lecturas en curso de esas claves. Nunca lanza.
  async function settled(keys, timeoutMs) {
    const pending = keys.map((k) => capturing.get(k)).filter(Boolean);
    if (!pending.length) return;
    let timer;
    await Promise.race([
      Promise.allSettled(pending),
      new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); }),
    ]);
    clearTimeout(timer);
  }

  const intOrNull = (n) => (Number.isInteger(n) ? n : null);

  return {
    /**
     * Pide los símbolos antes de jugar, para no esperar por ellos con el combate ya empezado.
     * Nunca lanza, y a los `timeoutMs` deja seguir (se usarán en cuanto lleguen).
     */
    async prepare({ timeoutMs = 5000 } = {}) {
      if (!enabled || !reader) return;
      let timer;
      await Promise.race([symbols(), new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); })]);
      clearTimeout(timer);
    },

    /** Carga el historial (local + disco) y migra el último día de stats. Antes de settleAbandonedGame. */
    async ready(stats) {
      try {
        configureHistory({ key: historyKeyFor(manifest), game: manifest.id, diskMirror });
        await hydrateHistoryFromDisk();
        // El día migrado puede ser de otra versión del pack: content queda sin saber.
        migrateHistoryFromStats(stats, { content: null });
        enabled = true;
      } catch (err) {
        enabled = false;
        console.warn('Historial desactivado en esta sesión', err);
      }
      return enabled;
    },

    onBattleStarted({ date, mode: rawMode }) {
      if (!enabled) return;
      const mode = normalizeMode(rawMode);
      const { history } = startBattle(date, { at: now(), content, mode, pack: packOf() });
      captureTeam(date, mode);
      // Solo si este combate es el intento del día (hay pendiente suyo): si la fecha ya tiene un
      // día (p. ej. importado de otro PC), la variante de aquí no es la de ese intento.
      if (pendingOf(history, mode)?.date === date && !dayOf(history, date, mode)) trackRival(date, mode);
    },

    onRecorded({ date, mode: rawMode, won, end, dayNumber, streak }) {
      if (!enabled) return;
      const mode = normalizeMode(rawMode);
      const { history, added } = recordBattleResult(date, { mode, result: won ? 'won' : 'lost', end, at: now(), content, dayNumber, streak, pack: packOf() });
      const saved = dayOf(history, date, mode);
      // Final del combate: solo de uno recién terminado (no de días que se cierran al volver a
      // abrir el launcher, cuando ya no hay partida). El resumen, además, solo si este resultado
      // es el que ha creado el día. Va el primero de la fila: el juego cierra la partida enseguida.
      const justEnded = end === 'battle' && saved?.result === (won ? 'won' : 'lost');
      const withFight = justEnded && added && !saved.fight;
      if (withFight || (justEnded && won && !saved.final)) trackFinal(date, mode, { won, withFight });
      // Respaldo: si el día se quedó sin equipo y aún hay partida, leerlo ahora.
      if (!saved?.team && end !== 'abandoned') captureTeam(date, mode);
      if (added && !saved?.rival && end !== 'abandoned') trackRival(date, mode);
    },

    /** Cierra como abandonada la partida a medias de ese modo (solo la suya). Al arrancar, tras ready(). */
    settleAbandoned(mode = MODE_DAILY) {
      if (!enabled) return null;
      try {
        return settleAbandonedHistory(normalizeMode(mode));
      } catch (err) {
        console.warn('Historial: no se pudo cerrar la partida abandonada', err);
        return null;
      }
    },

    /**
     * Datos de la victoria para el ranking: espera (con tope, sin lanzar nunca) a las lecturas en
     * curso del equipo y del final de esa fecha, y devuelve { team, turns, aliveCount, rivals }.
     * Todo null si el historial está desactivado o el dato no está o no es fiable.
     */
    async winData(date, { timeoutMs = CLOSE_WAIT_MS } = {}) {
      const empty = { team: null, turns: null, aliveCount: null, rivals: null };
      if (!enabled) return empty;
      try {
        await settled([date, `final:${date}`], timeoutMs);
        const day = loadHistory().days[date];
        if (!day) return empty;
        const ids = Array.isArray(day.team) ? day.team.map((m) => m?.id) : [];
        const team = ids.length === 6 && ids.every((n) => Number.isInteger(n) && n >= 1) ? ids : null;
        const turns = intOrNull(day.final?.turns);
        let aliveCount = null;
        const hp = day.final?.hp;
        if (Array.isArray(hp) && hp.length && hp.every((m) => m && Number.isInteger(m.hp))) {
          aliveCount = hp.filter((m) => m.hp > 0).length;
        }
        return { team, turns, aliveCount, rivals: intOrNull(day.fight?.rivals) };
      } catch (err) {
        console.warn('Historial: no se pudieron leer los datos de la victoria', err);
        return empty;
      }
    },

    /**
     * Resumen del combate de esa fecha y modo, ganado o perdido: espera (con tope, sin lanzar
     * nunca) a la lectura en curso y devuelve { turns, aliveCount, rivals }, null en lo que falte.
     */
    async fightData(date, mode = MODE_DAILY, { timeoutMs = CLOSE_WAIT_MS } = {}) {
      const empty = { turns: null, aliveCount: null, rivals: null };
      if (!enabled) return empty;
      try {
        const m = normalizeMode(mode);
        await settled([`final:${slot(date, m)}`], timeoutMs);
        const fight = dayOf(loadHistory(), date, m)?.fight;
        return { turns: intOrNull(fight?.turns), aliveCount: intOrNull(fight?.alive), rivals: intOrNull(fight?.rivals) };
      } catch (err) {
        console.warn('Historial: no se pudo leer el resumen del combate', err);
        return empty;
      }
    },

    /** Espera (con tope) a la lectura en curso del final de ese día, para que la tarjeta salga con él. */
    async finalSettled(date, mode = MODE_DAILY, { timeoutMs = 1500 } = {}) {
      const job = capturing.get(`final:${slot(date, normalizeMode(mode))}`);
      if (!job) return;
      let timer;
      await Promise.race([job, new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); })]);
      clearTimeout(timer);
    },

    /** Antes de cerrar el emulador: que el final del combate en curso termine de leerse (con tope). */
    async beforeClose(date, mode = MODE_DAILY, { timeoutMs = CLOSE_WAIT_MS } = {}) {
      await settled([`final:${slot(date, normalizeMode(mode))}`], timeoutMs);
    },

    /** Espera a que terminen las lecturas en curso, sin empezar ninguna (tests y cierre). */
    async idle() {
      while (capturing.size) await Promise.allSettled([...capturing.values()]);
    },
  };
}
