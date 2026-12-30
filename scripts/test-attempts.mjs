// shared/attempts.js contra un Worker falso: fetch, reloj, temporizadores y almacenamiento simulados.
// Se usa el ranking-client de verdad, así que también se comprueban los cuerpos que salen.
import assert from 'node:assert/strict';
import { test } from 'node:test';

function fakeStorage() {
  const data = new Map();
  const storage = {
    fail: null, // 'read' | 'write' | 'all'
    data,
    get length() { return data.size; },
    key: (i) => [...data.keys()][i] ?? null,
    getItem(k) {
      if (storage.fail === 'all') throw new Error('bloqueado');
      return data.has(k) ? data.get(k) : null;
    },
    setItem(k, v) {
      if (storage.fail) throw new Error('lleno');
      data.set(k, String(v));
    },
    removeItem: (k) => void data.delete(k),
  };
  return storage;
}
const local = fakeStorage();
Object.defineProperty(globalThis, 'localStorage', { value: local, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: fakeStorage(), configurable: true });

// --- Worker falso -------------------------------------------------------------------------------
let calls = [];
let handler;
let healthUp = true;
const GAMES = ['dailygold', 'dailyred'];
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  if (url.pathname.endsWith('ranking-config.json')) {
    return Response.json({ apiUrl: 'https://api.test', games: GAMES, seedPrefixes: {} });
  }
  if (url.pathname === '/health') {
    if (!healthUp) throw new TypeError('offline');
    return Response.json({ ok: true, games: GAMES });
  }
  const call = { path: url.pathname, search: url.search, body: init.body ? JSON.parse(init.body) : null };
  calls.push(call);
  const reply = await handler(call);
  return Response.json(reply[1], { status: reply[0] });
};

const { ATTEMPTS_KEY, createAttempts } = await import('../shared/attempts.js');
const client = await import('../shared/ranking-client.js');
const { netNoteKey } = await import('../runner/offline-note.js');

const DAY = { streak: 0, best_streak: 2, wins: 1, fights: 3, cut_streak: 2 };
const offline = () => { throw new TypeError('offline'); };
/** Servidor 3.4.0 que acepta todo. `over` cambia rutas sueltas. */
function server(over = {}) {
  handler = (call) => {
    if (over[call.path]) return over[call.path](call);
    if (call.path === '/attempt') {
      return call.body.check
        ? [200, { ok: true, check: true }]
        : [201, { ok: true, already: false, ranked: Boolean(call.body.instagram), counted: true }];
    }
    if (call.path === '/attempt/finish') return [200, { ok: true, already: false, day: DAY }];
    if (call.path === '/win') return [201, { ok: true, already: false, rank: 2, entries: [{ rank: 2 }], day: DAY }];
    return [404, { error: 'not_found' }];
  };
}
const to = (path) => calls.filter((c) => c.path === path);

/** Reloj y temporizadores simulados. */
function clockAt(start = new Date(2026, 11, 30, 12, 0, 0).getTime()) {
  const clock = { t: start, list: new Map(), id: 0 };
  clock.now = () => clock.t;
  clock.setTimer = (fn, ms) => { clock.list.set(++clock.id, { fn, at: clock.t + ms }); return clock.id; };
  clock.clearTimer = (id) => { clock.list.delete(id); };
  clock.advance = async (ms) => {
    const end = clock.t + ms;
    for (;;) {
      await settle();
      const next = [...clock.list].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      clock.list.delete(next[0]);
      clock.t = next[1].at;
      next[1].fn();
    }
    clock.t = end;
    await settle();
  };
  return clock;
}
async function settle() {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

/** Candados del navegador, lo justo: compartido, exclusivo, en cola y ifAvailable. */
function fakeLocks() {
  const held = new Map();
  const queue = new Map();
  return {
    async request(name, options, fn) {
      if (typeof options === 'function') [fn, options] = [options, {}];
      if (options.ifAvailable) return fn(held.get(name) ? null : {});
      if (options.mode !== 'shared') {
        const before = queue.get(name) ?? Promise.resolve();
        let done;
        queue.set(name, new Promise((r) => { done = r; }));
        await before;
        held.set(name, (held.get(name) ?? 0) + 1);
        try { return await fn({}); } finally { held.set(name, held.get(name) - 1); done(); }
      }
      held.set(name, (held.get(name) ?? 0) + 1);
      try { return await fn({}); } finally { held.set(name, held.get(name) - 1); }
    },
  };
}

let ids = 0;
function world({ handle = 'me.player', locks = null, storage = fakeStorage() } = {}) {
  calls = [];
  healthUp = true;
  server();
  local.data.clear();
  if (handle) local.data.set('hortelano:player:instagram', handle);
  const clock = clockAt();
  const listeners = new Set();
  const events = {
    addEventListener: (_, fn) => listeners.add(fn),
    removeEventListener: (_, fn) => listeners.delete(fn),
    online: () => listeners.forEach((fn) => fn()),
  };
  const w = { clock, storage, events, notices: [], locks };
  w.tab = (over = {}) => createAttempts({
    storage,
    locks,
    events,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    uuid: () => `attempt-${String(++ids).padStart(4, '0')}`,
    onNotice: (n) => w.notices.push(n),
    ...over,
  });
  w.codes = () => w.notices.map((n) => n.code);
  w.entries = () => JSON.parse(storage.data.get(ATTEMPTS_KEY) ?? '{"entries":{}}').entries;
  return w;
}

const FIGHT = { gameId: 'dailygold', date: '2026-12-30', mode: 'daily', seed: 1234 };
const TEAM = [1, 2, 3, 4, 5, 6];
const WON = { ...FIGHT, outcome: 'won', turns: 20, aliveCount: 3, rivals: 6, team: TEAM };
const LOST = { ...FIGHT, outcome: 'lost', turns: 9, aliveCount: 0, rivals: 2, team: TEAM };

test('con @: /attempt al empezar y /win con su attempt_id al ganar', async () => {
  const w = world();
  const a = w.tab();
  await a.begin(FIGHT);
  const result = await a.finish(WON);
  const [open] = to('/attempt');
  const [win] = to('/win');
  assert.equal(open.body.instagram, 'me.player');
  assert.equal(open.body.mode, 'daily');
  assert.equal(win.body.attempt_id, open.body.attempt_id);
  assert.equal(win.body.device_id, open.body.device_id);
  assert.equal(win.body.rivals_down, 6);
  assert.deepEqual(win.body.team, TEAM);
  assert.equal(to('/attempt/finish').length, 0);
  assert.deepEqual(result, {
    sent: true, pending: false, counted: true, ranked: true, error: null, day: DAY, rank: 2, entries: [{ rank: 2 }],
  });
  await a.finish(WON);
  await a.flush();
  assert.equal(to('/win').length, 1, 'idempotente');
});

test('sin @, Modo Chill, derrota y abandono van a /attempt/finish, con valores validados', async () => {
  for (const [handle, mode, outcome] of [['', 'daily', 'won'], ['me.player', 'lloron', 'won'], ['me.player', 'daily', 'lost'], ['me.player', 'daily', 'left']]) {
    const w = world({ handle });
    const a = w.tab();
    await a.begin({ ...FIGHT, mode });
    const result = await a.finish({ ...WON, mode, outcome, turns: 301, aliveCount: 7, rivals: 13 });
    assert.equal(to('/win').length, 0);
    const [body] = to('/attempt/finish').map((c) => c.body);
    assert.equal(body.result, outcome);
    for (const key of ['turns', 'alive_count', 'rivals_down', 'team']) assert.equal(key in body, false, key);
    assert.equal(result.sent, true);
    assert.equal(result.counted, true);
    assert.equal(result.ranked, Boolean(handle) && outcome !== 'won');
  }
});

test('el @ queda congelado al empezar', async () => {
  const w = world();
  const a = w.tab();
  await a.begin(FIGHT);
  local.data.set('hortelano:player:instagram', 'otro');
  await a.finish(WON);
  assert.equal(to('/win')[0].body.instagram, 'me.player');
});

test('/attempt reintenta a los 2, 4, 8 y 10 s y al volver la red', async () => {
  const w = world();
  server({ '/attempt': offline });
  const a = w.tab();
  await a.begin(FIGHT);
  for (const [ms, n] of [[1999, 1], [1, 2], [4000, 3], [8000, 4], [10_000, 5], [10_000, 6]]) {
    await w.clock.advance(ms);
    assert.equal(to('/attempt').length, n, `tras ${ms}`);
  }
  server();
  w.events.online();
  await settle();
  assert.equal(to('/attempt').length, 7);
  await w.clock.advance(60_000);
  assert.equal(to('/attempt').length, 7, 'confirmado, no se repite');
  assert.equal(new Set(to('/attempt').map((c) => c.body.attempt_id)).size, 1);
});

test('recarga a mitad: otro createAttempts reutiliza el attempt_id', async () => {
  const w = world();
  const first = w.tab();
  server({ '/attempt': offline });
  await first.begin(FIGHT);
  first.dispose();
  server();
  const second = w.tab();
  await second.begin(FIGHT);
  const sent = to('/attempt');
  assert.equal(sent.length, 2);
  assert.equal(sent[0].body.attempt_id, sent[1].body.attempt_id);
});

test('recarga: a los 30 s sin latido se envía left', async () => {
  const w = world();
  const first = w.tab();
  await first.begin(FIGHT);
  first.dispose();
  const second = w.tab();
  assert.deepEqual(await second.settleLeft(FIGHT), { settled: false, waiting: true });
  await w.clock.advance(30_000);
  assert.equal(to('/attempt/finish').length, 0, 'justo 30 s todavía no');
  await w.clock.advance(30_000);
  assert.equal(to('/attempt/finish')[0].body.result, 'left');
});

test('dos pestañas: la que pelea no se da por abandonada (latido y candado)', async () => {
  for (const locks of [null, fakeLocks()]) {
    const w = world({ locks });
    const fighter = w.tab();
    await fighter.begin(FIGHT);
    const other = w.tab();
    await other.settleLeft(FIGHT);
    await w.clock.advance(120_000);
    assert.equal(to('/attempt/finish').length, 0);
    await fighter.finish(WON);
    assert.equal(to('/win').length, 1);
    fighter.dispose();
    other.dispose();
  }
});

test('con candado, una pestaña frenada (sin latido) tampoco se cierra; una victoria gana a un left', async () => {
  const locks = fakeLocks();
  const w = world({ locks });
  const slow = clockAt(); // sus temporizadores no corren nunca
  const fighter = w.tab({ setTimer: slow.setTimer, clearTimer: slow.clearTimer });
  await fighter.begin(FIGHT);
  w.clock.t += 120_000;
  assert.equal((await w.tab().settleLeft(FIGHT)).waiting, true);

  const v = world();
  const slept = v.tab({ setTimer: slow.setTimer, clearTimer: slow.clearTimer });
  await slept.begin(FIGHT);
  v.clock.t += 120_000;
  server({ '/attempt/finish': offline });
  assert.equal((await v.tab().settleLeft(FIGHT)).settled, true);
  server();
  assert.equal((await slept.finish(WON)).sent, true);
  assert.equal(to('/win').length, 1);
});

test('dos pestañas vacían a la vez: un solo envío', async () => {
  for (const locks of [null, fakeLocks()]) {
    const w = world({ locks });
    const a = w.tab();
    await a.begin(FIGHT);
    server({ '/win': offline });
    await a.finish(WON);
    a.dispose();
    calls = [];
    server();
    const [b, c] = [w.tab(), w.tab()];
    await Promise.all([b.flush(), c.flush()]);
    await w.clock.advance(20_000);
    assert.equal(to('/win').length, 1);
  }
});

test('finish espera al /attempt en vuelo y el resultado se guarda antes', async () => {
  const w = world();
  let answer;
  server({ '/attempt': () => new Promise((resolve) => { answer = resolve; }) });
  const a = w.tab();
  a.begin(FIGHT);
  await settle();
  const done = a.finish(WON);
  assert.equal(Object.values(w.entries())[0].result.outcome, 'won', 'guardado sin esperar');
  await settle();
  assert.equal(to('/win').length, 0);
  answer([201, { ok: true, ranked: true, counted: true }]);
  assert.equal((await done).sent, true);
  assert.deepEqual(calls.map((c) => c.path), ['/attempt', '/win']);
});

test('victoria con la red caída: sale al volver, también tras recargar', async () => {
  const w = world();
  const a = w.tab();
  await a.begin(FIGHT);
  server({ '/win': offline });
  const result = await a.finish(WON);
  assert.equal(result.pending, true);
  assert.equal(result.error, 'network');
  server();
  w.events.online();
  await settle();
  assert.equal(to('/win').length, 2);
  assert.deepEqual(w.codes(), ['resolved']);
  assert.equal(w.notices[0].result.sent, true);

  const v = world();
  const b = v.tab();
  await b.begin(FIGHT);
  server({ '/win': offline });
  await b.finish(WON);
  b.dispose();
  server();
  const [again] = await v.tab().flush();
  assert.equal(again.sent, true);
  assert.equal(to('/win').at(-1).body.turns, 20);
});

test('respuesta perdida: already:true es éxito', async () => {
  const w = world();
  const a = w.tab();
  server({ '/attempt': offline });
  await a.begin(FIGHT);
  let n = 0;
  server({ '/win': () => ((n += 1) === 1 ? offline() : [200, { ok: true, already: true, rank: 1, entries: [], day: DAY }]) });
  await a.finish(WON);
  await w.clock.advance(2000);
  assert.equal(w.notices.at(-1).result.sent, true);
});

test('servidor antiguo: /win sin attempt_id y nada más', async () => {
  const w = world();
  const old = { '/attempt': () => [404, { error: 'not_found' }], '/win': () => [201, { ok: true, rank: 1, entries: [] }] };
  server(old);
  const a = w.tab();
  await a.begin(FIGHT);
  const result = await a.finish(WON);
  assert.equal(result.sent, true);
  assert.equal(result.counted, false);
  assert.equal('attempt_id' in to('/win')[0].body, false);

  for (const over of [{ outcome: 'lost' }, { mode: 'lloron' }]) {
    const v = world();
    server(old);
    const b = v.tab();
    await b.begin({ ...FIGHT, ...over });
    await b.finish({ ...WON, ...over });
    assert.deepEqual(calls.map((c) => c.path), ['/attempt']);
  }

  // Sin @ al empezar: se publica cuando lo ponga, como hoy.
  const v = world({ handle: '' });
  server(old);
  const b = v.tab();
  await b.begin(FIGHT);
  assert.equal((await b.finish(WON)).sent, false);
  local.data.set('hortelano:player:instagram', 'nuevo');
  assert.equal((await b.finish(WON)).sent, true);
  assert.equal(to('/win')[0].body.instagram, 'nuevo');
});

test('un 404 con otro código no es un servidor antiguo', async () => {
  const w = world();
  server({ '/attempt': () => [404, { error: 'otra_cosa' }] });
  const a = w.tab();
  await a.begin(FIGHT);
  await w.clock.advance(2000);
  assert.equal(to('/attempt').length, 2);
  await a.finish(WON);
  assert.ok(to('/win')[0].body.attempt_id);
});

test('already_played al empezar: sin ranking y sin /win', async () => {
  const w = world();
  server({ '/attempt': () => [409, { error: 'already_played' }] });
  const a = w.tab();
  await a.begin(FIGHT);
  const result = await a.finish(WON);
  assert.equal(result.ranked, false);
  assert.equal(result.error, 'already_played');
  assert.deepEqual(w.codes(), ['already_played']);
  assert.deepEqual(calls.map((c) => c.path), ['/attempt']);
});

test('errores de identidad: se repite como anónimo con el mismo id', async () => {
  for (const [code, status] of [['instagram_taken', 409], ['handle_released', 409], ['identity_transferred', 409], ['rename_limit', 429], ['handle_locked_today', 409]]) {
    const w = world();
    server({ '/attempt': ({ body }) => (body.instagram ? [status, { error: code }] : [201, { ok: true, ranked: false, counted: true }]) });
    const a = w.tab();
    await a.begin(FIGHT);
    const result = await a.finish(WON);
    const sent = to('/attempt');
    assert.equal(sent.length, 2, code);
    assert.equal(sent[1].body.attempt_id, sent[0].body.attempt_id);
    assert.equal('instagram' in sent[1].body, false);
    assert.deepEqual(w.codes(), [code]);
    assert.equal(to('/win').length, 0);
    assert.equal(to('/attempt/finish')[0].body.result, 'won');
    assert.equal(result.ranked, false);
    assert.equal(result.counted, true);
    assert.equal(client.loadInstagram(), code === 'identity_transferred' ? '' : 'me.player');
  }
});

test('un 4xx definitivo en /attempt descarta la entrada', async () => {
  const w = world();
  server({ '/attempt': () => [400, { error: 'seed_mismatch' }] });
  const warn = console.warn;
  console.warn = () => {};
  try {
    const a = w.tab();
    await a.begin(FIGHT);
    assert.deepEqual(w.entries(), {});
    await w.clock.advance(30_000);
    assert.equal(to('/attempt').length, 1);
  } finally { console.warn = warn; }
});

test('429 y 5xx: se reintenta', async () => {
  for (const [status, error] of [[429, 'rate_limited'], [503, 'db_unavailable'], [503, 'day_full'], [401, 'unauthorized']]) {
    const w = world();
    const a = w.tab();
    await a.begin(FIGHT);
    let n = 0;
    server({ '/win': () => ((n += 1) < 3 ? [status, { error }] : [201, { ok: true, rank: 1, entries: [], day: DAY }]) });
    assert.equal((await a.finish(WON)).pending, true, error);
    await w.clock.advance(6000);
    assert.equal(to('/win').length, 3);
    assert.equal(w.notices.at(-1).result.sent, true);
  }
});

test('too_soon espera retry_in; conflict repite enseguida', async () => {
  const w = world();
  const a = w.tab();
  await a.begin(FIGHT);
  let n = 0;
  server({ '/win': () => ((n += 1) === 1 ? [409, { error: 'too_soon', retry_in: 21 }] : [201, { ok: true, entries: [], day: DAY }]) });
  assert.equal((await a.finish(WON)).error, 'too_soon');
  await w.clock.advance(21_000);
  assert.equal(to('/win').length, 1);
  await w.clock.advance(500);
  assert.equal(to('/win').length, 2);

  const v = world();
  const b = v.tab();
  await b.begin(FIGHT);
  let m = 0;
  server({ '/win': () => ((m += 1) === 1 ? [409, { error: 'conflict' }] : [200, { ok: true, already: true, entries: [] }]) });
  assert.equal((await b.finish(WON)).sent, true);
  assert.equal(to('/win').length, 2);
});

test('attempt_missing sin /attempt confirmado: un reintento y «no cuenta»', async () => {
  const w = world();
  server({ '/attempt': offline, '/win': () => [409, { error: 'attempt_missing' }] });
  const a = w.tab();
  await a.begin(FIGHT);
  assert.equal((await a.finish(WON)).pending, true);
  await w.clock.advance(60_000);
  assert.equal(to('/win').length, 2);
  assert.equal(to('/attempt').length, 1, 'no se abre después de la pelea');
  assert.ok(w.codes().includes('attempt_missing'));
  assert.deepEqual(await a.flush(), []);
});

test('rechazos definitivos de /win', async () => {
  for (const code of ['attempt_closed', 'attempt_anonymous', 'already_played', 'attempt_required', 'instagram_taken', 'seed_mismatch']) {
    const w = world();
    const a = w.tab();
    await a.begin(FIGHT);
    server({ '/win': () => [409, { error: code }] });
    const result = await a.finish(WON);
    assert.equal(result.pending, false, code);
    assert.equal(result.error, code);
    assert.deepEqual(w.codes(), [code]);
    await w.clock.advance(60_000);
    await a.flush();
    assert.equal(to('/win').length, 1);
  }
});

test('servidor caído toda la pelea: la victoria va sin attempt_id, también tras recargar', async () => {
  const w = world();
  const a = w.tab();
  server({ '/attempt': () => [503, { error: 'db_unavailable' }] });
  await a.begin(FIGHT);
  server({ '/attempt': offline });
  await w.clock.advance(2000);
  server({ '/win': offline });
  await a.finish(WON);
  a.dispose();
  server();
  calls = [];
  assert.equal((await w.tab().flush())[0].sent, true);
  assert.equal(to('/win').length, 1);
  assert.equal('attempt_id' in to('/win')[0].body, false);
});

test('429 no marca; 5xx seguido de confirmación usa el attempt_id, y attempt_missing lo quita', async () => {
  const w = world();
  const a = w.tab();
  server({ '/attempt': () => [429, { error: 'rate_limited' }], '/win': () => [409, { error: 'attempt_missing' }] });
  await a.begin(FIGHT);
  await a.finish(WON);
  await w.clock.advance(3600_000);
  assert.equal(to('/win').length, 2);
  assert.ok(to('/win').every((c) => c.body.attempt_id));

  const v = world();
  const b = v.tab();
  let n = 0;
  server({
    '/attempt': () => ((n += 1) === 1 ? [500, { error: 'x' }] : [201, { ok: true, ranked: true }]),
    '/win': ({ body }) => (body.attempt_id ? [409, { error: 'attempt_missing' }] : [201, { ok: true, entries: [] }]),
  });
  await b.begin(FIGHT);
  await v.clock.advance(2000);
  assert.equal((await b.finish(WON)).sent, true);
  assert.equal(to('/win').length, 2);
  assert.ok(to('/win')[0].body.attempt_id);
});

test('attempt_missing con el intento confirmado: una repetición y se acabó', async () => {
  const w = world();
  const a = w.tab();
  await a.begin(FIGHT);
  server({ '/win': () => [409, { error: 'attempt_missing' }] });
  await a.finish(WON);
  await w.clock.advance(3600_000);
  await a.flush();
  assert.equal(to('/win').length, 2);
  assert.deepEqual(w.codes(), ['attempt_missing', 'resolved']);
});

test('el @ que devuelve /attempt se guarda y es el que va a /win', async () => {
  const w = world();
  const a = w.tab();
  server({ '/attempt': () => [201, { ok: true, ranked: true, instagram: 'el.registrado' }] });
  await a.begin(FIGHT);
  assert.equal(client.loadInstagram(), 'el.registrado');
  await a.finish(WON);
  assert.equal(to('/win')[0].body.instagram, 'el.registrado');
});

test('lo pendiente caduca con el día UTC, no con el de aquí', async () => {
  const tz = process.env.TZ;
  process.env.TZ = 'Europe/Madrid';
  try {
    const w = world();
    const fight = { ...WON, date: '2026-12-31' };
    w.clock.t = Date.UTC(2026, 11, 31, 12);
    const a = w.tab();
    await a.begin(fight);
    server({ '/win': offline });
    await a.finish(fight);
    a.dispose();
    w.clock.t = Date.UTC(2027, 0, 1, 23, 30); // en España ya es día 2
    server();
    calls = [];
    assert.equal((await w.tab().flush())[0].sent, true);
  } finally {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }
});

test('rename_limit y handle_locked_today en /win: pendiente, un solo aviso', async () => {
  for (const code of ['rename_limit', 'handle_locked_today']) {
    const w = world();
    const a = w.tab();
    await a.begin(FIGHT);
    server({ '/win': () => [409, { error: code }] });
    assert.equal((await a.finish(WON)).pending, true);
    await w.clock.advance(300_000);
    assert.equal(to('/win').length, 2);
    assert.deepEqual(w.codes(), [code]);
    server();
    await w.clock.advance(300_000);
    assert.equal(w.notices.at(-1).result.sent, true);
  }
});

test('/health caído: no es «desactivado», y la victoria con intento sale igual', async () => {
  const w = world();
  const a = w.tab({ enabled: async () => false });
  const red = { ...WON, gameId: 'dailyred' };
  globalThis.sessionStorage.data.clear();
  await a.begin(red);
  assert.equal(to('/attempt').length, 1);
  assert.equal((await a.finish(red)).sent, true);
});

test('juego sin ranking: nada se envía', async () => {
  const w = world();
  const a = w.tab();
  const fight = { ...WON, gameId: 'sinranking' };
  await a.begin(fight);
  const result = await a.finish(fight);
  assert.equal(result.error, 'disabled');
  assert.equal(result.pending, false);
  assert.equal(await a.check(fight), 'unknown');
  assert.equal(calls.length, 0);
  assert.deepEqual(w.codes(), []);
});

test('sin configuración (mala red) queda pendiente', async () => {
  const w = world();
  let known = null;
  const a = w.tab({ configured: async () => known });
  await a.begin(FIGHT);
  assert.equal((await a.finish(WON)).pending, true);
  known = true;
  await w.clock.advance(10_000);
  assert.equal(to('/win').length, 1);
});

test('check: ok, already_played, unknown, tope de 4 s y no escribe', async () => {
  const w = world();
  const a = w.tab();
  assert.equal(await a.check(FIGHT), 'ok');
  assert.equal(to('/attempt')[0].body.check, true);
  server({ '/attempt': () => [409, { error: 'already_played' }] });
  assert.equal(await a.check(FIGHT), 'already_played');
  server({ '/attempt': () => [404, { error: 'not_found' }] });
  assert.equal(await a.check(FIGHT), 'unknown');
  server({ '/attempt': offline });
  assert.equal(await a.check(FIGHT), 'unknown');
  server({ '/attempt': () => new Promise(() => {}) });
  const slow = a.check(FIGHT);
  await w.clock.advance(4000);
  assert.equal(await slow, 'unknown');
  assert.equal(w.storage.data.size, 0);
  local.data.delete('hortelano:player:instagram');
  calls = [];
  assert.equal(await a.check(FIGHT), 'unknown');
  assert.equal(calls.length, 0);
});

test('almacenamiento bloqueado o lleno: sigue en memoria; JSON corrupto: limpio', async () => {
  for (const fail of ['all', 'write']) {
    const w = world();
    w.storage.fail = fail;
    const a = w.tab();
    await a.begin(FIGHT);
    server({ '/win': offline });
    assert.equal((await a.finish(WON)).pending, true);
    server();
    await w.clock.advance(2000);
    assert.equal(to('/win').length, 2);
    assert.equal(to('/win')[1].body.attempt_id, to('/attempt')[0].body.attempt_id);
  }
  for (const raw of ['{no', 'null', '{"entries":{"x":null}}']) {
    const w = world();
    w.storage.data.set(ATTEMPTS_KEY, raw);
    const a = w.tab();
    await a.begin(FIGHT);
    assert.equal((await a.finish(WON)).sent, true);
  }
});

test('sin begin(): la victoria con @ va a /win sin attempt_id', async () => {
  const w = world();
  assert.equal((await w.tab().finish(WON)).sent, true);
  assert.deepEqual(calls.map((c) => c.path), ['/win']);
  assert.equal('attempt_id' in to('/win')[0].body, false);
});

test('caducidad: ayer se envía; antes de ayer se tira', async () => {
  const w = world();
  const a = w.tab();
  await a.begin(FIGHT);
  server({ '/win': offline });
  await a.finish(WON);
  a.dispose();
  w.clock.t += 24 * 3600_000;
  calls = [];
  const b = w.tab();
  await b.flush();
  assert.equal(to('/win').length, 1, 'ayer todavía vale');
  b.dispose();
  w.clock.t += 24 * 3600_000;
  calls = [];
  await w.tab().flush();
  assert.equal(calls.length, 0);
  assert.deepEqual(w.entries(), {});
  assert.ok(w.codes().includes('expired'));
});

test('marcador y Horte: 60 s de caché, silencio en error y un /win invalida', async () => {
  const w = world();
  globalThis.sessionStorage.data.clear();
  server({ '/marcador': () => [404, { error: 'not_found' }], '/horte': offline });
  assert.equal((await client.fetchMarcador('2026-12-30')).ok, false);
  assert.equal((await client.fetchHorte('dailygold', '2026-12-30')).ok, false);
  server({ '/marcador': () => [200, { date: '2026-12-30' }], '/horte': () => [200, { attempted: false }] });
  assert.equal((await client.fetchMarcador('2026-12-30')).data.date, '2026-12-30');
  await client.fetchMarcador('2026-12-30');
  assert.equal((await client.fetchHorte('dailygold', '2026-12-30')).ok, true);
  await client.fetchHorte('dailygold', '2026-12-30');
  assert.equal(to('/marcador').length, 2);
  assert.equal(to('/horte').length, 2);
  const a = w.tab();
  await a.begin(FIGHT);
  await a.finish(WON);
  await client.fetchMarcador('2026-12-30');
  assert.equal(to('/marcador').length, 3);
  assert.equal(client.identityErrorMessage('handle_locked_today'), 'Hoy ya has peleado con este @. Podrás cambiarlo mañana.');
});

test('mark: se guarda sin enviar; finish la completa con los datos', async () => {
  const w = world();
  const a = w.tab();
  await a.begin(FIGHT);
  calls = [];
  assert.equal(a.mark({ ...FIGHT, outcome: 'won' }), true);
  await a.flush();
  assert.equal(calls.length, 0, 'ni flush() la envía mientras faltan los datos');
  assert.deepEqual(a.peek(FIGHT).result, { outcome: 'won', partial: true });
  const r = await a.finish({ ...FIGHT, outcome: 'won', turns: 9 });
  assert.equal(r.sent, true);
  assert.equal(to('/win').length, 1);
  assert.equal(to('/win')[0].body.turns, 9);
  await w.clock.advance(60_000);
  assert.equal(to('/win').length, 1, 'sin doble envío');
});

test('mark y la página se cierra: la victoria sale al volver a abrir, una vez', async () => {
  const w = world();
  const a = w.tab();
  await a.begin(FIGHT);
  a.mark({ ...FIGHT, outcome: 'won' });
  a.dispose();
  calls = [];
  const b = w.tab();
  await b.flush();
  await b.flush();
  assert.equal(to('/win').length, 1);
  assert.ok(to('/win')[0].body.attempt_id);
});

test('mark sin finish: a los 15 s se envía sin datos', async () => {
  const w = world();
  const a = w.tab();
  await a.begin(FIGHT);
  calls = [];
  a.mark({ ...FIGHT, outcome: 'won' });
  await w.clock.advance(16_000);
  assert.equal(to('/win').length, 1);
});

// Lo que dice el aviso «Sin conexión» de la partida (runner/offline-note.js) se cumple de verdad.
for (const [name, handle, confirmed, key] of [
  ['con @ e intento confirmado', 'me.player', true, 'runner.netSent'],
  ['con @, empezado sin red', 'me.player', false, 'runner.netUnsent'],
  ['sin @ e intento confirmado', '', true, 'runner.netSentNoHandle'],
  ['sin @, empezado sin red', '', false, 'runner.netUnsentNoHandle'],
]) {
  test(`aviso sin red, ${name}`, async () => {
    const w = world({ handle });
    // Sin red desde el principio, o desde que el servidor ya tiene el intento.
    const down = () => server({ '/attempt': offline, '/attempt/finish': offline, '/win': offline });
    if (!confirmed) down();
    const a = w.tab();
    void a.begin(FIGHT);
    await settle();
    down();
    const entry = a.peek(FIGHT);
    assert.equal(netNoteKey({
      playing: true, online: false, practice: false, daily: true, remote: entry.remote, handle: entry.instagram,
    }), key);

    await a.finish(WON); // se acaba sin red
    calls = [];
    // Vuelve la red: el servidor solo acepta el resultado si tiene el intento.
    const missing = () => [404, { error: 'attempt_missing' }];
    server(confirmed ? {} : { '/attempt/finish': missing, '/win': missing });
    w.events.online();
    await w.clock.advance(60_000);
    const sent = to(handle ? '/win' : '/attempt/finish');
    assert.ok(sent.length >= 1, 'se envía al volver la red');
    assert.equal(to('/attempt').length, 0, 'un combate acabado ya no abre intento');
    const done = w.entries()[Object.keys(w.entries())[0]].done;
    assert.equal(done.sent, confirmed);
    assert.equal(done.counted, confirmed);
  });
}
