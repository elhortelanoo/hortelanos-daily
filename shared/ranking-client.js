import {
  clearInstagram, getDeviceId, loadInstagram, markInstagramMoved, normalizeInstagram, saveInstagram, setInstagramDeclined,
} from './player-profile.js';
import {
  avatarVersion,
  bumpAvatarVersion,
  cacheKey,
  cachePeek,
  cachePut,
  cached,
  invalidateRanking,
} from './ranking-cache.js';
import { t } from './i18n.js';

const DEFAULT_TIMEOUT_MS = 8000;
const HEALTH_TIMEOUT_MS = 1200;
const HEALTH_TTL_MS = 60_000;
/** Gold has always had a ranking. Every other ROM only shows one once the Worker announces it. */
const ALWAYS_ENABLED_GAME = 'dailygold';
const CONFIG_URL = new URL('./ranking-config.json', import.meta.url);

let cachedConfig = null;
let configPromise = null;
let configFailed = false;
let health = null;
let healthRequest = null;

async function loadConfig() {
  if (cachedConfig) return cachedConfig;
  if (configPromise) return configPromise;
  configPromise = (async () => {
    try {
      const res = await fetch(CONFIG_URL.href, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`config_${res.status}`);
      cachedConfig = await res.json();
      configFailed = false;
    } catch {
      // Sin configuración no se queda para siempre: se vuelve a pedir en la siguiente llamada.
      configFailed = true;
      configPromise = null;
      return { apiUrl: '', games: ['dailygold'], seedPrefixes: { dailygold: 'dailyoro:' } };
    }
    return cachedConfig;
  })();
  return configPromise;
}

function apiBase(config) {
  return String(config?.apiUrl || '').trim().replace(/\/$/, '');
}

function freshHealth(entry) {
  return Array.isArray(entry?.games) && entry.expiresAt > Date.now();
}

/** Games the Worker says it serves (`/health`). Empty when unreachable, slow or not confirmed. */
async function announcedGames(base) {
  const key = `hortelano:ranking-health:${base}`;
  if (freshHealth(health)) return health.games;
  try {
    const cached = JSON.parse(sessionStorage.getItem(key));
    if (freshHealth(cached)) {
      health = cached;
      return cached.games;
    }
  } catch { /* Storage is optional. */ }

  healthRequest ??= request('/health', { timeoutMs: HEALTH_TIMEOUT_MS, cache: 'no-store' })
    .then(({ ok, data }) => {
      const games = ok && data?.ok === true && Array.isArray(data.games)
        ? data.games.filter((id) => typeof id === 'string')
        : [];
      health = { games, expiresAt: Date.now() + HEALTH_TTL_MS };
      try {
        sessionStorage.setItem(key, JSON.stringify(health));
      } catch { /* Storage is optional. */ }
      return games;
    })
    .finally(() => { healthRequest = null; });
  return healthRequest;
}

function configuredIn(config, gameId) {
  const games = config?.games;
  return Boolean(apiBase(config))
    && (Array.isArray(games) && games.length ? games.includes(gameId) : gameId === 'dailygold');
}

/** ¿Tiene ranking según ranking-config.json? Sin mirar /health; `null` si no se pudo leer. */
export async function rankingConfigured(gameId) {
  const config = await loadConfig();
  if (configFailed && !cachedConfig) return null;
  return configuredIn(config, gameId);
}

export async function rankingEnabled(gameId) {
  const config = await loadConfig();
  if (!configuredIn(config, gameId)) return false;
  if (gameId === ALWAYS_ENABLED_GAME) return true;
  return (await announcedGames(apiBase(config))).includes(gameId);
}

export async function seedPrefixFor(gameId) {
  const config = await loadConfig();
  return config?.seedPrefixes?.[gameId] || '';
}

async function request(path, options = {}) {
  const config = await loadConfig();
  const base = apiBase(config);
  if (!base) {
    return { ok: false, disabled: true, error: 'ranking_disabled' };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const res = await fetch(`${base}${path}`, {
      ...options,
      signal: ctrl.signal,
      headers: {
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {}),
      },
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: data?.error || `http_${res.status}`,
        data,
      };
    }
    return { ok: true, status: res.status, data };
  } catch (err) {
    const aborted = err?.name === 'AbortError';
    return { ok: false, error: aborted ? 'timeout' : 'network', detail: String(err?.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

/** `sort`: 'time' (quién ganó antes) o 'turns' (en cuántos turnos). La clave de 'time' es la que siembra `submitWin`. */
export async function fetchRanking(gameId, playDate, sort = 'time') {
  if (!(await rankingEnabled(gameId))) return { ok: false, disabled: true, entries: [] };
  // Cached for the whole session; only invalidated by the player's own win in this ROM.
  const extra = sort === 'turns' ? ['turns'] : [];
  return cached(cacheKey('today', gameId, playDate, ...extra), async () => {
    const q = new URLSearchParams({ game: gameId, date: playDate });
    if (extra.length) q.set('sort', sort);
    const result = await request(`/ranking?${q}`);
    if (!result.ok) return { ...result, entries: [] };
    const entries = Array.isArray(result.data?.entries) ? result.data.entries : [];
    return { ok: true, entries, data: result.data };
  });
}

/** All-time ranking by number of wins, or by best mark with `sort: 'turns'` (all ROMs unless `gameId` is given). */
export async function fetchAllTimeRanking(gameId = '', sort = 'time') {
  const config = await loadConfig();
  if (!apiBase(config)) return { ok: false, disabled: true, entries: [] };
  const extra = sort === 'turns' ? ['turns'] : [];
  return cached(cacheKey('all', gameId, ...extra), async () => {
    const q = new URLSearchParams(gameId ? { game: gameId } : {});
    if (extra.length) q.set('sort', sort);
    const result = await request(`/ranking/all?${q}`);
    if (!result.ok) return { ...result, entries: [] };
    const entries = Array.isArray(result.data?.entries) ? result.data.entries : [];
    return { ok: true, entries, data: result.data };
  });
}

/** «Pokédex de todos» de un daily: agregados hasta ayer. Solo se guarda en caché si llega bien. */
export async function fetchPokedex(gameId) {
  const config = await loadConfig();
  if (!apiBase(config)) return { ok: false, disabled: true, error: 'ranking_disabled' };
  return cached(cacheKey('pokedex', gameId), async () => {
    const result = await request(`/pokedex?${new URLSearchParams({ game: gameId })}`);
    if (!result.ok) return result;
    if (!Array.isArray(result.data?.species)) return { ok: false, error: 'bad_response' };
    return { ok: true, data: result.data };
  });
}

/** Player card: wins, rank, streaks and history (newest first). */
export async function fetchPlayer(handle, gameId = '') {
  const config = await loadConfig();
  if (!apiBase(config)) return { ok: false, disabled: true, error: 'ranking_disabled' };
  const clean = normalizeInstagram(handle);
  if (!clean) return { ok: false, error: 'invalid_instagram' };
  return cached(cacheKey('player', gameId, clean), async () => {
    const q = new URLSearchParams(gameId ? { game: gameId } : {});
    const result = await request(`/player/${encodeURIComponent(clean)}?${q}`);
    if (!result.ok) return result;
    return { ok: true, player: result.data };
  });
}

/** Photo URL for a handle (served by the Worker). `bust` forces a reload after changing it. */
export async function avatarUrl(handle, bust = '') {
  const config = await loadConfig();
  const base = apiBase(config);
  const clean = normalizeInstagram(handle);
  if (!base || !clean) return '';
  // After the player changes their own photo, every view of that handle gets a fresh URL.
  const version = bust || avatarVersion(clean);
  return `${base}/avatar/${encodeURIComponent(clean)}${version ? `?v=${encodeURIComponent(version)}` : ''}`;
}

/** Uploads this device's profile photo (a small image data URL). Needs a registered @ first. */
export async function uploadAvatar(dataUrl) {
  const config = await loadConfig();
  if (!apiBase(config)) return { ok: false, disabled: true, error: 'ranking_disabled' };
  const result = await request('/avatar', {
    method: 'POST',
    body: JSON.stringify({ device_id: getDeviceId(), image: dataUrl }),
  });
  if (!result.ok) return result;
  const mine = loadInstagram();
  if (mine) bumpAvatarVersion(mine);
  return { ok: true };
}

// El servidor manda un código: el texto se pone aquí, en el idioma de la página.
const IDENTITY_ERRORS = {
  rename_limit: 'ranking.errRenameLimit',
  handle_released: 'ranking.errReleased',
  instagram_taken: 'ranking.errTaken',
  identity_transferred: 'ranking.errTransferred',
  handle_locked_today: 'ranking.errLockedToday',
  invalid_instagram: 'ranking.errInvalidHandle',
  rate_limited: 'ranking.rateLimited',
  invalid_image: 'ranking.errInvalidImage',
  image_too_large: 'ranking.errImageTooLarge',
  identity_required: 'ranking.errIdentityRequired',
  network: 'ranking.errNetwork',
  timeout: 'ranking.errTimeout',
};

/** Who to write to when a player's @ is blocked. `ig.me/m/<user>` opens a direct message. */
export const SUPPORT_HANDLE = 'elhortelanoo';
export const SUPPORT_DM_URL = `https://ig.me/m/${SUPPORT_HANDLE}`;

/**
 * Errors where the player should get in touch: a blocked @, or an @ someone else already uses
 * (it may be the real owner being impersonated). Both need a human to look at them.
 */
export function identityErrorNeedsContact(error) {
  return error === 'handle_released' || error === 'instagram_taken';
}

/** Message (page language) for a failed `setIdentity` / `submitWin` error code. */
export function identityErrorMessage(error) {
  return t(IDENTITY_ERRORS[error] ?? 'ranking.errOther');
}

// Los mismos códigos de error pueden significar otra cosa al pasar el @ (p. ej. identity_required).
const TRANSFER_ERRORS = {
  invalid_code: 'ranking.errInvalidCode',
  device_in_use: 'ranking.errDeviceInUse',
  transfer_limit: 'ranking.errTransferLimit',
  identity_required: 'ranking.errTransferNoIdentity',
  identity_transferred: 'ranking.errTransferred',
  rate_limited: 'ranking.rateLimited',
  network: 'ranking.errTransferNetwork',
  timeout: 'ranking.errTransferNetwork',
};

/** Message (page language) for a failed `startTransfer` / `claimTransfer`. */
export function transferErrorMessage(error) {
  return t(TRANSFER_ERRORS[error] ?? 'ranking.errTransferOther');
}

/** What a person types → the 10-character code, or null (same rules as the Worker). */
export function normalizeTransferCode(raw) {
  const code = String(raw || '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{10}$/.test(code) ? code : null;
}

/** The server says this @ now lives in another browser: this one forgets it, and the menu says so. */
function forgetMoved(result, handle) {
  if (result.error !== 'identity_transferred' || loadInstagram() !== handle) return;
  clearInstagram();
  setInstagramDeclined(true);
  markInstagramMoved(handle);
}

/** This browser gives its @ away: `{ ok, code, instagram }`. The code works once, for 10 minutes. */
export async function startTransfer() {
  const result = await request('/identity/transfer/start', {
    method: 'POST',
    body: JSON.stringify({ device_id: getDeviceId() }),
  });
  if (!result.ok) return result;
  if (!result.data?.code || !result.data.instagram) return { ok: false, error: 'server' };
  saveInstagram(result.data.instagram);
  return { ok: true, code: result.data.code, instagram: result.data.instagram };
}

/** Brings here the @ behind `code`, with its wins. Repeating the same code after a lost answer is safe. */
export async function claimTransfer(code) {
  const result = await request('/identity/transfer/claim', {
    method: 'POST',
    body: JSON.stringify({ device_id: getDeviceId(), code }),
  });
  if (!result.ok) return result;
  const handle = saveInstagram(result.data?.instagram);
  if (!handle) return { ok: false, error: 'server' };
  setInstagramDeclined(false);
  invalidateRanking();
  return { ok: true, instagram: handle };
}

/**
 * Register / rename Instagram for this device (max 2 renames per UTC day).
 * The server decides the day; renaming moves past wins to the new @ and burns the old one.
 */
export async function setIdentity({ instagram } = {}) {
  const config = await loadConfig();
  if (!apiBase(config)) return { ok: false, disabled: true, error: 'ranking_disabled' };

  const handle = normalizeInstagram(instagram ?? loadInstagram());
  if (!handle) return { ok: false, error: 'instagram_required' };

  const result = await request('/identity', {
    method: 'POST',
    body: JSON.stringify({
      device_id: getDeviceId(),
      instagram: handle,
    }),
  });

  if (!result.ok) {
    forgetMoved(result, handle);
    return {
      ...result,
      instagram: result.data?.instagram || null,
      renames_today: result.data?.renames_today ?? null,
      renames_left: result.data?.renames_left ?? null,
    };
  }
  // A real rename moves every past win to the new @: every cached list/profile is now stale.
  if (result.data?.changed && !result.data?.created) invalidateRanking();
  return {
    ok: true,
    instagram: result.data?.instagram || handle,
    renames_today: result.data?.renames_today ?? 0,
    renames_left: result.data?.renames_left ?? 0,
    changed: Boolean(result.data?.changed),
    data: result.data,
  };
}

/** Datos opcionales de un combate: solo si son válidos (el servidor guarda null si no). */
function battleDetails({ turns, aliveCount, rivals }) {
  const details = {};
  if (Number.isInteger(turns) && turns >= 1 && turns <= 300) details.turns = turns;
  if (Number.isInteger(aliveCount) && aliveCount >= 0 && aliveCount <= 6) details.alive_count = aliveCount;
  if (Number.isInteger(rivals) && rivals >= 0 && rivals <= 12) details.rivals_down = rivals;
  return details;
}

function attemptBody({ gameId, playDate, seed, mode, deviceId, attemptId }) {
  return {
    game_id: gameId,
    play_date: playDate,
    seed: String(seed >>> 0),
    mode,
    device_id: deviceId ?? getDeviceId(),
    attempt_id: attemptId,
  };
}

/**
 * POST /attempt: el combate ha empezado (o, con `check`, solo se pregunta si se puede). Sin
 * `instagram` es anónimo. No mira /health: quién y cuándo reintenta lo decide shared/attempts.js.
 */
export async function postAttempt({ instagram, check, ...attempt }, { timeoutMs } = {}) {
  const body = attemptBody(attempt);
  const handle = normalizeInstagram(instagram);
  if (handle) body.instagram = handle;
  if (check) body.check = true;
  const result = await request('/attempt', { method: 'POST', body: JSON.stringify(body), timeoutMs, keepalive: true });
  if (!result.ok && handle) forgetMoved(result, handle);
  return result;
}

/** POST /attempt/finish: cómo acabó un combate que no va a /win. */
export async function postFinish({ result: outcome, turns, aliveCount, rivals, ...attempt }) {
  const body = { ...attemptBody(attempt), result: outcome, ...battleDetails({ turns, aliveCount, rivals }) };
  const result = await request('/attempt/finish', { method: 'POST', body: JSON.stringify(body), keepalive: true });
  if (result.ok) invalidateMarcador(attempt.playDate);
  return result;
}

const LIVE_TTL_MS = 60_000;
const liveInflight = new Map();

/** Datos que cambian solos (marcador, Horte): 60 s en memoria y sessionStorage. Los fallos no se guardan. */
function live(key, path) {
  const hit = cachePeek(key);
  if (hit?.expiresAt > Date.now()) return Promise.resolve(hit.value);
  if (liveInflight.has(key)) return liveInflight.get(key);
  const pending = request(path, { cache: 'no-store' })
    .then((result) => {
      if (!result.ok || !result.data) return { ok: false, status: result.status, error: result.error };
      const value = { ok: true, data: result.data };
      cachePut(key, { expiresAt: Date.now() + LIVE_TTL_MS, value });
      return value;
    })
    .finally(() => { liveInflight.delete(key); });
  liveInflight.set(key, pending);
  return pending;
}

function invalidateMarcador(date) {
  const key = cacheKey('marcador', '', date);
  if (cachePeek(key)) cachePut(key, { expiresAt: 0 });
}

/** GET /marcador: `{ ok, data }` o `{ ok: false }` (sin red o servidor antiguo). */
export function fetchMarcador(date) {
  return live(cacheKey('marcador', '', date), `/marcador?${new URLSearchParams({ date })}`);
}

/** GET /horte: `{ ok, data }` o `{ ok: false }`. */
export function fetchHorte(gameId, date) {
  return live(cacheKey('horte', gameId, date), `/horte?${new URLSearchParams({ game: gameId, date })}`);
}

/**
 * Submit a win. Soft-fails if API is down — never throws for network.
 */
export async function submitWin({
  gameId, playDate, seed, instagram, turns, aliveCount, rivals, team, attemptId, deviceId,
}) {
  // Con intento abierto basta con que el juego tenga ranking: un /health lento no retiene la victoria.
  if (!(await rankingEnabled(gameId)) && !(attemptId && await rankingConfigured(gameId))) {
    return { ok: false, disabled: true };
  }

  const handle = normalizeInstagram(instagram ?? loadInstagram());
  if (!handle) return { ok: false, error: 'instagram_required' };

  const body = {
    game_id: gameId,
    play_date: playDate,
    seed: String(seed >>> 0),
    instagram: handle,
    device_id: deviceId ?? getDeviceId(),
    ...battleDetails({ turns, aliveCount, rivals }),
  };
  if (Array.isArray(team) && team.length === 6 && team.every((n) => Number.isInteger(n) && n >= 1)) body.team = team;
  if (attemptId) body.attempt_id = attemptId;

  const result = await request('/win', {
    method: 'POST',
    body: JSON.stringify(body),
    keepalive: true,
  });

  const day = result.data?.day ?? null;
  if (!result.ok) {
    forgetMoved(result, handle);
    return { ...result, day, retryIn: result.data?.retry_in ?? null };
  }
  const entries = Array.isArray(result.data?.entries) ? result.data.entries : [];
  // My own win changes this ROM's boards and my profile: drop them, then seed today's board with
  // the fresh list the server just returned so the next view needs no request at all.
  invalidateRanking(gameId);
  cachePut(cacheKey('today', gameId, playDate), {
    ok: true,
    entries,
    data: { game_id: gameId, play_date: playDate, entries, count: entries.length },
  });
  return {
    ok: true,
    status: result.status,
    data: result.data,
    entries,
    rank: result.data?.rank ?? null,
    day,
    retryIn: null,
  };
}

export {
  loadInstagram,
  saveInstagram,
  clearInstagram,
  loadInstagramDeclined,
  setInstagramDeclined,
  formatInstagram,
  normalizeInstagram,
  getDeviceId,
  takeInstagramMoved,
} from './player-profile.js';
