/** Small helpers shared by the Worker's modules (no database access). */

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const HANDLE_RE = /^[a-z0-9._]{1,30}$/;
export const DEVICE_RE = /^[A-Za-z0-9._:-]{8,64}$/;
export const GAME_RE = /^[a-z0-9_-]{1,32}$/;
const MAX_BODY_BYTES = 2048;

/** Soft rate limit per isolate (best-effort on Free; enough to blunt spam). */
const rateBuckets = new Map();
export const RATE = {
  postPerIp: { limit: 10, windowMs: 60_000 },
  getPerIp: { limit: 60, windowMs: 60_000 },
  // Guessing transfer codes: much stricter than other POSTs (the code's entropy is the real guard).
  claimPerIp: { limit: 5, windowMs: 60_000 },
  // One /attempt and one /attempt/finish per fight, plus retries.
  attemptPerIp: { limit: 30, windowMs: 60_000 },
};

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': status === 200 && !extraHeaders['cache-control']
        ? 'public, max-age=30'
        : 'no-store',
      ...extraHeaders,
    },
  });
}

/** Error answer, never cached. */
export function fail(error, status = 400, extra = {}) {
  return json({ error, ...extra }, status, { 'cache-control': 'no-store' });
}

export function rateLimit(key, { limit, windowMs }) {
  const now = Date.now();
  let bucket = rateBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    rateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) {
      if (now > v.resetAt) rateBuckets.delete(k);
    }
  }
  return bucket.count <= limit;
}

export async function readJsonBody(request, maxBytes = MAX_BODY_BYTES) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > maxBytes) return { error: 'body_too_large' };
  const text = await request.text();
  if (text.length > maxBytes) return { error: 'body_too_large' };
  try {
    return { data: JSON.parse(text) };
  } catch {
    return { error: 'invalid_json' };
  }
}

export function normalizeInstagram(raw) {
  if (raw == null) return null;
  let value = String(raw).trim();
  if (value.startsWith('@')) value = value.slice(1);
  value = value.trim().toLowerCase();
  if (!HANDLE_RE.test(value)) return null;
  return value;
}

export function utcToday() {
  return new Date().toISOString().slice(0, 10);
}

export function addUtcDays(isoDate, days) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const MADRID = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Madrid',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Calendar day in Spain (handles summer time) of an instant, now by default. */
export function madridDate(at = Date.now()) {
  const part = Object.fromEntries(MADRID.formatToParts(new Date(at)).map((p) => [p.type, p.value]));
  return `${part.year}-${part.month}-${part.day}`;
}

export function isAllowedPlayDate(playDate) {
  if (!DATE_RE.test(playDate)) return false;
  const today = utcToday();
  // Accept today and yesterday (timezone skew) — reject future and older history spam.
  const yesterday = addUtcDays(today, -1);
  const tomorrow = addUtcDays(today, 1);
  return playDate === today || playDate === yesterday || playDate === tomorrow;
}

/**
 * Optional speed metrics sent with a win. The client reports them and nothing proves them
 * (a modified client can lie): we only drop impossible values. An invalid value becomes NULL
 * instead of rejecting the win, so a bad memory read never costs a player their place.
 */
export const TURNS_RANGE = [1, 300];
export const ALIVE_RANGE = [0, 6];
export const RIVALS_DOWN_RANGE = [0, 12];

export function optionalInt(value, [min, max]) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}
