// Modos de una room: "daily" (el de siempre) y "lloron" (equipo del jugador más fácil, lo genera
// la ROM). El launcher pide el modo en padding[0] de la configuración (injectConfig) y la ROM
// escribe el que ha usado en el offset 22 del bloque de estado.

export const MODE_DAILY = 'daily';
export const MODE_LLORON = 'lloron';
export const DEFAULT_MODE = MODE_DAILY;
export const KNOWN_MODES = [MODE_DAILY, MODE_LLORON];

/** Offset (desde el magic del bloque) de padding[0] en la configuración que se inyecta. */
export const CONFIG_MODE_OFFSET = 9;
/** Offset del byte de modo en el bloque de estado (hasta ahora relleno). */
export const STATUS_MODE_OFFSET = 22;

/** Byte de la configuración: 1 = lloron; 0 y cualquier otro valor = daily. */
export function modeToByte(mode) {
  return mode === MODE_LLORON ? 1 : 0;
}

/** Modo que significa un byte (el de la config o el que devuelve la ROM). Lo desconocido es daily. */
export function modeFromByte(byte) {
  return byte === 1 ? MODE_LLORON : MODE_DAILY;
}

/** "daily" | "lloron"; cualquier otra cosa (o nada) se lee como "daily". */
export function normalizeMode(raw) {
  return raw === MODE_LLORON ? MODE_LLORON : MODE_DAILY;
}

/**
 * ¿Sirve el resultado de esta partida? `reported` es el byte que escribió la ROM. Un pack antiguo
 * que no lo escribe deja 0, que significa daily: es válido si se pidió daily.
 */
export function modeMatches(requested, reported) {
  return modeFromByte(reported) === normalizeMode(requested);
}

/**
 * Modos de un juego, según el campo opcional `modes` de su game.manifest.json
 * (p. ej. ["daily", "lloron"]). Sin el campo, o con uno que no sirve, solo existe "daily".
 * "daily" va siempre el primero; los modos que este launcher no conoce se ignoran.
 */
export function modesFor(manifest) {
  const raw = manifest?.modes;
  if (!Array.isArray(raw)) return [MODE_DAILY];
  const wanted = new Set(raw.filter((m) => KNOWN_MODES.includes(m)));
  return KNOWN_MODES.filter((m) => m === MODE_DAILY || wanted.has(m));
}

/** Texto de cada modo en la pantalla de elegir modo. */
export const MODE_INFO = {
  [MODE_DAILY]: {
    label: 'Modo daily',
    blurb: 'El combate de siempre: un intento al día.',
  },
  [MODE_LLORON]: {
    label: 'Modo llorón',
    blurb: 'El llorón facilita el equipo del jugador. Mismo rival.',
  },
};

/**
 * Modos que se ofrecen en una room: los del manifiesto (modesFor) y, solo en desarrollo
 * (localhost / 127.0.0.1), ?modes=lloron para probar la interfaz sin un pack que lo declare.
 */
export function resolveModes(manifest, { search = '', hostname = '' } = {}) {
  const declared = modesFor(manifest);
  const dev = ['127.0.0.1', 'localhost'].includes(hostname)
    && String(new URLSearchParams(search).get('modes') ?? '').split(',').includes(MODE_LLORON);
  return KNOWN_MODES.filter((m) => declared.includes(m) || (dev && m === MODE_LLORON));
}
