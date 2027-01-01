// Lo que se sabe de cada especie para la Pokédex: cuáles hay en un daily, su nombre y su dibujo.
import { teamReaderFor } from '../../runner/history-team.js';
import { dexFor, withPendingDay } from '../../runner/daily-dex.js';
import { frontSpriteFor } from '../../runner/sprite-variant.js';
import { namesTableFor, speciesNameEs } from '../../runner/names-es.js';
import { NAMES_EN } from '../../runner/names-en-data.js';
import { lang } from '../../shared/i18n.js';
import { packForGame } from '../../runner/pack-v2.js';
import { speciesKey } from '../../runner/species-id.js';
import { state } from './common.js';
import { albumIds } from './album-model.js';
import { softCaps } from './soft-caps.js';
import { HUES } from './species-hues.js';

const same = (name) => String(name).toUpperCase().replaceAll('’', "'"); // la tabla española escribe FARFETCH’D
const tone = (id) => HUES[id - 1] ?? -1;

/** Las especies de un daily, de la tabla de nombres de su pack. */
export function idsOf(game) {
  const own = packForGame(game.id)?.names;
  if (own?.species) return albumIds(own);
  const reader = teamReaderFor(game.manifest);
  return albumIds(namesTableFor({ reader, game: game.id }), (id) => (reader === 'gen3-party' && id >= 252 && id <= 276 ? null : speciesKey(reader, id)));
}

/** Tu Pokédex de un daily. Un combate sin cerrar cuenta con su equipo, sin resultado: solo se enseña, no se escribe. */
export function myDex(game) {
  const { history, stats } = state.data[game.id];
  const shown = withPendingDay(history, stats);
  return { shown, dex: dexFor(shown.history, game.manifest) };
}

// El nombre sale de la tabla del daily; cada una solo trae las especies de su pool, así que si falta
// se mira en las de los otros y, al final, en el inglés (en los Pokémon coincide con el español).
export function namer(game) {
  const tables = [game, ...state.games.filter((g) => g.id !== game.id)]
    .map((g) => namesTableFor({ reader: 'steven-archive', game: g.id }));
  return (id) => {
    const name = tables.map((table) => speciesNameEs(table, id)).find(Boolean);
    const en = NAMES_EN.species[id]; // «Garchomp» aunque la tabla traiga «GARCHOMP»
    if (name && en && same(name) === same(en)) return en;
    return name ?? en ?? `#${id}`;
  };
}

let proper = null;
/** «Wailord» aunque lo guardado diga «WAILORD»: solo cambia las mayúsculas de un nombre que ya es el de la tabla. */
export function nice(name) {
  proper ??= new Map(Object.values(NAMES_EN.species).map((n) => [same(n), n]));
  return proper.get(same(name)) ?? name;
}

/** Objeto o ataque, como se lee: «Danza Espada», no «DANZA ESPADA». Los nombres ingleses ya vienen bien. */
export const niceText = (name) => (lang() === 'en' ? name : softCaps(name));

/** Sprite normal de una especie por su número común, o null. */
export const spriteOf = (id) => frontSpriteFor('steven-archive', { id, personality: null, otId: null, shiny: null }, 'expansion-8fb02c6')?.path ?? null;

/** Pone el color del cromo, que sale de su sprite. */
export function tint(node, id) {
  const hue = tone(id);
  if (hue < 0) node.classList.add('is-grey');
  else node.style.setProperty('--hue', String(hue));
}

export const number = (id) => String(id).padStart(3, '0');
