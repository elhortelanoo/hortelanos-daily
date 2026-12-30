/**
 * GET /pokedex?game=: the "Pokédex de todos". In how many fights each Pokémon has been in the daily
 * team, and how many of those were won. Everyone plays the same team each day, so it is the day's
 * counters (battle_counters, mode 'daily') crossed with the loaded team (official_teams): nothing
 * is stored per player or per fight. Only days already over in Spain, and never one day at a time.
 */

import { ALLOWED_GAMES } from './seed.js';
import { clientIp } from './client-ip.js';
import { settleHorte } from './horte.js';
import { GAME_RE, RATE, addUtcDays, fail, json, madridDate, rateLimit } from './http.js';

/** First day that counts. */
export const POKEDEX_SINCE = '2026-12-30';
const CACHE_MS = 10 * 60_000;
/** Per isolate: game → { at, today, body }. */
const cache = new Map();

/** Tests use one Worker module with many databases. */
export function clearPokedexCache() {
  cache.clear();
}

async function readPokedex(db, gameId, today) {
  await settleHorte(db);
  // play_date 'all' (the all-time row) sorts after every date, so `< today` leaves it out.
  const { results } = await db
    .prepare(
      `SELECT c.started AS fights, c.wins AS wins, t.species AS species
       FROM battle_counters c LEFT JOIN official_teams t ON t.game_id = c.game_id AND t.play_date = c.play_date
       WHERE c.game_id = ?1 AND c.play_date >= ?2 AND c.play_date < ?3 AND c.mode = 'daily'`,
    )
    .bind(gameId, POKEDEX_SINCE, today)
    .all();

  const bySpecies = new Map();
  const total = { days: 0, days_with_team: 0, fights: 0, wins: 0 };
  for (const day of results || []) {
    total.days += 1;
    total.fights += day.fights;
    total.wins += day.wins;
    if (!day.species) continue;
    total.days_with_team += 1;
    for (const id of new Set(JSON.parse(day.species))) {
      const s = bySpecies.get(id) || { species: id, fights: 0, wins: 0 };
      s.fights += day.fights;
      s.wins += day.wins;
      bySpecies.set(id, s);
    }
  }
  const species = [...bySpecies.values()].sort((a, b) => b.fights - a.fights || a.species - b.species);
  return {
    game_id: gameId,
    since: POKEDEX_SINCE,
    until: addUtcDays(today, -1),
    ...total,
    pokemon: species.length,
    species,
  };
}

export async function handlePokedex(request, env) {
  const ip = clientIp(request, env);
  if (!rateLimit(`get:${ip}`, RATE.getPerIp)) return fail('rate_limited', 429);
  const gameId = (new URL(request.url).searchParams.get('game') || '').trim();
  if (!GAME_RE.test(gameId) || !ALLOWED_GAMES.includes(gameId)) return fail('invalid_game');

  try {
    const today = madridDate();
    let entry = cache.get(gameId);
    if (!entry || entry.today !== today || Date.now() < entry.at || Date.now() - entry.at >= CACHE_MS) {
      entry = { at: Date.now(), today, body: await readPokedex(env.DB, gameId, today) };
      cache.set(gameId, entry);
    }
    return json(entry.body, 200, { 'cache-control': 'public, max-age=300' });
  } catch (err) {
    console.error('pokedex_failed', err);
    return fail('db_unavailable', 503);
  }
}
