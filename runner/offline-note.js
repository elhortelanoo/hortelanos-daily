// Aviso informativo bajo «Jugar»: sin conexión, el resultado del combate del día no entrará en el ranking.
// Y el de la partida en marcha, cuando se pierde la red.
// Solo texto: no bloquea nada ni pide confirmación. No toca el envío al ranking.

import { t } from '../shared/i18n.js';

export const OFFLINE_NOTE = t('runner.offlineNote');

/**
 * Aviso durante la partida del daily al quedarse sin red: clave del texto, o null si no toca.
 * Lo que se promete sale de shared/attempts.js (docs/MARCADOR.md, «Cliente»):
 * - `remote` 'confirmed' (el servidor ya tiene el intento): el resultado saldrá al volver la red.
 * - si no, solo llega si la red vuelve antes de acabar: después ya no se abre el intento.
 * - `remote` 'legacy' (servidor sin /attempt): la victoria con @ sale igual; sin @ no se envía nada.
 * Sin @ (`handle` vacío) no hay ranking del que hablar: solo cuenta en el marcador.
 */
export function netNoteKey({ playing, online, practice, daily, remote, handle }) {
  if (!playing || online !== false || practice || !daily) return null;
  if (remote === 'legacy') return handle ? 'runner.netSent' : null;
  if (remote === 'confirmed') return handle ? 'runner.netSent' : 'runner.netSentNoHandle';
  return handle ? 'runner.netUnsent' : 'runner.netUnsentNoHandle';
}

/** Solo táctil, sin red, en el combate del día (ni práctica ni ya jugado hoy). */
export function showOfflineNote({ touch, online, practice, playAvailable }) {
  return Boolean(touch) && online === false && !practice && Boolean(playAvailable);
}
