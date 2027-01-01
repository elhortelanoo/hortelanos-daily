#!/usr/bin/env node
/**
 * Tests de runner/rival-variant.js (variante del rival: equipo de CINTIA, compañero de STEVEN) y
 * de su paso por el historial: esquema (`rival` en el día y el pendiente), fusión, importación,
 * y el registrador conectado a daily.js, en los cuatro dailies, con memoria simulada. La
 * comprobación con partidas reales está en docs/PLAN-HISTORIAL.md (sección 13).
 * Run: node scripts/test-rival-variant.mjs
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => { store.clear(); },
};
const quiet = console.warn;

const R = await import('../runner/rival-variant.js');
const { RIVAL_VARIANTS_BY_ROM } = await import('../runner/legacy/rival-variants.js');
const { teamReaderFor } = await import('../runner/history-team.js');
const H = await import('../runner/history.js');
const daily = await import('../runner/daily.js');
const { createHistoryRecorder } = await import('../runner/history-recorder.js');
const { loadHistory, configureHistory } = await import('../runner/history-store.js');
const PT = await import('../runner/progress-transfer.js');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  store.clear();
  console.warn = () => {};
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL ${name}`);
    console.error(err);
  } finally {
    console.warn = quiet;
  }
}

const gamesDir = new URL('../games/', import.meta.url);
const manifests = readdirSync(gamesDir, { withFileTypes: true }).filter((d) => d.name !== 'mundodecampeones')
  .filter((d) => d.isDirectory())
  .map((d) => JSON.parse(readFileSync(new URL(`${d.name}/game.manifest.json`, gamesDir), 'utf8')))
  .map((m) => (m.protocolId === 'dailymax-conf-v1+status-v1'
    ? { ...m, contentVersion: '0.1.3', archive: { format: 'steven-expansion-v1', symbols: 'archive/symbols.json' } }
    : m));
const ROM_OF = {
  dailyred: '73ab3291d55e52bd5e55ae07d1dfcc921b530969a6ed375355ca3e63053e07ba',
  dailygold: '1b9ae55a8ce15982beb009ff384601a8c69d1bf62cd218b8799e57b445a60543',
  dailysteven: 'e17e37919fbd9b613b49e024ab4cac2aa62ac44ab2b6ca8bf3473c447d939ab5',
  dailycintia: '131961127d0a9963d831b9dd1fd6eb26056fecd7365548d2d8798d1a9799b929',
};
const CINTIA = ROM_OF.dailycintia;
const STEVEN = ROM_OF.dailysteven;
const PARTY = 0x0203257c;

// Equipos tal como se leyeron de la RAM en partidas reales (13/12/2026).
const REAL = {
  dp: [442, 407, 423, 448, 350, 445],
  pt: [442, 407, 448, 468, 350, 445],
  new: [442, 474, 471, 468, 448, 445],
  ev: [442, 1069, 1070, 468, 445, 1071], // variante reservada, leída de la RAM en una partida real
  aura: [[227, 346, 376], [257, 277, 373]],
  blasco: [[227, 376, 306], [334, 282, 356]], // OPPONENT_A: STEVEN; OPPONENT_B: BLASCO
};

// --- struct Pokemon con cifrado y suma de control reales
const ORDERS = [
  'GAEM', 'GAME', 'GEAM', 'GEMA', 'GMAE', 'GMEA', 'AGEM', 'AGME', 'AEGM', 'AEMG', 'AMGE', 'AMEG',
  'EGAM', 'EGMA', 'EAGM', 'EAMG', 'EMGA', 'EMAG', 'MGAE', 'MGEA', 'MAGE', 'MAEG', 'MEGA', 'MEAG',
];
function encodeMon(species, personality, otId = 0x89ABCDEF) {
  const plain = { G: new Uint8Array(12), A: new Uint8Array(12), E: new Uint8Array(12), M: new Uint8Array(12) };
  new DataView(plain.G.buffer).setUint16(0, species, true);
  const b = new Uint8Array(100);
  const v = new DataView(b.buffer);
  v.setUint32(0, personality, true);
  v.setUint32(4, otId, true);
  const secure = new Uint8Array(48);
  [...ORDERS[personality % 24]].forEach((letter, i) => secure.set(plain[letter], i * 12));
  const sv = new DataView(secure.buffer);
  let sum = 0;
  for (let i = 0; i < 48; i += 2) sum = (sum + sv.getUint16(i, true)) & 0xffff;
  v.setUint16(28, sum, true);
  const key = (personality ^ otId) >>> 0;
  for (let i = 0; i < 48; i += 4) v.setUint32(32 + i, (sv.getUint32(i, true) ^ key) >>> 0, true);
  return b;
}
function partyOf(species) {
  const bytes = new Uint8Array(600);
  species.forEach((s, i) => bytes.set(encodeMon(s, (0x1000 + i * 7919 + s) >>> 0), i * 100));
  return bytes;
}
/** gParties: [jugador, OPPONENT_A, PARTNER, OPPONENT_B]. */
function memoryWith({ a = [], b = [] } = {}) {
  const all = new Uint8Array(2400);
  all.set(partyOf(a), 600);
  all.set(partyOf(b), 1800);
  return { read(addr, len) {
    if (addr >= PARTY && addr + len <= PARTY + all.length) return all.subarray(addr - PARTY, addr - PARTY + len);
    throw new Error(`fuera de la memoria simulada: ${addr.toString(16)}`);
  } };
}
const syms = (rom) => ({ gPlayerParty: PARTY, romSha256: rom });

// --- identificación
await test('cada equipo real de CINTIA da su variante, incluida la reservada `ev`', () => {
  const layout = R.rivalLayout('steven-archive', syms(CINTIA));
  for (const id of ['dp', 'pt', 'new', 'ev']) {
    assert.deepEqual(R.readRivalFromMemory(memoryWith({ a: REAL[id] }), layout), { v: id }, id);
  }
});

await test('`ev` solo con el equipo entero: ni subconjuntos, ni una especie suelta, ni mezclas con otro equipo, ni sin ROM de Cintia', () => {
  const layout = R.rivalLayout('steven-archive', syms(CINTIA));
  const ev = REAL.ev;
  const read = (a, b) => R.readRivalFromMemory(memoryWith({ a, b }), layout);
  // Togekiss y Garchomp también están en los equipos normales; Spiritomb en los tres.
  assert.equal(read([442, 468, 445]), null, 'Spiritomb + Togekiss + Garchomp no bastan');
  assert.equal(read(ev.slice(0, 5)), null, 'a falta de una especie');
  assert.equal(read(ev, [442]), null, 'con una especie de más (en el otro hueco)');
  assert.deepEqual(read(ev.slice(0, 3), ev.slice(3)), { v: 'ev' }, 'repartido entre los dos huecos se junta: es el equipo entero');
  assert.equal(read(REAL.dp, ev.slice(1, 3)), null, 'equipo normal + formas del reservado');
  const steven = R.rivalLayout('steven-archive', syms(STEVEN));
  assert.equal(R.readRivalFromMemory(memoryWith({ a: ev }), steven), null, 'la ROM de Steven no conoce `ev`');
  // Ningún equipo normal es igual al reservado
  const keys = RIVAL_VARIANTS_BY_ROM[CINTIA].map((v) => [...v.species].sort((x, y) => x - y).join());
  assert.equal(new Set(keys).size, keys.length);
});

await test('el compañero real de STEVEN, con los equipos en OPPONENT_A y OPPONENT_B o juntos', () => {
  const layout = R.rivalLayout('steven-archive', syms(STEVEN));
  for (const id of ['aura', 'blasco']) {
    const [steven, partner] = REAL[id];
    assert.deepEqual(R.readRivalFromMemory(memoryWith({ a: steven, b: partner }), layout), { v: id }, `${id} separados`);
    assert.deepEqual(R.readRivalFromMemory(memoryWith({ a: [...partner, ...steven] }), layout), { v: id }, `${id} juntos`);
  }
});

await test('se identifica por el equipo entero, nunca por una especie', () => {
  const { variants } = R.rivalLayout('steven-archive', syms(CINTIA));
  assert.equal(R.matchVariant([468], variants), null, 'solo Togekiss');
  assert.equal(R.matchVariant([474], variants), null, 'solo Porygon-Z');
  assert.equal(R.matchVariant(REAL.new.slice(0, 5), variants), null, 'faltan Pokémon');
  assert.equal(R.matchVariant([...REAL.new, 468], variants), null, 'sobra uno');
  assert.equal(R.matchVariant([...REAL.new].reverse(), variants), 'new', 'el orden da igual');
  assert.equal(R.matchVariant(REAL.pt.map((s) => (s === 468 ? 474 : s)), variants), null, 'una especie cambiada');
  assert.equal(R.matchVariant([], variants), null);
});

await test('un Pokémon con la suma de control rota hace que no haya variante (no se adivina)', () => {
  const layout = R.rivalLayout('steven-archive', syms(CINTIA));
  const mem = memoryWith({ a: REAL.dp });
  mem.read(PARTY + 600 + 2 * 100, 100)[40] ^= 0xff;
  assert.equal(R.readRivalFromMemory(mem, layout), null);
});

await test('sin equipos rivales en la RAM o con lectura imposible: null, sin excepción', () => {
  const layout = R.rivalLayout('steven-archive', syms(CINTIA));
  assert.equal(R.readRivalFromMemory(memoryWith(), layout), null);
  assert.equal(R.readRivalFromMemory({ read() { throw new Error('x'); } }, layout), null);
  assert.equal(R.readRivalFromMemory(memoryWith({ a: REAL.dp }), null), null);
});

await test('Red, Gold, ROM desconocida o sin símbolos: sin variantes', () => {
  for (const m of manifests) {
    const layout = R.rivalLayout(teamReaderFor(m), syms(ROM_OF[m.id]));
    if (m.id === 'dailycintia' || m.id === 'dailysteven') {
      assert.deepEqual(layout.parties, [PARTY + 600, PARTY + 1800], m.id);
    } else {
      assert.equal(layout, null, m.id);
    }
  }
  assert.equal(R.rivalLayout('steven-archive', syms('0'.repeat(64))), null, 'ROM desconocida');
  assert.equal(R.rivalLayout('steven-archive', null), null);
  assert.equal(R.rivalLayout('gen3-party', syms(CINTIA)), null, 'otra familia');
  assert.equal(R.rivalLayout(null, syms(CINTIA)), null);
});

await test('un pack nuevo puede declarar sus variantes en symbols.json; las mal formadas se ignoran', () => {
  const own = { ...syms('1'.repeat(64)), rivalVariants: [{ id: 'x1', species: [1, 2, 3] }, { id: 'x2', species: [4, 5] }] };
  const layout = R.rivalLayout('steven-archive', own);
  assert.deepEqual(R.readRivalFromMemory(memoryWith({ a: [3, 1, 2] }), layout), { v: 'x1' });
  assert.equal(R.rivalLayout('steven-archive', { ...own, rivalVariants: [{ id: 'Mal Id', species: [1] }] }), null);
  assert.equal(R.rivalLayout('steven-archive', { ...own, rivalVariants: [{ id: 'x', species: [] }] }), null);
  assert.equal(R.variantInfo(CINTIA, 'new').stamp.species, 474, 'sello de la fase B');
  assert.deepEqual(R.variantInfo(STEVEN, 'blasco').stamp.trainers, ['steven', 'blasco']);
  assert.equal(R.variantInfo(CINTIA, 'aura'), null);
});

await test('variantes de un pack: ids repetidos, una sola especie o equipos iguales se ignoran', () => {
  const base = syms('2'.repeat(64));
  const bad = [
    [{ id: 'a', species: [1, 2] }, { id: 'a', species: [3, 4] }],
    [{ id: 'a', species: [1] }],
    [{ id: 'a', species: [1, 2] }, { id: 'b', species: [2, 1] }],
  ];
  for (const rivalVariants of bad) assert.equal(R.rivalLayout('steven-archive', { ...base, rivalVariants }), null, JSON.stringify(rivalVariants));
});

await test('las tablas por ROM: ids válidos y equipos distintos entre sí', () => {
  for (const [rom, list] of Object.entries(RIVAL_VARIANTS_BY_ROM)) {
    assert.match(rom, /^[a-f0-9]{64}$/);
    const keys = list.map((v) => [...v.species].sort((x, y) => x - y).join());
    assert.equal(new Set(keys).size, list.length, 'dos variantes con el mismo equipo');
    assert.equal(new Set(list.map((v) => v.id)).size, list.length);
    for (const v of list) assert.ok(R.isVariantId(v.id), v.id);
  }
});

// --- esquema e historial
const WON = { result: 'won', end: 'battle', at: 5, content: '0.1.3', rom: null, team: null, teamSource: null };

await test('esquema: `rival` opcional en el día y en el pendiente; lo inválido se descarta', () => {
  assert.deepEqual(H.normalizeDay({ ...WON, rival: { v: 'pt' } }).rival, { v: 'pt' });
  assert.deepEqual(H.normalizeDay({ ...WON, result: 'lost', rival: { v: 'aura' } }).rival, { v: 'aura' }, 'también en derrotas');
  for (const bad of [{ v: 'Gastrodon' }, { v: '' }, { v: 3 }, 'pt', { v: 'x'.repeat(30) }, { v: '<b>' }]) {
    assert.equal('rival' in H.normalizeDay({ ...WON, rival: bad }), false, JSON.stringify(bad));
  }
  assert.deepEqual(H.normalizePending({ date: '2026-12-01', at: 1, rival: { v: 'new' } }).rival, { v: 'new' });
  assert.equal('rival' in H.normalizePending({ date: '2026-12-01', at: 1 }), false);
});

await test('esquema: un historial v2 sin rival (lo ya guardado, lo migrado, lo importado) sigue igual', () => {
  const raw = { v: 2, game: 'dailycintia', days: { '2026-12-01': WON }, pending: { date: '2026-12-02', at: 9 } };
  const h = H.normalizeHistory(raw, 'dailycintia');
  assert.equal('rival' in h.days['2026-12-01'], false);
  assert.equal('rival' in h.pending, false);
  assert.deepEqual(H.normalizeHistory(JSON.parse(JSON.stringify(h)), 'dailycintia'), h);
  const v1 = H.normalizeHistory({ v: 1, game: 'dailycintia', days: { '2026-12-01': { result: 'won', at: '2026-12-01T10:00:00Z' } } }, 'dailycintia');
  assert.equal('rival' in v1.days['2026-12-01'], false);
});

await test('completeRival: completa el pendiente o el día, nunca sustituye', () => {
  let h = H.setPending(H.emptyHistory('g'), '2026-12-02', { at: 1 }).history;
  h = H.completeRival(h, '2026-12-02', { v: 'dp' }).history;
  assert.deepEqual(h.pending.rival, { v: 'dp' });
  assert.equal(H.completeRival(h, '2026-12-02', { v: 'pt' }).changed, false, 'no sustituye el del pendiente');
  h = H.recordDay(h, '2026-12-02', { result: 'won', end: 'battle', at: 3 }).history;
  assert.deepEqual(h.days['2026-12-02'].rival, { v: 'dp' }, 'el día lo toma del pendiente');
  assert.equal(H.completeRival(h, '2026-12-02', { v: 'pt' }).changed, false, 'no sustituye el del día');
  let d = H.addDay(H.emptyHistory('g'), '2026-12-03', WON).history;
  d = H.completeRival(d, '2026-12-03', { v: 'new' }).history;
  assert.deepEqual(d.days['2026-12-03'].rival, { v: 'new' }, 'respaldo: día sin rival');
  assert.equal(H.completeRival(d, '2026-12-09', { v: 'new' }).changed, false, 'día inexistente');
  assert.equal(H.completeRival(d, '2026-12-03', { v: 'MAL' }).changed, false);
});

await test('fusión: la variante solo viene del mismo combate', () => {
  const day = (extra) => H.addDay(H.emptyHistory('g'), '2026-12-01', { ...WON, ...extra }).history;
  assert.deepEqual(H.mergeHistory(day({}), day({ rival: { v: 'pt' } })).days['2026-12-01'].rival, { v: 'pt' }, 'misma hora y resultado');
  assert.deepEqual(H.mergeHistory(day({ rival: { v: 'pt' } }), day({})).days['2026-12-01'].rival, { v: 'pt' });
  assert.equal('rival' in H.mergeHistory(day({}), day({ at: 9, rival: { v: 'pt' } })).days['2026-12-01'], false, 'otro intento');
  assert.equal('rival' in H.mergeHistory(day({}), day({ result: 'lost', rival: { v: 'pt' } })).days['2026-12-01'], false, 'otro resultado');
  assert.deepEqual(H.mergeHistory(day({ rival: { v: 'dp' } }), day({ rival: { v: 'pt' } })).days['2026-12-01'].rival, { v: 'dp' }, 'gana el suyo');
});

await test('la variante apunta la ROM de la que se leyó si el día o el pendiente no la sabían', () => {
  let h = H.setPending(H.emptyHistory('g'), '2026-12-02', { at: 1 }).history;
  h = H.completeRival(h, '2026-12-02', { v: 'dp' }, CINTIA).history;
  assert.equal(h.pending.rom, CINTIA);
  h = H.recordDay(h, '2026-12-02', { result: 'won', end: 'battle', at: 3 }).history;
  assert.equal(h.days['2026-12-02'].rom, CINTIA);
  let d = H.addDay(H.emptyHistory('g'), '2026-12-03', { ...WON, rom: STEVEN }).history;
  d = H.completeRival(d, '2026-12-03', { v: 'new' }, CINTIA).history;
  assert.equal(d.days['2026-12-03'].rom, STEVEN, 'no cambia una ROM ya guardada');
});

await test('fusión de pendientes de la misma fecha (disco y localStorage): no se pierde la variante', () => {
  const p = (extra) => ({ ...H.setPending(H.emptyHistory('g'), '2026-12-05', { at: 1 }).history, pending: { date: '2026-12-05', at: 1, content: null, rom: null, team: null, teamSource: null, ...extra } });
  assert.deepEqual(H.mergeHistory(p({}), p({ rival: { v: 'pt' } }), { pending: 'newest' }).pending.rival, { v: 'pt' });
  assert.deepEqual(H.mergeHistory(p({ rival: { v: 'pt' } }), p({}), { pending: 'newest' }).pending.rival, { v: 'pt' });
});

await test('importar: un combate a medias que pasa a abandono conserva su variante', async () => {
  const day = (await import('../runner/history.js')).normalizeHistory({
    v: 2, game: 'dailycintia', days: {}, pending: { date: '2026-12-01', at: 5, rival: { v: 'dp' } },
  }, 'dailycintia');
  assert.deepEqual(day.pending.rival, { v: 'dp' });
  const src = readFileSync(new URL('../runner/progress-transfer.js', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('function abandonedDay'), src.indexOf('function withDay'));
  assert.match(fn, /rival: pending\.rival/, 'abandonedDay pasa la variante');
});

// --- registrador conectado a daily.js
const DATE = '2026-12-12';
for (const manifest of manifests) {
  const game = manifest.id;
  const hasVariants = game === 'dailycintia' || game === 'dailysteven';
  const variantMem = game === 'dailysteven' ? memoryWith({ a: REAL.blasco[0], b: REAL.blasco[1] }) : memoryWith({ a: REAL.pt });
  const expected = game === 'dailysteven' ? 'blasco' : 'pt';

  async function boot({ memories, snapshotMemory = null, finalTimeoutMs } = {}) {
    const env = { emulator: {}, snapshots: 0 };
    const queue = [...memories];
    const recorder = createHistoryRecorder({
      manifest,
      getEmulator: () => { if (env.throwOnEmulator) throw new Error('getEmulator roto'); return env.emulator; },
      seedFor: (date) => daily.dailySeed(date),
      loadSymbols: async () => syms(ROM_OF[game]),
      retries: 2,
      retryMs: 1,
      readTeam: async () => null,
      snapshotMemory: snapshotMemory ?? (async () => {
        env.snapshots += 1;
        if (env.onSnapshot) env.onSnapshot();
        return queue.length > 1 ? queue.shift() : queue[0];
      }),
      ...(finalTimeoutMs ? { finalTimeoutMs } : {}),
    });
    daily.configureDaily({ statsKey: manifest.client.statsKey, seedPrefix: manifest.client.seedPrefix, onBattleStarted: recorder.onBattleStarted, onRecorded: recorder.onRecorded });
    const loaded = daily.loadStats();
    await recorder.ready(loaded);
    return { recorder, env, stats: daily.settleAbandonedGame(loaded) };
  }

  await test(`[${game}] al empezar el combate: ${hasVariants ? 'la variante va al pendiente y luego al día' : 'sin variante'}`, async () => {
    // El equipo rival llega un poco después del aviso: el primer intento lo ve vacío.
    const { recorder, stats } = await boot({ memories: [memoryWith(), variantMem] });
    daily.markBattleStarted(stats, DATE);
    await recorder.idle();
    assert.deepEqual(loadHistory().pending?.rival ?? null, hasVariants ? { v: expected } : null);
    daily.recordResult(stats, DATE, false);
    await recorder.idle();
    assert.deepEqual(loadHistory().days[DATE].rival ?? null, hasVariants ? { v: expected } : null);
  });

  await test(`[${game}] respaldo al final: si al empezar no se pudo, se lee al registrar`, async () => {
    const { recorder, stats, env } = await boot({ memories: [memoryWith(), memoryWith(), memoryWith(), variantMem] });
    daily.markBattleStarted(stats, DATE);
    await recorder.idle();
    assert.equal(loadHistory().pending?.rival ?? null, null);
    // Derrota en combate: queda la lectura del rival y la del resumen del combate.
    daily.recordResult(stats, DATE, false);
    await recorder.idle();
    assert.deepEqual(loadHistory().days[DATE].rival ?? null, hasVariants ? { v: expected } : null);
    if (!hasVariants) assert.equal(env.snapshots, 1, 'Red y Gold solo leen el resumen del combate');
  });

  if (!hasVariants) continue;

  if (game === 'dailycintia') {
    await test('[dailycintia] la variante reservada se guarda igual que las demás: al empezar, y el día ganado la conserva', async () => {
      const { recorder, stats } = await boot({ memories: [memoryWith(), memoryWith({ a: REAL.ev })] });
      daily.markBattleStarted(stats, DATE);
      await recorder.idle();
      assert.deepEqual(loadHistory().pending?.rival, { v: 'ev' });
      daily.recordResult(stats, DATE, true);
      await recorder.idle();
      const saved = loadHistory().days[DATE];
      assert.equal(saved.result, 'won');
      assert.deepEqual(saved.rival, { v: 'ev' });
      assert.equal(saved.rom, ROM_OF.dailycintia, 'con la ROM, para poder entender el id');
    });
  }

  await test(`[${game}] abandono (se cierra al volver a abrir): sin lectura de respaldo`, async () => {
    const { recorder, stats, env } = await boot({ memories: [memoryWith()] });
    daily.markBattleStarted(stats, DATE);
    await recorder.idle();
    const before = env.snapshots;
    daily.recordResult(stats, DATE, false, 'abandoned');
    await recorder.idle();
    assert.equal(env.snapshots, before);
    assert.equal('rival' in loadHistory().days[DATE], false);
  });

  await test(`[${game}] si la fecha ya tiene un día (importado de otro PC), no se le pega la variante de aquí`, async () => {
    const { recorder, stats } = await boot({ memories: [variantMem] });
    // Día ya en el historial (otro intento), pero las stats de este PC no lo conocen.
    const key = H.historyKeyFor(manifest);
    const h = H.addDay(H.emptyHistory(game), DATE, { ...WON, at: 1, content: '0.1.2' }).history;
    localStorage.setItem(key, JSON.stringify(h));
    daily.markBattleStarted(stats, DATE);
    await recorder.idle();
    daily.recordResult(stats, DATE, true);
    await recorder.idle();
    assert.equal('rival' in loadHistory().days[DATE], false);
  });

  await test(`[${game}] si el emulador cambia mientras se lee, no se guarda (sería otra partida)`, async () => {
    const { recorder, stats, env } = await boot({ memories: [variantMem] });
    env.onSnapshot = () => { env.emulator = { otra: true }; };
    daily.markBattleStarted(stats, DATE);
    await recorder.idle();
    env.onSnapshot = null;
    assert.equal(loadHistory().pending?.rival ?? null, null);
  });

  await test(`[${game}] save state colgado: idle() termina y la victoria se guarda igual`, async () => {
    const { recorder, stats } = await boot({ snapshotMemory: () => new Promise(() => {}), finalTimeoutMs: 20, memories: [] });
    daily.markBattleStarted(stats, DATE);
    daily.recordResult(stats, DATE, true);
    const done = await Promise.race([recorder.idle().then(() => true), new Promise((r) => setTimeout(() => r(false), 2000))]);
    assert.equal(done, true);
    assert.equal(loadHistory().days[DATE].result, 'won');
    assert.equal(daily.loadStats().wins, 1, 'las stats no se tocan');
  });

  await test(`[${game}] un error inesperado no deja un rechazo sin capturar`, async () => {
    // El primer intento no ve el equipo y el siguiente falla fuera de los try internos.
    const { recorder, stats, env } = await boot({ memories: [memoryWith()] });
    let unhandled = 0;
    const onUnhandled = () => { unhandled += 1; };
    process.on('unhandledRejection', onUnhandled);
    try {
      env.onSnapshot = () => { env.throwOnEmulator = true; };
      daily.markBattleStarted(stats, DATE);
      await new Promise((r) => setTimeout(r, 30));
      await recorder.idle();
    } finally {
      process.off('unhandledRejection', onUnhandled);
      env.throwOnEmulator = false;
    }
    assert.equal(unhandled, 0);
  });
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
