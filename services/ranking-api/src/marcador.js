/** GET /marcador?date= — the day's and all-time scoreboard, per daily and mode. */

import { ALLOWED_GAMES } from './seed.js';
import { clientIp } from './client-ip.js';
import { FIGHTING_MS, UNFINISHED_AFTER_MS } from './counters.js';
import { settleHorte } from './horte.js';
import { DATE_RE, RATE, addUtcDays, fail, json, rateLimit, utcToday } from './http.js';

const CACHE_MS = 60_000;
const CACHE_DATES = 8;
/** date → { at, body }. Per isolate. */
const cache = new Map();

/** Tests use one Worker module with many databases. */
export function clearMarcadorCache() {
  cache.clear();
}

const GAMES_SQL = ALLOWED_GAMES.map((g) => `'${g}'`).join(', ');
const TOTALS = ['fights', 'rivals', 'players', 'fighting'];

async function readScoreboard(db, date) {
  const now = Date.now();
  const { results: counters } = await db
    .prepare(
      `SELECT * FROM battle_counters
       WHERE game_id IN (${GAMES_SQL}) AND play_date IN (?1, 'all') AND mode IN ('daily', 'lloron')`,
    )
    .bind(date)
    .all();
  // Only the last 2 hours of the open-fights index.
  const { results: open } = await db
    .prepare(
      `SELECT play_date, game_id, mode, COUNT(*) AS n, SUM(opened_at >= ?2) AS fresh
       FROM attempts INDEXED BY idx_attempts_open
       WHERE opened_at > ?1 AND result IS NULL AND counted = 1
       GROUP BY play_date, game_id, mode`,
    )
    .bind(now - UNFINISHED_AFTER_MS, now - FIGHTING_MS)
    .all();

  /** `day` = a date, or 'all' (open fights of any date). */
  const block = (day, mode) => {
    const games = {};
    const total = Object.fromEntries(TOTALS.map((k) => [k, 0]));
    for (const game of ALLOWED_GAMES) {
      const c = (counters || []).find((r) => r.game_id === game && r.play_date === day && r.mode === mode);
      let unfinished = 0;
      let fighting = 0;
      for (const o of open || []) {
        if (o.game_id !== game || o.mode !== mode || (day !== 'all' && o.play_date !== day)) continue;
        unfinished += o.n;
        fighting += o.fresh;
      }
      const players = c?.wins || 0;
      const fights = Math.max(players, (c?.started || 0) - unfinished);
      games[game] = {
        fights,
        rivals: fights - players,
        players,
        fighting,
        losses: c?.losses || 0,
        lefts: c?.lefts || 0,
        streak: c?.streak || 0,
        best_streak: c?.best_streak || 0,
        best_turns: c?.best_turns ?? null,
        perfect: c?.perfect || 0,
      };
      for (const k of TOTALS) total[k] += games[game][k];
    }
    return { total, games };
  };

  const view = (mode) => {
    const today = block(date, mode);
    const allTime = block('all', mode);
    return { today: today.total, games: today.games, all_time: { ...allTime.total, games: allTime.games } };
  };
  return { date, ...view('daily'), chill: view('lloron') };
}

export async function handleMarcador(request, env) {
  const ip = clientIp(request, env);
  if (!rateLimit(`get:${ip}`, RATE.getPerIp)) return fail('rate_limited', 429);
  const date = (new URL(request.url).searchParams.get('date') || '').trim();
  if (!DATE_RE.test(date) || date > addUtcDays(utcToday(), 1)) return fail('invalid_date');

  const headers = { 'cache-control': 'public, max-age=60' };
  const hit = cache.get(date);
  const age = hit ? Date.now() - hit.at : -1;
  if (age >= 0 && age < CACHE_MS) return json(hit.body, 200, headers);

  try {
    await settleHorte(env.DB);
    const body = await readScoreboard(env.DB, date);
    cache.delete(date);
    cache.set(date, { at: Date.now(), body });
    if (cache.size > CACHE_DATES) cache.delete(cache.keys().next().value);
    return json(body, 200, headers);
  } catch (err) {
    console.error('marcador_failed', err);
    return fail('db_unavailable', 503);
  }
}
