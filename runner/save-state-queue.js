// La fila de save states de cada emulador. El emulador no admite dos a la vez (uno de los dos no responde
// nunca), así que todo el que quiera uno de la partida en marcha pasa por aquí, con tiempo límite para que
// uno que se cuelgue no se lleve por delante a los demás.

const queues = new WeakMap();
const waiting = new WeakMap();

export function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`sin respuesta en ${ms} ms`)), ms); }), // i18n-ok: error interno, solo consola
  ]).finally(() => clearTimeout(timer));
}

export function inTurn(emu, read, ms) {
  waiting.set(emu, (waiting.get(emu) ?? 0) + 1);
  const job = (queues.get(emu) ?? Promise.resolve()).then(() => withTimeout(read(), ms));
  queues.set(emu, job.catch(() => null).finally(() => waiting.set(emu, waiting.get(emu) - 1)));
  return job;
}

/** ¿Hay algún save state de ese emulador en marcha o esperando? */
export const busy = (emu) => (waiting.get(emu) ?? 0) > 0;
