// El diario de pulsaciones de un combate a medias. Puro: sin DOM ni emulador.
//
// Un diario es { id, entries: [[fotograma, teclas]…], seen }. Cada entrada dice que, desde ese fotograma del
// juego, las teclas pulsadas son esas (10 bits, como gMain.heldKeysRaw). `seen` es el último fotograma que vio
// el jugador e `id` el del save state sobre el que se escribió.

/** Orden de los bits de las teclas. */
export const KEY_NAMES = ['a', 'b', 'select', 'start', 'right', 'left', 'up', 'down', 'r', 'l'];

/** Fotogramas de más que se repiten tras lo último anotado: el diario se escribe cada 250 ms. */
export const REPLAY_EXTRA = 30;

export const emptyJournal = () => ({ id: null, entries: [], seen: 0, rev: 0 });

export function noteKeys(journal, frame, keys) {
  const { entries } = journal;
  if (entries.length && entries[entries.length - 1][1] === keys) return false;
  if (entries.length && entries[entries.length - 1][0] === frame) entries[entries.length - 1][1] = keys;
  else entries.push([frame, keys]);
  return true;
}

/** Teclas pulsadas en ese fotograma. */
export function keysAt(journal, frame) {
  let lo = 0;
  let hi = journal.entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (journal.entries[mid][0] <= frame) lo = mid + 1;
    else hi = mid;
  }
  return lo ? journal.entries[lo - 1][1] : 0;
}

export const lastKeyFrame = (journal) => (journal.entries.length ? journal.entries[journal.entries.length - 1][0] : 0);

/** El mismo diario a partir de un save state nuevo: lo de antes de `frame` ya está dentro del estado. */
export function rebase(journal, id, frame) {
  return {
    id,
    entries: [[frame, keysAt(journal, frame)], ...journal.entries.filter(([f]) => f > frame)],
    seen: Math.max(journal.seen, frame),
    rev: journal.rev ?? 0,
  };
}

export function isJournal(value) {
  return Boolean(value) && typeof value === 'object' && Number.isInteger(value.seen) && Array.isArray(value.entries)
    && value.entries.every((e, i) => Array.isArray(e) && e.length === 2 && Number.isInteger(e[0]) && Number.isInteger(e[1])
      && e[1] >= 0 && e[1] <= 0x3ff && (i === 0 || e[0] > value.entries[i - 1][0]));
}

/**
 * De las copias guardadas, la más nueva (`rev` sube en cada escritura; lo visto puede retroceder al volver
 * de una repetición) de las que sirven para ese estado: las escritas sobre él o
 * sobre el anterior (se cortó entre las dos escrituras; llevan todas las pulsaciones posteriores). null si ninguna.
 */
export function pickJournal(candidates, record) {
  return candidates
    .filter((j) => isJournal(j) && (j.id === record.id || j.id === record.prevId))
    .sort((a, b) => (b.rev ?? 0) - (a.rev ?? 0) || b.seen - a.seen || lastKeyFrame(b) - lastKeyFrame(a) || (b.id === record.id) - (a.id === record.id))[0] ?? null;
}

/**
 * ¿Se le devuelve ya el mando al jugador? Al pasar de lo último que vio, al abrirse un menú de elegir acción
 * posterior a su última pulsación, o si el combate ya tiene resultado.
 */
export function replayDone({ frame, journal, menuOpened, result }) {
  if (result) return true;
  if (frame >= journal.seen + REPLAY_EXTRA && frame >= lastKeyFrame(journal)) return true;
  return menuOpened && frame > lastKeyFrame(journal);
}
