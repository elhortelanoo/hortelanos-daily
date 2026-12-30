/**
 * Fights (POST /attempt, POST /attempt/finish) and what identity and /win need from them.
 *
 * Each fight counts once: everything goes in one atomic batch. The first statement writes a random
 * token of this request (`open_token` / `close_token`) only if the row was new or still open; the
 * ones after it read from the row WITH that token, so a repeated request adds nothing.
 */

import { ALLOWED_GAMES, expectedSeed } from './seed.js';
import { clientIp } from './client-ip.js';
import { addFightSql } from './counters.js';
import { HORTE_HANDLE } from './horte.js';
import {
  ALIVE_RANGE, DEVICE_RE, GAME_RE, RATE, RIVALS_DOWN_RANGE, TURNS_RANGE, addUtcDays, fail, isAllowedPlayDate,
  json, madridDate, normalizeInstagram, optionalInt, rateLimit, readJsonBody, utcToday,
} from './http.js';

export const ATTEMPT_ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const MODES = ['daily', 'lloron'];
const RESULTS = ['lost', 'left', 'won'];
export const ANONYMOUS_PER_DAY = 4000;
export const KEEP_DAYS = 8;
const CLEANUP_EVERY = 25;
const CLEANUP_BATCH = 60;
// Server constants and dates made here, never client input: safe to inline.
const quoted = (list) => list.map((v) => `'${v}'`).join(', ');
const GAMES_SQL = quoted(ALLOWED_GAMES);
const MODES_SQL = quoted(MODES);
const KEY = 'game_id = ?1 AND play_date = ?2 AND mode = ?3 AND device_id = ?4';
/** 1 when neither that device nor that @ has another fight of the same day and mode (no extra row written). */
const NEWCOMER = `(NOT EXISTS (SELECT 1 FROM attempts AS o WHERE o.game_id IN (${GAMES_SQL}) AND o.game_id != ?1
        AND o.play_date = ?2 AND o.mode = ?3 AND o.device_id = ?4)
      AND NOT EXISTS (SELECT 1 FROM attempts AS o WHERE o.game_id IN (${GAMES_SQL}) AND o.game_id != ?1
        AND o.play_date = ?2 AND o.mode = ?3 AND o.instagram = attempts.instagram))`;
const NO_STORE = { 'cache-control': 'no-store' };

/** Dates a fight can still be answered for (same window as /win). */
function liveDates() {
  const today = utcToday();
  return quoted([addUtcDays(today, -1), today, addUtcDays(today, 1)]);
}

export async function readAttempt(db, gameId, playDate, mode, deviceId) {
  return db
    .prepare(
      `SELECT attempt_id, instagram, opened_at, result, counted FROM attempts WHERE ${KEY}`,
    )
    .bind(gameId, playDate, mode, deviceId)
    .first();
}

/** The daily fight of that @ with exactly that attempt_id, whatever PC holds it now. */
export async function readMovedAttempt(db, gameId, playDate, instagram, attemptId) {
  return db
    .prepare(
      `SELECT attempt_id, instagram, opened_at, result, counted, device_id FROM attempts
       WHERE game_id = ?1 AND play_date = ?2 AND mode = 'daily' AND instagram = ?3 AND attempt_id = ?4`,
    )
    .bind(gameId, playDate, instagram, attemptId)
    .first();
}

/** `{ streak, best_streak, wins, fights, cut_streak }` of one daily, day and mode. */
export async function dayStats(db, gameId, playDate, mode, cutStreak = 0) {
  const row = await db
    .prepare(
      `SELECT streak, best_streak, wins, losses, lefts
       FROM battle_counters WHERE game_id = ?1 AND play_date = ?2 AND mode = ?3`,
    )
    .bind(gameId, playDate, mode)
    .first();
  const wins = row?.wins || 0;
  return {
    streak: row?.streak || 0,
    best_streak: row?.best_streak || 0,
    wins,
    // Finished fights only: the open ones are left to /marcador.
    fights: wins + (row?.losses || 0) + (row?.lefts || 0),
    cut_streak: cutStreak,
  };
}

/**
 * Statements that close an open fight: the close itself (first, carries the token), then whatever
 * `extra` adds, then the counters and Horte's row. `readClose` gets the outcome from the results.
 */
export function closeStatements(db, fight, extra = []) {
  const { gameId, playDate, mode, deviceId, attemptId, result, turns, rivalsDown, aliveCount, token } = fight;
  const key = [gameId, playDate, mode, deviceId];
  const add = (day) => db
    .prepare(addFightSql({
      table: 'attempts',
      mode: 'mode',
      started: 0,
      keyParam: '?6',
      where: `${KEY} AND close_token = ?5 AND counted = 1`,
    }))
    .bind(...key, token, day);
  return [
    db
      .prepare(
        `UPDATE attempts SET closed_at = ?6, result = ?7, turns = ?8, rivals_down = ?9, alive_count = ?10,
           close_token = ?11
         WHERE ${KEY} AND attempt_id = ?5 AND result IS NULL`,
      )
      .bind(...key, attemptId, Date.now(), result, turns, rivalsDown, aliveCount, token),
    ...extra,
    // The rival's streak before this fight (a win cuts it).
    db
      .prepare(`SELECT streak FROM battle_counters WHERE game_id = ?1 AND play_date = ?2 AND mode = ?3`)
      .bind(gameId, playDate, mode),
    add(playDate),
    add('all'),
    db
      .prepare(
        `INSERT INTO horte_days (game_id, play_date, opened_at, result, turns, rivals_down, alive_count)
         SELECT game_id, play_date, opened_at, result, turns, rivals_down, alive_count FROM attempts
         WHERE ${KEY} AND close_token = ?5 AND counted = 0
         ON CONFLICT (game_id, play_date) DO UPDATE SET result = excluded.result, turns = excluded.turns,
           rivals_down = excluded.rivals_down, alive_count = excluded.alive_count
         WHERE horte_days.result IS NULL`,
      )
      .bind(...key, token),
  ];
}

/** `{ closed, cutStreak }` from the results of a `closeStatements` batch. */
export function readClose(results, extraCount, result) {
  const closed = Number(results[0]?.meta?.changes || 0) === 1;
  const before = results[1 + extraCount]?.results?.[0]?.streak || 0;
  return { closed, cutStreak: closed && result === 'won' ? before : 0 };
}

/** True when `instagram` / this device already fought today (day in Spain): no rename then. */
export async function foughtToday(db, { deviceId, instagram }) {
  const today = madridDate();
  const dates = quoted([-2, -1, 0, 1].map((d) => addUtcDays(today, d)));
  const { results: fights } = await db
    .prepare(
      `SELECT play_date, opened_at FROM attempts INDEXED BY uq_attempts_instagram
       WHERE game_id IN (${GAMES_SQL}) AND play_date IN (${dates}) AND mode IN (${MODES_SQL}) AND instagram = ?1`,
    )
    .bind(instagram)
    .all();
  if ((fights || []).some((f) => f.play_date >= today || madridDate(f.opened_at) === today)) return true;
  const { results: wins } = await db
    .prepare(`SELECT play_date, won_at FROM daily_wins WHERE device_id = ?1 AND play_date >= ?2`)
    .bind(deviceId, addUtcDays(today, -2))
    .all();
  return (wins || []).some((w) => w.play_date >= today || madridDate(Date.parse(w.won_at)) === today);
}

/** For the rename batch: recent fights follow the player to the new @. */
export function renameAttemptsStatement(db, from, to) {
  return db
    .prepare(
      `UPDATE OR IGNORE attempts INDEXED BY uq_attempts_instagram SET instagram = ?1
       WHERE game_id IN (${GAMES_SQL}) AND play_date IN (${liveDates()}) AND mode IN (${MODES_SQL})
         AND instagram = ?2`,
    )
    .bind(to, from);
}

/**
 * For the transfer batch: recent fights of that @ move to the new PC. `source` / `sourceHandle`
 * are the batch's own subqueries, so both are no-ops if the code was not redeemed. An anonymous
 * fight the new PC already had for the same daily, day and mode gives way (counters stay).
 */
export function transferAttemptsStatements(db, { source, sourceHandle, binds }) {
  const where = `game_id IN (${GAMES_SQL}) AND play_date IN (${liveDates()}) AND mode IN (${MODES_SQL})`;
  return [
    db
      .prepare(
        `DELETE FROM attempts
         WHERE ${where} AND device_id = ?2 AND instagram IS NULL
           AND EXISTS (SELECT 1 FROM attempts AS old
                       WHERE old.game_id = attempts.game_id AND old.play_date = attempts.play_date
                         AND old.mode = attempts.mode AND old.device_id = ${source}
                         AND old.instagram = ${sourceHandle})`,
      )
      .bind(...binds),
    db
      .prepare(
        `UPDATE OR IGNORE attempts SET device_id = ?2
         WHERE ${where} AND instagram = ${sourceHandle} AND device_id = ${source}`,
      )
      .bind(...binds),
  ];
}

/** Deletes a few old fights. Runs after the answer, now and then. */
export async function cleanupAttempts(db) {
  try {
    await db
      .prepare(
        `DELETE FROM attempts WHERE (game_id, play_date, mode, device_id) IN (
           SELECT game_id, play_date, mode, device_id FROM attempts
           WHERE game_id IN (${GAMES_SQL}) AND play_date < ?1 LIMIT ?2)`,
      )
      .bind(addUtcDays(utcToday(), -KEEP_DAYS), CLEANUP_BATCH)
      .run();
  } catch (err) {
    console.error('attempts_cleanup_failed', err);
  }
}

/** Checks shared by both routes (same as /win, plus mode and attempt_id). */
async function readFightRequest(request, env) {
  const ip = clientIp(request, env);
  if (!rateLimit(`attempt:${ip}`, RATE.attemptPerIp)) return { response: fail('rate_limited', 429) };
  const secret = env.SUBMIT_SECRET;
  if (secret && (request.headers.get('x-hortelano-submit') || '') !== secret) {
    return { response: fail('unauthorized', 401) };
  }
  const parsed = await readJsonBody(request);
  if (parsed.error) return { response: fail(parsed.error) };
  const body = parsed.data || {};
  const fight = {
    gameId: String(body.game_id || '').trim(),
    playDate: String(body.play_date || '').trim(),
    seed: String(body.seed ?? '').trim(),
    deviceId: String(body.device_id || '').trim(),
    mode: String(body.mode || '').trim(),
    attemptId: String(body.attempt_id || '').trim(),
  };
  if (!GAME_RE.test(fight.gameId) || !ALLOWED_GAMES.includes(fight.gameId)) return { response: fail('invalid_game') };
  if (!isAllowedPlayDate(fight.playDate)) return { response: fail('invalid_date') };
  if (!DEVICE_RE.test(fight.deviceId)) return { response: fail('invalid_device') };
  if (fight.seed !== expectedSeed(fight.gameId, fight.playDate)) return { response: fail('seed_mismatch') };
  if (!MODES.includes(fight.mode)) return { response: fail('invalid_mode') };
  if (!ATTEMPT_ID_RE.test(fight.attemptId)) return { response: fail('invalid_attempt') };
  return { body, fight };
}

/** A saved daily win of this device or of this @ (NULL @ matches nothing). */
async function hasWin(db, { gameId, playDate, deviceId }, instagram) {
  return db
    .prepare(
      `SELECT 1 AS x FROM daily_wins WHERE game_id = ?1 AND play_date = ?2 AND device_id = ?3
       UNION ALL
       SELECT 1 AS x FROM daily_wins WHERE game_id = ?1 AND play_date = ?2 AND instagram = ?4
       LIMIT 1`,
    )
    .bind(gameId, playDate, deviceId, instagram)
    .first();
}

async function hasHandleAttempt(db, { gameId, playDate, mode }, instagram) {
  if (!instagram) return null;
  return db
    .prepare(`SELECT 1 AS x FROM attempts WHERE game_id = ?1 AND play_date = ?2 AND mode = ?3 AND instagram = ?4`)
    .bind(gameId, playDate, mode, instagram)
    .first();
}

/** A request that sent an @ is told the one in use, so the client can correct its own. */
const handleInUse = (asked, instagram) => (asked && instagram ? { instagram } : {});

const alreadyOpen = (row, asked) => json(
  { ok: true, already: true, ranked: row.instagram !== null, closed: row.result !== null, ...handleInUse(asked, row.instagram) },
  200,
  NO_STORE,
);

/** POST /attempt. `identity` = the Worker's `claimIdentity` and `identityErrorResponse`. */
export async function handleAttempt(request, env, ctx, identity) {
  const { response, body, fight } = await readFightRequest(request, env);
  if (response) return response;
  const { gameId, playDate, mode, deviceId, attemptId } = fight;
  let instagram = normalizeInstagram(body.instagram);
  if (body.instagram && !instagram) return fail('invalid_instagram');
  const asked = instagram !== null;
  const check = body.check === true;
  const db = env.DB;

  try {
    // A registered device always fights as its own @ (a rename whose answer got lost leaves the
    // client with the old one): what is sent here never renames.
    const own = asked
      ? await db.prepare(`SELECT instagram FROM device_identities WHERE device_id = ?1`).bind(deviceId).first()
      : null;
    if (own) instagram = own.instagram;
    const checked = () => json({ ok: true, check: true, ...handleInUse(asked, instagram) }, 200, NO_STORE);
    const mine = await readAttempt(db, gameId, playDate, mode, deviceId);
    if (mine) {
      if (mine.attempt_id !== attemptId) return fail('already_played', 409);
      return check ? checked() : alreadyOpen(mine, asked);
    }
    // A check only looks at the @ this device owns: anyone else's would tell that it has played.
    if (mode === 'daily' && (await hasWin(db, fight, check ? own?.instagram ?? null : null))) return fail('already_played', 409);
    if (check) {
      if (await hasHandleAttempt(db, fight, own?.instagram)) return fail('already_played', 409);
      return checked();
    }

    if (instagram && !own) {
      const claim = () => identity.claimIdentity(db, { deviceId, instagram, day: utcToday() });
      // The same request sent twice can collide on the first @: the second try finds it set.
      const claimed = await claim().catch((err) => {
        if (/UNIQUE|constraint/i.test(String(err?.message || err))) return claim();
        throw err;
      });
      if (!claimed.ok) return identity.identityErrorResponse(claimed);
    }

    const counted = instagram === HORTE_HANDLE && mode === 'daily' ? 0 : 1;
    const token = crypto.randomUUID();
    const now = Date.now();
    const quotaDay = utcToday();
    const key = [gameId, playDate, mode, deviceId];
    const add = (day, newcomer) => db
      .prepare(addFightSql({
        table: 'attempts',
        mode: 'mode',
        started: 1,
        newcomer,
        keyParam: '?6',
        where: `${KEY} AND open_token = ?5 AND counted = 1`,
      }))
      .bind(...key, token, day);
    const results = await db.batch([
      // Anonymous cap and "already won" are part of the insert, so parallel requests cannot slip past.
      db
        .prepare(
          `INSERT INTO attempts (game_id, play_date, mode, device_id, attempt_id, instagram, opened_at, counted, open_token)
           SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9
           WHERE (?6 IS NOT NULL OR IFNULL((SELECT n FROM attempt_quota WHERE day = ?10), 0) < ?11)
             AND (?3 != 'daily' OR (
               NOT EXISTS (SELECT 1 FROM daily_wins WHERE game_id = ?1 AND play_date = ?2 AND device_id = ?4)
               AND NOT EXISTS (SELECT 1 FROM daily_wins WHERE game_id = ?1 AND play_date = ?2 AND instagram = ?6)))
           ON CONFLICT DO NOTHING`,
        )
        .bind(...key, attemptId, instagram, now, counted, token, quotaDay, ANONYMOUS_PER_DAY),
      add(playDate, NEWCOMER),
      add('all'),
      db
        .prepare(
          `INSERT INTO attempt_quota (day, n)
           SELECT ?6, 1 FROM attempts WHERE ${KEY} AND open_token = ?5 AND counted = 1
           ON CONFLICT (day) DO UPDATE SET n = n + 1`,
        )
        .bind(...key, token, quotaDay),
      db
        .prepare(
          `INSERT INTO horte_days (game_id, play_date, opened_at)
           SELECT game_id, play_date, opened_at FROM attempts WHERE ${KEY} AND open_token = ?5 AND counted = 0
           ON CONFLICT DO NOTHING`,
        )
        .bind(...key, token),
      db.prepare(`SELECT n FROM attempt_quota WHERE day = ?1`).bind(quotaDay),
    ]);

    if (Number(results[0]?.meta?.changes || 0) !== 1) {
      // Lost a race, played already, or (anonymous only) the day is full.
      const stored = await readAttempt(db, gameId, playDate, mode, deviceId);
      if (stored) return stored.attempt_id === attemptId ? alreadyOpen(stored, asked) : fail('already_played', 409);
      if (instagram
        || (mode === 'daily' && (await hasWin(db, fight, null)))) return fail('already_played', 409);
      return json({ ok: true, ranked: false, counted: false }, 200, NO_STORE);
    }

    const quota = Number(results[5]?.results?.[0]?.n || 0);
    if (counted && quota % CLEANUP_EVERY === 0) {
      const task = cleanupAttempts(db);
      if (ctx?.waitUntil) ctx.waitUntil(task);
      else await task;
    }
    return json(
      { ok: true, already: false, ranked: instagram !== null, counted: counted === 1, ...handleInUse(asked, instagram) },
      201,
      NO_STORE,
    );
  } catch (err) {
    // Two devices racing for the same new @.
    if (/UNIQUE|constraint/i.test(String(err?.message || err))) return fail('instagram_taken', 409);
    console.error('attempt_failed', err);
    return fail('db_unavailable', 503);
  }
}

/** POST /attempt/finish: how a fight ended (a ranked daily win goes through /win). */
export async function handleAttemptFinish(request, env) {
  const { response, body, fight } = await readFightRequest(request, env);
  if (response) return response;
  const { gameId, playDate, mode, deviceId, attemptId } = fight;
  const result = String(body.result || '');
  if (!RESULTS.includes(result)) return fail('invalid_result');
  const db = env.DB;

  try {
    const answer = async (row, extra, cutStreak = 0) => json(
      { ok: true, ...extra, day: row.counted ? await dayStats(db, gameId, playDate, mode, cutStreak) : null },
      200,
      NO_STORE,
    );
    const row = await readAttempt(db, gameId, playDate, mode, deviceId);
    if (!row) return fail('attempt_missing', 404);
    if (row.attempt_id !== attemptId) return fail('already_played', 409);
    if (row.result !== null) return answer(row, { already: true, result: row.result });
    if (result === 'won' && mode === 'daily' && row.instagram !== null) return fail('use_win', 409);

    const close = {
      ...fight,
      result,
      turns: optionalInt(body.turns, TURNS_RANGE),
      rivalsDown: optionalInt(body.rivals_down, RIVALS_DOWN_RANGE),
      aliveCount: optionalInt(body.alive_count, ALIVE_RANGE),
      token: crypto.randomUUID(),
    };
    const { closed, cutStreak } = readClose(await db.batch(closeStatements(db, close)), 0, result);
    if (closed) return answer(row, { already: false }, cutStreak);
    const stored = await readAttempt(db, gameId, playDate, mode, deviceId);
    if (!stored || stored.attempt_id !== attemptId) return fail('already_played', 409);
    return answer(stored, { already: true, result: stored.result });
  } catch (err) {
    console.error('attempt_finish_failed', err);
    return fail('db_unavailable', 503);
  }
}
