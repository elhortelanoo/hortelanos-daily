// Combate a medias sin navegador: diario, ids y corte entre escrituras, validación, almacén roto, bloqueado o
// lleno, cambio de día, candado, borrados y la tabla de ROM contra los packs de games/.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import {
  REPLAY_EXTRA, emptyJournal, isJournal, keysAt, noteKeys, pickJournal, rebase, replayDone,
} from '../runner/fight-journal.js';
import {
  JOURNAL_PREFIX, createSavedFights, fightKey, isNewer, lockName,
} from '../shared/saved-fight.js';
import { CHOSEN_OFFSET, parseResumeRoms } from '../runner/resume-roms.js';
import { createResumeFight, intact, savedProblem } from '../runner/resume-fight.js';
import { findBases, STATUS_AT } from '../runner/live-memory.js';
import { busy, inTurn } from '../runner/save-state-queue.js';
import { SAVE_TIMEOUT_MS, createFightSaver } from '../runner/fight-saver.js';
import { CLOSE_WAIT_MS, FINAL_TIMEOUT_MS, FINAL_TRIES } from '../runner/history-recorder.js';
import { MARK_HOLD_MS } from '../shared/attempts.js';

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log('  ok ', name);
}

const journalOf = (id, entries, seen) => ({ id, entries, seen });

await test('diario: solo se anotan los cambios de teclas y se leen por fotograma', () => {
  const j = emptyJournal();
  assert.equal(noteKeys(j, 10, 0), true);
  assert.equal(noteKeys(j, 11, 0), false);
  assert.equal(noteKeys(j, 20, 1), true);
  assert.equal(noteKeys(j, 20, 3), true);
  assert.equal(noteKeys(j, 25, 0), true);
  assert.deepEqual(j.entries, [[10, 0], [20, 3], [25, 0]]);
  assert.deepEqual([9, 10, 19, 20, 24, 25, 90].map((f) => keysAt(j, f)), [0, 0, 0, 3, 3, 0, 0]);
});

await test('diario: al cambiar de estado se queda con las teclas de ese fotograma y lo posterior', () => {
  const j = rebase(journalOf(null, [[1, 0], [5, 1], [9, 2], [14, 0]], 12), 'b', 10);
  assert.deepEqual(j, { id: 'b', entries: [[10, 2], [14, 0]], seen: 12, rev: 0 });
  assert.equal(keysAt(j, 11), 2);
  assert.equal(rebase(j, 'c', 30).seen, 30);
});

await test('corte entre las dos escrituras: vale el diario del estado anterior', () => {
  const record = { id: 'b', prevId: 'a', frame: 100 };
  const old = journalOf('a', [[50, 0], [101, 1], [110, 0]], 130);
  const fresh = journalOf('b', [[100, 0]], 100);
  assert.equal(pickJournal([old, fresh], record), old, 'el que más lejos llega');
  assert.equal(pickJournal([journalOf('z', [[1, 0]], 999), fresh], record), fresh, 'de otro estado no vale');
  assert.equal(pickJournal([null, undefined, { id: 'b' }], record), null);
  assert.equal(pickJournal([journalOf(null, [[1, 0]], 5)], { id: 'a', prevId: null, frame: 3 }).seen, 5, 'primer guardado');
});

await test('diario: una copia estropeada no vale', () => {
  for (const bad of [null, 1, {}, { seen: 1 }, journalOf('a', [[1]], 1), journalOf('a', [[2, 0], [2, 1]], 2), journalOf('a', [[1, 5000]], 1), journalOf('a', [[1, 0]], 'x')]) {
    assert.equal(isJournal(bad), false);
  }
});

await test('fin de la repetición: lo visto, un menú nuevo de elegir o el resultado', () => {
  const journal = journalOf('a', [[100, 0], [150, 1], [153, 0]], 400);
  const at = (frame, menuOpened = false, result = 0) => replayDone({ frame, journal, menuOpened, result });
  assert.equal(at(400 + REPLAY_EXTRA - 1), false);
  assert.equal(at(400 + REPLAY_EXTRA), true);
  assert.equal(at(120, true), false, 'menú antes de la última pulsación');
  assert.equal(at(200, true), true);
  assert.equal(at(120, false, 1), true);
});

// --- Almacén ------------------------------------------------------------------------------------

function memoryStorage({ full = false } = {}) {
  const map = new Map();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { if (full) throw new Error('QuotaExceededError'); map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

function memoryBackend() {
  const fights = new Map();
  const journals = new Map();
  const copy = (v) => structuredClone(v);
  return {
    fights,
    journals,
    read: async (k) => ({ record: fights.has(k) ? copy(fights.get(k)) : null, journal: journals.has(k) ? copy(journals.get(k)) : null }),
    keys: async () => [...fights.keys()],
    write: async (k, record, journal) => {
      if (!isNewer(fights.get(k), record)) return false;
      fights.set(k, copy(record));
      journals.set(k, copy(journal));
      return true;
    },
    writeJournal: async (k, j) => { journals.set(k, copy(j)); },
    remove: async (k) => { fights.delete(k); journals.delete(k); },
  };
}

const KEY = fightKey('dailyred', '2026-11-02', 'daily');

await test('almacén: solo la última, nunca una anterior del mismo intento', async () => {
  const saved = createSavedFights({ backend: memoryBackend(), storage: memoryStorage() });
  const rec = (frame, attemptId = 'i1') => ({ id: `r${frame}`, prevId: null, frame, attemptId });
  assert.equal(await saved.save(KEY, rec(100), journalOf(null, [[1, 0]], 100)), true);
  assert.equal(await saved.save(KEY, rec(90), journalOf(null, [[1, 0]], 90)), false);
  assert.equal(await saved.save(KEY, rec(100), journalOf(null, [[1, 0]], 100)), false);
  assert.equal((await saved.load(KEY)).record.frame, 100);
  assert.equal(await saved.save(KEY, rec(5, 'i2'), journalOf(null, [[1, 0]], 5)), true, 'otro intento sustituye');
});

await test('almacén: el diario va a localStorage en el acto y gana la copia que más lejos llega', async () => {
  const backend = memoryBackend();
  const storage = memoryStorage();
  const saved = createSavedFights({ backend, storage });
  await saved.save(KEY, { id: 'a', prevId: null, frame: 10 }, journalOf(null, [[10, 0]], 10));
  saved.journal(KEY, journalOf('a', [[10, 0], [20, 1]], 25));
  assert.ok(storage.map.get(JOURNAL_PREFIX + KEY).includes('25'));
  assert.equal((await saved.load(KEY)).journal.seen, 25);
  storage.map.clear(); // matar el navegador se puede llevar lo último de localStorage
  assert.equal((await saved.load(KEY)).journal.seen, 25, 'queda la copia de IndexedDB');
  storage.map.set(JOURNAL_PREFIX + KEY, '{roto');
  assert.equal((await saved.load(KEY)).journal.seen, 25);
});

await test('almacén: borrar se lleva todo y un diario que llega tarde no lo resucita', async () => {
  const backend = memoryBackend();
  const storage = memoryStorage();
  const saved = createSavedFights({ backend, storage });
  await saved.save(KEY, { id: 'a', prevId: null, frame: 10 }, journalOf(null, [[10, 0]], 10));
  await saved.remove(KEY);
  saved.journal(KEY, journalOf('a', [[10, 0]], 30));
  assert.equal(storage.map.size, 0);
  assert.equal(backend.fights.size + backend.journals.size, 0);
});

await test('almacén bloqueado, lleno, colgado o sin IndexedDB: no lanza', async () => {
  const broken = () => Promise.reject(new Error('QuotaExceededError'));
  const failing = { read: broken, keys: broken, write: broken, writeJournal: broken, remove: broken };
  const throwing = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => { throw new Error('SecurityError'); }, removeItem: () => { throw new Error('SecurityError'); } };
  const hung = () => new Promise(() => {});
  for (const [saved, loaded, keys] of [
    [createSavedFights({ backend: failing, storage: throwing }), undefined, undefined],
    [createSavedFights({ backend: { read: hung, keys: hung, write: hung, writeJournal: hung, remove: hung }, storage: memoryStorage({ full: true }), timeoutMs: 20 }), undefined, undefined],
    [createSavedFights({ backend: null, storage: null }), null, []],
  ]) {
    assert.equal(await saved.load(KEY), loaded, 'sin poder mirar no es lo mismo que no haber partida');
    assert.deepEqual(await saved.keys(), keys);
    assert.equal(await saved.save(KEY, { frame: 1 }, emptyJournal()), false);
    saved.journal(KEY, emptyJournal());
    await saved.remove(KEY);
  }
  assert.equal(createSavedFights({ backend: null }).available, false);
});

// --- Validación ---------------------------------------------------------------------------------

const RESUME_ROMS = parseResumeRoms(JSON.parse(readFileSync(new URL('../runner/resume-roms.json', import.meta.url), 'utf8')));
const ES_RED = 'e1184cbaa3aec8fd78fa7b173561a7497446ffe3587677303b4e5c3d05a374d5';

/** Un save state de mentira con lo que lee el launcher: en combate, semilla y fotograma. */
function fakeState({ frame = 500, seed = 77, result = 0, inBattle = true } = {}) {
  const bytes = new Uint8Array(0x61000);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x01000007, true);
  const iwram = (a) => 0x19000 + a - 0x03000000;
  const ewram = (a) => 0x21000 + a - 0x02000000;
  view.setUint32(iwram(0x030067f4), frame, true);
  view.setUint8(iwram(0x03006c09), inBattle ? 2 : 0);
  view.setUint32(ewram(0x02000000 + STATUS_AT + 16), seed, true);
  view.setUint8(ewram(0x02000000 + STATUS_AT + 21), result);
  return bytes;
}

function recordOf(over = {}, state = fakeState()) {
  const packed = new Uint8Array(gzipSync(state));
  return {
    v: 1, gameId: 'dailyred', date: '2026-11-02', mode: 'daily', lang: 'es', romSha: ES_RED, seed: 77, attemptId: 'i1',
    wins: 3, battles: 5, id: 'a', prevId: null, frame: 500, turn: 4,
    sha: createHash('sha256').update(packed).digest('hex'), state: packed, ...over,
  };
}

const context = (over = {}) => ({
  record: recordOf(), gameId: 'dailyred', date: '2026-11-02', mode: 'daily', lang: 'es', romSha: ES_RED,
  roms: RESUME_ROMS, attempt: { attemptId: 'i1', result: null }, stats: { pending: '2026-11-02', lastPlayed: '2026-11-01' }, history: null, ...over,
});

await test('validación: cada campo que no cuadra la descarta', () => {
  assert.equal(savedProblem(context()), null);
  const cases = [
    [{ record: null }, 'formato'], [{ record: recordOf({ v: 2 }) }, 'formato'],
    [{ gameId: 'dailygold' }, 'juego'], [{ date: '2026-11-03' }, 'dia'], [{ mode: 'lloron' }, 'modo'], [{ lang: 'en' }, 'idioma'],
    [{ romSha: 'f'.repeat(64) }, 'rom'], [{ record: recordOf({ romSha: 'x' }) }, 'rom'],
    [{ attempt: null }, 'intento'], [{ attempt: { attemptId: 'otro' } }, 'intento'],
    [{ attempt: { attemptId: 'i1', result: { outcome: 'left' } } }, 'intento-acabado'],
    [{ stats: { pending: '2026-11-02', lastPlayed: '2026-11-02' } }, 'resultado'],
    [{ history: { days: { '2026-11-02': { result: 'lost' } } } }, 'resultado'],
    [{ attempt: null, record: recordOf({ attempt: { attemptId: 'otro' } }) }, 'intento'],
    [{ record: recordOf({ wins: '3' }) }, 'datos'], [{ record: recordOf({ state: 'abc' }) }, 'datos'], [{ record: recordOf({ sha: null }) }, 'datos'],
  ];
  for (const [over, reason] of cases) assert.equal(savedProblem(context(over)), reason, reason);
  const chill = { mode: 'lloron', record: recordOf({ mode: 'lloron' }), stats: {} };
  assert.equal(savedProblem(context({ ...chill, history: { days: {} } })), null);
  assert.equal(savedProblem(context({ ...chill, history: { days: { '2026-11-02#lloron': { result: 'won' } } } })), 'resultado');
  const lost = { attempt: null, stats: { pending: null }, record: recordOf({ attempt: { attemptId: 'i1' } }) };
  assert.equal(savedProblem(context(lost)), null, 'navegador apagado antes de escribir el intento');
});

await test('estado dañado: ni el SHA-256, ni el fotograma, ni la semilla, ni el combate pueden fallar', async () => {
  assert.equal(await intact(recordOf()), true);
  const flipped = recordOf();
  flipped.state[30] ^= 0xff;
  assert.equal(await intact(flipped), false);
  assert.equal(await intact(recordOf({ frame: 501 })), false);
  assert.equal(await intact(recordOf({ seed: 1 })), false);
  assert.equal(await intact(recordOf({}, fakeState({ inBattle: false }))), false);
  assert.equal(await intact(recordOf({}, fakeState({ result: 1 }))), false);
  assert.equal(await intact(recordOf({}, new Uint8Array(64))), false);
  assert.equal(gunzipSync(recordOf().state).length, 0x61000);
});

// --- Arranque y candado -------------------------------------------------------------------------

function fakeLocks() {
  const held = new Set();
  return {
    held,
    request(name, options, callback) {
      const fn = callback ?? options;
      const opts = callback ? options : {};
      if (held.has(name)) {
        if (opts.ifAvailable) return Promise.resolve(fn(null));
        return new Promise(() => {});
      }
      held.add(name);
      return Promise.resolve(fn({ name })).finally(() => held.delete(name));
    },
  };
}

async function booted({ record = recordOf(), date = '2026-11-02', locks = fakeLocks(), symbols = ES_RED, entry = { attemptId: 'i1', result: null } } = {}) {
  const backend = memoryBackend();
  const saved = createSavedFights({ backend, storage: memoryStorage() });
  if (record) await saved.save(KEY, record, journalOf(record.prevId, [[record.frame, 0]], record.frame));
  const resume = createResumeFight({
    gameId: 'dailyred', saved, locks, emulator: () => null, onResume() {}, onSurrender() {},
    roms: async () => RESUME_ROMS, attempt: () => entry, symbols: async () => (symbols ? { symbols: { romSha256: symbols } } : null),
  });
  const keep = await resume.boot({ date, lang: 'es', stats: { pending: '2026-11-02' }, history: null });
  await new Promise((r) => setTimeout(r, 10));
  return { resume, keep: [...keep], left: [...backend.fights.keys()], locks };
}

await test('arranque: con partida válida no se cierra; si algo no cuadra, se borra y se cierra como antes', async () => {
  const good = await booted();
  assert.deepEqual([good.keep, good.resume.offered, good.left.length], [['daily'], 'daily', 1]);
  for (const bad of [{ symbols: 'f'.repeat(64) }, { record: recordOf({ sha: '0' }) }, { record: recordOf({ lang: 'en' }) }, { entry: null }]) {
    const out = await booted(bad);
    assert.deepEqual([out.keep, out.resume.offered, out.left], [[], null, []]);
  }
  assert.deepEqual((await booted({ record: null })).keep, []);
  assert.deepEqual((await booted({ symbols: null })).keep, ['daily'], 'sin símbolos no se puede comprobar la ROM todavía: no se borra');
});

await test('arranque al día siguiente: se borra y se cierra como abandonada', async () => {
  const out = await booted({ date: '2026-11-03' });
  assert.deepEqual([out.keep, out.left], [[], []]);
});

await test('candado: abierta en otra pestaña ni se sigue, ni se empieza, ni se cierra', async () => {
  const locks = fakeLocks();
  locks.held.add(lockName(KEY));
  const out = await booted({ locks });
  assert.deepEqual([out.keep, out.resume.offered, out.left.length], [['daily'], null, 1]);
  assert.equal(await out.resume.claim('2026-11-02', 'daily'), false);
  assert.equal(await out.resume.claim('2026-11-02', 'lloron'), true);
  out.resume.detach();
  locks.held.delete(lockName(KEY));
  assert.equal(await out.resume.claim('2026-11-02', 'daily'), true);
  assert.equal(await out.resume.claim('2026-11-02', 'daily'), true, 'la propia no estorba');
});

await test('rendirse o acabar borra lo guardado', async () => {
  const out = await booted();
  out.resume.clear('2026-11-02', 'daily');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(out.resume.offered, null);
});

await test('sin candados del navegador no se ofrece nada', async () => {
  const out = await booted({ locks: null });
  assert.deepEqual([out.keep, out.resume.offered], [[], null]);
});

// --- Lo que encontró la revisión ----------------------------------------------------------------

const DAY = '2026-11-02';
const PENDING = { pending: DAY, lastPlayed: '2026-11-01' };

/** Un arranque con almacén, tabla, candados y lo de «ahora» a la medida. */
async function scene({
  record = recordOf(), backend = memoryBackend(), storage = memoryStorage(), locks = fakeLocks(), roms = async () => RESUME_ROMS,
  entry = { attemptId: 'i1', result: null }, stats = PENDING, history = null, date = DAY,
} = {}) {
  const saved = createSavedFights({ backend, storage, timeoutMs: 20 });
  if (record) {
    const journal = { ...journalOf(record.prevId, [[record.frame, 0]], record.frame), rev: 1 };
    await backend.write?.(KEY, record, journal);
  }
  const now = { date, lang: 'es', stats, history };
  const removed = [];
  const resume = createResumeFight({
    gameId: 'dailyred', saved: { ...saved, remove: (k) => { removed.push(k); return saved.remove(k); } }, locks, roms, retryMs: 1,
    emulator: () => null, onResume() {}, onSurrender() {}, attempt: (of, mode) => (mode === 'daily' && of === DAY ? entry : null),
    symbols: async () => ({ symbols: { romSha256: ES_RED } }), context: () => now,
  });
  const keep = [...await resume.boot({ ...now })];
  await new Promise((done) => { setTimeout(done, 10); });
  return { resume, keep, removed, backend, saved, now, locks };
}

const failingRead = (err) => ({ ...memoryBackend(), read: () => Promise.reject(err), write: undefined });

await test('no se ha podido mirar (tabla, almacén lento o con error): no se borra ni se cierra nada', async () => {
  const slow = { ...memoryBackend(), read: () => new Promise(() => {}), write: undefined };
  for (const over of [{ roms: async () => null }, { backend: slow }, { backend: failingRead(new Error('x')) }]) {
    const out = await scene(over);
    assert.deepEqual([out.keep, out.removed, out.resume.pending, out.resume.offered], [['daily'], [], true, 'daily']);
    assert.equal(out.resume.holds(DAY, 'daily'), true);
  }
});

await test('no se ha podido mirar: un fallo pasajero se reintenta; sin rastro de combate no se avisa', async () => {
  let calls = 0;
  const flaky = await scene({ roms: async () => (calls++ ? RESUME_ROMS : null) });
  assert.deepEqual([flaky.keep, flaky.resume.offered, flaky.resume.pending], [['daily'], 'daily', true]);
  const clean = await scene({ backend: failingRead(new Error('x')), record: null, entry: null, stats: {} });
  assert.deepEqual([clean.keep, clean.resume.pending], [[], false]);
});

await test('IndexedDB que no se abre nunca: se cierra como antes; con diario en localStorage, no', async () => {
  const blocked = () => failingRead(Object.assign(new Error('SecurityError'), { noOpen: true }));
  const none = await scene({ backend: blocked(), record: null });
  assert.deepEqual([none.keep, none.resume.pending], [[], false]);
  const storage = memoryStorage();
  storage.setItem(JOURNAL_PREFIX + KEY, '{}');
  const trace = await scene({ backend: blocked(), storage, record: null });
  assert.deepEqual([trace.keep, trace.resume.pending], [['daily'], true]);
});

await test('portada vieja: si otra pestaña siguió la partida, lo ofrecido ya no vale', async () => {
  const out = await scene();
  const offered = { record: recordOf(), journal: (await out.saved.load(KEY)).journal };
  assert.equal(await out.resume.revalidate(offered), true);
  await out.backend.writeJournal(KEY, { ...offered.journal, id: 'a', rev: 2 });
  assert.equal(await out.resume.revalidate(offered), false, 'diario más nuevo');
  await out.backend.writeJournal(KEY, offered.journal);
  out.now.stats = { lastPlayed: DAY };
  assert.equal(await out.resume.revalidate(offered), false, 'ya tiene resultado');
  out.now.stats = PENDING;
  out.now.date = '2026-11-03';
  assert.equal(await out.resume.revalidate(offered), false, 'es de ayer');
});

await test('«Jugar» no empieza un combate encima de uno sin cerrar', async () => {
  const open = await scene();
  assert.equal(await open.resume.blocksNewFight(DAY, 'daily'), true);
  for (const over of [
    { record: null, entry: null }, // solo el pendiente
    { record: null, entry: { attemptId: 'i1', result: null }, stats: {} }, // solo el intento
    { record: recordOf({ attempt: { attemptId: 'i1' } }), entry: null, stats: {} }, // solo lo guardado (el navegador murió antes de escribir lo demás)
  ]) assert.equal(await (await scene(over)).resume.blocksNewFight(DAY, 'daily'), true);
  assert.equal(await (await scene({ record: null, entry: null, stats: {} })).resume.blocksNewFight(DAY, 'daily'), false);
  assert.equal(await (await scene({ record: null, entry: { result: { outcome: 'won' } }, stats: { lastPlayed: DAY } })).resume.blocksNewFight(DAY, 'daily'), false);
});

await test('medianoche: con la partida de ayer abierta en otra pestaña no se borra ni se cierra', async () => {
  const locks = fakeLocks();
  locks.held.add(lockName(KEY));
  const out = await scene({ locks, date: '2026-11-03' });
  assert.deepEqual([out.keep, out.removed, out.resume.pending], [['daily'], [], true]);
  assert.equal(out.resume.holds(DAY, 'daily'), true);
  assert.equal(await out.resume.blocksNewFight('2026-11-03', 'daily'), true);
  // En sus primeros segundos todavía no hay estado guardado: basta el candado y el pendiente.
  const early = await scene({ locks, record: null, date: '2026-11-03' });
  assert.deepEqual(early.keep, ['daily']);
  // Acabada, ya no retiene nada aunque siga abierta.
  const done = await scene({ locks, date: '2026-11-03', stats: { lastPlayed: DAY }, entry: { result: { outcome: 'won' } } });
  assert.deepEqual([done.keep, done.removed], [[], []]);
});

await test('diario: gana la revisión más nueva aunque haya visto menos', () => {
  const record = { id: 'b', prevId: 'a' };
  const stale = { ...journalOf('a', [[100, 0]], 2000), rev: 3 };
  const fresh = { ...journalOf('b', [[1500, 0], [1510, 1]], 1700), rev: 9 };
  assert.equal(pickJournal([stale, fresh], record), fresh);
  assert.equal(rebase(fresh, 'c', 1600).rev, 9);
});

await test('tiempos: guardado colgado y lecturas del final caben antes de enviar el resultado', async () => {
  const worst = SAVE_TIMEOUT_MS + FINAL_TRIES * FINAL_TIMEOUT_MS;
  assert.ok(worst < CLOSE_WAIT_MS, `${worst} ms de peor caso y se esperan ${CLOSE_WAIT_MS}`);
  assert.ok(CLOSE_WAIT_MS < MARK_HOLD_MS);
  // Y la fila, a escala: el guardado no responde, la primera lectura tampoco y la segunda sí.
  const scale = 100;
  const emu = {};
  const started = Date.now();
  const hung = () => new Promise(() => {});
  inTurn(emu, hung, SAVE_TIMEOUT_MS / scale).catch(() => {});
  await inTurn(emu, hung, FINAL_TIMEOUT_MS / scale).catch(() => {});
  assert.equal(await inTurn(emu, async () => 'final', FINAL_TIMEOUT_MS / scale), 'final');
  assert.ok(Date.now() - started < CLOSE_WAIT_MS / scale);
});

await test('fallo del gancho cargando o repitiendo: se avisa como perdido, sin derrota y soltando teclas', async () => {
  globalThis.document ??= { getElementById: () => null, addEventListener() {}, removeEventListener() {} };
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  const module = {};
  const pressed = new Set();
  const emu = {
    getEmscriptenModule: () => module, loadState: async () => {},
    pressDown: (k) => pressed.add(k), pressUp: (k) => pressed.delete(k),
  };
  const calls = [];
  const saver = createFightSaver({
    emu, live: { frame: () => { throw new Error('montón'); } }, seed: 77, rom: { choose: 1, chosen: 2 },
    saved: {}, key: KEY, meta: () => null,
  });
  await saver.resume({ record: recordOf(), journal: journalOf('a', [[500, 1]], 600) }, {
    onLoaded: () => calls.push('loaded'), onDone: () => calls.push('done'), onFail: () => calls.push('fail'), onLost: () => calls.push('lost'),
  });
  module.postMainLoop();
  module.postMainLoop();
  assert.deepEqual([calls, saver.mode, pressed.size], [['lost'], 'off', 0]);
  saver.stop();
});

// --- ROM, memoria viva y fila ---------------------------------------------------------------------

await test('cada ROM de los packs de games/ está en la tabla, en los dos idiomas', () => {
  const json = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
  let n = 0;
  for (const { id, packPath } of json('catalog/catalog.json').games) {
    const manifest = json(`${packPath}/game.manifest.json`);
    for (const [rom, symbols] of [[manifest.rom.path, manifest.archive.symbols], ...Object.values(manifest.locales ?? {}).map((l) => [l.rom, l.symbols])]) {
      let bytes = readFileSync(new URL(`../${packPath}/${rom}`, import.meta.url));
      if (bytes[0] === 0x1f) bytes = gunzipSync(bytes);
      const sha = createHash('sha256').update(bytes).digest('hex');
      assert.equal(json(`${packPath}/${symbols}`).romSha256, sha, `${id}: symbols de ${rom}`);
      assert.ok(RESUME_ROMS[sha], `${id}: ${rom} (${sha}) no está en runner/resume-roms.js`);
      assert.equal(RESUME_ROMS[sha].chosen, RESUME_ROMS[sha].choose + CHOSEN_OFFSET);
      n += 1;
    }
  }
  assert.equal(n, 8);
});

await test('memoria viva: la EWRAM se sitúa por el bloque de estado de esta semilla', () => {
  const heap = new Uint8Array(0x100000);
  const put = (base, seed) => {
    heap.set(new TextEncoder().encode('DAILYRED-STATUS1'), base + STATUS_AT);
    new DataView(heap.buffer).setUint32(base + STATUS_AT + 16, seed, true);
  };
  put(0x1000, 5);
  put(0x80000, 6);
  assert.deepEqual(findBases(heap, 5), [0x1000]);
});

await test('fila de save states: de uno en uno, y se sabe si está ocupada', async () => {
  const emu = {};
  const order = [];
  let open;
  const first = inTurn(emu, () => new Promise((r) => { open = () => { order.push(1); r(); }; }), 1000);
  const second = inTurn(emu, async () => { order.push(2); }, 1000);
  assert.equal(busy(emu), true);
  await new Promise((r) => setTimeout(r, 5));
  open();
  await Promise.all([first, second]);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(order, [1, 2]);
  assert.equal(busy(emu), false);
});

await test('almacén colgado sin rastro de combate: se abre tras una sola espera', async () => {
  let asked = 0;
  const hung = () => { asked += 1; return new Promise(() => {}); };
  const out = await scene({ record: null, backend: { read: hung, keys: hung, write: hung, writeJournal: hung, remove: hung }, entry: null, stats: { pending: null } });
  assert.deepEqual([out.keep, asked], [[], 1]);
  const trace = await scene({ record: null, backend: { read: hung, keys: hung, write: hung, writeJournal: hung, remove: hung } });
  assert.deepEqual(trace.keep, ['daily'], 'con un combate sin cerrar sí se insiste, y no se cierra');
});

await test('tarjeta del menú: sin cerrar es «a medias» solo si hay partida guardada', async () => {
  const { attemptFor } = await import('../shell/daily-card.js');
  const day = '2026-12-30';
  const stats = { gamesPlayed: 0, wins: 0, losses: 0, streak: 0, pending: day, lastPlayed: null, lastResult: null };
  assert.equal(attemptFor({ stats }, day, true).state, 'half');
  assert.equal(attemptFor({ stats }, day, false).state, 'played');
  assert.equal(attemptFor({ stats: { ...stats, pending: null } }, day, true).state, 'free');
  assert.equal(attemptFor({ stats: { ...stats, pending: null, lastPlayed: day, lastResult: 'won' } }, day, true).state, 'won');
});

console.log(`medias: ${passed} pruebas bien.`);
