// Fondo de la tarjeta y del Hall of Fame (ampliación del paso 10): la sala del Hall of Fame vacía
// del juego de cada personaje. Solo hay sala si se pudo sacar de la propia ROM o de una captura
// aprobada; si no, null y se usa el fondo liso. Un daily nuevo empieza con el fondo liso.
// Origen y comprobaciones: backgrounds/hall-of-fame/SOURCE.json.

import { ROOM_BY_GAME } from './legacy/games.js';
import { packForGame } from './pack-v2.js';

export const HOF_ROOMS = {
  firered: { path: 'backgrounds/hall-of-fame/pokefirered-037335f.png', width: 176, height: 208 },
  emerald: { path: 'backgrounds/hall-of-fame/pokeemerald-6794a61.png', width: 240, height: 272 },
  gold: { path: 'backgrounds/hall-of-fame/pokegold-5141f8d.png', width: 160, height: 224 },
  platinum: { path: 'backgrounds/hall-of-fame/platino-captura.png', width: 256, height: 192 },
};

// Mismo factor entero para todas las salas (GBC, GBA o DS): el píxel del juego mide igual en
// todos los fondos. ×2 en la tarjeta de 270×480; la pantalla del Hall of Fame usa el doble.
export const ROOM_SCALE = 2;

// Juego → sala (decisión de Javier): Red → Rojo Fuego, Gold → Oro, Steven → Esmeralda,
// Cintia → Platino. Oro y Esmeralda no están en las ROM de los dailies: se dibujan desde los
// datos de mapa de los juegos originales (pret). Platino es una captura de Javier (sala en 3D).
// La tabla de juegos está congelada en runner/legacy/games.js; un pack v2 trae su sala (`ui.hofRoom`).
/** Sala del Hall of Fame de un daily, o null si no hay (fondo liso). */
export function hofRoomFor(gameId) {
  const own = packForGame(gameId)?.ui?.hofRoom ?? null;
  if (own) return { key: gameId, ...own };
  const key = Object.hasOwn(ROOM_BY_GAME, gameId) ? ROOM_BY_GAME[gameId] : null;
  return key ? { key, ...HOF_ROOMS[key] } : null;
}
