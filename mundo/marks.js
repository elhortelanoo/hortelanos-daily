// La marca de cada partida de «Mundo de Campeones»: qué le ha pasado que el juego no puede recordar al cargar un
// estado anterior (docs/MUNDO-PARTE-2.md). Sin DOM ni emulador: se prueba en scripts/test-mundo.mjs.
//
//   { fight, played, cleared, lostAt, unresumable, reopened, rewound, done, prize? }
//
// `fight` cuenta los combates empezados en la partida; `played`, el último en el que se eligió acción; `cleared`,
// el último que ya queda detrás de un punto de guardado escrito. `lostAt` es el combate en el que se vio perder
// (null: ninguno). `rewound`: el juego ha vuelto atrás dentro de la partida, que ya no gana dorado ni medalla.
// `prize`: lo ganado al acabar (mundo/prizes.js). Todo solo sube, así que de dos copias vale la más grave: localStorage (de golpe, en el mismo
// fotograma), IndexedDB (escritura estricta) y la que viaja dentro de la partida guardada.

import { MODE, RESULT, WHERE, medalFor, stampFor } from './protocol.js';

export const MARKS_KEY = 'hortelano:mundo:marca';
const MAX_RUNS = 20;

export const emptyMark = () => ({
  fight: 0, played: 0, cleared: 0, lostAt: null, unresumable: false, reopened: false, rewound: false, done: false,
});

const count = (value) => (Number.isInteger(value) && value > 0 ? value : 0);
const fightOf = (value) => (Number.isInteger(value) && value >= 0 ? value : null);

export function mergeMark(a, b) {
  const x = a ?? {};
  const y = b ?? {};
  const lost = [fightOf(x.lostAt), fightOf(y.lostAt)].filter((n) => n !== null);
  const prize = x.prize ?? y.prize;
  return {
    ...(prize ? { prize: { ...prize, paid: Boolean(x.prize?.paid || y.prize?.paid) } } : {}),
    fight: Math.max(count(x.fight), count(y.fight)),
    played: Math.max(count(x.played), count(y.played)),
    cleared: Math.max(count(x.cleared), count(y.cleared)),
    lostAt: lost.length ? Math.max(...lost) : null,
    unresumable: Boolean(x.unresumable || y.unresumable),
    reopened: Boolean(x.reopened || y.reopened),
    rewound: Boolean(x.rewound || y.rewound),
    done: Boolean(x.done || y.done),
  };
}

/** Las marcas de varias partidas, juntas; se quedan las últimas tocadas. */
export function mergeRuns(a, b) {
  const runs = {};
  for (const source of [a, b]) {
    for (const [id, mark] of Object.entries(source && typeof source === 'object' ? source : {})) {
      const old = runs[id];
      runs[id] = { ...mergeMark(old, mark), at: Math.max(count(old?.at), count(mark?.at)) };
    }
  }
  const ids = Object.keys(runs).sort((i, j) => runs[j].at - runs[i].at);
  // Un premio que aún no se ha podido guardar no se olvida por antiguo.
  for (const id of ids.slice(MAX_RUNS)) if (!runs[id].prize || runs[id].prize.paid) delete runs[id];
  return runs;
}

/** ¿Esta partida ya no puede dar dorado ni medalla? */
export const spoiled = (mark) => mark.lostAt !== null || mark.rewound;

/** Combate empezado y sin punto de guardado detrás: 'played', 'started' o null. */
export function pendingOf(mark) {
  if (mark.fight <= mark.cleared) return null;
  return mark.played >= mark.fight ? 'played' : 'started';
}

/**
 * Qué se hace con una partida guardada.
 * @param {object} record  la partida (mundo/save-store.js)
 * @param {object} stored  su marca (localStorage e IndexedDB)
 * @param {{status: 'ok'|'corrupt'|'none'|'unknown', run?: string, fight?: number}} fight  el combate a medias guardado
 * @returns {{kind: 'gone'|'retry'|'map'|'fight', mark: object, lost: boolean, unresumable: boolean}}
 *   'gone': ya acabó, no se ofrece. 'retry': no se ha podido mirar. 'map': al punto de guardado.
 *   'fight': a mitad del combate. `unresumable`: se ha perdido el dorado por no poder retomarlo (hay que decirlo).
 */
export function resumePlan(record, stored, fight = { status: 'none' }) {
  const mark = mergeMark(stored, record.mark);
  const out = (kind, extra = {}) => {
    const next = { ...mark, ...extra };
    return {
      kind, mark: next, lost: spoiled(next), unresumable: next.unresumable && Boolean(pendingOf(next)),
    };
  };
  if (mark.done) return out('gone');
  const pending = pendingOf(mark);
  if (!pending) return out('map');
  // Con la derrota vista, el estado de ese combate (o de antes) serviría para repetirlo.
  const spent = mark.lostAt !== null && mark.lostAt >= mark.fight;
  if (!spent) {
    if (fight.status === 'unknown') return out('retry');
    if (fight.status === 'ok' && fight.run === record.run && fight.fight === mark.fight) return out('fight', { reopened: true });
    if (pending === 'played') return out('map', { reopened: true, lostAt: mark.fight, unresumable: mark.lostAt === null });
  }
  return out('map', { reopened: true });
}

function defaultStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

/** Las marcas guardadas. `store` es el de mundo/save-store.js (getMarks, mergeMarks). Nada de aquí lanza. */
export function createLedger({ store, storage = defaultStorage(), now = Date.now } = {}) {
  function local() {
    try {
      const value = JSON.parse(storage.getItem(MARKS_KEY));
      return value?.v === 1 ? value.runs ?? {} : {};
    } catch { return {}; }
  }
  return {
    /** Las partidas con un premio apuntado. */
    async prizes() {
      const runs = mergeRuns(await store.getMarks(), local());
      return Object.entries(runs).filter(([, mark]) => mark.prize).map(([id, mark]) => ({ id, mark }));
    },
    async read(id) {
      const kept = (await store.getMarks())?.[id];
      return mergeMark(local()[id], kept);
    },
    /** De golpe en localStorage; en IndexedDB, detrás. Devuelve cuando la segunda copia está escrita. */
    write(id, mark) {
      const runs = mergeRuns(local(), { [id]: { ...mark, at: now() } });
      try { storage.setItem(MARKS_KEY, JSON.stringify({ v: 1, runs })); } catch { /* queda IndexedDB */ }
      return store.mergeMarks({ [id]: runs[id] });
    },
  };
}

/**
 * Lleva la partida en marcha: apunta en su marca lo que se ve en cada fotograma y dice qué hay que hacer.
 * `persist`: false en una pestaña que no guarda (la marca vive solo en memoria y no toca las guardadas).
 */
export function createKeeper({ ledger, persist = true, uuid = () => crypto.randomUUID() }) {
  let run = null; // { id, game, mode }
  let mark = emptyMark();
  let inFight = false;
  let clean = false; // se ha visto el resultado del combate a cero: lo que venga ya es de este combate
  let announced = null;
  let resetting = false; // se ha visto un reinicio: si el juego arranca de cero, lo de antes se acabó
  let rewinding = false; // ha vuelto atrás y aún no se ha visto a qué partida

  /** Resuelve con true si queda escrita en IndexedDB. */
  function apply(patch) {
    mark = mergeMark(mark, patch);
    return persist ? ledger.write(run.id, mark) : Promise.resolve(false);
  }
  const begin = (id, game, from) => {
    run = { id, game, mode: null };
    mark = from;
    inFight = false;
    clean = false;
  };

  return {
    get run() { return run; },
    get mark() { return mark; },
    get lost() { return spoiled(mark); },
    get pending() { return run ? pendingOf(mark) : null; },

    /**
     * Un fotograma. `chosen`: se acaba de elegir acción; `outcome`: gBattleOutcome (null sin símbolos);
     * `blind`: no hay símbolos, así que un combate empezado ya cuenta como jugado.
     * Sucesos: { type: 'announced', champion } · { type: 'fight', n } · { type: 'lost' }.
     */
    frame(block, { chosen = false, outcome = null, blind = false } = {}) {
      const events = [];
      if (block.announced !== 255 && block.announced !== announced) {
        announced = block.announced;
        events.push({ type: 'announced', champion: block.announced });
      }
      // Tras un reinicio el juego vuelve a contar desde cero: la partida siguiente es otra aunque repita número.
      if (!block.game && resetting) {
        run = null;
        mark = emptyMark();
        inFight = false;
        resetting = false;
        rewinding = false;
        return events;
      }
      if (block.game > 0 && block.result === RESULT.NONE && run?.game !== block.game) begin(uuid(), block.game, emptyMark());
      if (!run || block.game !== run.game) return events;
      if (rewinding) {
        rewinding = false;
        apply({ rewound: true });
      }
      run.mode = block.mode;
      // La versión 1 del bloque (pack 0.1.5) no avisa de derrotas: como siempre, sin marcas de combate.
      if (block.version < 2 || block.mode === MODE.BATTLE) return events;

      if (block.where !== WHERE.BATTLE) inFight = false;
      else if (!inFight && block.result === RESULT.NONE) {
        inFight = true;
        clean = false;
        const n = Math.max(mark.fight, mark.cleared) + 1;
        apply(blind ? { fight: n, played: n } : { fight: n });
        events.push({ type: 'fight', n });
      }
      if (inFight && chosen && mark.played < mark.fight) apply({ played: mark.fight });
      if (inFight && outcome === 0) clean = true;
      const beaten = block.lost === 1 || (clean && (outcome === 2 || outcome === 3));
      if (beaten && mark.lostAt === null) {
        apply({ lostAt: mark.fight });
        events.push({ type: 'lost' });
      }
      return events;
    },

    /** El registro de un punto de guardado lleva la marca, dando por detrás los `covers` primeros combates. */
    record: (covers) => ({ run: run.id, mark: { ...mark, cleared: Math.max(mark.cleared, covers) } }),
    /** El punto de guardado está escrito de verdad. */
    saved(covers) { if (run) apply({ cleared: covers }); },

    /** Lo que se gana con un final. No apunta nada: primero se dan los premios y después `finish`. */
    rewards(block) {
      const lost = (run?.game === block.game && spoiled(mark)) || block.lost === 1;
      return { stamp: stampFor(block, lost), medal: medalFor(block, lost) };
    },
    /** La partida ha acabado: lo guardado de ella no vuelve a ofrecerse aunque no dé tiempo a borrarlo. */
    finish(block, prize = null) {
      if (run?.game !== block.game) return false;
      return { written: apply({ done: true, ...(prize ? { prize: { ...prize, paid: false } } : {}) }) };
    },
    /** El premio ya está en localStorage. */
    paid() { if (run && mark.prize) apply({ prize: { ...mark.prize, paid: true } }); },

    /** Se va a seguir una partida guardada según `plan` (resumePlan). Resuelve con la marca ya escrita. */
    resume(record, plan) {
      begin(record.run ?? uuid(), record.game, plan.mark);
      return persist ? ledger.write(run.id, mark) : Promise.resolve();
    },
    /** El estado ya está cargado: el combate en el que está ya está contado. */
    loaded(block) {
      inFight = block.where === WHERE.BATTLE;
      clean = false;
    },
    /**
     * Se ha visto un reinicio. La marca no se olvida hasta que el juego arranque de cero de verdad (el de los
     * botones no siempre se obedece). `rewound`: además el fotograma ha ido hacia atrás; `block`: lo que se lee
     * ahora. Si sigue siendo una partida, es que ha vuelto atrás dentro de ella.
     */
    reset({ rewound = false, block = null } = {}) {
      resetting = true;
      if (!rewound || (block && !block.game)) return;
      if (run && block?.game === run.game) apply({ rewound: true });
      else rewinding = true;
    },
  };
}
