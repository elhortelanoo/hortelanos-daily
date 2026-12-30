// «Jugar» espera a que acabe el emulador que genera el equipo de «Equipos pasados», que solo arranca al
// pulsar «Ver equipo»: con los dos a la vez el juego arranca a tirones y, a x2, se queda congelado al
// cerrarse el otro.
// Lógica pura (sin DOM), probada en scripts/test-play-gate.mjs.

/** Tope por espera: si la generación se cuelga, «Jugar» vuelve igual. */
export const MAX_WAIT_MS = 90000;

/**
 * @param {(closed: boolean) => void} onChange se llama al cerrarse y al abrirse
 */
export function createPlayGate({ onChange = () => {}, maxMs = MAX_WAIT_MS, schedule = setTimeout, cancel = clearTimeout } = {}) {
  let waiting = 0;

  function hold() {
    if (++waiting === 1) onChange(true);
    let held = true;
    const release = () => {
      if (!held) return;
      held = false;
      cancel(timer);
      if (--waiting === 0) onChange(false);
    };
    const timer = schedule(release, maxMs);
    return release;
  }

  return {
    get closed() { return waiting > 0; },
    /** Cierra mientras dure `job`; devuelve lo mismo que él (o lanza lo mismo). */
    async during(job) {
      const release = hold();
      try { return await job(); } finally { release(); }
    },
  };
}
