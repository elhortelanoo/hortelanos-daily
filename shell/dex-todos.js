// «Pokédex de todos»: lógica pura de la pestaña «Todos» (la pinta hall-of-fame-ui.js). Los datos son
// los agregados de GET /pokedex: nada por jugador ni por día.

/** Con menos combates no se da «1 de cada N»: la cifra no diría nada. */
export const MIN_FIGHTS = 20;

const count = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/**
 * «1 de cada N» gana su combate: { kind: 'few' | 'none' | 'all' | 'most' | 'n', n }.
 * 'all' y 'most' son los casos en que N redondea a 1.
 */
export function odds(fights, wins) {
  const f = count(fights);
  const w = Math.min(count(wins), f);
  if (f < MIN_FIGHTS) return { kind: 'few' };
  if (!w) return { kind: 'none' };
  if (w === f) return { kind: 'all' };
  const n = Math.round(f / w);
  return n <= 1 ? { kind: 'most' } : { kind: 'n', n };
}

/**
 * Respuesta del servidor más las entradas de tu Pokédex (dexFor: `id` es el número común de la
 * especie y `days` las veces que te ha salido). Devuelve null si la respuesta no tiene la forma
 * esperada. Las especies van de más a menos combates.
 */
export function dexAllModel(data, myEntries = []) {
  if (!data || !Array.isArray(data.species) || !Number.isFinite(data.fights)) return null;
  const mine = new Map(myEntries.map((e) => [e.id, e.days]));
  const species = data.species
    .filter((s) => Number.isInteger(s?.species) && s.species > 0 && count(s.fights) > 0)
    .map((s) => ({ id: s.species, fights: count(s.fights), odds: odds(s.fights, s.wins), mine: mine.get(s.species) ?? 0 }))
    .sort((a, b) => b.fights - a.fights || a.id - b.id);
  return {
    since: typeof data.since === 'string' ? data.since : null,
    fights: count(data.fights),
    pokemon: count(data.pokemon),
    odds: odds(data.fights, data.wins),
    species,
    empty: species.length === 0,
  };
}
