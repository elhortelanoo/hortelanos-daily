// «Combate al azar»: una práctica con una semilla nueva cada vez, y lo que la portada cuenta al acabar una
// práctica (docs/COMBATE-AL-AZAR.md). Sin DOM: se prueba en scripts/test-random-battle.mjs.

const END_KEY = 'hortelano:practice-end';

function mix(value) {
  let s = value >>> 0;
  s ^= s >>> 16;
  s = Math.imul(s, 0x85ebca6b) >>> 0;
  s ^= s >>> 13;
  s = Math.imul(s, 0xc2b2ae35) >>> 0;
  s ^= s >>> 16;
  return s >>> 0;
}

/** Semillas reservadas: no salen al azar. La misma cuenta que services/ranking-api/src/seed.js. */
export function isReservedSeed(gameId, seed) {
  return gameId === 'dailycintia' && mix((seed >>> 0) ^ 0x9e3779b9) % 80 === 0;
}

const random32 = () => crypto.getRandomValues(new Uint32Array(1))[0];

/** Una semilla de 32 bits que no es 0, ni de un día sin cerrar (`closed`), ni reservada. */
export function randomSeed({ gameId, closed, random = random32 }) {
  for (;;) {
    const seed = random();
    if (seed !== 0 && !closed.has(seed) && !isReservedSeed(gameId, seed)) return seed;
  }
}

/** Antes de recargar. `storage`: sessionStorage o algo que no lance (runner/app.js). */
export function savePracticeEnd(storage, { gameId, random, won }) {
  storage.set(END_KEY, JSON.stringify({ gameId, kind: random ? 'random' : 'archive', won }));
}

/** Lo que dejó la práctica que acaba de terminar, una sola vez; null si no hay nada o es de otro daily. */
export function takePracticeEnd(storage, gameId) {
  const text = storage.get(END_KEY);
  if (text === null) return null;
  storage.remove(END_KEY);
  try {
    const end = JSON.parse(text);
    if (end.gameId !== gameId || typeof end.won !== 'boolean') return null;
    return { random: end.kind === 'random', won: end.won };
  } catch { return null; }
}
