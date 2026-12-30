/** GET /marcador?date= — the day's and all-time scoreboard, per daily and mode. */

import { ALLOWED_GAMES } from './seed.js';
import { clientIp } from './client-ip.js';
import { FIGHTING_MS, UNFINISHED_AFTER_MS } from './counters.js';
import { settleHorte } from './horte.js';
import { DATE_RE, RATE, addUtcDays, fail, json, rateLimit, utcToday } from './http.js';

const CACHE_MS = 60_000;
const CACHE_DATES = 8;
/**
 * Per isolate. `shared` holds what does not depend on the asked date: the open fights and the
 * counters of the all-time row and of the days that can still change, read together.
 */
let shared = null;
/** Older date → { at, rows }. */
const older = new Map();
/** The hardest day so far, read once per UTC day: only days nobody can still play count. */
let hardest = null;
/** Fewer fights than this say nothing about how hard a day was (same as the client's MIN_FIGHTS). */
const MIN_FIGHTS = 20;

/** Tests use one Worker module with many databases. */
export function clearMarcadorCache() {
  shared = null;
  hardest = null;
  older.clear();
}

const GAMES_SQL = ALLOWED_GAMES.map((g) => `'${g}'`).join(', ');
const TOTALS = ['fights', 'rivals', 'players', 'fighting'];
const fresh = (entry) => Boolean(entry) && Date.now() >= entry.at && Date.now() - entry.at < CACHE_MS;

async function readCounters(db, days) {
  const marks = days.map((_, i) => `?${i + 1}`).join(', ');
  const { results } = await db
    .prepare(
      `SELECT * FROM battle_counters
       WHERE game_id IN (${GAMES_SQL}) AND play_date IN (${marks}) AND mode IN ('daily', 'lloron')`,
    )
    .bind(...days)
    .all();
  return results || [];
}

async function sharedSnapshot(db) {
  if (fresh(shared)) return shared;
  await settleHorte(db);
  const now = Date.now();
  const today = utcToday();
  const days = [addUtcDays(today, -1), today, addUtcDays(today, 1), 'all'];
  const rows = await readCounters(db, days);
  // Only the last 2 hours of the open-fights index.
  const { results } = await db
    .prepare(
      `SELECT play_date, game_id, mode, COUNT(*) AS n, SUM(opened_at >= ?2) AS fresh
       FROM attempts INDEXED BY idx_attempts_open
       WHERE opened_at > ?1 AND result IS NULL AND counted = 1
       GROUP BY play_date, game_id, mode`,
    )
    .bind(now - UNFINISHED_AFTER_MS, now - FIGHTING_MS)
    .all();
  shared = { at: now, days, rows, open: results || [] };
  return shared;
}

async function olderCounters(db, date) {
  const hit = older.get(date);
  if (fresh(hit)) return hit.rows;
  const rows = await readCounters(db, [date]);
  older.delete(date);
  older.set(date, { at: Date.now(), rows });
  if (older.size > CACHE_DATES) older.delete(older.keys().next().value);
  return rows;
}

/** `{ game_id, fights, players }` or null. Without the date on purpose. */
async function hardestDay(db) {
  const today = utcToday();
  if (hardest?.today === today) return hardest.day;
  const day = await db
    .prepare(
      `SELECT game_id, started AS fights, wins AS players FROM battle_counters
       WHERE game_id IN (${GAMES_SQL}) AND play_date < ?1 AND mode = 'daily' AND started >= ${MIN_FIGHTS}
       ORDER BY CAST(wins AS REAL) / started ASC, started DESC, play_date ASC LIMIT 1`,
    )
    .bind(addUtcDays(today, -1))
    .first();
  hardest = { today, day: day || null };
  return hardest.day;
}

async function readScoreboard(db, date) {
  const snapshot = await sharedSnapshot(db);
  const counters = snapshot.days.includes(date)
    ? snapshot.rows
    : [...snapshot.rows, ...(await olderCounters(db, date))];
  const { open } = snapshot;

  /** `day` = a date, or 'all' (open fights of any date). */
  const block = (day, mode) => {
    const games = {};
    const total = Object.fromEntries(TOTALS.map((k) => [k, 0]));
    let people = 0;
    for (const game of ALLOWED_GAMES) {
      const c = counters.find((r) => r.game_id === game && r.play_date === day && r.mode === mode);
      let unfinished = 0;
      let fighting = 0;
      for (const o of open) {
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
      people += c?.newcomers || 0;
    }
    // Different players that day. Not for 'all': there it would add up the same person every day.
    if (day !== 'all') total.people = people;
    return { total, games };
  };

  const view = (mode) => {
    const today = block(date, mode);
    const allTime = block('all', mode);
    return { today: today.total, games: today.games, all_time: { ...allTime.total, games: allTime.games } };
  };
  const board = view('daily');
  board.all_time.hardest_day = await hardestDay(db);
  return { date, ...board, chill: view('lloron') };
}

export async function handleMarcador(request, env) {
  const ip = clientIp(request, env);
  if (!rateLimit(`get:${ip}`, RATE.getPerIp)) return fail('rate_limited', 429);
  const date = (new URL(request.url).searchParams.get('date') || '').trim();
  if (!DATE_RE.test(date) || date > addUtcDays(utcToday(), 1)) return fail('invalid_date');

  try {
    const body = await readScoreboard(env.DB, date);
    return json(body, 200, { 'cache-control': 'public, max-age=60' });
  } catch (err) {
    console.error('marcador_failed', err);
    return fail('db_unavailable', 503);
  }
}
