// Lo que se mira antes de pelear: si toca pedir el @ y si ya se ha jugado con él. Sin DOM.

import { MODE_DAILY } from './game-mode.js';

export const ASK_KEY = 'hortelano:ranking-ask'; // último día que salió la pregunta, o «never»
const NEVER = 'never';
const CHECK_TTL_MS = 60_000;

/** Una vez al día en este navegador, contando los cuatro dailies juntos (misma clave para todos). */
export function createAskMemory(getStorage = () => localStorage) {
  let last = null; // sin almacenamiento, al menos no se repite sin recargar
  const save = (value) => {
    last = value;
    try { getStorage().setItem(ASK_KEY, value); } catch { /* sin almacenamiento */ }
  };
  return {
    due(date) {
      let saved = null;
      try { saved = getStorage().getItem(ASK_KEY); } catch { /* sin almacenamiento */ }
      return ![saved, last].some((value) => value === NEVER || value === date);
    },
    shown: (date) => save(date),
    never: () => save(NEVER),
  };
}

/**
 * ¿Se pregunta por el @ al pulsar «Jugar»? Solo en el daily con ranking y sin @. A quien ya dijo que no
 * en el menú (`declined`) no se le insiste.
 */
export function shouldAskHandle({ date, mode, practice, ranked, handle, declined, memory }) {
  return Boolean(!practice && ranked && mode === MODE_DAILY && !handle && !declined && memory.due(date));
}

/**
 * attempts.check() sin repetirlo de más (hay un tope por IP): una respuesta vale 60 s y «ya jugado»,
 * para siempre. Se guarda en la sesión para que recargar no pregunte otra vez.
 * @param {{ check: (fight: object) => Promise<string>, handleOf: () => string,
 *   storage?: Storage|null, now?: () => number }} deps
 */
export function createCheckMemo({ check, handleOf, storage = null, now = Date.now }) {
  const cache = new Map(); // clave → { at, value } | { at, promise }
  const keyOf = ({ gameId, date, mode }) => `hortelano:check:${gameId}|${date}|${mode}|${handleOf()}`;

  function entryOf(key) {
    if (!cache.has(key)) {
      try {
        const saved = JSON.parse(storage?.getItem(key) ?? 'null');
        if (saved?.value) cache.set(key, saved);
      } catch { /* sin almacenamiento */ }
    }
    return cache.get(key) ?? null;
  }

  const fresh = (entry) => entry.value === 'already_played' || now() - entry.at < CHECK_TTL_MS;

  function ask(fight) {
    if (!handleOf()) return Promise.resolve('unknown');
    const key = keyOf(fight);
    const hit = entryOf(key);
    if (hit && fresh(hit)) return hit.promise ?? Promise.resolve(hit.value);
    const promise = Promise.resolve()
      .then(() => check(fight))
      .catch(() => 'unknown')
      .then((value) => {
        const entry = { at: now(), value };
        cache.set(key, entry);
        if (value !== 'unknown') {
          try { storage?.setItem(key, JSON.stringify(entry)); } catch { /* sin almacenamiento */ }
        }
        return value;
      });
    cache.set(key, { at: now(), promise });
    return promise;
  }

  /** Lo que ya se sabe, sin esperar ni preguntar: 'ok' | 'already_played' | 'unknown' | null. */
  function known(fight) {
    return handleOf() ? entryOf(keyOf(fight))?.value ?? null : null;
  }

  return { ask, known };
}
