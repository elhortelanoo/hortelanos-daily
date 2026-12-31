#!/usr/bin/env node
/**
 * Unit tests for runner/history-recorder.js conectado a runner/daily.js:
 * flujos completos (combate, salir a medias, abandono y reinicio, migración)
 * en los cuatro dailies, con emulador y lector simulados.
 * Run: node scripts/test-history-recorder.mjs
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

const daily = await import('../runner/daily.js');
const { createHistoryRecorder } = await import('../runner/history-recorder.js');
const { loadHistory, flushHistory } = await import('../runner/history-store.js');
const { historyKeyFor } = await import('../runner/history.js');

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
const repoManifests = readdirSync(gamesDir, { withFileTypes: true }).filter((d) => d.name !== 'mundodecampeones')
  .filter((d) => d.isDirectory())
  .map((d) => JSON.parse(readFileSync(new URL(`${d.name}/game.manifest.json`, gamesDir), 'utf8')));
// Steven y Cintia con su pack publicado (formato de archivo declarado), como los instalados.
const manifests = repoManifests.map((m) => (m.protocolId === 'dailymax-conf-v1+status-v1'
  ? { ...m, contentVersion: '0.1.3', archive: { format: 'steven-expansion-v1', symbols: 'archive/symbols.json' } }
  : m));

// Esquema v2: solo ids.
const TEAM = [1, 2, 3, 4, 5, 6].map((id, i) => ({
  id, level: 100, item: false, moves: [10 + i],
  personality: 1000 + i, otId: 0xFFFFFFFF, shiny: false,
}));
const DATE = '2026-12-12';
const ROM = 'c0ffee'.padEnd(64, '0'); // SHA-256 que da archive/symbols.json

function memoryMirror(initial = null) {
  let disk = initial ? structuredClone(initial) : null;
  return {
    mirror: { load: async () => (disk ? structuredClone(disk) : null), save: async (h) => { disk = structuredClone(h); } },
    get disk() { return disk; },
  };
}

// Montaje igual que boot() en runner/app.js, con piezas simuladas.
function setup(manifest, { readResults = [TEAM], emulator = {}, diskMirror = null, onTeamSaved = null } = {}) {
  const reads = [];
  const env = { emulator };
  const recorder = createHistoryRecorder({
    manifest,
    getEmulator: () => env.emulator,
    seedFor: (date) => daily.dailySeed(date),
    loadSymbols: async () => ({ fake: true, romSha256: ROM }),
    diskMirror,
    retries: 3,
    retryMs: 1,
    onTeamSaved,
    readTeam: async (emu, opts) => {
      reads.push(opts);
      const next = readResults.length > 1 ? readResults.shift() : readResults[0];
      if (next instanceof Error) throw next;
      return next;
    },
  });
  daily.configureDaily({
    statsKey: manifest.client.statsKey,
    seedPrefix: manifest.client.seedPrefix,
    onBattleStarted: recorder.onBattleStarted,
    onRecorded: recorder.onRecorded,
  });
  return { recorder, reads, env };
}

async function boot(manifest, opts) {
  const ctx = setup(manifest, opts);
  const loaded = daily.loadStats();
  await ctx.recorder.ready(loaded);
  ctx.stats = daily.settleAbandonedGame(loaded);
  return ctx;
}

for (const manifest of manifests) {
  const game = manifest.id;

  await test(`[${game}] equipo que llega tarde: avisa al guardarlo (para repintar el botón de la tarjeta)`, async () => {
    const saved = [];
    // Al empezar no se puede leer (4 intentos nulos); en el respaldo, tras el resultado, sí.
    const { recorder, stats } = await boot(manifest, { readResults: [null, null, null, null, TEAM], onTeamSaved: (e) => saved.push(e.date) });
    daily.markBattleStarted(stats, DATE);
    await recorder.idle();
    assert.deepEqual(saved, [], 'sin equipo todavía');
    daily.recordResult(stats, DATE, true);
    assert.equal(loadHistory().days[DATE].team, null, 'la victoria se registra antes que el equipo');
    await recorder.idle();
    assert.ok(loadHistory().days[DATE].team, 'el equipo llega después');
    assert.deepEqual(saved, [DATE], 'y se avisa una vez');
  });

  await test(`[${game}] combate normal: equipo al empezar, día con resultado y equipo`, async () => {
    const { recorder, stats, reads } = await boot(manifest);
    daily.markBattleStarted(stats, DATE);
    assert.equal(loadHistory().pending.date, DATE);
    await recorder.idle();
    assert.deepEqual(loadHistory().pending.team, TEAM);
    daily.recordResult(stats, DATE, true);
    const day = loadHistory().days[DATE];
    assert.equal(day.result, 'won');
    assert.equal(day.end, 'battle');
    assert.equal(day.content, manifest.contentVersion);
    assert.deepEqual(day.team, TEAM);
    assert.equal(day.teamSource, 'rom');
    assert.equal(day.rom, ROM); // la ROM de la que se leyó el equipo
    // «DÍA N» y racha de la tarjeta, guardados en el día de la victoria.
    assert.equal(day.dayNumber, stats.wins + stats.losses);
    assert.equal(day.streak, stats.dayStreak);
    assert.ok(day.dayNumber >= 1 && day.streak >= 1);
    assert.equal(loadHistory().pending, null);
    assert.equal(reads.length, 1);
    assert.equal(reads[0].seed, daily.dailySeed(DATE));
    assert.equal(store.has(historyKeyFor(manifest)), true);
  });

  await test(`[${game}] ticks repetidos de watchGame: una lectura y un día`, async () => {
    const { recorder, stats, reads } = await boot(manifest);
    for (let i = 0; i < 5; i++) daily.markBattleStarted(stats, DATE);
    await recorder.idle();
    for (let i = 0; i < 5; i++) daily.recordResult(stats, DATE, i === 0);
    assert.equal(reads.length, 1);
    assert.equal(loadHistory().days[DATE].result, 'won');
    assert.equal(stats.wins, 1);
  });

  await test(`[${game}] equipo aún no generado: reintenta hasta leerlo`, async () => {
    const { recorder, stats, reads } = await boot(manifest, { readResults: [null, null, TEAM] });
    daily.markBattleStarted(stats, DATE);
    await recorder.idle();
    assert.equal(reads.length, 3);
    assert.deepEqual(loadHistory().pending.team, TEAM);
  });

  await test(`[${game}] lectura al empezar falla: el respaldo al final completa el día`, async () => {
    const { recorder, stats, reads } = await boot(manifest, { readResults: [new Error('x'), null, null, null, TEAM] });
    daily.markBattleStarted(stats, DATE);
    await recorder.idle();
    assert.equal(loadHistory().pending.team, null);
    daily.recordResult(stats, DATE, false);
    await recorder.idle();
    assert.deepEqual(loadHistory().days[DATE].team, TEAM);
    assert.equal(reads.length, 5);
  });

  await test(`[${game}] salir sin resultado: derrota «left» con el equipo de inicio`, async () => {
    const { recorder, stats } = await boot(manifest);
    daily.markBattleStarted(stats, DATE);
    await recorder.idle();
    daily.recordResult(stats, DATE, false, 'left');
    const day = loadHistory().days[DATE];
    assert.equal(day.result, 'lost');
    assert.equal(day.end, 'left');
    assert.deepEqual(day.team, TEAM);
  });

  await test(`[${game}] partida abandonada: tras reiniciar, derrota «abandoned» con equipo y sin leer`, async () => {
    const bag = memoryMirror();
    const first = await boot(manifest, { diskMirror: bag.mirror });
    daily.markBattleStarted(first.stats, DATE);
    await first.recorder.idle();
    await flushHistory();
    // Se cierra el launcher a media partida; al volver no hay emulador.
    const second = await boot(manifest, { diskMirror: bag.mirror, emulator: null });
    const day = loadHistory().days[DATE];
    assert.equal(day.end, 'abandoned');
    assert.equal(day.result, 'lost');
    assert.deepEqual(day.team, TEAM);
    assert.equal(second.reads.length, 0);
    assert.equal(second.stats.losses, 1);
    assert.equal(second.stats.pending, null);
  });

  await test(`[${game}] primera vez con stats previos: migra el último día y no lo pisa`, async () => {
    store.set(manifest.client.statsKey, JSON.stringify({
      wins: 20, losses: 5, winStreak: 2, dayStreak: 3, lastPlayed: '2026-12-10', lastResult: 'won', pending: '2026-12-11',
    }));
    await boot(manifest);
    const h = loadHistory();
    assert.deepEqual(Object.keys(h.days), ['2026-12-10', '2026-12-11']);
    assert.equal(h.days['2026-12-10'].end, 'migrated');
    assert.equal(h.days['2026-12-10'].content, null);
    assert.equal(h.days['2026-12-11'].end, 'abandoned');
    assert.equal(h.days['2026-12-11'].team, null);
  });

  await test(`[${game}] partidas de práctica no llegan al historial`, async () => {
    // watchGame sale antes en práctica: nunca llama a markBattleStarted ni a recordResult.
    await boot(manifest);
    assert.deepEqual(loadHistory().days, {});
    assert.equal(loadHistory().pending, null);
  });
}

// Recorder con un lector que devuelve el equipo que «tiene» cada emulador simulado.
function setupByEmulator(manifest, env, { onRead = null, clock = null } = {}) {
  const recorder = createHistoryRecorder({
    manifest,
    getEmulator: () => env.emulator,
    seedFor: (date) => daily.dailySeed(date),
    loadSymbols: async () => ({ fake: true, romSha256: ROM }),
    retries: 3,
    retryMs: 5,
    ...(clock ? { now: clock } : {}),
    readTeam: async (emu) => {
      if (onRead) await onRead(emu);
      return emu?.team ?? null;
    },
  });
  daily.configureDaily({
    statsKey: manifest.client.statsKey,
    seedPrefix: manifest.client.seedPrefix,
    onBattleStarted: recorder.onBattleStarted,
    onRecorded: recorder.onRecorded,
  });
  return recorder;
}
const PRACTICE = TEAM.map((m) => ({ ...m, id: m.id + 200, name: `P${m.name}` }));

for (const manifest of manifests) {
  const game = manifest.id;

  await test(`[${game}] respaldo: si la partida cambia entre reintentos (práctica del archivo), no guarda ese equipo`, async () => {
    const env = { emulator: { team: null } }; // daily: equipo ilegible
    const recorder = setupByEmulator(manifest, env);
    const stats = daily.loadStats();
    await recorder.ready(stats);
    daily.markBattleStarted(stats, DATE);
    await recorder.idle();
    daily.recordResult(stats, DATE, true); // empieza el respaldo, reintentando
    env.emulator = { team: PRACTICE };     // se cerró el daily y se abrió una práctica
    await recorder.idle();
    assert.equal(loadHistory().days[DATE].team, null);
  });

  await test(`[${game}] respaldo: si la partida cambia mientras se lee, no guarda lo leído`, async () => {
    const env = { emulator: null };
    const daily1 = { team: TEAM };
    let swap = false;
    const recorder = setupByEmulator(manifest, env, {
      onRead: async () => { if (swap) env.emulator = { team: PRACTICE }; },
    });
    const stats = daily.loadStats();
    await recorder.ready(stats);
    env.emulator = daily1;
    swap = true;
    daily.markBattleStarted(stats, DATE);
    await recorder.idle();
    assert.equal(loadHistory().pending.team, null);
  });

  await test(`[${game}] el día guarda la hora de empezar el combate, no la del resultado`, async () => {
    const env = { emulator: { team: TEAM } };
    let clock = 1_000;
    const recorder = setupByEmulator(manifest, env, { clock: () => clock });
    const stats = daily.loadStats();
    await recorder.ready(stats);
    daily.markBattleStarted(stats, DATE);
    await recorder.idle();
    clock = 2_400_000; // 40 minutos después
    daily.recordResult(stats, DATE, false);
    assert.equal(loadHistory().days[DATE].at, 1_000);
  });
}

await test('pack sin formato de archivo (Steven/Cintia del repo): día sin equipo y sin lecturas', async () => {
  // El repo de esta rama ya trae el pack de Steven; se simula el marcador sin `archive`.
  const { archive, ...manifest } = repoManifests.find((m) => m.id === 'dailysteven');
  const { recorder, stats, reads } = await boot(manifest);
  daily.markBattleStarted(stats, DATE);
  await recorder.idle();
  daily.recordResult(stats, DATE, true);
  assert.equal(reads.length, 0);
  assert.equal(loadHistory().days[DATE].team, null);
});

await test('sin emulador al empezar (se cerró enseguida): no lee y el día queda sin equipo', async () => {
  const manifest = manifests[0];
  const { recorder, stats, reads, env } = await boot(manifest);
  env.emulator = null;
  daily.markBattleStarted(stats, DATE);
  await recorder.idle();
  daily.recordResult(stats, DATE, true);
  assert.equal(reads.length, 0);
  assert.equal(loadHistory().days[DATE].team, null);
});

await test('historial bloqueado (versión más nueva): stats siguen guardándose', async () => {
  const manifest = manifests[0];
  store.set(historyKeyFor(manifest), JSON.stringify({ v: 99, game: manifest.id, days: {} }));
  const { stats } = await boot(manifest);
  daily.markBattleStarted(stats, DATE);
  daily.recordResult(stats, DATE, true);
  assert.equal(daily.loadStats().wins, 1);
  assert.equal(JSON.parse(store.get(historyKeyFor(manifest))).v, 99);
});

await test('los cuatro juegos guardan en claves distintas', async () => {
  for (const manifest of manifests) {
    const { recorder, stats } = await boot(manifest);
    daily.markBattleStarted(stats, DATE);
    await recorder.idle();
    daily.recordResult(stats, DATE, manifest.id === 'dailygold');
  }
  for (const manifest of manifests) {
    const saved = JSON.parse(store.get(historyKeyFor(manifest)));
    assert.equal(saved.game, manifest.id);
    assert.equal(saved.days[DATE].result, manifest.id === 'dailygold' ? 'won' : 'lost');
  }
});

// ---- Modo de la room (daily | lloron): un intento por modo y día ----
{
  const { attemptStatus, canPlay } = await import('../runner/mode-state.js');
  const { dayKey } = await import('../runner/history.js');
  const status = (mode, stats = daily.loadStats()) => attemptStatus({ mode, date: DATE, stats, history: loadHistory() });

  for (const manifest of manifests) {
    const game = manifest.id;

    await test(`[${game}] modos: daily y lloron el mismo día no se pisan, y lloron no toca las stats`, async () => {
      const bag = memoryMirror();
      const ctx = await boot(manifest, { diskMirror: bag.mirror });
      // daily: gana. lloron: pierde.
      daily.markBattleStarted(ctx.stats, DATE);
      ctx.recorder.onBattleStarted({ date: DATE, mode: 'lloron' });
      await ctx.recorder.idle();
      assert.equal(status('daily'), 'inprogress');
      assert.equal(status('lloron'), 'inprogress');
      daily.recordResult(ctx.stats, DATE, true);
      ctx.recorder.onRecorded({ date: DATE, mode: 'lloron', won: false, end: 'battle' });
      await ctx.recorder.idle();
      await flushHistory();
      const h = loadHistory();
      assert.equal(h.days[DATE].result, 'won');
      assert.equal(h.days[DATE].mode, 'daily');
      assert.equal(h.days[dayKey(DATE, 'lloron')].result, 'lost');
      assert.equal(h.days[dayKey(DATE, 'lloron')].mode, 'lloron');
      assert.equal(h.pending, null);
      assert.equal(h.pendings, undefined);
      assert.deepEqual([daily.loadStats().wins, daily.loadStats().losses], [1, 0], 'las stats solo cuentan el daily');
      assert.equal(status('daily'), 'won');
      assert.equal(status('lloron'), 'lost');
      assert.equal(canPlay('daily', status('daily')), false);
      assert.equal(canPlay('lloron', status('lloron')), false);
    });

    await test(`[${game}] modos: una victoria de lloron no cuenta en las stats ni gasta el intento de daily`, async () => {
      const ctx = await boot(manifest, {});
      ctx.recorder.onBattleStarted({ date: DATE, mode: 'lloron' });
      ctx.recorder.onRecorded({ date: DATE, mode: 'lloron', won: true, end: 'battle' });
      await ctx.recorder.idle();
      const s = daily.loadStats();
      assert.deepEqual([s.wins, s.losses, s.lastPlayed, s.pending], [0, 0, null, null]);
      assert.equal(status('lloron'), 'won');
      assert.equal(status('daily'), 'free');
      assert.equal(canPlay('daily', status('daily')), true);
    });

    await test(`[${game}] modos: abandonar lloron gasta su intento y no libera un segundo de lloron`, async () => {
      const bag = memoryMirror();
      const first = await boot(manifest, { diskMirror: bag.mirror });
      first.recorder.onBattleStarted({ date: DATE, mode: 'lloron' });
      await first.recorder.idle();
      await flushHistory();
      // Se cierra el launcher a media partida y se vuelve a abrir.
      const second = await boot(manifest, { diskMirror: bag.mirror, emulator: null });
      second.recorder.settleAbandoned('lloron');
      const h = loadHistory();
      assert.equal(h.days[dayKey(DATE, 'lloron')].end, 'abandoned');
      assert.equal(h.days[dayKey(DATE, 'lloron')].result, 'lost');
      assert.equal(h.pendings, undefined);
      assert.equal(status('lloron', second.stats), 'lost');
      assert.equal(canPlay('lloron', status('lloron', second.stats)), false);
      // Un nuevo intento de lloron ese día no crea otro pendiente ni otro día.
      second.recorder.onBattleStarted({ date: DATE, mode: 'lloron' });
      second.recorder.onRecorded({ date: DATE, mode: 'lloron', won: true, end: 'battle' });
      await second.recorder.idle();
      assert.equal(loadHistory().days[dayKey(DATE, 'lloron')].result, 'lost');
      assert.equal(loadHistory().pendings, undefined);
      // El daily de ese día sigue libre.
      assert.equal(status('daily', second.stats), 'free');
    });

    await test(`[${game}] modos: abandonar daily no toca el intento de lloron (y viceversa)`, async () => {
      const bag = memoryMirror();
      const first = await boot(manifest, { diskMirror: bag.mirror });
      daily.markBattleStarted(first.stats, DATE);
      first.recorder.onBattleStarted({ date: DATE, mode: 'lloron' });
      await first.recorder.idle();
      await flushHistory();
      const second = await boot(manifest, { diskMirror: bag.mirror, emulator: null });
      // boot() ya cierra el daily abandonado (settleAbandonedGame); el de lloron sigue en curso.
      let h = loadHistory();
      assert.equal(h.days[DATE].end, 'abandoned');
      assert.equal(h.days[dayKey(DATE, 'lloron')], undefined);
      assert.equal(h.pendings.lloron.date, DATE);
      assert.equal(status('lloron', second.stats), 'inprogress');
      assert.equal(canPlay('lloron', 'inprogress'), false, 'lloron en curso no se puede reabrir');
      second.recorder.settleAbandoned('lloron');
      h = loadHistory();
      assert.equal(h.days[DATE].end, 'abandoned');
      assert.equal(h.days[dayKey(DATE, 'lloron')].end, 'abandoned');
      assert.equal(h.pendings, undefined);
      assert.equal(second.stats.losses, 1, 'las stats cuentan una sola derrota (la de daily)');
    });

    await test(`[${game}] modos: salir de lloron a medias («left») lo da por perdido y no toca las stats`, async () => {
      const ctx = await boot(manifest, {});
      ctx.recorder.onBattleStarted({ date: DATE, mode: 'lloron' });
      ctx.recorder.onRecorded({ date: DATE, mode: 'lloron', won: false, end: 'left' });
      await ctx.recorder.idle();
      assert.equal(loadHistory().days[dayKey(DATE, 'lloron')].end, 'left');
      assert.equal(status('lloron'), 'lost');
      assert.equal(daily.loadStats().losses, 0);
    });

    await test(`[${game}] modos: el equipo de lloron se lee y se guarda en su día, no en el de daily`, async () => {
      const ctx = await boot(manifest, {});
      ctx.recorder.onBattleStarted({ date: DATE, mode: 'lloron' });
      await ctx.recorder.idle();
      ctx.recorder.onRecorded({ date: DATE, mode: 'lloron', won: true, end: 'battle' });
      await ctx.recorder.idle();
      const h = loadHistory();
      assert.deepEqual(h.days[dayKey(DATE, 'lloron')].team, TEAM);
      assert.equal(h.days[DATE], undefined);
    });
  }
}

await test('fightData: con el historial sin arrancar, todo null', async () => {
  const recorder = createHistoryRecorder({ manifest: repoManifests[0], getEmulator: () => null, seedFor: () => 1, loadSymbols: async () => null });
  assert.deepEqual(await recorder.fightData(DATE, 'daily'), { turns: null, aliveCount: null, rivals: null });
});

await test('fightData: un fallo al leer la memoria no afecta al resultado ni a las stats', async () => {
  const manifest = repoManifests[0];
  const emulator = {};
  const recorder = createHistoryRecorder({
    manifest,
    getEmulator: () => emulator,
    seedFor: (date) => daily.dailySeed(date),
    loadSymbols: async () => ({ gPlayerParty: 0x02000000, gBattleResults: 0x03000000, romSha256: ROM }),
    readTeam: async () => TEAM,
    snapshotMemory: async () => ({ read: () => { throw new Error('memoria rota'); } }),
    retries: 0,
  });
  daily.configureDaily({ statsKey: manifest.client.statsKey, seedPrefix: manifest.client.seedPrefix, onBattleStarted: recorder.onBattleStarted, onRecorded: recorder.onRecorded });
  const loaded = daily.loadStats();
  await recorder.ready(loaded);
  const stats = daily.settleAbandonedGame(loaded);
  daily.markBattleStarted(stats, DATE);
  await recorder.idle();
  assert.equal(daily.recordResult(stats, DATE, false), true);
  assert.deepEqual(await recorder.fightData(DATE, 'daily'), { turns: null, aliveCount: null, rivals: null });
  assert.equal(daily.loadStats().losses, 1);
  assert.equal(loadHistory().days[DATE].result, 'lost');
});

await test('finalSettled: espera la lectura del final, pero no para siempre', async () => {
  const manifest = repoManifests[0];
  let release;
  const recorder = createHistoryRecorder({
    manifest,
    getEmulator: () => emulator,
    seedFor: (date) => daily.dailySeed(date),
    loadSymbols: async () => ({ gPlayerParty: 0x02000000, romSha256: ROM }),
    readTeam: async () => TEAM,
    snapshotMemory: () => new Promise((resolve) => { release = () => resolve({ read: (_, n) => new Uint8Array(n) }); }),
    retries: 0,
  });
  const emulator = {};
  daily.configureDaily({ statsKey: manifest.client.statsKey, seedPrefix: manifest.client.seedPrefix, onBattleStarted: recorder.onBattleStarted, onRecorded: recorder.onRecorded });
  const loaded = daily.loadStats();
  await recorder.ready(loaded);
  await recorder.finalSettled(DATE); // sin nada en curso, no espera
  daily.recordResult(daily.settleAbandonedGame(loaded), DATE, true);
  let settled = false;
  const waiting = recorder.finalSettled(DATE).then(() => { settled = true; });
  await new Promise((r) => { setTimeout(r, 20); });
  assert.equal(settled, false, 'aún leyendo');
  await recorder.finalSettled(DATE, 'daily', { timeoutMs: 5 }); // con tope
  assert.equal(settled, false);
  release();
  await waiting;
  await recorder.idle();
});

await test('las lecturas del emulador van de una en una, y el final del combate el primero', async () => {
  let busy = 0;
  let most = 0;
  const order = [];
  const read = (what, value) => async () => {
    order.push(what);
    busy += 1;
    most = Math.max(most, busy);
    await new Promise((r) => { setTimeout(r, 5); });
    busy -= 1;
    return value;
  };
  const manifest = manifests.find((m) => m.id === 'dailyred');
  const emulator = {};
  const recorder = createHistoryRecorder({
    manifest,
    getEmulator: () => emulator,
    seedFor: (date) => daily.dailySeed(date),
    loadSymbols: async () => ({ gPlayerParty: 1, gPlayerPartyCount: 2, gEnemyParty: 3, gEnemyPartyCount: 4, gBattleResults: 5, romSha256: ROM }),
    retries: 0,
    retryMs: 1,
    readTeam: read('equipo', null),
    snapshotMemory: read('memoria', { read: (_, n) => new Uint8Array(n) }),
  });
  daily.configureDaily({ statsKey: manifest.client.statsKey, seedPrefix: manifest.client.seedPrefix, onBattleStarted: recorder.onBattleStarted, onRecorded: recorder.onRecorded });
  const loaded = daily.loadStats();
  await recorder.ready(loaded);
  const stats = daily.settleAbandonedGame(loaded);
  daily.markBattleStarted(stats, DATE);
  await recorder.idle();
  order.length = 0;
  daily.recordResult(stats, DATE, true);
  await recorder.idle();
  assert.ok(order.length >= 2, order.join());
  assert.equal(order[0], 'memoria', 'el final, antes que el equipo');
  assert.equal(most, 1);
});

await test('una lectura que no responde no arrastra a las demás', async () => {
  const manifest = manifests.find((m) => m.id === 'dailyred');
  const emulator = {};
  let first = true;
  const recorder = createHistoryRecorder({
    manifest,
    getEmulator: () => emulator,
    seedFor: (date) => daily.dailySeed(date),
    loadSymbols: async () => ({ romSha256: ROM }),
    retries: 1,
    retryMs: 1,
    finalTimeoutMs: 30,
    readTeam: () => { if (first) { first = false; return new Promise(() => {}); } return Promise.resolve(TEAM); },
  });
  daily.configureDaily({ statsKey: manifest.client.statsKey, seedPrefix: manifest.client.seedPrefix, onBattleStarted: recorder.onBattleStarted, onRecorded: recorder.onRecorded });
  const loaded = daily.loadStats();
  await recorder.ready(loaded);
  daily.markBattleStarted(daily.settleAbandonedGame(loaded), DATE);
  await recorder.idle();
  daily.recordResult(daily.loadStats(), DATE, true);
  await recorder.idle();
  assert.ok(loadHistory().days[DATE].team, 'el segundo intento lo lee');
});

// PC muy lento: el save state del final tarda más que el segundo que pasa hasta cerrar el emulador.
async function finalFight({ snapshot, finalTimeoutMs }) {
  const manifest = manifests.find((m) => m.id === 'dailyred');
  const env = { emulator: {} };
  const recorder = createHistoryRecorder({
    manifest,
    getEmulator: () => env.emulator,
    seedFor: (date) => daily.dailySeed(date),
    loadSymbols: async () => ({ gPlayerParty: 0x02000000, gBattleResults: 0x03000000, romSha256: ROM }),
    readTeam: async () => TEAM,
    snapshotMemory: snapshot,
    retries: 0,
    ...(finalTimeoutMs ? { finalTimeoutMs } : {}),
  });
  daily.configureDaily({ statsKey: manifest.client.statsKey, seedPrefix: manifest.client.seedPrefix, onBattleStarted: () => {}, onRecorded: recorder.onRecorded });
  const loaded = daily.loadStats();
  await recorder.ready(loaded);
  daily.recordResult(daily.settleAbandonedGame(loaded), DATE, true);
  return { recorder, env };
}
/** Memoria con 19 en el contador de turnos: 20 turnos jugados. */
const MEMORY = { read: (address, n) => { const bytes = new Uint8Array(n); if (address === 0x03000000) bytes[n - 1] = 19; return bytes; } };
const later = (ms, value) => new Promise((resolve) => { setTimeout(() => resolve(value), ms); });

await test('PC lento: la memoria ya copiada vale aunque el emulador se haya cerrado mientras tanto', async () => {
  const { recorder, env } = await finalFight({ snapshot: () => later(40, MEMORY) });
  await later(5);
  env.emulator = null; // se cerró la partida
  await recorder.idle();
  assert.equal(loadHistory().days[DATE].fight?.turns, 20);
});

await test('PC lento: antes de cerrar se espera al save state del final, y entonces ya están los turnos', async () => {
  const { recorder, env } = await finalFight({ snapshot: () => later(1700, MEMORY) });
  await recorder.beforeClose(DATE, 'daily');
  env.emulator = null;
  assert.equal(loadHistory().days[DATE].fight?.turns, 20, 'al cerrar ya estaba guardado');
  assert.equal((await recorder.fightData(DATE, 'daily')).turns, 20);
  assert.equal((await recorder.winData(DATE)).turns, 20);
});

await test('un save state colgado no se lleva el del final: se pide otra vez', async () => {
  let calls = 0;
  const { recorder } = await finalFight({ snapshot: () => (calls++ ? Promise.resolve(MEMORY) : new Promise(() => {})), finalTimeoutMs: 30 });
  await recorder.beforeClose(DATE, 'daily');
  assert.equal(loadHistory().days[DATE].fight?.turns, 20);
});

await test('la app cierra la partida del daily después de esperar al final, y los datos para el ranking esperan lo mismo', async () => {
  const app = readFileSync(new URL('../runner/app.js', import.meta.url), 'utf8');
  assert.match(app, /function endDailyGame\(delayMs\) \{[^]*?await historyRecorder\?\.beforeClose\([^]*?stopEmulator\(\);/);
  const source = readFileSync(new URL('../runner/history-recorder.js', import.meta.url), 'utf8');
  assert.equal(source.match(/\{ timeoutMs = CLOSE_WAIT_MS \}/g)?.length, 3, 'winData, fightData y beforeClose');
});

await test('cierre forzado: la copia del navegador se quedó atrás y la del disco tiene la victoria', async () => {
  // WebView2 puede no guardar lo último si la app se cierra de golpe. Manda el disco, que ya tiene el resultado.
  const manifest = manifests.find((m) => m.id === 'dailyred');
  const names = [historyKeyFor(manifest), manifest.client.statsKey];
  // Rust escribe las claves en orden alfabético: el orden no puede importar.
  const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
  for (const lost of ['pendiente', 'nada']) {
    store.clear();
    const history = memoryMirror();
    const { recorder, stats } = await boot(manifest, { diskMirror: history.mirror });
    daily.markBattleStarted(stats, DATE);
    await recorder.idle();
    const old = names.map((k) => store.get(k));
    daily.recordResult(stats, DATE, true);
    await recorder.idle();
    await flushHistory();
    const [wanted, wantedStats] = names.map((k) => JSON.parse(store.get(k)));
    const disk = memoryMirror(sorted(wanted));

    names.forEach((k, i) => (lost === 'nada' ? store.delete(k) : store.set(k, old[i])));
    assert.ok(!store.get(names[0])?.includes('"won"'), 'el navegador no sabe del resultado');
    const again = setup(manifest, { diskMirror: disk.mirror });
    daily.configureDaily({ statsKey: manifest.client.statsKey, seedPrefix: manifest.client.seedPrefix, diskMirror: memoryMirror(sorted(wantedStats)).mirror, onBattleStarted: again.recorder.onBattleStarted, onRecorded: again.recorder.onRecorded });
    const loaded = await daily.hydrateStatsFromDisk();
    await again.recorder.ready(loaded);
    const settled = daily.settleAbandonedGame(loaded);
    again.recorder.settleAbandoned();
    assert.deepEqual(sorted(JSON.parse(store.get(names[0]))), sorted(wanted), `historial (${lost})`);
    assert.deepEqual([settled.wins, settled.losses, settled.winStreak, settled.lastResult], [1, 0, 1, 'won'], `estadísticas (${lost})`);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
