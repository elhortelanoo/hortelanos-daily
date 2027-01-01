// «La de todos», sin DOM: las cuatro listas de la Pokédex con los datos de GET /pokedex.
import { MIN_FIGHTS, odds } from '../dex-todos.js';

export const LISTS = ['most', 'wins', 'hard', 'unused'];
/** Con menos Pokémon que estos no hay podio de los que más ganan ni de los que más cuestan. */
export const PODIUM = 3;

const count = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/**
 * @param {{ species: Array<{ species: number, fights: number, wins: number }> }} data  la respuesta, ya comprobada por dexAllModel
 * @param {Array<{ id: number, days: number, wins: number }>} mine  tus entradas (dexFor)
 * @param {number[]} ids  las especies que existen en el daily
 * @returns listas `most`, `wins`, `hard` y `unused` y `byId`. `share` es null con menos de 20 combates: de esos no se
 *   dice si ganan o pierden. `place`: su puesto en las dos primeras (null si no entra).
 */
export function rankingOf(data, mine = [], ids = []) {
  const own = new Map(mine.map((e) => [e.id, e]));
  const you = (id) => ({ mine: own.get(id)?.days ?? 0, won: own.get(id)?.wins ?? 0 });
  const species = data.species.filter((s) => Number.isInteger(s?.species) && s.species > 0 && count(s.fights) > 0).map((s) => {
    const fights = count(s.fights);
    const wins = Math.min(count(s.wins), fights);
    return { id: s.species, fights, share: fights >= MIN_FIGHTS ? wins / fights : null, odds: odds(fights, wins), ...you(s.species) };
  });
  const most = [...species].sort((a, b) => b.fights - a.fights || a.id - b.id);
  const rated = species.filter((s) => s.share !== null);
  const wins = [...rated].sort((a, b) => b.share - a.share || b.fights - a.fights || a.id - b.id);
  const hard = [...rated].sort((a, b) => a.share - b.share || b.fights - a.fights || a.id - b.id);
  const used = new Set(species.map((s) => s.id));
  const place = (list, id) => { const i = list.findIndex((s) => s.id === id); return i < 0 ? null : i + 1; };
  const unused = ids.filter((id) => !used.has(id)).map((id) => ({ id, unused: true, fights: 0, share: null, place: { most: null, wins: null }, ...you(id) }));
  for (const s of species) s.place = { most: place(most, s.id), wins: place(wins, s.id) };
  return { most, wins, hard, unused, byId: new Map([...species, ...unused].map((s) => [s.id, s])) };
}
