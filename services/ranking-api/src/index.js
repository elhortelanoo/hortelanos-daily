/**
 * Hortelanos Daily ranking API (Cloudflare Worker + D1).
 * Designed for Workers Free: hard caps, fail closed — never auto-upgrade to paid.
 *
 * Honest limit: clients report wins; we validate shape/seed/rate, not ROM proof.
 */

import { ALLOWED_GAMES, SPECIES_MAX, expectedSeed, isSpecialDay } from './seed.js';
import { clientIp } from './client-ip.js';
import { computeStreaks } from './streaks.js';
import {
  ALIVE_RANGE, DATE_RE, DEVICE_RE, GAME_RE, RATE, RIVALS_DOWN_RANGE, TURNS_RANGE, addUtcDays, fail, isAllowedPlayDate,
  json, madridDate, normalizeInstagram, optionalInt, rateLimit, readJsonBody, utcToday,
} from './http.js';
import {
  ATTEMPT_ID_RE, closeStatements, dayStats, foughtToday, handleAttempt, handleAttemptFinish, readAttempt, readClose,
  readMovedAttempt, renameAttemptsStatement, transferAttemptsStatements,
} from './attempts.js';
import { handleMarcador } from './marcador.js';
import { handlePokedex } from './pokedex.js';
import { HORTE_HANDLE, handleHorte, hiddenHorteDays, notHidden } from './horte.js';

const MAX_ENTRIES = 100;
const MAX_WINS_PER_DAY = 5000;
/** Renames allowed per UTC day after the first handle set (initial set is free). */
const MAX_RENAMES_PER_DAY = 2;
/** A /win before this many ms of its fight is answered `too_soon` and changes nothing. */
const MIN_FIGHT_MS = 30_000;

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowList = String(env.ALLOWED_ORIGINS || '*')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  let allowOrigin = '*';
  if (!(allowList.length === 1 && allowList[0] === '*')) {
    allowOrigin = allowList.includes(origin) ? origin : allowList[0] || 'null';
  } else if (origin) {
    allowOrigin = origin;
  }
  return {
    'access-control-allow-origin': allowOrigin,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type, accept',
    'access-control-max-age': '86400',
    vary: 'Origin',
  };
}

function withCors(response, request, env) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(corsHeaders(request, env))) {
    headers.set(k, v);
  }
  return new Response(response.body, { status: response.status, headers });
}

function newId() {
  return crypto.randomUUID();
}

/** Badge ids the client knows how to draw (see shared/badges.js). */
const BADGE_CINTIA_EVENT = 'cintia-event';

/** handle → ['cintia-event', ...]. One query for a whole board; missing handles have no badges. */
async function badgesFor(db, handles, hidden = []) {
  const unique = [...new Set(handles.filter(Boolean))];
  const map = new Map();
  if (!unique.length) return map;
  try {
    const marks = unique.map((_, i) => `?${i + 1}`).join(',');
    const { results } = await db
      .prepare(
        `SELECT DISTINCT i.instagram AS instagram
         FROM event_clears e JOIN device_identities i ON i.device_id = e.device_id
         WHERE i.instagram IN (${marks})${notHidden(hidden, 'e.', 'i.instagram')}`,
      )
      .bind(...unique)
      .all();
    for (const row of results || []) map.set(row.instagram, [BADGE_CINTIA_EVENT]);
  } catch (err) {
    // A badge must never break a ranking (e.g. migration not applied yet).
    console.error('badges_failed', err);
  }
  return map;
}

/**
 * Optional rival variant of the day (POST /win `rival_variant`), stored in daily_wins and never
 * returned by any endpoint. Only the ids listed here are kept; anything else becomes NULL and the
 * win is still accepted. On a Daily Cintia event day it is always NULL, whatever the client sends:
 * the event is decided by the seed (isSpecialDay) and its badge needs nothing from the client, so
 * the stored data can never tell an event day apart from a win without the field.
 */
const RIVAL_VARIANTS = {
  dailycintia: ['dp', 'pt', 'new'],
  dailysteven: ['aura', 'blasco'],
};

function optionalRivalVariant(gameId, playDate, value) {
  if (typeof value !== 'string') return null;
  const allowed = RIVAL_VARIANTS[gameId];
  if (!allowed || isSpecialDay(gameId, playDate)) return null;
  const id = value.trim().toLowerCase();
  return allowed.includes(id) ? id : null;
}

/** Board orders: by time of the win (default) or by fewest turns (wins without data go last). */
const SORTS = {
  time: 'won_at ASC',
  turns: 'turns IS NULL, turns ASC, won_at ASC',
};

/** '' → 'time'; unknown → null (caller answers 400 invalid_sort). */
function parseSort(url) {
  const raw = (url.searchParams.get('sort') || '').trim() || 'time';
  return Object.hasOwn(SORTS, raw) ? raw : null;
}

async function listEntries(db, gameId, playDate, sort = 'time') {
  const hidden = await hiddenHorteDays(db);
  const { results } = await db
    .prepare(
      `SELECT instagram, won_at, alive_count, turns
       FROM daily_wins
       WHERE game_id = ?1 AND play_date = ?2${notHidden(hidden)}
       ORDER BY ${SORTS[sort] || SORTS.time}
       LIMIT ?3`,
    )
    .bind(gameId, playDate, MAX_ENTRIES)
    .all();
  const rows = results || [];
  const badges = await badgesFor(db, rows.map((r) => r.instagram), hidden);
  // The first winner of the day, whatever the order of this board. A full board in another order
  // may have left them out: then ask for that time.
  let firstWonAt = rows.reduce((min, r) => (min === null || r.won_at < min ? r.won_at : min), null);
  if (sort !== 'time' && rows.length === MAX_ENTRIES) {
    const first = await db
      .prepare(`SELECT MIN(won_at) AS won_at FROM daily_wins WHERE game_id = ?1 AND play_date = ?2${notHidden(hidden)}`)
      .bind(gameId, playDate)
      .first();
    firstWonAt = first?.won_at ?? firstWonAt;
  }
  return rows.map((row, index) => ({
    rank: index + 1,
    instagram: row.instagram,
    display: `@${row.instagram}`,
    won_at: row.won_at,
    alive_count: row.alive_count ?? null,
    turns: row.turns ?? null,
    has_metrics: row.turns !== null && row.turns !== undefined,
    first_of_day: row.won_at === firstWonAt,
    badges: badges.get(row.instagram) || [],
  }));
}

async function handleRanking(request, env) {
  const ip = clientIp(request, env);
  if (!rateLimit(`get:${ip}`, RATE.getPerIp)) {
    return json({ error: 'rate_limited' }, 429, { 'cache-control': 'no-store' });
  }

  const url = new URL(request.url);
  const gameId = (url.searchParams.get('game') || '').trim();
  const playDate = (url.searchParams.get('date') || '').trim();

  if (!GAME_RE.test(gameId) || !ALLOWED_GAMES.includes(gameId)) {
    return json({ error: 'invalid_game' }, 400, { 'cache-control': 'no-store' });
  }
  if (!DATE_RE.test(playDate)) {
    return json({ error: 'invalid_date' }, 400, { 'cache-control': 'no-store' });
  }
  // Read allows any past date (archive UX later); still block far-future.
  if (playDate > addUtcDays(utcToday(), 1)) {
    return json({ error: 'invalid_date' }, 400, { 'cache-control': 'no-store' });
  }
  const sort = parseSort(url);
  if (!sort) {
    return json({ error: 'invalid_sort' }, 400, { 'cache-control': 'no-store' });
  }

  try {
    const entries = await listEntries(env.DB, gameId, playDate, sort);
    return json(
      { game_id: gameId, play_date: playDate, sort, entries, count: entries.length },
      200,
      { 'cache-control': 'public, max-age=30' },
    );
  } catch (err) {
    console.error('ranking_get_failed', err);
    return json({ error: 'db_unavailable' }, 503, { 'cache-control': 'no-store' });
  }
}

/** HTTP status for a failed claimIdentity result. */
const IDENTITY_ERROR_STATUS = {
  rename_limit: 429,
  instagram_taken: 409,
  handle_released: 409,
  identity_transferred: 409,
  handle_locked_today: 409,
};

function identityErrorResponse(result) {
  return json(
    {
      error: result.error,
      renames_today: result.renames_today,
      renames_left: result.renames_left,
      instagram: result.instagram,
    },
    IDENTITY_ERROR_STATUS[result.error] || 400,
    { 'cache-control': 'no-store' },
  );
}

/**
 * Bind / rename Instagram for a device.
 * The first handle is free; after that, up to MAX_RENAMES_PER_DAY renames per UTC day.
 * `day` is always the SERVER's UTC day (never client-supplied), so the limit can't be dodged.
 *
 * Rules:
 *  - a handle held by another device is `instagram_taken`;
 *  - a handle someone abandoned is burned in `released_handles` → `handle_released`
 *    (also for its previous owner) until an admin releases it;
 *  - an @ that already fought today (day in Spain) cannot be changed → `handle_locked_today`;
 *  - a real rename moves every past win to the new handle and burns the old one,
 *    all in a single atomic batch.
 * @returns {{ ok: true, instagram, renames_today, renames_left, changed: boolean, created: boolean }
 *   | { ok: false, error: string, renames_today?: number, renames_left?: number, instagram?: string }}
 */
async function claimIdentity(db, { deviceId, instagram, day }) {
  const nowIso = new Date().toISOString();
  const row = await db
    .prepare(
      `SELECT instagram, change_date, renames_today FROM device_identities WHERE device_id = ?1`,
    )
    .bind(deviceId)
    .first();

  if (!row && (await transferredAway(db, deviceId, instagram))) {
    // This PC gave its @ to another PC with a transfer code: tell it so it can forget it.
    return { ok: false, error: 'identity_transferred', instagram };
  }

  if (!row || row.instagram !== instagram) {
    const burned = await db
      .prepare(`SELECT 1 AS x FROM released_handles WHERE instagram = ?1`)
      .bind(instagram)
      .first();
    if (burned) {
      return { ok: false, error: 'handle_released', instagram: row?.instagram };
    }
    // Held by another device — also covers legacy wins made before identities existed.
    const heldByOther = await db
      .prepare(
        `SELECT 1 AS x FROM device_identities WHERE instagram = ?1 AND device_id != ?2
         UNION ALL
         SELECT 1 AS x FROM daily_wins WHERE instagram = ?1 AND device_id != ?2
         LIMIT 1`,
      )
      .bind(instagram, deviceId)
      .first();
    if (heldByOther) {
      return { ok: false, error: 'instagram_taken', instagram: row?.instagram };
    }
  }

  if (!row) {
    // A PC that gave its @ away today keeps the budget it had, and the transfer counts as one
    // change (A1). Otherwise "transfer, then a free first @" would skip the rename limit.
    const spent = await donorRenamesToday(db, deviceId, day);
    if (spent > MAX_RENAMES_PER_DAY) {
      return { ok: false, error: 'rename_limit', renames_today: MAX_RENAMES_PER_DAY, renames_left: 0 };
    }
    await db
      .prepare(
        `INSERT INTO device_identities (device_id, instagram, change_date, renames_today, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)`,
      )
      .bind(deviceId, instagram, day, spent, nowIso)
      .run();
    return {
      ok: true,
      instagram,
      renames_today: spent,
      renames_left: Math.max(0, MAX_RENAMES_PER_DAY - spent),
      changed: true,
      created: true,
    };
  }

  if (row.instagram === instagram) {
    const renamesToday = row.change_date === day ? Number(row.renames_today) || 0 : 0;
    return {
      ok: true,
      instagram,
      renames_today: renamesToday,
      renames_left: Math.max(0, MAX_RENAMES_PER_DAY - renamesToday),
      changed: false,
      created: false,
    };
  }

  let renamesToday = row.change_date === day ? Number(row.renames_today) || 0 : 0;
  if (renamesToday >= MAX_RENAMES_PER_DAY) {
    return {
      ok: false,
      error: 'rename_limit',
      renames_today: renamesToday,
      renames_left: 0,
      instagram: row.instagram,
    };
  }

  if (await foughtToday(db, { deviceId, instagram: row.instagram })) {
    return {
      ok: false,
      error: 'handle_locked_today',
      renames_today: renamesToday,
      renames_left: MAX_RENAMES_PER_DAY - renamesToday,
      instagram: row.instagram,
    };
  }

  renamesToday += 1;
  await db.batch([
    renameAttemptsStatement(db, row.instagram, instagram),
    // Past wins follow the player to the new handle (ranking reflects the rename).
    db.prepare(`UPDATE daily_wins SET instagram = ?1 WHERE device_id = ?2`).bind(instagram, deviceId),
    // Burn the abandoned handle for everyone.
    db
      .prepare(
        `INSERT OR IGNORE INTO released_handles (instagram, released_by_device, released_at)
         VALUES (?1, ?2, ?3)`,
      )
      .bind(row.instagram, deviceId, nowIso),
    db
      .prepare(
        `UPDATE device_identities
         SET instagram = ?1, change_date = ?2, renames_today = ?3, updated_at = ?4
         WHERE device_id = ?5`,
      )
      .bind(instagram, day, renamesToday, nowIso, deviceId),
  ]);
  await moveVoteMark(db, row.instagram, instagram);

  return {
    ok: true,
    instagram,
    renames_today: renamesToday,
    renames_left: Math.max(0, MAX_RENAMES_PER_DAY - renamesToday),
    changed: true,
    created: false,
  };
}

async function handleIdentity(request, env) {
  const ip = clientIp(request, env);
  if (!rateLimit(`post:${ip}`, RATE.postPerIp)) {
    return json({ error: 'rate_limited' }, 429, { 'cache-control': 'no-store' });
  }

  const parsed = await readJsonBody(request);
  if (parsed.error) {
    return json({ error: parsed.error }, 400, { 'cache-control': 'no-store' });
  }
  const body = parsed.data || {};
  const deviceId = String(body.device_id || '').trim();
  const instagram = normalizeInstagram(body.instagram);
  // Server day only: a client-supplied change_date used to let people reset the rename limit.
  const day = utcToday();

  if (!DEVICE_RE.test(deviceId)) {
    return json({ error: 'invalid_device' }, 400, { 'cache-control': 'no-store' });
  }
  if (!instagram) {
    return json({ error: 'invalid_instagram' }, 400, { 'cache-control': 'no-store' });
  }

  try {
    const result = await claimIdentity(env.DB, { deviceId, instagram, day });
    if (!result.ok) return identityErrorResponse(result);
    return json(
      {
        ok: true,
        instagram: result.instagram,
        renames_today: result.renames_today,
        renames_left: result.renames_left,
        changed: result.changed,
        created: result.created,
      },
      result.created ? 201 : 200,
      { 'cache-control': 'no-store' },
    );
  } catch (err) {
    // Two devices racing for the same handle: the unique index picks the winner.
    if (/UNIQUE|constraint/i.test(String(err?.message || err))) {
      return json({ error: 'instagram_taken' }, 409, { 'cache-control': 'no-store' });
    }
    console.error('identity_failed', err);
    return json({ error: 'db_unavailable' }, 503, { 'cache-control': 'no-store' });
  }
}

/**
 * Discord webhook ping ("who + when"). Optional: without the EVENT_WEBHOOK secret it does nothing.
 * Runs after the response (ctx.waitUntil) and swallows every error.
 */
function notifyOwner(env, ctx, { instagram, gameId, playDate, wonAt }) {
  const url = String(env.EVENT_WEBHOOK || '').trim();
  if (!url) return;
  const task = fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      content: `🌟 Evento especial superado en ${gameId}: @${instagram} (día ${playDate}, ${wonAt})`,
      allowed_mentions: { parse: [] },
    }),
  }).catch((err) => console.error('notify_failed', err));
  if (ctx?.waitUntil) ctx.waitUntil(task);
}

async function handleWin(request, env, ctx) {
  const ip = clientIp(request, env);
  if (!rateLimit(`post:${ip}`, RATE.postPerIp)) {
    return json({ error: 'rate_limited' }, 429, { 'cache-control': 'no-store' });
  }

  // Optional shared secret (set later with wrangler secret). Empty = open community mode.
  const secret = env.SUBMIT_SECRET;
  if (secret) {
    const got = request.headers.get('x-hortelano-submit') || '';
    if (got !== secret) {
      return json({ error: 'unauthorized' }, 401, { 'cache-control': 'no-store' });
    }
  }

  const parsed = await readJsonBody(request);
  if (parsed.error) {
    return json({ error: parsed.error }, 400, { 'cache-control': 'no-store' });
  }
  const body = parsed.data || {};

  const gameId = String(body.game_id || '').trim();
  const playDate = String(body.play_date || '').trim();
  const seed = String(body.seed ?? '').trim();
  const deviceId = String(body.device_id || '').trim();
  const instagram = normalizeInstagram(body.instagram);
  // Optional (newer launchers): NULL when missing or impossible, never a reason to reject.
  const turns = optionalInt(body.turns, TURNS_RANGE);
  const aliveCount = optionalInt(body.alive_count, ALIVE_RANGE);
  const rivalsDown = optionalInt(body.rivals_down, RIVALS_DOWN_RANGE);
  const attemptId = String(body.attempt_id || '').trim();

  if (!GAME_RE.test(gameId) || !ALLOWED_GAMES.includes(gameId)) {
    return json({ error: 'invalid_game' }, 400, { 'cache-control': 'no-store' });
  }
  const team = parseTeam(gameId, body.team);
  const rivalVariant = optionalRivalVariant(gameId, playDate, body.rival_variant);
  if (!isAllowedPlayDate(playDate)) {
    return json({ error: 'invalid_date' }, 400, { 'cache-control': 'no-store' });
  }
  if (!instagram) {
    return json({ error: 'invalid_instagram' }, 400, { 'cache-control': 'no-store' });
  }
  if (!DEVICE_RE.test(deviceId)) {
    return json({ error: 'invalid_device' }, 400, { 'cache-control': 'no-store' });
  }

  const expect = expectedSeed(gameId, playDate);
  if (!expect || seed !== expect) {
    return json({ error: 'seed_mismatch' }, 400, { 'cache-control': 'no-store' });
  }
  if (attemptId && !ATTEMPT_ID_RE.test(attemptId)) return fail('invalid_attempt');

  try {
    const existingDevice = await env.DB.prepare(
      `SELECT id, instagram FROM daily_wins
       WHERE game_id = ?1 AND play_date = ?2 AND device_id = ?3`,
    )
      .bind(gameId, playDate, deviceId)
      .first();

    if (existingDevice) {
      // Idempotent: same device already submitted — return the board. Metrics are only filled
      // in where still empty (first values win): a retry can complete a win, never rewrite it.
      if (turns !== null || aliveCount !== null || rivalVariant !== null) {
        await env.DB.prepare(
          `UPDATE daily_wins
           SET turns = COALESCE(turns, ?1), alive_count = COALESCE(alive_count, ?2),
               rival_variant = COALESCE(rival_variant, ?4)
           WHERE id = ?3`,
        )
          .bind(turns, aliveCount, existingDevice.id, rivalVariant)
          .run();
      }
      const entries = await listEntries(env.DB, gameId, playDate);
      const rank = entries.findIndex((e) => e.instagram === existingDevice.instagram) + 1;
      // `day` only when this device has a fight (and null for Horte's).
      const fought = await readAttempt(env.DB, gameId, playDate, 'daily', deviceId);
      const day = existingDevice.instagram === HORTE_HANDLE
        ? { day: null }
        : fought && { day: await dayStats(env.DB, gameId, playDate, 'daily') };
      return json(
        {
          ok: true,
          already: true,
          rank: rank || null,
          entries,
          count: entries.length,
          ...day,
        },
        200,
        { 'cache-control': 'no-store' },
      );
    }

    // The device the win is saved under: this one, unless the @ moved to another PC mid-fight.
    let owner = deviceId;
    let fight = await readAttempt(env.DB, gameId, playDate, 'daily', deviceId);
    if (!fight && attemptId) {
      // The fight went with the @; only its own attempt_id finds it.
      const moved = await readMovedAttempt(env.DB, gameId, playDate, instagram, attemptId);
      if (moved) {
        fight = moved;
        owner = moved.device_id;
      }
    }
    /** `already` answer for the win a parallel or earlier request saved; null if there is none. */
    const answerSaved = async () => {
      const saved = await env.DB.prepare(
        `SELECT instagram FROM daily_wins WHERE game_id = ?1 AND play_date = ?2 AND device_id = ?3`,
      )
        .bind(gameId, playDate, owner)
        .first();
      if (!saved) return null;
      const entries = await listEntries(env.DB, gameId, playDate);
      const rank = entries.findIndex((e) => e.instagram === saved.instagram) + 1;
      return json(
        {
          ok: true,
          already: true,
          rank: rank || null,
          entries,
          count: entries.length,
          day: saved.instagram === HORTE_HANDLE ? null : await dayStats(env.DB, gameId, playDate, 'daily'),
        },
        200,
        { 'cache-control': 'no-store' },
      );
    };
    // Without `attempt_id` (the client lost it) the win belongs to the device's fight anyway.
    const close = fight && {
      gameId, playDate, mode: 'daily', deviceId: owner, attemptId: fight.attempt_id, result: 'won', turns, rivalsDown,
      aliveCount, token: newId(),
    };
    if (!fight) {
      if (attemptId) return fail('attempt_missing', 409);
      // Off unless the variable holds a date: from that play_date a win needs its fight.
      const from = String(env.REQUIRE_ATTEMPT_FROM || '').trim();
      if (DATE_RE.test(from) && playDate >= from) return fail('attempt_required', 409);
    } else {
      if (attemptId && fight.attempt_id !== attemptId) return fail('already_played', 409);
      if (fight.instagram === null) {
        // Counts on the scoreboard, but a fight started without @ does not enter the ranking.
        let { result } = fight;
        let cutStreak = 0;
        if (result === null) {
          const done = readClose(await env.DB.batch(closeStatements(env.DB, close)), 0, 'won');
          cutStreak = done.cutStreak;
          result = done.closed ? 'won' : (await readAttempt(env.DB, gameId, playDate, 'daily', deviceId))?.result;
        }
        if (result !== 'won') return fail('attempt_closed', 409);
        return fail('attempt_anonymous', 409, { day: await dayStats(env.DB, gameId, playDate, 'daily', cutStreak) });
      }
      // Closed as won: the win may have been saved after the look at daily_wins above.
      if (fight.result !== null) {
        return (fight.result === 'won' && (await answerSaved())) || fail('attempt_closed', 409);
      }
      const wait = fight.opened_at + MIN_FIGHT_MS - Date.now();
      if (wait > 0) return fail('too_soon', 409, { retry_in: Math.ceil(wait / 1000) });
    }

    // With a fight, the @ is the device's current one (it follows a rename), whatever was sent.
    // A moved fight already carries the @ of its new PC: nothing to claim for this one.
    let own = null;
    if (fight && owner !== deviceId) own = fight;
    else if (fight) {
      own = await env.DB.prepare(`SELECT instagram FROM device_identities WHERE device_id = ?1`).bind(deviceId).first();
    }
    const handle = own?.instagram || instagram;
    if (!own) {
      const identity = await claimIdentity(env.DB, {
        deviceId,
        instagram,
        day: utcToday(),
      });
      if (!identity.ok) return identityErrorResponse(identity);
    }

    const countRow = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM daily_wins WHERE game_id = ?1 AND play_date = ?2`,
    )
      .bind(gameId, playDate)
      .first();
    const dayCount = Number(countRow?.n || 0);

    if (dayCount >= MAX_WINS_PER_DAY) {
      return json({ error: 'day_full' }, 503, { 'cache-control': 'no-store' });
    }

    const existingIg = await env.DB.prepare(
      `SELECT device_id FROM daily_wins
       WHERE game_id = ?1 AND play_date = ?2 AND instagram = ?3`,
    )
      .bind(gameId, playDate, handle)
      .first();

    if (existingIg && existingIg.device_id !== owner) {
      return json({ error: 'instagram_taken' }, 409, { 'cache-control': 'no-store' });
    }

    const wonAt = new Date().toISOString();
    const id = newId();

    const row = [id, gameId, playDate, seed, handle, owner, wonAt, aliveCount, turns, rivalVariant];
    // With a fight, every statement only acts if THIS request closed it.
    const ifClosed = `EXISTS (SELECT 1 FROM attempts WHERE game_id = ?2 AND play_date = ?3 AND mode = 'daily'
         AND device_id = ?6 AND close_token = ?11)`;
    const insertWin = fight
      ? env.DB.prepare(
        `INSERT INTO daily_wins
          (id, game_id, play_date, seed, instagram, device_id, won_at, alive_count, turns, rival_variant, verified)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1 WHERE ${ifClosed}`,
      ).bind(...row, close.token)
      : env.DB.prepare(
        `INSERT INTO daily_wins
          (id, game_id, play_date, seed, instagram, device_id, won_at, alive_count, turns, rival_variant)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
      ).bind(...row);

    // A win on an event day (decided by the seed, never by the client) = event cleared.
    const eventCleared = isSpecialDay(gameId, playDate);
    const statements = [insertWin];
    if (eventCleared) {
      statements.push(
        fight
          ? env.DB.prepare(
            `INSERT OR IGNORE INTO event_clears (device_id, game_id, play_date, cleared_at)
             SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM attempts WHERE game_id = ?2 AND play_date = ?3
               AND mode = 'daily' AND device_id = ?1 AND close_token = ?5)`,
          ).bind(owner, gameId, playDate, wonAt, close.token)
          : env.DB.prepare(
            `INSERT OR IGNORE INTO event_clears (device_id, game_id, play_date, cleared_at)
             VALUES (?1, ?2, ?3, ?4)`,
          ).bind(owner, gameId, playDate, wonAt),
      );
    }

    let cutStreak = 0;
    if (fight) {
      const done = readClose(await env.DB.batch(closeStatements(env.DB, close, statements)), statements.length, 'won');
      if (!done.closed) {
        // A parallel request closed it first: answer what it left.
        return (await answerSaved()) || fail('attempt_closed', 409);
      }
      cutStreak = done.cutStreak;
    } else {
      // Horte with an older launcher: his row goes with the win so it starts hidden. Without a
      // fight it never enters the scoreboard ('legacy' = nothing left to add).
      if (handle === HORTE_HANDLE) {
        statements.push(
          env.DB.prepare(
            `INSERT INTO horte_days (game_id, play_date, opened_at, result, turns, rivals_down, alive_count, settled_token)
             VALUES (?1, ?2, ?3, 'won', ?4, ?5, ?6, 'legacy')
             ON CONFLICT (game_id, play_date) DO UPDATE SET result = 'won', turns = excluded.turns,
               rivals_down = excluded.rivals_down, alive_count = excluded.alive_count
             WHERE horte_days.result IS NULL`,
          ).bind(gameId, playDate, Date.parse(wonAt), turns, rivalsDown, aliveCount),
        );
      }
      if (statements.length > 1) await env.DB.batch(statements);
      else await insertWin.run();
    }
    // Tell the owner. Never blocks or fails the win; only reached on a brand-new win,
    // so retries (the `already` branches above) cannot notify twice.
    if (eventCleared) notifyOwner(env, ctx, { instagram: handle, gameId, playDate, wonAt });
    // Only brand-new wins report the day's team, so retries cannot inflate `reports`.
    // Never Horte's: a day's team showing up (or weighing more) would tell he won it.
    if (team && handle !== HORTE_HANDLE) await reportDayTeam(env.DB, { gameId, playDate, team });

    const entries = await listEntries(env.DB, gameId, playDate);
    const rank = entries.findIndex((e) => e.instagram === handle) + 1;
    const day = handle === HORTE_HANDLE
      ? { day: null }
      : fight && { day: await dayStats(env.DB, gameId, playDate, 'daily', cutStreak) };
    return json(
      {
        ok: true,
        already: false,
        rank: rank || null,
        entries,
        count: entries.length,
        event_cleared: eventCleared,
        ...day,
      },
      201,
      { 'cache-control': 'no-store' },
    );
  } catch (err) {
    const msg = String(err?.message || err);
    // Unique constraint race
    if (msg.includes('UNIQUE') || msg.includes('constraint')) {
      return json({ error: 'conflict' }, 409, { 'cache-control': 'no-store' });
    }
    console.error('ranking_post_failed', err);
    return json({ error: 'db_unavailable' }, 503, { 'cache-control': 'no-store' });
  }
}

/** Optional `?game=` filter; empty = all ROMs. Returns undefined when invalid. */
function parseGameFilter(url) {
  const gameId = (url.searchParams.get('game') || '').trim();
  if (!gameId) return null;
  if (!GAME_RE.test(gameId) || !ALLOWED_GAMES.includes(gameId)) return undefined;
  return gameId;
}

/** Per-ROM streaks → overall best/current (max across ROMs) + per-game detail. */
function streaksByGame(rows, today) {
  const byGame = new Map();
  for (const r of rows) {
    if (!byGame.has(r.game_id)) byGame.set(r.game_id, []);
    byGame.get(r.game_id).push(r.play_date);
  }
  let current = 0;
  let best = 0;
  const perGame = {};
  for (const [gameId, dates] of byGame) {
    const s = computeStreaks(dates, today);
    perGame[gameId] = s;
    current = Math.max(current, s.current);
    best = Math.max(best, s.best);
  }
  return { current, best, perGame };
}

/** All-time ranking: most wins first (ties: who won first), summed across ROMs. */
async function handleRankingAll(request, env) {
  const ip = clientIp(request, env);
  if (!rateLimit(`get:${ip}`, RATE.getPerIp)) {
    return json({ error: 'rate_limited' }, 429, { 'cache-control': 'no-store' });
  }
  const url = new URL(request.url);
  const gameId = parseGameFilter(url);
  if (gameId === undefined) {
    return json({ error: 'invalid_game' }, 400, { 'cache-control': 'no-store' });
  }
  const sort = parseSort(url);
  if (!sort) {
    return json({ error: 'invalid_sort' }, 400, { 'cache-control': 'no-store' });
  }

  try {
    const hidden = await hiddenHorteDays(env.DB);
    const skip = notHidden(hidden);
    // First winner ever of one ROM (only with ?game=; across ROMs it would mean little).
    const firstEver = gameId
      ? await env.DB.prepare(
        `SELECT instagram, play_date, won_at FROM daily_wins WHERE game_id = ?1${skip}
         ORDER BY won_at ASC LIMIT 1`,
      )
        .bind(gameId)
        .first()
      : null;
    const extra = gameId ? { first_ever: firstEver || null } : {};

    // M1: with a ROM the filter is a plain `game_id = ?1`, so SQLite searches the 0009 indexes;
    // `(?1 IS NULL OR game_id = ?1)` made it read every win of every ROM.
    const inGame = `${gameId ? 'game_id = ?1' : '?1 IS NULL'}${skip}`;

    if (sort === 'turns') {
      // Best mark per @: fewest turns in a single win. Who never sent turns goes last, with no
      // mark and no day, by their first win.
      // B4: of several wins with that mark, the earliest one is shown, and equal marks rank by
      // who got there first (then by @), so the order never depends on how rows are stored.
      const { results } = await env.DB.prepare(
        `SELECT instagram, turns AS best_turns, CASE WHEN turns IS NOT NULL THEN play_date END AS play_date FROM (
           SELECT instagram, turns, play_date, won_at,
                  ROW_NUMBER() OVER (PARTITION BY instagram ORDER BY turns IS NULL, turns ASC, won_at ASC) AS rn
           FROM daily_wins WHERE ${inGame}
         )
         WHERE rn = 1
         ORDER BY turns IS NULL, turns ASC, won_at ASC, instagram ASC LIMIT ?2`,
      )
        .bind(gameId, MAX_ENTRIES)
        .all();
      const rows = results || [];
      const badges = await badgesFor(env.DB, rows.map((r) => r.instagram), hidden);
      const entries = rows.map((row, index) => ({
        rank: index + 1,
        instagram: row.instagram,
        display: `@${row.instagram}`,
        badges: badges.get(row.instagram) || [],
        best_turns: row.best_turns,
        best_play_date: row.play_date,
      }));
      return json({ game_id: gameId, sort, entries, count: entries.length, ...extra }, 200, {
        'cache-control': 'public, max-age=60',
      });
    }

    const top = `SELECT instagram, COUNT(*) AS wins, MIN(won_at) AS first_win
                 FROM daily_wins WHERE ${inGame}
                 GROUP BY instagram ORDER BY wins DESC, first_win ASC, instagram ASC LIMIT ?2`;
    const { results: ranked } = await env.DB.prepare(top).bind(gameId, MAX_ENTRIES).all();
    const { results: wins } = await env.DB.prepare(
      `SELECT instagram, game_id, play_date FROM daily_wins
       WHERE ${inGame}
         AND instagram IN (SELECT instagram FROM (${top}))`,
    )
      .bind(gameId, MAX_ENTRIES)
      .all();

    const byPlayer = new Map();
    for (const w of wins || []) {
      if (!byPlayer.has(w.instagram)) byPlayer.set(w.instagram, []);
      byPlayer.get(w.instagram).push(w);
    }
    const today = utcToday();
    const badges = await badgesFor(env.DB, (ranked || []).map((r) => r.instagram), hidden);
    const entries = (ranked || []).map((row, index) => ({
      rank: index + 1,
      instagram: row.instagram,
      display: `@${row.instagram}`,
      badges: badges.get(row.instagram) || [],
      wins: row.wins,
      current_streak: streaksByGame(byPlayer.get(row.instagram) || [], today).current,
    }));
    return json({ game_id: gameId, sort, entries, count: entries.length, ...extra }, 200, {
      'cache-control': 'public, max-age=60',
    });
  } catch (err) {
    console.error('ranking_all_failed', err);
    return json({ error: 'db_unavailable' }, 503, { 'cache-control': 'no-store' });
  }
}

/** Player card: totals, rank, streaks and the full win history (newest first). */
async function handlePlayer(request, env, rawHandle) {
  const ip = clientIp(request, env);
  if (!rateLimit(`get:${ip}`, RATE.getPerIp)) {
    return json({ error: 'rate_limited' }, 429, { 'cache-control': 'no-store' });
  }
  const handle = normalizeInstagram(decodeURIComponent(rawHandle || ''));
  if (!handle) return json({ error: 'invalid_instagram' }, 400, { 'cache-control': 'no-store' });
  const gameId = parseGameFilter(new URL(request.url));
  if (gameId === undefined) {
    return json({ error: 'invalid_game' }, 400, { 'cache-control': 'no-store' });
  }

  try {
    const hidden = await hiddenHorteDays(env.DB);
    const skip = notHidden(hidden);
    const { results } = await env.DB.prepare(
      `SELECT game_id, play_date, won_at FROM daily_wins
       WHERE instagram = ?1 AND (?2 IS NULL OR game_id = ?2)${skip}
       ORDER BY play_date DESC, game_id ASC LIMIT 1000`,
    )
      .bind(handle, gameId)
      .all();
    const rows = results || [];
    if (rows.length === 0) {
      return json({ error: 'player_not_found' }, 404, { 'cache-control': 'no-store' });
    }

    const today = utcToday();
    const streaks = streaksByGame(rows, today);
    // Mark the win right after a broken streak so the UI can show "racha rota: <día>".
    const brokenOn = new Map();
    for (const [g, s] of Object.entries(streaks.perGame)) {
      for (const b of s.breaks) brokenOn.set(`${g}|${b.after}`, b.broken_on);
    }
    const history = rows.map((r) => ({
      game_id: r.game_id,
      play_date: r.play_date,
      won_at: r.won_at,
      broken_on: brokenOn.get(`${r.game_id}|${r.play_date}`) || null,
    }));

    const mine = await env.DB.prepare(
      `SELECT COUNT(*) AS wins, MIN(won_at) AS first_win FROM daily_wins
       WHERE instagram = ?1 AND (?2 IS NULL OR game_id = ?2)${skip}`,
    )
      .bind(handle, gameId)
      .first();
    const above = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM (
         SELECT COUNT(*) AS w, MIN(won_at) AS m FROM daily_wins
         WHERE ${gameId ? 'game_id = ?1' : '?1 IS NULL'}${skip} GROUP BY instagram
       ) WHERE w > ?2 OR (w = ?2 AND m < ?3)`,
    )
      .bind(gameId, mine.wins, mine.first_win)
      .first();

    return json(
      {
        instagram: handle,
        display: `@${handle}`,
        badges: (await badgesFor(env.DB, [handle], hidden)).get(handle) || [],
        rank: Number(above?.n || 0) + 1,
        wins: mine.wins,
        current_streak: streaks.current,
        best_streak: streaks.best,
        history,
      },
      200,
      { 'cache-control': 'public, max-age=30' },
    );
  } catch (err) {
    console.error('player_failed', err);
    return json({ error: 'db_unavailable' }, 503, { 'cache-control': 'no-store' });
  }
}

/** Avatars are tiny (the client shrinks them to 128x128 JPEG); hard caps keep D1 rows small. */
const AVATAR_MAX_BYTES = 16 * 1024;
const AVATAR_BODY_MAX = 24 * 1024;
const AVATAR_DATA_URL_RE = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+=*)$/;

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/** Magic-byte check so a "jpeg" data URL can't smuggle arbitrary bytes. */
function looksLikeImage(type, bytes) {
  if (type === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (type === 'image/png') return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  if (type === 'image/webp') {
    const tag = String.fromCharCode(...bytes.slice(0, 4)) + String.fromCharCode(...bytes.slice(8, 12));
    return tag === 'RIFFWEBP';
  }
  return false;
}

/** Only the device that owns an identity can set (and replace) the photo of its @. */
async function handleAvatarUpload(request, env) {
  const ip = clientIp(request, env);
  if (!rateLimit(`post:${ip}`, RATE.postPerIp)) {
    return json({ error: 'rate_limited' }, 429, { 'cache-control': 'no-store' });
  }
  const parsed = await readJsonBody(request, AVATAR_BODY_MAX);
  if (parsed.error) return json({ error: parsed.error }, 400, { 'cache-control': 'no-store' });

  const deviceId = String(parsed.data?.device_id || '').trim();
  if (!DEVICE_RE.test(deviceId)) {
    return json({ error: 'invalid_device' }, 400, { 'cache-control': 'no-store' });
  }
  const match = AVATAR_DATA_URL_RE.exec(String(parsed.data?.image || ''));
  if (!match) return json({ error: 'invalid_image' }, 400, { 'cache-control': 'no-store' });
  const [, contentType, b64] = match;

  let bytes;
  try {
    bytes = base64ToBytes(b64);
  } catch {
    return json({ error: 'invalid_image' }, 400, { 'cache-control': 'no-store' });
  }
  if (bytes.length > AVATAR_MAX_BYTES) {
    return json({ error: 'image_too_large' }, 413, { 'cache-control': 'no-store' });
  }
  if (!looksLikeImage(contentType, bytes)) {
    return json({ error: 'invalid_image' }, 400, { 'cache-control': 'no-store' });
  }

  try {
    const owner = await env.DB.prepare(`SELECT instagram FROM device_identities WHERE device_id = ?1`)
      .bind(deviceId)
      .first();
    if (!owner) return json({ error: 'identity_required' }, 409, { 'cache-control': 'no-store' });

    await env.DB.prepare(
      `INSERT INTO device_avatars (device_id, content_type, image, updated_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(device_id) DO UPDATE SET
         content_type = excluded.content_type, image = excluded.image, updated_at = excluded.updated_at`,
    )
      .bind(deviceId, contentType, b64, new Date().toISOString())
      .run();
    return json({ ok: true, instagram: owner.instagram }, 200, { 'cache-control': 'no-store' });
  } catch (err) {
    console.error('avatar_upload_failed', err);
    return json({ error: 'db_unavailable' }, 503, { 'cache-control': 'no-store' });
  }
}

/** Serves the photo of the device that currently owns `<handle>`; 404 → the UI draws an initial. */
async function handleAvatar(request, env, rawHandle) {
  const ip = clientIp(request, env);
  if (!rateLimit(`get:${ip}`, RATE.getPerIp)) {
    return json({ error: 'rate_limited' }, 429, { 'cache-control': 'no-store' });
  }
  let handle;
  try {
    handle = normalizeInstagram(decodeURIComponent(rawHandle || ''));
  } catch {
    handle = null;
  }
  if (!handle) return json({ error: 'invalid_instagram' }, 400, { 'cache-control': 'no-store' });

  try {
    const row = await env.DB.prepare(
      `SELECT a.content_type, a.image FROM device_identities i
       JOIN device_avatars a ON a.device_id = i.device_id
       WHERE i.instagram = ?1`,
    )
      .bind(handle)
      .first();
    if (!row) return json({ error: 'no_avatar' }, 404, { 'cache-control': 'public, max-age=60' });
    return new Response(base64ToBytes(row.image), {
      status: 200,
      headers: { 'content-type': row.content_type, 'cache-control': 'public, max-age=300' },
    });
  } catch (err) {
    console.error('avatar_failed', err);
    return json({ error: 'no_avatar' }, 404, { 'cache-control': 'no-store' });
  }
}

/* ------------------------------------------------------------------------------------------
 * 4.3 — Move an @ to a new PC with a one-time transfer code.
 * The device id works as a password, so it is never exported; instead the OLD PC asks for a
 * short-lived code and the NEW PC redeems it. Only the code's SHA-256 is stored.
 * ---------------------------------------------------------------------------------------- */

const TRANSFER_TTL_MS = 10 * 60_000;
/** M2: transfer codes one PC may create per UTC day (each one a chance to hand the @ around). */
const TRANSFER_STARTS_PER_DAY = 3;
const TRANSFER_CODE_LENGTH = 10; // 10 × 5 bits = 50 bits: guessing within 10 minutes is hopeless.
/** Crockford base32: no I, L, O, U (read back as 1, 1, 0 — see normalizeTransferCode). */
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${TRANSFER_CODE_LENGTH}}$`);

function newTransferCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(TRANSFER_CODE_LENGTH));
  // 256 is a multiple of 32, so `& 31` is unbiased.
  return Array.from(bytes, (b) => CODE_ALPHABET[b & 31]).join('');
}

/** Accepts what a person types: any case, spaces or dashes, O for 0 and I/L for 1. */
function normalizeTransferCode(raw) {
  const value = String(raw || '')
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return CODE_RE.test(value) ? value : null;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * True when `deviceId` gave `instagram` away through a transfer code AND another PC still holds
 * it (B3: once that @ is burned or released, the usual rules answer instead). Never breaks identity.
 */
async function transferredAway(db, deviceId, instagram) {
  try {
    const row = await db
      .prepare(
        `SELECT 1 AS x FROM identity_transfers
         WHERE from_device = ?1 AND instagram = ?2 AND status = 'used'
           AND EXISTS (SELECT 1 FROM device_identities WHERE instagram = ?2 AND device_id != ?1)
         LIMIT 1`,
      )
      .bind(deviceId, instagram)
      .first();
    return Boolean(row);
  } catch (err) {
    console.error('transfer_lookup_failed', err); // e.g. migration 0006 not applied yet
    return false;
  }
}

/**
 * The per-@ vote mark (votes.instagram, 0009) follows a rename, or rename + transfer would give
 * the same person a second vote. Outside the rename batch and fail-open, so a missing 0008/0009
 * never blocks a rename. OR IGNORE: a released @ coming back may already hold a vote in that
 * poll; that one is kept.
 */
async function moveVoteMark(db, fromHandle, toHandle) {
  try {
    await db.prepare(`UPDATE OR IGNORE votes SET instagram = ?1 WHERE instagram = ?2`).bind(toHandle, fromHandle).run();
  } catch (err) {
    console.error('vote_mark_move_failed', err);
  }
}

/**
 * Changes already spent today by a PC with no identity row: 0, unless it gave its @ away today,
 * in which case it is the budget it had then plus one for the transfer (A1). Used for its next @.
 */
async function donorRenamesToday(db, deviceId, day) {
  try {
    // Every transfer claimed today counts (two can share a timestamp): the highest budget wins.
    const row = await db
      .prepare(
        `SELECT MAX(CASE WHEN from_change_date = ?2 THEN COALESCE(from_renames_today, 0) ELSE 0 END)
                  AS before_transfer
         FROM identity_transfers
         WHERE from_device = ?1 AND status = 'used' AND claimed_at >= ?3`,
      )
      .bind(deviceId, day, `${day}T00:00:00.000Z`)
      .first();
    if (row?.before_transfer === null || row?.before_transfer === undefined) return 0;
    return Number(row.before_transfer) + 1;
  } catch (err) {
    console.error('donor_budget_lookup_failed', err); // migrations 0006/0009 not applied yet
    return 0;
  }
}

/** OLD PC: `{ device_id }` → `{ code, expires_at }`, shown once. A new code cancels the previous one. */
async function handleTransferStart(request, env) {
  const ip = clientIp(request, env);
  if (!rateLimit(`post:${ip}`, RATE.postPerIp)) {
    return json({ error: 'rate_limited' }, 429, { 'cache-control': 'no-store' });
  }
  const parsed = await readJsonBody(request);
  if (parsed.error) return json({ error: parsed.error }, 400, { 'cache-control': 'no-store' });
  const deviceId = String(parsed.data?.device_id || '').trim();
  if (!DEVICE_RE.test(deviceId)) {
    return json({ error: 'invalid_device' }, 400, { 'cache-control': 'no-store' });
  }

  try {
    const identity = await env.DB.prepare(`SELECT instagram FROM device_identities WHERE device_id = ?1`)
      .bind(deviceId)
      .first();
    if (!identity) return json({ error: 'identity_required' }, 409, { 'cache-control': 'no-store' });

    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAt = new Date(now.getTime() + TRANSFER_TTL_MS).toISOString();
    const code = newTransferCode();
    const codeHash = await sha256Hex(code);
    const dayAgo = new Date(now.getTime() - 86_400_000).toISOString();
    const dayStart = `${utcToday()}T00:00:00.000Z`;
    const results = await env.DB.batch([
      // M2: at most TRANSFER_STARTS_PER_DAY codes per PC per UTC day (any status counts). The
      // check and the insert are one statement, so two parallel starts cannot both slip in.
      env.DB.prepare(
        `INSERT INTO identity_transfers (code_hash, from_device, instagram, created_at, expires_at, status)
         SELECT ?1, ?2, ?3, ?4, ?5, 'pending'
         WHERE (SELECT COUNT(*) FROM identity_transfers WHERE from_device = ?2 AND created_at >= ?6) < ?7`,
      ).bind(codeHash, deviceId, identity.instagram, nowIso, expiresAt, dayStart, TRANSFER_STARTS_PER_DAY),
      // Only one live code per PC: the new one (if it was created) cancels the previous ones.
      env.DB.prepare(
        `UPDATE identity_transfers SET status = 'expired'
         WHERE from_device = ?1 AND status = 'pending' AND code_hash != ?2
           AND EXISTS (SELECT 1 FROM identity_transfers WHERE code_hash = ?2)`,
      ).bind(deviceId, codeHash),
      // Housekeeping: unused codes are worthless after expiry. `used` rows stay (identity_transferred,
      // donor budget, idempotent claim). Partial index idx_transfers_live_expiry (0009).
      env.DB.prepare(
        `DELETE FROM identity_transfers WHERE status != 'used' AND expires_at < ?1`,
      ).bind(dayAgo),
    ]);
    if (Number(results?.[0]?.meta?.changes || 0) !== 1) {
      return json({ error: 'transfer_limit' }, 429, { 'cache-control': 'no-store' });
    }
    return json(
      { ok: true, instagram: identity.instagram, code, expires_at: expiresAt },
      201,
      { 'cache-control': 'no-store' },
    );
  } catch (err) {
    console.error('transfer_start_failed', err);
    return json({ error: 'db_unavailable' }, 503, { 'cache-control': 'no-store' });
  }
}

/** 200 answer of a claim: the identity now on this device. */
function claimAnswer(identity, extra = {}) {
  const renamesToday = identity?.change_date === utcToday() ? Number(identity.renames_today) || 0 : 0;
  return json(
    {
      ok: true,
      instagram: identity?.instagram ?? null,
      renames_today: renamesToday,
      renames_left: Math.max(0, MAX_RENAMES_PER_DAY - renamesToday),
      ...extra,
    },
    200,
    { 'cache-control': 'no-store' },
  );
}

/**
 * NEW PC: `{ code, device_id }` → the identity (and its wins, event badge and photo) moves to
 * this device in ONE atomic batch; the old PC loses it. The new device must be unused, so
 * nothing collides with the unique indexes and two identities never merge.
 * The rename budget (change_date, renames_today) travels with the row and burned handles are
 * keyed by @, so a transfer cannot be used to dodge either limit.
 */
async function handleTransferClaim(request, env) {
  const ip = clientIp(request, env);
  if (!rateLimit(`claim:${ip}`, RATE.claimPerIp)) {
    return json({ error: 'rate_limited' }, 429, { 'cache-control': 'no-store' });
  }
  const parsed = await readJsonBody(request);
  if (parsed.error) return json({ error: parsed.error }, 400, { 'cache-control': 'no-store' });
  const deviceId = String(parsed.data?.device_id || '').trim();
  if (!DEVICE_RE.test(deviceId)) {
    return json({ error: 'invalid_device' }, 400, { 'cache-control': 'no-store' });
  }
  // Same answer for malformed, unknown, expired and already used codes: nothing leaks.
  const invalidCode = () => json({ error: 'invalid_code' }, 400, { 'cache-control': 'no-store' });
  const code = normalizeTransferCode(parsed.data?.code);
  if (!code) return invalidCode();

  try {
    const codeHash = await sha256Hex(code);
    const nowIso = new Date().toISOString();
    const readTransfer = () => env.DB.prepare(
      `SELECT status, expires_at, claimed_by FROM identity_transfers WHERE code_hash = ?1`,
    )
      .bind(codeHash)
      .first();
    // M3: the move already happened for THIS device (its answer got lost, or a parallel retry
    // won the race): answer it again. Any other device keeps getting `invalid_code`.
    const replay = async (row) => {
      if (row?.status !== 'used' || row.claimed_by !== deviceId) return null;
      const identity = await env.DB.prepare(
        `SELECT instagram, change_date, renames_today FROM device_identities WHERE device_id = ?1`,
      )
        .bind(deviceId)
        .first();
      return identity ? claimAnswer(identity, { already: true }) : null;
    };
    const transfer = await readTransfer();
    const replayed = await replay(transfer);
    if (replayed) return replayed;
    // B6: the code is checked before the device, so a made-up code reveals nothing about it.
    if (!transfer || transfer.status !== 'pending' || !(Date.parse(transfer.expires_at) > Date.parse(nowIso))) {
      return invalidCode();
    }

    const inUse = await env.DB.prepare(
      `SELECT 1 AS x FROM device_identities WHERE device_id = ?1
       UNION ALL SELECT 1 FROM daily_wins WHERE device_id = ?1
       UNION ALL SELECT 1 FROM event_clears WHERE device_id = ?1
       UNION ALL SELECT 1 FROM device_avatars WHERE device_id = ?1
       LIMIT 1`,
    )
      .bind(deviceId)
      .first();
    if (inUse) {
      return (await replay(await readTransfer())) ||
        json({ error: 'device_in_use' }, 409, { 'cache-control': 'no-store' });
    }

    // Every move only touches rows of the transfer claimed by THIS request (same claimed_at),
    // so if statement 1 changes nothing the whole batch is a no-op.
    const source = `(SELECT from_device FROM identity_transfers
                     WHERE code_hash = ?1 AND claimed_by = ?2 AND claimed_at = ?3)`;
    const sourceHandle = `(SELECT instagram FROM identity_transfers
                           WHERE code_hash = ?1 AND claimed_by = ?2 AND claimed_at = ?3)`;
    const results = await env.DB.batch([
      // 1. Redeem: pending, not expired, and the old PC still has that exact @ (no rename since).
      //    Its rename budget is kept on the transfer row (A1: the donor PC keeps it).
      env.DB.prepare(
        `UPDATE identity_transfers SET status = 'used', claimed_by = ?2, claimed_at = ?3,
           from_change_date = (SELECT d.change_date FROM device_identities d
                               WHERE d.device_id = identity_transfers.from_device),
           from_renames_today = (SELECT d.renames_today FROM device_identities d
                                 WHERE d.device_id = identity_transfers.from_device)
         WHERE code_hash = ?1 AND status = 'pending' AND expires_at > ?3
           AND EXISTS (SELECT 1 FROM device_identities d
                       WHERE d.device_id = identity_transfers.from_device
                         AND d.instagram = identity_transfers.instagram)`,
      ).bind(codeHash, deviceId, nowIso),
      env.DB.prepare(
        `UPDATE device_identities SET device_id = ?2, updated_at = ?3
         WHERE device_id = ${source} AND instagram = ${sourceHandle}`,
      ).bind(codeHash, deviceId, nowIso),
      env.DB.prepare(
        `UPDATE daily_wins SET device_id = ?2
         WHERE device_id = ${source} AND instagram = ${sourceHandle}`,
      ).bind(codeHash, deviceId, nowIso),
      env.DB.prepare(`UPDATE event_clears SET device_id = ?2 WHERE device_id = ${source}`)
        .bind(codeHash, deviceId, nowIso),
      env.DB.prepare(`UPDATE device_avatars SET device_id = ?2 WHERE device_id = ${source}`)
        .bind(codeHash, deviceId, nowIso),
      ...transferAttemptsStatements(env.DB, { source, sourceHandle, binds: [codeHash, deviceId, nowIso] }),
    ]);
    if (Number(results?.[0]?.meta?.changes || 0) !== 1) {
      return (await replay(await readTransfer())) || invalidCode();
    }

    const identity = await env.DB.prepare(
      `SELECT instagram, change_date, renames_today FROM device_identities WHERE device_id = ?1`,
    )
      .bind(deviceId)
      .first();
    return claimAnswer(identity);
  } catch (err) {
    // The new device got a row between the check and the batch: the batch rolled back.
    if (/UNIQUE|constraint/i.test(String(err?.message || err))) {
      return json({ error: 'device_in_use' }, 409, { 'cache-control': 'no-store' });
    }
    console.error('transfer_claim_failed', err);
    return json({ error: 'db_unavailable' }, 503, { 'cache-control': 'no-store' });
  }
}

/* ------------------------------------------------------------------------------------------
 * 4.4 — Community stats per Pokémon.
 * The daily team comes from the seed, so all winners of a (game, day) share it: the team is
 * stored once per day (day_teams), and its weight is that day's number of wins.
 * Honest limit: only wins are reported, so there is no win RATE per Pokémon and no share of
 * players who won (the number of attempts is unknown).
 * ---------------------------------------------------------------------------------------- */

const TEAM_SIZE = 6;

/** Six species ids in the game's range → sorted JSON text; anything else → null (ignored). */
function parseTeam(gameId, raw) {
  if (!Array.isArray(raw) || raw.length !== TEAM_SIZE) return null;
  const max = SPECIES_MAX[gameId];
  if (!max) return null;
  const ids = raw.map((v) => (typeof v === 'number' ? v : Number.NaN));
  if (!ids.every((n) => Number.isInteger(n) && n >= 1 && n <= max)) return null;
  return JSON.stringify([...ids].sort((a, b) => a - b));
}

/** Never fails a win (e.g. migration 0007 not applied yet). */
async function reportDayTeam(db, { gameId, playDate, team }) {
  try {
    await db
      .prepare(
        `INSERT INTO day_teams (game_id, play_date, species, reports) VALUES (?1, ?2, ?3, 1)
         ON CONFLICT (game_id, play_date, species) DO UPDATE SET reports = reports + 1`,
      )
      .bind(gameId, playDate, team)
      .run();
  } catch (err) {
    console.error('day_team_failed', err);
  }
}

/**
 * GET /stats/pokemon?game=<id>[&date=YYYY-MM-DD]
 * Per day, the most reported team wins (one forged client cannot change it), weighted by that
 * day's wins. Species are sorted by how many wins they were part of.
 * Only days already over in Spain: today's team is never given away.
 */
async function handleStatsPokemon(request, env) {
  const ip = clientIp(request, env);
  if (!rateLimit(`get:${ip}`, RATE.getPerIp)) {
    return json({ error: 'rate_limited' }, 429, { 'cache-control': 'no-store' });
  }
  const url = new URL(request.url);
  const gameId = parseGameFilter(url);
  if (!gameId) return json({ error: 'invalid_game' }, 400, { 'cache-control': 'no-store' });
  const date = (url.searchParams.get('date') || '').trim() || null;
  if (date && !DATE_RE.test(date)) {
    return json({ error: 'invalid_date' }, 400, { 'cache-control': 'no-store' });
  }
  // Two query texts: `(?2 IS NULL OR play_date = ?2)` would stop the index seek on the day.
  const onDay = date ? 'play_date = ?2' : '?2 IS NULL';

  try {
    const hidden = await hiddenHorteDays(env.DB);
    const { results } = await env.DB.prepare(
      `WITH ranked AS (
         SELECT play_date, species,
                ROW_NUMBER() OVER (PARTITION BY play_date ORDER BY reports DESC, species ASC) AS rn
         FROM day_teams WHERE game_id = ?1 AND ${onDay} AND play_date < ?3
       ),
       wins AS (
         SELECT play_date, COUNT(*) AS n FROM daily_wins
         WHERE game_id = ?1 AND ${onDay}${notHidden(hidden)} GROUP BY play_date
       )
       SELECT r.play_date AS play_date, r.species AS species, COALESCE(w.n, 0) AS wins
       FROM ranked r LEFT JOIN wins w ON w.play_date = r.play_date
       WHERE r.rn = 1
       ORDER BY r.play_date DESC`,
    )
      .bind(gameId, date, madridDate())
      .all();

    const bySpecies = new Map();
    let totalWins = 0;
    const days = (results || []).map((row) => {
      const team = JSON.parse(row.species);
      const wins = Number(row.wins) || 0;
      totalWins += wins;
      for (const id of new Set(team)) {
        const s = bySpecies.get(id) || { species: id, wins: 0, days: 0 };
        s.wins += wins;
        s.days += 1;
        bySpecies.set(id, s);
      }
      return { play_date: row.play_date, team, wins };
    });
    const species = [...bySpecies.values()].sort((a, b) => b.wins - a.wins || b.days - a.days || a.species - b.species);
    return json(
      {
        game_id: gameId,
        date,
        days_with_team: days.length,
        total_wins: totalWins,
        species,
        // The per-day list only for a single day (keeps the all-time answer small).
        days: date ? days : undefined,
      },
      200,
      { 'cache-control': 'public, max-age=300' },
    );
  } catch (err) {
    console.error('stats_pokemon_failed', err);
    return json({ error: 'db_unavailable' }, 503, { 'cache-control': 'no-store' });
  }
}

/** GET /stats/today[?date=] → wins per ROM on that UTC day (default today) and distinct players. */
async function handleStatsToday(request, env) {
  const ip = clientIp(request, env);
  if (!rateLimit(`get:${ip}`, RATE.getPerIp)) {
    return json({ error: 'rate_limited' }, 429, { 'cache-control': 'no-store' });
  }
  const url = new URL(request.url);
  const date = (url.searchParams.get('date') || '').trim() || utcToday();
  if (!DATE_RE.test(date) || date > addUtcDays(utcToday(), 1)) {
    return json({ error: 'invalid_date' }, 400, { 'cache-control': 'no-store' });
  }
  try {
    const skip = notHidden(await hiddenHorteDays(env.DB));
    const { results } = await env.DB.prepare(
      `SELECT game_id, COUNT(*) AS n FROM daily_wins WHERE play_date = ?1${skip} GROUP BY game_id`,
    )
      .bind(date)
      .all();
    const players = await env.DB.prepare(
      `SELECT COUNT(DISTINCT instagram) AS n FROM daily_wins WHERE play_date = ?1${skip}`,
    )
      .bind(date)
      .first();
    const games = Object.fromEntries(ALLOWED_GAMES.map((g) => [g, 0]));
    for (const row of results || []) if (row.game_id in games) games[row.game_id] = Number(row.n) || 0;
    return json(
      {
        play_date: date,
        games,
        total_wins: Object.values(games).reduce((a, b) => a + b, 0),
        players: Number(players?.n || 0),
      },
      200,
      { 'cache-control': 'public, max-age=60' },
    );
  } catch (err) {
    console.error('stats_today_failed', err);
    return json({ error: 'db_unavailable' }, 503, { 'cache-control': 'no-store' });
  }
}

/* ------------------------------------------------------------------------------------------
 * 4.5 — Follower polls. Created by `npm run admin:poll-create`, never by a public endpoint.
 * One vote per device; a device id can be made up, so results are a guide, not a count.
 * The device id is never put in a URL: `my_vote` only comes back from POST /vote.
 * ---------------------------------------------------------------------------------------- */

const POLL_ID_RE = /^[a-z0-9_-]{1,40}$/;

/** Dates are compared as instants, never as text ('…00Z' and '…00.000Z' are the same moment). */
function pollIsOpen(poll, now = Date.now()) {
  return Date.parse(poll.opens_at) <= now && now < Date.parse(poll.closes_at);
}

async function pollResults(db, poll) {
  const options = JSON.parse(poll.options);
  const { results } = await db
    .prepare(`SELECT option_index, COUNT(*) AS n FROM votes WHERE poll_id = ?1 GROUP BY option_index`)
    .bind(poll.id)
    .all();
  const counts = new Map((results || []).map((r) => [Number(r.option_index), Number(r.n)]));
  return {
    id: poll.id,
    question: poll.question,
    opens_at: poll.opens_at,
    closes_at: poll.closes_at,
    open: pollIsOpen(poll),
    options: options.map((label, index) => ({ index, label, votes: counts.get(index) || 0 })),
    total: [...counts.values()].reduce((a, b) => a + b, 0),
  };
}

/** GET /poll/current → the open poll, else the last closed one (to show results), else null. */
async function handlePollCurrent(request, env) {
  const ip = clientIp(request, env);
  if (!rateLimit(`get:${ip}`, RATE.getPerIp)) {
    return json({ error: 'rate_limited' }, 429, { 'cache-control': 'no-store' });
  }
  try {
    const nowIso = new Date().toISOString();
    const poll =
      (await env.DB.prepare(
        `SELECT * FROM polls WHERE julianday(opens_at) <= julianday(?1) AND julianday(closes_at) > julianday(?1)
         ORDER BY opens_at DESC LIMIT 1`,
      )
        .bind(nowIso)
        .first()) ||
      (await env.DB.prepare(
        `SELECT * FROM polls WHERE julianday(closes_at) <= julianday(?1) ORDER BY closes_at DESC LIMIT 1`,
      )
        .bind(nowIso)
        .first());
    return json({ poll: poll ? await pollResults(env.DB, poll) : null }, 200, {
      'cache-control': 'public, max-age=30',
    });
  } catch (err) {
    console.error('poll_current_failed', err);
    return json({ error: 'db_unavailable' }, 503, { 'cache-control': 'no-store' });
  }
}

/** POST /vote `{ poll_id, option_index, device_id }` — needs a registered @; one vote per device and per @. */
async function handleVote(request, env) {
  const ip = clientIp(request, env);
  if (!rateLimit(`post:${ip}`, RATE.postPerIp)) {
    return json({ error: 'rate_limited' }, 429, { 'cache-control': 'no-store' });
  }
  const parsed = await readJsonBody(request);
  if (parsed.error) return json({ error: parsed.error }, 400, { 'cache-control': 'no-store' });
  const body = parsed.data || {};
  const deviceId = String(body.device_id || '').trim();
  const pollId = String(body.poll_id || '').trim();
  const optionIndex = body.option_index;
  if (!DEVICE_RE.test(deviceId)) {
    return json({ error: 'invalid_device' }, 400, { 'cache-control': 'no-store' });
  }
  if (!POLL_ID_RE.test(pollId)) {
    return json({ error: 'poll_not_found' }, 404, { 'cache-control': 'no-store' });
  }

  try {
    const poll = await env.DB.prepare(`SELECT * FROM polls WHERE id = ?1`).bind(pollId).first();
    if (!poll) return json({ error: 'poll_not_found' }, 404, { 'cache-control': 'no-store' });
    const nowIso = new Date().toISOString();
    if (!pollIsOpen(poll)) {
      return json({ error: 'poll_closed' }, 409, { 'cache-control': 'no-store' });
    }
    const optionCount = JSON.parse(poll.options).length;
    if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= optionCount) {
      return json({ error: 'invalid_option' }, 400, { 'cache-control': 'no-store' });
    }
    const identity = await env.DB.prepare(`SELECT instagram FROM device_identities WHERE device_id = ?1`)
      .bind(deviceId)
      .first();
    if (!identity) return json({ error: 'identity_required' }, 409, { 'cache-control': 'no-store' });

    // One vote per device AND per @ (M3): votes do not move with a transfer, so the PC that
    // receives an @ finds that @'s vote; the PC that gave it away keeps its own.
    const inserted = await env.DB.prepare(
      `INSERT OR IGNORE INTO votes (poll_id, option_index, device_id, voted_at, instagram)
       VALUES (?1, ?2, ?3, ?4, ?5)`,
    )
      .bind(pollId, optionIndex, deviceId, nowIso, identity.instagram)
      .run();
    if (Number(inserted?.meta?.changes || 0) !== 1) {
      const mine = await env.DB.prepare(
        `SELECT option_index FROM votes WHERE poll_id = ?1 AND device_id = ?2
         UNION ALL
         SELECT option_index FROM votes WHERE poll_id = ?1 AND instagram = ?3
         LIMIT 1`,
      )
        .bind(pollId, deviceId, identity.instagram)
        .first();
      return json(
        { error: 'already_voted', my_vote: mine ? Number(mine.option_index) : null, poll: await pollResults(env.DB, poll) },
        409,
        { 'cache-control': 'no-store' },
      );
    }
    return json(
      { ok: true, my_vote: optionIndex, poll: await pollResults(env.DB, poll) },
      201,
      { 'cache-control': 'no-store' },
    );
  } catch (err) {
    console.error('vote_failed', err);
    return json({ error: 'db_unavailable' }, 503, { 'cache-control': 'no-store' });
  }
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') {
      return withCors(new Response(null, { status: 204 }), request, env);
    }

    const url = new URL(request.url);
    let response;

    try {
      if (request.method === 'GET' && url.pathname === '/health') {
        response = json({ ok: true, plan: 'free', games: ALLOWED_GAMES });
      } else if (request.method === 'GET' && url.pathname === '/ranking') {
        response = await handleRanking(request, env);
      } else if (request.method === 'GET' && url.pathname === '/ranking/all') {
        response = await handleRankingAll(request, env);
      } else if (request.method === 'GET' && url.pathname.startsWith('/player/')) {
        response = await handlePlayer(request, env, url.pathname.slice('/player/'.length));
      } else if (request.method === 'POST' && url.pathname === '/avatar') {
        response = await handleAvatarUpload(request, env);
      } else if (request.method === 'GET' && url.pathname.startsWith('/avatar/')) {
        response = await handleAvatar(request, env, url.pathname.slice('/avatar/'.length));
      } else if (request.method === 'POST' && url.pathname === '/identity') {
        response = await handleIdentity(request, env);
      } else if (request.method === 'POST' && url.pathname === '/identity/transfer/start') {
        response = await handleTransferStart(request, env);
      } else if (request.method === 'POST' && url.pathname === '/identity/transfer/claim') {
        response = await handleTransferClaim(request, env);
      } else if (request.method === 'POST' && url.pathname === '/win') {
        response = await handleWin(request, env, ctx);
      } else if (request.method === 'POST' && url.pathname === '/attempt') {
        response = await handleAttempt(request, env, ctx, { claimIdentity, identityErrorResponse });
      } else if (request.method === 'POST' && url.pathname === '/attempt/finish') {
        response = await handleAttemptFinish(request, env);
      } else if (request.method === 'GET' && url.pathname === '/marcador') {
        response = await handleMarcador(request, env);
      } else if (request.method === 'GET' && url.pathname === '/pokedex') {
        response = await handlePokedex(request, env);
      } else if (request.method === 'GET' && url.pathname === '/horte') {
        response = await handleHorte(request, env);
      } else if (request.method === 'GET' && url.pathname === '/stats/pokemon') {
        response = await handleStatsPokemon(request, env);
      } else if (request.method === 'GET' && url.pathname === '/stats/today') {
        response = await handleStatsToday(request, env);
      } else if (request.method === 'GET' && url.pathname === '/poll/current') {
        response = await handlePollCurrent(request, env);
      } else if (request.method === 'POST' && url.pathname === '/vote') {
        response = await handleVote(request, env);
      } else {
        response = json({ error: 'not_found' }, 404, { 'cache-control': 'no-store' });
      }
    } catch (err) {
      console.error('unhandled', err);
      response = json({ error: 'internal' }, 500, { 'cache-control': 'no-store' });
    }

    return withCors(response, request, env);
  },
};
