// Sección «Pokédex»: tu álbum de cromos (album.js) y la de todos los jugadores (todos.js).
import { state } from './common.js';
import * as album from './album.js';
import * as todos from './todos.js';

const current = () => (state.all.dex ? todos : album);

export function reset() { album.reset(); todos.reset(); }
/** Se sale de la Pokédex: puede haberse visto el álbum aunque ahora se vea la de todos. */
export const leave = () => album.leave();
export const paint = () => current().paint();
export const key = (event) => current().key(event);
export const tabInfo = (id) => (state.all.dex ? null : album.tabInfo(id));
