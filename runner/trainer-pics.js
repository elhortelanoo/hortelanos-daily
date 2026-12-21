// Imagen del entrenador derrotado de cada daily (ampliación del paso 10), sacada de las gráficas
// de su ROM: ver sprites/trainers/SOURCE.json. Un daily sin imagen extraída devuelve null.

// Un pack v2 trae la suya (`ui.bossImage`); los de v1 salen de la lista legada (runner/legacy/games.js).

import { TRAINER_PICS, STAMP_PICS } from './legacy/games.js';
import { packForGame } from './pack-v2.js';

/** Ruta (relativa a runner/) o URL de la imagen del jefe del daily, o null. */
export function trainerPicFor(gameId) {
  const own = packForGame(gameId)?.ui?.bossImage ?? null;
  if (own) return own;
  return TRAINER_PICS.includes(gameId) ? `sprites/trainers/${gameId}.png` : null;
}

// Imágenes de los compañeros de STEVEN (solo para el sello de la variante del rival, no para la
// cabecera): AURA = TRAINER_HOL_MAY y BLASCO = TRAINER_HOL_WALLY en la ROM. Ver SOURCE.json.
/** Ruta (relativa a runner/) de la imagen de un entrenador del sello, o null si no la hay. */
export function trainerStampPic(key) {
  return Object.hasOwn(STAMP_PICS, key) ? STAMP_PICS[key] : null;
}
