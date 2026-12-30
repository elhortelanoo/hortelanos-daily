// Intentos y resultados del combate (docs/MARCADOR.md). Sin DOM. Objetivo: no perder una victoria.
//
// Una entrada por juego, día y modo en localStorage (`hortelano:attempts`). El resultado se guarda
// antes de enviarlo y se reintenta hasta que el servidor contesta algo definitivo o el día caduca.

import {
  postAttempt, postFinish, rankingConfigured, rankingEnabled, submitWin,
} from './ranking-client.js';
import {
  getDeviceId, loadInstagram, normalizeInstagram, saveInstagram,
} from './player-profile.js';

export const ATTEMPTS_KEY = 'hortelano:attempts';

const HEARTBEAT_MS = 10_000;
const STALE_MS = 30_000;
const CHECK_TIMEOUT_MS = 4000;
const LOCK_MS = 30_000;
const WAIT_RETRY_MS = 300_000;
// Lo que se espera a los datos de un combate marcado antes de enviarlo sin ellos.
export const MARK_HOLD_MS = 15_000;
const BACKOFF_MS = [2000, 4000, 8000, 10_000];

const IDENTITY = new Set([
  'instagram_taken', 'handle_released', 'identity_transferred', 'rename_limit', 'handle_locked_today',
]);
// En /win estos se pasan solos (otro día UTC o de España): se guardan y se prueba más tarde.
const WAIT = new Set(['rename_limit', 'handle_locked_today']);
const WIN_FINAL = new Set([
  'instagram_taken', 'handle_released', 'identity_transferred', 'instagram_required',
  'already_played', 'attempt_closed', 'attempt_anonymous', 'attempt_required',
]);

const isInvalid = (code) => code === 'seed_mismatch' || /^invalid_/.test(code || '');

/** Ayer en UTC: el servidor acepta play_date de ayer, hoy y mañana en UTC, no en la hora de aquí. */
const oldestAccepted = (ms) => new Date(ms - 86_400_000).toISOString().slice(0, 10);

function randomId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `h-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

const keyOf = ({ gameId, date, mode }) => `${gameId}|${date}|${mode}`;

/** Lo que recibe quien llama a finish()/flush(). */
function summary(fields = {}) {
  return {
    sent: false, pending: false, counted: false, ranked: false, error: null, day: null, ...fields,
  };
}

export function createAttempts({
  storage = defaultStorage(),
  api = { postAttempt, postFinish, submitWin },
  configured = rankingConfigured,
  enabled = rankingEnabled,
  getDeviceId: deviceIdOf = getDeviceId,
  loadInstagram: instagramOf = loadInstagram,
  saveInstagram: keepInstagram = saveInstagram,
  now = Date.now,
  setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimer = (id) => globalThis.clearTimeout(id),
  uuid = randomId,
  locks = globalThis.navigator?.locks ?? null,
  events = globalThis,
  onNotice = () => {},
} = {}) {
  const owner = uuid();
  const timers = new Map(); // 'attempt:' | 'result:' | 'beat:' | 'settle:' + key
  const opening = new Map(); // key → /attempt en vuelo
  const delivering = new Map(); // key → envío del resultado en vuelo
  const fighting = new Map(); // key → función que suelta el candado de la pelea
  const tries = new Map();
  const marked = new Set(); // resultado guardado con mark(), a la espera de sus datos
  let memory = {};
  let unsaved = false; // el almacenamiento falló: manda la copia en memoria
  let disposed = false;

  // --- almacenamiento ---------------------------------------------------------------------------

  function load() {
    if (unsaved) return memory;
    try {
      const raw = storage.getItem(ATTEMPTS_KEY);
      let entries = {};
      try {
        const parsed = raw ? JSON.parse(raw)?.entries : null;
        for (const [key, e] of Object.entries(parsed ?? {})) {
          if (e && typeof e === 'object' && typeof e.date === 'string' && keyOf(e) === key) entries[key] = e;
        }
      } catch {
        entries = {}; // JSON corrupto: se empieza limpio
      }
      memory = entries;
    } catch { /* almacenamiento bloqueado: vale la memoria */ }
    return memory;
  }

  function write(entries) {
    memory = entries;
    try {
      storage.setItem(ATTEMPTS_KEY, JSON.stringify({ v: 1, entries }));
      unsaved = false;
    } catch {
      unsaved = true;
    }
  }

  const read = (key) => load()[key] ?? null;

  /** Relee, cambia y guarda de una vez: así no se pisa lo que haya escrito otra pestaña. */
  function update(key, change) {
    const entries = load();
    const entry = entries[key];
    if (!entry) return null;
    change(entry);
    write(entries);
    return entry;
  }

  function insert(key, entry) {
    const entries = load();
    entries[key] = entry;
    write(entries);
    return entry;
  }

  function remove(key) {
    const entries = load();
    delete entries[key];
    write(entries);
  }

  // --- utilidades -------------------------------------------------------------------------------

  function cancel(name) {
    if (!timers.has(name)) return;
    clearTimer(timers.get(name));
    timers.delete(name);
  }

  function later(name, ms, fn) {
    cancel(name);
    if (disposed) return;
    timers.set(name, setTimer(() => {
      timers.delete(name);
      fn();
    }, ms));
  }

  function backoff(name) {
    const n = tries.get(name) ?? 0;
    tries.set(name, n + 1);
    return BACKOFF_MS[Math.min(n, BACKOFF_MS.length - 1)];
  }

  function notice(code, entry, result) {
    try {
      onNotice({
        code,
        gameId: entry.gameId,
        date: entry.date,
        mode: entry.mode,
        ...(entry.result ? { outcome: entry.result.outcome } : {}),
        ...(result ? { result } : {}),
      });
    } catch (err) {
      console.warn('attempts: el aviso falló', err);
    }
  }

  /** `true`, `false` o `null` (no se sabe: como sin red). */
  async function configuredFor(gameId) {
    try {
      return await configured(gameId);
    } catch {
      return null;
    }
  }

  async function enabledFor(gameId) {
    try {
      return await enabled(gameId);
    } catch {
      return false;
    }
  }

  async function call(fn) {
    try {
      return (await fn()) ?? { ok: false, error: 'network' };
    } catch (err) {
      console.warn('attempts: envío fallido', err);
      return { ok: false, error: 'network' };
    }
  }

  function newEntry({ gameId, date, mode, seed }) {
    return {
      gameId,
      date,
      mode,
      seed: seed >>> 0,
      attemptId: uuid(),
      deviceId: deviceIdOf(),
      instagram: instagramOf() || null, // el @ de este momento, aunque luego cambie
      remote: 'unsent', // 'unsent' | 'confirmed' | 'legacy'
      seen: now(),
      result: null,
      done: null,
    };
  }

  /** Se tira lo anterior a ayer: el servidor ya no lo acepta. */
  function prune(keep) {
    const limit = oldestAccepted(now());
    const entries = load();
    const old = Object.keys(entries).filter((k) => entries[k].date < limit && k !== keep && !delivering.has(k));
    if (!old.length) return;
    const lost = old.map((k) => entries[k]).filter((e) => e.result && !e.done);
    for (const k of old) delete entries[k];
    write(entries);
    for (const e of lost) notice('expired', e);
  }

  // --- latido y candado de la pelea -------------------------------------------------------------

  function beat(key) {
    later(`beat:${key}`, HEARTBEAT_MS, () => {
      if (!fighting.has(key)) return;
      update(key, (e) => { if (!e.result) e.seen = now(); });
      beat(key);
    });
  }

  function startFight(key) {
    update(key, (e) => { e.seen = now(); });
    if (fighting.has(key)) return;
    let release = () => {};
    const held = new Promise((resolve) => { release = resolve; });
    fighting.set(key, release);
    // Un candado que el navegador suelta solo si la pestaña se cierra: los temporizadores de una
    // pestaña en segundo plano se frenan y el latido solo no basta.
    try {
      locks?.request(`hortelano:fight:${key}`, { mode: 'shared' }, () => held)?.catch(() => {});
    } catch { /* sin candados: queda el latido */ }
    beat(key);
  }

  function endFight(key) {
    fighting.get(key)?.();
    fighting.delete(key);
    cancel(`beat:${key}`);
    cancel(`attempt:${key}`);
    cancel(`settle:${key}`);
  }

  async function fightingElsewhere(key) {
    if (!locks) return false;
    try {
      return await locks.request(`hortelano:fight:${key}`, { ifAvailable: true }, (lock) => !lock);
    } catch {
      return false;
    }
  }

  // --- /attempt ---------------------------------------------------------------------------------

  /** El @ que el servidor tiene para este dispositivo manda sobre el guardado. */
  function registered(reply, sentAs) {
    const handle = sentAs ? normalizeInstagram(reply.data?.instagram) : null;
    if (handle && handle !== instagramOf()) keepInstagram(handle);
    return handle;
  }

  function open(key) {
    if (opening.has(key)) return opening.get(key);
    const pending = sendAttempt(key)
      .catch((err) => { console.warn('attempts: /attempt falló', err); })
      .finally(() => { opening.delete(key); });
    opening.set(key, pending);
    return pending;
  }

  async function sendAttempt(key) {
    cancel(`attempt:${key}`);
    const retry = () => {
      if (read(key)?.result === null) later(`attempt:${key}`, backoff(`attempt:${key}`), () => { open(key); });
    };
    let entry = read(key);
    if (!entry || entry.result || entry.remote !== 'unsent' || entry.blocked) return;
    const has = await configuredFor(entry.gameId);
    if (has !== true) {
      if (has === null) retry();
      return;
    }
    entry = read(key);
    if (!entry || entry.result) return; // no se abre después de acabar la pelea
    const sentAs = entry.instagram;
    const reply = await call(() => api.postAttempt({
      gameId: entry.gameId,
      playDate: entry.date,
      seed: entry.seed,
      mode: entry.mode,
      deviceId: entry.deviceId,
      attemptId: entry.attemptId,
      instagram: sentAs,
    }));
    const code = reply.ok ? null : reply.error;

    // El servidor contestó y falló: si no llega a confirmarse, la victoria irá sin attempt_id.
    if (reply.status >= 500) update(key, (e) => { e.serverFailed = true; });

    if (reply.ok) {
      const handle = registered(reply, sentAs);
      update(key, (e) => {
        if (handle) e.instagram = handle;
        e.remote = 'confirmed';
        e.ranked = Boolean(reply.data?.ranked);
        e.counted = reply.data?.counted !== false;
      });
    } else if (reply.status === 404 && code === 'not_found') {
      update(key, (e) => { e.remote = 'legacy'; });
    } else if (code === 'already_played') {
      const e = update(key, (x) => { x.blocked = code; });
      if (e) notice(code, e);
    } else if (IDENTITY.has(code) && sentAs) {
      // La pelea cuenta en el marcador como anónima, con el mismo attempt_id.
      const e = update(key, (x) => {
        x.identityError = code;
        x.instagram = null;
        x.handle = sentAs;
      });
      if (!e) return;
      notice(code, e);
      if (!e.result) await sendAttempt(key);
    } else if (isInvalid(code) && !(code === 'invalid_game' && !(await enabledFor(entry.gameId)))) {
      console.warn(`attempts: el servidor no acepta el intento (${code}); se descarta`);
      if (read(key)?.result) update(key, (e) => { e.blocked = code; });
      else {
        endFight(key);
        remove(key);
      }
    } else {
      retry();
    }
  }

  // --- resultado --------------------------------------------------------------------------------

  /** Exclusión entre pestañas. `null`: lo está enviando otra. */
  async function exclusive(key, fn) {
    if (locks) return locks.request(`hortelano:attempts:${key}`, fn);
    const held = read(key)?.lock;
    if (held && held.owner !== owner && held.until > now()) return null;
    update(key, (e) => { e.lock = { owner, until: now() + LOCK_MS }; });
    try {
      return await fn();
    } finally {
      update(key, (e) => { if (e.lock?.owner === owner) delete e.lock; });
    }
  }

  function retryResult(key, error, ms) {
    update(key, (e) => { e.waiting = true; });
    later(`result:${key}`, ms ?? backoff(`result:${key}`), () => { deliver(key); });
    return summary({ pending: true, error });
  }

  function resolve(key, sentResult, fields, extra = {}) {
    const current = read(key);
    // Mientras se enviaba un abandono ha llegado la victoria: manda la victoria.
    if (current && current.result?.outcome !== sentResult.outcome) return send(key);
    const done = summary(fields);
    const waited = current?.waiting;
    const entry = update(key, (e) => {
      e.done = done;
      delete e.waiting;
    });
    cancel(`result:${key}`);
    tries.delete(`result:${key}`);
    const result = { ...done, ...extra };
    if (entry) {
      if (done.error && ![entry.identityError, entry.blocked, 'disabled'].includes(done.error)) notice(done.error, entry);
      if (waited) notice('resolved', entry, result);
    }
    return result;
  }

  async function send(key) {
    const entry = read(key);
    if (!entry?.result) return summary();
    if (entry.done) return { ...entry.done };
    const { result } = entry;
    if (entry.date < oldestAccepted(now())) return resolve(key, result, { error: 'expired' });
    const has = await configuredFor(entry.gameId);
    if (has === null) return retryResult(key, 'network');
    if (has === false) return resolve(key, result, { error: 'disabled' });
    if (entry.blocked) return resolve(key, result, { error: entry.blocked });

    const legacy = entry.remote === 'legacy';
    // Con el servidor antiguo (o sin intento) vale el @ de ahora, como hacía la versión anterior.
    const handle = legacy || !entry.attemptId
      ? instagramOf() || entry.instagram
      : entry.instagram;
    if (result.outcome === 'won' && entry.mode === 'daily' && handle) return sendWin(key, entry, handle, legacy);
    if (legacy || !entry.attemptId) {
      const noHandle = result.outcome === 'won' && entry.mode === 'daily';
      return resolve(key, result, { ...(noHandle ? { noHandle } : {}) });
    }
    // Anónimo con el tope del día lleno: el servidor no guardó nada.
    if (entry.remote === 'confirmed' && entry.counted === false && !entry.ranked) {
      return resolve(key, result, { error: entry.identityError ?? null });
    }
    return sendFinish(key, entry);
  }

  async function sendWin(key, entry, handle, legacy, again = false, anew = false) {
    const { result } = entry;
    // Sin attempt_id entra como la de un launcher antiguo (o usa el intento del dispositivo).
    const bare = anew || legacy || !entry.attemptId || (entry.serverFailed && entry.remote !== 'confirmed');
    const reply = await call(() => api.submitWin({
      gameId: entry.gameId,
      playDate: entry.date,
      seed: entry.seed,
      instagram: handle,
      turns: result.turns,
      aliveCount: result.aliveCount,
      rivals: result.rivals,
      team: result.team,
      deviceId: entry.deviceId,
      attemptId: bare ? undefined : entry.attemptId,
    }));
    const day = reply.day ?? null;
    if (reply.ok) {
      return resolve(key, result, {
        sent: true,
        ranked: true,
        counted: Boolean(day) || (entry.remote === 'confirmed' && entry.counted !== false),
        day,
        rank: reply.rank ?? null,
      }, { entries: reply.entries ?? [] });
    }
    if (reply.disabled) return retryResult(key, 'network');
    const code = reply.error;
    if (code === 'too_soon') {
      const wait = Number(reply.retryIn);
      return retryResult(key, code, wait > 0 ? wait * 1000 + 500 : STALE_MS);
    }
    if (code === 'conflict' && !again) return sendWin(key, entry, handle, legacy, true, anew);
    if (WAIT.has(code)) {
      if (!entry.waitNoticed) {
        update(key, (e) => { e.waitNoticed = true; });
        if (entry.identityError !== code) notice(code, entry);
      }
      return retryResult(key, code, WAIT_RETRY_MS);
    }
    if (code === 'attempt_missing') {
      if (entry.serverFailed && !bare) return sendWin(key, entry, handle, legacy, again, true);
      // Una sola repetición (por si el /attempt aún iba de camino) y es definitivo.
      if (!entry.missing) {
        update(key, (e) => { e.missing = true; });
        return retryResult(key, code, BACKOFF_MS[0]);
      }
      return resolve(key, result, { error: code });
    }
    if (WIN_FINAL.has(code) || isInvalid(code)) {
      if (code === 'invalid_game' && !(await enabledFor(entry.gameId))) return retryResult(key, code);
      return resolve(key, result, { error: code, day, counted: Boolean(day) });
    }
    return retryResult(key, code);
  }

  async function sendFinish(key, entry) {
    const { result } = entry;
    const reply = await call(() => api.postFinish({
      gameId: entry.gameId,
      playDate: entry.date,
      seed: entry.seed,
      mode: entry.mode,
      deviceId: entry.deviceId,
      attemptId: entry.attemptId,
      result: result.outcome,
      turns: result.turns,
      aliveCount: result.aliveCount,
      rivals: result.rivals,
    }));
    if (reply.ok) {
      return resolve(key, result, {
        sent: true,
        counted: entry.counted !== false,
        ranked: result.outcome !== 'won' && Boolean(entry.ranked),
        error: entry.identityError ?? null,
        day: reply.data?.day ?? null,
      });
    }
    const code = reply.error;
    if (reply.status === 404 && code === 'not_found') return resolve(key, result, {});
    if (code === 'use_win') {
      const handle = entry.instagram || entry.handle || instagramOf();
      if (handle) return sendWin(key, entry, handle, false);
    }
    if (['use_win', 'attempt_missing', 'already_played'].includes(code) || isInvalid(code)) {
      if (code === 'invalid_game' && !(await enabledFor(entry.gameId))) return retryResult(key, code);
      return resolve(key, result, { error: entry.identityError ?? code });
    }
    return retryResult(key, code);
  }

  function deliver(key) {
    if (delivering.has(key)) return delivering.get(key);
    cancel(`result:${key}`);
    const pending = (async () => {
      await opening.get(key);
      const result = await exclusive(key, () => send(key));
      if (result) return result;
      later(`result:${key}`, backoff(`result:${key}`), () => { deliver(key); });
      return summary({ pending: true, error: 'busy' });
    })()
      .catch((err) => {
        console.warn('attempts: no se pudo enviar el resultado', err);
        return retryResult(key, 'network');
      })
      .finally(() => { delivering.delete(key); });
    delivering.set(key, pending);
    return pending;
  }

  // --- API --------------------------------------------------------------------------------------

  async function check({ gameId, date, mode, seed }) {
    const instagram = instagramOf();
    if (!instagram) return 'unknown';
    let timer;
    const limit = new Promise((done) => { timer = setTimer(() => done('unknown'), CHECK_TIMEOUT_MS); });
    const ask = (async () => {
      if ((await configuredFor(gameId)) !== true) return 'unknown';
      const entry = read(keyOf({ gameId, date, mode }));
      const reply = await call(() => api.postAttempt({
        gameId,
        playDate: date,
        seed,
        mode,
        instagram,
        check: true,
        deviceId: entry?.deviceId ?? deviceIdOf(),
        attemptId: entry?.attemptId ?? uuid(),
      }, { timeoutMs: CHECK_TIMEOUT_MS }));
      if (reply.ok) {
        registered(reply, instagram);
        return reply.data?.check ? 'ok' : 'unknown';
      }
      return reply.error === 'already_played' ? 'already_played' : 'unknown';
    })();
    try {
      return await Promise.race([ask, limit]);
    } finally {
      clearTimer(timer);
    }
  }

  function begin({ gameId, date, mode, seed }) {
    try {
      const key = keyOf({ gameId, date, mode });
      prune(key);
      const entry = read(key) ?? insert(key, newEntry({ gameId, date, mode, seed }));
      if (entry.result) return Promise.resolve();
      startFight(key);
      return open(key);
    } catch (err) {
      console.warn('attempts: no se pudo abrir el intento', err);
      return Promise.resolve();
    }
  }

  /** La entrada de ese combate (creada si hace falta) y si el resultado nuevo sustituye al guardado. */
  function entryFor({ gameId, date, mode, seed, outcome }) {
    const key = keyOf({ gameId, date, mode });
    prune(key);
    let entry = read(key);
    if (!entry) {
      if (seed === undefined || seed === null) return { key, entry: null };
      // Sin begin() no hay intento: una victoria con @ va a /win como la de la versión anterior.
      entry = insert(key, { ...newEntry({ gameId, date, mode, seed }), attemptId: null });
    }
    // El primer resultado manda, salvo que se hubiera dado por abandonada y en realidad se ganó.
    const replaces = !entry.result || (outcome === 'won' && entry.result.outcome === 'left');
    return { key, entry, replaces };
  }

  /**
   * Guarda el resultado YA, sin esperar a sus datos ni enviarlo: si la página se cierra justo después,
   * sale al volver a abrir. Quien marca llama luego a finish(); si no llega, se envía sin datos.
   */
  function mark({ gameId, date, mode, seed, outcome }) {
    try {
      const { key, replaces } = entryFor({ gameId, date, mode, seed, outcome });
      if (!replaces) return false;
      update(key, (e) => {
        e.result = { outcome, partial: true };
        e.done = null;
      });
      marked.add(key);
      endFight(key);
      later(`result:${key}`, MARK_HOLD_MS, () => {
        marked.delete(key);
        deliver(key);
      });
      return true;
    } catch (err) {
      console.warn('attempts: no se pudo guardar el resultado', err);
      return false;
    }
  }

  function finish({ gameId, date, mode, seed, outcome, turns, aliveCount, rivals, team }) {
    try {
      const { key, entry, replaces } = entryFor({ gameId, date, mode, seed, outcome });
      if (!entry) return Promise.resolve(summary({ error: 'no_attempt' }));
      const completes = entry.result?.partial && entry.result.outcome === outcome && !entry.done;
      if (replaces || completes) {
        update(key, (e) => {
          e.result = { outcome, turns, aliveCount, rivals, team };
          e.done = null;
        });
      } else if (outcome === 'won' && entry.done?.noHandle && instagramOf()) {
        update(key, (e) => { e.done = null; });
      }
      marked.delete(key);
      endFight(key);
      return deliver(key);
    } catch (err) {
      console.warn('attempts: no se pudo cerrar el intento', err);
      return Promise.resolve(summary({ error: 'internal' }));
    }
  }

  /** Copia de lo guardado de ese combate, o null. */
  function peek({ gameId, date, mode }) {
    const entry = read(keyOf({ gameId, date, mode }));
    return entry ? JSON.parse(JSON.stringify(entry)) : null;
  }

  /**
   * Repone la entrada de un combate empezado que el navegador no llegó a escribir (se apagó de golpe) y que
   * sí quedó guardado con la partida a medias. Nunca pisa una que haya ni repone un resultado.
   */
  function restore(entry) {
    const key = keyOf(entry);
    if (read(key)) return false;
    insert(key, { ...entry, seen: now(), result: null, done: null, lock: undefined });
    return true;
  }

  async function settleLeft({ gameId, date, mode }) {
    const key = keyOf({ gameId, date, mode });
    cancel(`settle:${key}`);
    const pendingFight = () => {
      const e = read(key);
      return e && !e.result && !fighting.has(key) ? e : null;
    };
    if (!pendingFight()) return { settled: false, waiting: false };
    const busy = await fightingElsewhere(key);
    const entry = pendingFight();
    if (!entry) return { settled: false, waiting: false };
    if (busy || now() - entry.seen <= STALE_MS) {
      later(`settle:${key}`, STALE_MS, () => { settleLeft({ gameId, date, mode }); });
      return { settled: false, waiting: true };
    }
    const result = await finish({ gameId, date, mode, outcome: 'left' });
    return { settled: true, waiting: false, result };
  }

  async function flush() {
    try {
      prune();
      const keys = Object.entries(load()).filter(([key, e]) => e.result && !e.done && !marked.has(key)).map(([key]) => key);
      return await Promise.all(keys.map(deliver));
    } catch (err) {
      console.warn('attempts: no se pudo reintentar', err);
      return [];
    }
  }

  function onOnline() {
    tries.clear();
    for (const key of fighting.keys()) open(key);
    flush();
  }
  events?.addEventListener?.('online', onOnline);

  /** Para las pruebas y al desmontar: sin temporizadores, candados ni escuchas. */
  function dispose() {
    disposed = true;
    events?.removeEventListener?.('online', onOnline);
    for (const name of [...timers.keys()]) cancel(name);
    for (const release of fighting.values()) release();
    fighting.clear();
  }

  return { check, begin, mark, finish, peek, flush, restore, settleLeft, dispose };
}
