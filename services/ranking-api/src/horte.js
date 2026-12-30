/**
 * Horte's daily fight (@elhortelanoo), "you against Horte".
 *
 * His result is hidden while its `horte_days` row has no `published_at` and its day is today or
 * later in Spain. Hidden = out of every public answer. When it becomes visible it is added once to
 * the scoreboard counters. Wins from before 3.4.0 have no row, so they are never hidden.
 */

import { ALLOWED_GAMES } from './seed.js';
import { clientIp } from './client-ip.js';
import { addFightSql, UNFINISHED_AFTER_MS } from './counters.js';
import {
  DATE_RE, GAME_RE, RATE, addUtcDays, fail, json, madridDate, rateLimit, utcToday,
} from './http.js';

export const HORTE_HANDLE = 'elhortelanoo';
const BETTER_TTL_MS = 10 * 60_000;
// Server constants only (never client input), so they are safe to inline.
const GAMES_SQL = ALLOWED_GAMES.map((g) => `'${g}'`).join(', ');

/** `[{ game_id, play_date }]` hidden right now. Empty almost always. */
export async function hiddenHorteDays(db) {
  const { results } = await db
    .prepare(
      `SELECT game_id, play_date FROM horte_days
       WHERE game_id IN (${GAMES_SQL}) AND play_date >= ?1 AND published_at IS NULL`,
    )
    .bind(madridDate())
    .all();
  // Both values are re-checked because they are inlined into the ranking queries.
  return (results || []).filter((d) => ALLOWED_GAMES.includes(d.game_id) && DATE_RE.test(d.play_date));
}

/**
 * ` AND NOT (his rows of the hidden days)` for a ranking query; '' when nothing is hidden, so the
 * query text is then exactly the usual one.
 */
export function notHidden(hidden, table = '', handleColumn = `${table}instagram`) {
  if (!hidden.length) return '';
  const days = hidden
    .map((d) => `(${table}game_id = '${d.game_id}' AND ${table}play_date = '${d.play_date}')`)
    .join(' OR ');
  return ` AND NOT (${handleColumn} = '${HORTE_HANDLE}' AND (${days}))`;
}

/**
 * Adds every fight that is now visible to the counters, once. A fight without result is only added
 * (as started) when no result can arrive any more. Cheap when there is nothing pending.
 */
export async function settleHorte(db) {
  const today = madridDate();
  const deadline = addUtcDays(utcToday(), -2);
  const { results } = await db
    .prepare(
      `SELECT game_id, play_date FROM horte_days INDEXED BY idx_horte_unsettled
       WHERE settled_token IS NULL AND play_date <= ?3
         AND (published_at IS NOT NULL OR play_date < ?1) AND (result IS NOT NULL OR play_date < ?2)
       ORDER BY play_date ASC LIMIT 20`,
    )
    .bind(today, deadline, addUtcDays(utcToday(), 1))
    .all();
  for (const day of results || []) {
    const token = crypto.randomUUID();
    const add = (key, newcomer) => db
      .prepare(addFightSql({
        table: 'horte_days',
        mode: `'daily'`,
        started: 1,
        newcomer,
        keyParam: '?4',
        where: 'game_id = ?1 AND play_date = ?2 AND settled_token = ?3',
      }))
      .bind(day.game_id, day.play_date, token, key);
    await db.batch([
      db
        // Only the request that gets to write the token adds the fight.
        .prepare(`UPDATE horte_days SET settled_token = ?3 WHERE game_id = ?1 AND play_date = ?2 AND settled_token IS NULL`)
        .bind(day.game_id, day.play_date, token),
      // His first one of that day to be added counts him as one more player.
      add(day.play_date, `(NOT EXISTS (SELECT 1 FROM horte_days AS o WHERE o.game_id IN (${GAMES_SQL}) AND o.game_id != ?1
        AND o.play_date = ?2 AND o.settled_token IS NOT NULL AND o.settled_token != 'legacy'))`),
      add('all'),
    ]);
  }
}

/**
 * How many players did better than him that day: who won beats who lost; between winners, fewer
 * turns; between losers, more rivals down and then more turns. Missing data never beats anyone.
 */
async function countBetter(db, row) {
  const won = row.result === 'won' ? 1 : 0;
  const winners = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM daily_wins
       WHERE game_id = ?1 AND play_date = ?2 AND instagram != ?3 AND (?4 = 0 OR turns < ?5)`,
    )
    .bind(row.game_id, row.play_date, HORTE_HANDLE, won, row.turns)
    .first();
  // Anonymous winners have no row in daily_wins; defeats only count when he was beaten too.
  const others = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM attempts
       WHERE game_id = ?1 AND play_date = ?2 AND mode = 'daily' AND counted = 1 AND (
         (result = 'won' AND instagram IS NULL AND (?3 = 0 OR turns < ?4))
         OR (?3 = 0 AND result IN ('lost', 'left')
             AND (rivals_down > ?5 OR (rivals_down = ?5 AND turns > ?4))))`,
    )
    .bind(row.game_id, row.play_date, won, row.turns, row.rivals_down)
    .first();
  return Number(winners?.n || 0) + Number(others?.n || 0);
}

/**
 * The stored number, recomputed at most every 10 minutes, one last time once no more fights of
 * that day can arrive, and never after that (old attempts get deleted).
 */
async function betterThanHorte(db, row) {
  if (!row.result) return null;
  const now = Date.now();
  const frozenAt = Date.parse(`${addUtcDays(row.play_date, 3)}T00:00:00Z`);
  const stale = row.better === null
    || (row.better_at < frozenAt
      && (now - row.better_at >= BETTER_TTL_MS || now >= frozenAt)
      && row.play_date >= addUtcDays(utcToday(), -8));
  if (!stale) return row.better;
  const better = await countBetter(db, row);
  await db
    .prepare(`UPDATE horte_days SET better = ?3, better_at = ?4 WHERE game_id = ?1 AND play_date = ?2`)
    .bind(row.game_id, row.play_date, better, now)
    .run();
  return better;
}

/** GET /horte?game=&date= */
export async function handleHorte(request, env) {
  const ip = clientIp(request, env);
  if (!rateLimit(`get:${ip}`, RATE.getPerIp)) return fail('rate_limited', 429);
  const url = new URL(request.url);
  const gameId = (url.searchParams.get('game') || '').trim();
  const playDate = (url.searchParams.get('date') || '').trim();
  if (!GAME_RE.test(gameId) || !ALLOWED_GAMES.includes(gameId)) return fail('invalid_game');
  if (!DATE_RE.test(playDate) || playDate > addUtcDays(utcToday(), 1)) return fail('invalid_date');

  try {
    await settleHorte(env.DB);
    const row = await env.DB.prepare(
      `SELECT game_id, play_date, opened_at, result, turns, rivals_down, alive_count, published_at, settled_token,
         better, better_at
       FROM horte_days WHERE game_id = ?1 AND play_date = ?2`,
    )
      .bind(gameId, playDate)
      .first();
    const published = Boolean(row) && (row.published_at !== null || row.play_date < madridDate());
    // A row made by an older launcher's win has no fight behind it: saying "he played" would say
    // he won, so it stays silent until it is visible.
    const attempted = Boolean(row) && (published || row.settled_token !== 'legacy')
      && (row.result !== null || Date.now() - row.opened_at > UNFINISHED_AFTER_MS);
    const body = { game_id: gameId, play_date: playDate, attempted, published };
    if (published) {
      Object.assign(body, {
        result: row.result,
        rivals_down: row.rivals_down,
        turns: row.turns,
        alive_count: row.alive_count,
        better: await betterThanHorte(env.DB, row),
      });
    }
    return json(body, 200, { 'cache-control': 'public, max-age=30' });
  } catch (err) {
    console.error('horte_failed', err);
    return fail('db_unavailable', 503);
  }
}
