// El bloque MUNDOCAMP-STATE1 que mantiene el juego en su RAM (docs/PROTOCOLO-MUNDO.md, en hortelanos-rooms).
// Solo lectura y sin DOM: se prueba en scripts/test-mundo.mjs.

export const SIGNATURE = 'MUNDOCAMP-STATE1';
export const BLOCK_SIZE = 36;
export const MODE = Object.freeze({ BATTLE: 0, LEAGUE: 1, ARCADE: 2 });
export const WHERE = Object.freeze({ MENU: 0, BETWEEN: 1, ROOM: 2, BATTLE: 3, END: 4 });
export const RESULT = Object.freeze({ NONE: 0, WON: 1, LOST: 2, LEFT: 3 });

const SIGNATURE_WORDS = new Uint32Array(new TextEncoder().encode(SIGNATURE).buffer);

const u32 = (b, at) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

/** Los 36 bytes leídos de una vez, o null si no son un bloque de la versión que se entiende. */
export function parseBlock(bytes) {
  if (!bytes || bytes.length < BLOCK_SIZE) return null;
  for (let i = 0; i < SIGNATURE.length; i += 1) if (bytes[i] !== SIGNATURE.charCodeAt(i)) return null;
  if (bytes[16] !== 1) return null;
  return {
    where: bytes[17],
    mode: bytes[18],
    format: bytes[19],
    champion: bytes[20],
    partner: bytes[21],
    wins: bytes[22],
    continued: bytes[23],
    result: bytes[24],
    game: u32(bytes, 28),
    saves: u32(bytes, 32),
  };
}

/** Posiciones (alineadas a 4) donde hay un bloque en `bytes`, que también tiene que estar alineado a 4. */
export function findBlocks(bytes) {
  const words = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >>> 2);
  const out = [];
  for (let i = words.indexOf(SIGNATURE_WORDS[0]); i !== -1; i = words.indexOf(SIGNATURE_WORDS[0], i + 1)) {
    if (words[i + 1] !== SIGNATURE_WORDS[1] || words[i + 2] !== SIGNATURE_WORDS[2] || words[i + 3] !== SIGNATURE_WORDS[3]) continue;
    const at = i * 4;
    if (parseBlock(bytes.subarray(at, at + BLOCK_SIZE))) out.push(at);
  }
  return out;
}

/**
 * Qué ha pasado entre una lectura y la siguiente. Los contadores pueden bajar (un estado cargado o un
 * reinicio): no se supone que solo suben.
 *  - { type: 'reset' }   la consola se ha reiniciado
 *  - { type: 'save' }    ha llegado a un punto de guardado
 *  - { type: 'end' }     el resultado de una partida ya es definitivo (una vez por partida)
 */
export function createTracker() {
  let saves = null;
  let game = 0;
  let ended = null;
  return {
    /** Tras cargar un estado: lo que trae ya está visto. */
    sync(block) {
      saves = block.saves;
      game = block.game;
      ended = block.result !== RESULT.NONE ? block.game : null;
    },
    step(block) {
      const events = [];
      if (saves === null) saves = block.saves;
      if (block.saves < saves || block.game < game) {
        events.push({ type: 'reset' });
        saves = block.saves;
        ended = null;
      }
      game = block.game;
      if (block.saves > saves) {
        saves = block.saves;
        if (block.game > 0 && block.result === RESULT.NONE && block.mode !== MODE.BATTLE) events.push({ type: 'save', block });
      }
      if (block.game > 0 && block.result !== RESULT.NONE && ended !== block.game) {
        ended = block.game;
        events.push({ type: 'end', block });
      }
      return events;
    },
  };
}

/** El sello que da ese final, o null: solo el Arcade ganado. */
export function stampFor(block) {
  if (block.mode !== MODE.ARCADE || block.result !== RESULT.WON) return null;
  return { champion: block.champion, sello: block.continued ? 'plata' : 'oro' };
}

/** ¿Se perdería algo al salir ahora? `saved`: lo guardado de ESTA partida (o null). */
export function wouldLose(block, saved) {
  if (!block || !block.game || block.result !== RESULT.NONE || block.where === WHERE.MENU) return false;
  return !(saved && saved.game === block.game && saved.wins === block.wins && saved.continued === block.continued
    && block.where !== WHERE.BATTLE);
}

/** Qué combate toca al seguir: { n, total } o { final: true }. */
export function nextFight({ mode, wins }) {
  if (mode === MODE.LEAGUE) return { n: Math.min(wins + 1, 5), total: 5 };
  return wins >= 8 ? { final: true } : { n: wins + 1, total: 8 };
}
