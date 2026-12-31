#!/usr/bin/env node
/**
 * Combate abandonado visto antes de volver a entrar en el daily (launcher 3.0.1): la Pokédex y las
 * rachas cuentan el día provisional (solo lectura) y no lo cuentan dos veces cuando el runner lo cierra.
 * Se monta con las piezas reales (runner/daily.js, history-recorder, history-store) y se lee igual
 * que el Hall of Fame (shell/progress-store.js). Run: node scripts/test-pending-view.mjs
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
const { dexFor, streaksFor, withPendingDay } = await import('../runner/daily-dex.js');
const { hallOfFame } = await import('../runner/hall-of-fame.js');
const { achievementsFor } = await import('../runner/achievements.js');
const { createProgressStore } = await import('../shell/progress-store.js');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  store.clear();
  console.warn = () => {};
  try { await fn(); passed += 1; console.log(`  ok  ${name}`); } catch (err) { failed += 1; console.error(`  FAIL ${name}`); console.error(err); } finally { console.warn = quiet; }
}

const gamesDir = new URL('../games/', import.meta.url);
const manifests = readdirSync(gamesDir, { withFileTypes: true }).filter((d) => d.name !== 'mundodecampeones').filter((d) => d.isDirectory())
  .map((d) => JSON.parse(readFileSync(new URL(`${d.name}/game.manifest.json`, gamesDir), 'utf8')))
  .map((m) => (m.protocolId === 'dailymax-conf-v1+status-v1'
    ? { ...m, contentVersion: '0.1.3', archive: { format: 'steven-expansion-v1', symbols: 'archive/symbols.json' } } : m));

const TEAM = [25, 6, 9, 130, 149, 143].map((id, i) => ({
  id, level: 100, item: false, moves: [10 + i], personality: 1000 + i, otId: 0xFFFFFFFF, shiny: false,
}));
const DATE = '2026-12-12';
const NEXT = '2026-12-13';
const ROM = 'c0ffee'.padEnd(64, '0');

function memoryMirror() {
  let disk = null;
  return { mirror: { load: async () => (disk ? structuredClone(disk) : null), save: async (h) => { disk = structuredClone(h); } }, get disk() { return disk; } };
}

function setup(manifest, { readResults = [TEAM], emulator = {}, diskMirror = null } = {}) {
  const recorder = createHistoryRecorder({
    manifest, getEmulator: () => emulator, seedFor: (d) => daily.dailySeed(d),
    loadSymbols: async () => ({ fake: true, romSha256: ROM }), diskMirror, retries: 2, retryMs: 1,
    readTeam: async () => readResults[0],
  });
  daily.configureDaily({ statsKey: manifest.client.statsKey, seedPrefix: manifest.client.seedPrefix, onBattleStarted: recorder.onBattleStarted, onRecorded: recorder.onRecorded });
  return recorder;
}
async function boot(manifest, opts) {
  const recorder = setup(manifest, opts);
  const loaded = daily.loadStats();
  await recorder.ready(loaded);
  const stats = daily.settleAbandonedGame(loaded);
  return { recorder, stats };
}

// Lo que lee el Hall of Fame al abrirlo: localStorage + espejo en disco, como progress-store.
async function hofRead(manifest, bag) {
  const key = historyKeyFor(manifest);
  const progress = createProgressStore({ storage: globalThis.localStorage, disk: { load: async (k) => (k === key ? bag.disk : null), save: async () => {} } });
  const all = await progress.readAll([{ id: manifest.id, name: manifest.name, statsKey: manifest.client.statsKey, historyKey: key }]);
  return all[manifest.id];
}
const snapshot = () => JSON.stringify([...store.entries()].sort());
const view = (manifest, data, today) => {
  const shown = withPendingDay(data.history, data.stats);
  const dex = dexFor(shown.history, manifest);
  const best = streaksFor(shown.history, today);
  const now = daily.currentStreaks(shown.stats, today);
  return { shown, dex, best, now };
};

for (const manifest of manifests) {
  const g = manifest.id;

  await test(`[${g}] abandono: Hall of Fame ANTES de entrar al daily cuenta equipo, día y racha, sin escribir nada`, async () => {
    const bag = memoryMirror();
    const first = await boot(manifest, { diskMirror: bag.mirror });
    daily.markBattleStarted(first.stats, DATE);
    await first.recorder.idle();
    await flushHistory();
    const before = snapshot();
    const data = await hofRead(manifest, bag);
    assert.equal(data.stats.pending, DATE);
    assert.equal(data.history.pending.date, DATE);
    assert.deepEqual(Object.keys(data.history.days), [], 'sin día cerrado todavía');
    // Sin la corrección la vista salía vacía: así se ve la rotura.
    assert.equal(dexFor(data.history, manifest).seen, 0);
    const v = view(manifest, data, DATE);
    assert.equal(v.shown.provisional, DATE);
    assert.equal(v.dex.seen, 6);
    assert.equal(v.dex.daysWithTeam, 1);
    assert.equal(v.dex.wonWith, 0, 'sin victorias: nunca sale con ★');
    assert.deepEqual(v.now, { winStreak: 0, dayStreak: 1 });
    assert.deepEqual([v.best.bestDay, v.best.bestWin, v.best.since], [1, 0, DATE]);
    assert.equal(snapshot(), before, 'solo lectura: ni localStorage cambia');
    assert.equal(data.history.pending.date, DATE, 'el historial real sigue con su pendiente');
  });

  await test(`[${g}] después de entrar al daily: el abandono cerrado no se cuenta dos veces`, async () => {
    const bag = memoryMirror();
    const first = await boot(manifest, { diskMirror: bag.mirror });
    daily.markBattleStarted(first.stats, DATE);
    await first.recorder.idle();
    await flushHistory();
    const prov = view(manifest, await hofRead(manifest, bag), DATE);
    await boot(manifest, { diskMirror: bag.mirror, emulator: null }); // vuelve a entrar: cierra el abandono
    await flushHistory();
    const data = await hofRead(manifest, bag);
    assert.equal(data.history.days[DATE].end, 'abandoned');
    assert.equal(data.history.pending, null);
    assert.equal(data.stats.pending, null);
    const after = view(manifest, data, DATE);
    assert.equal(after.shown.provisional, null, 'ya no hay nada provisional');
    assert.equal(after.shown.history, data.history, 'misma historia, sin día añadido');
    assert.deepEqual([after.dex.seen, after.dex.daysWithTeam], [6, 1], 'ni días ni especies dobles');
    assert.deepEqual(after.dex.entries.map((e) => [e.id, e.days, e.wins]), prov.dex.entries.map((e) => [e.id, e.days, e.wins]));
    assert.deepEqual(after.now, { winStreak: 0, dayStreak: 1 }, 'la racha no pasa de 1');
    assert.deepEqual([after.best.bestDay, after.best.bestWin], [1, 0]);
    assert.equal(data.stats.losses, 1);
  });

  await test(`[${g}] pendiente sin equipo: no se inventa uno, pero el día cuenta como jugado`, async () => {
    const bag = memoryMirror();
    const first = await boot(manifest, { diskMirror: bag.mirror, readResults: [null] });
    daily.markBattleStarted(first.stats, DATE);
    await first.recorder.idle();
    await flushHistory();
    const data = await hofRead(manifest, bag);
    assert.equal(data.history.pending.team, null);
    const v = view(manifest, data, DATE);
    assert.equal(v.shown.provisional, DATE);
    assert.deepEqual([v.dex.seen, v.dex.daysWithTeam], [0, 0]);
    assert.equal(v.now.dayStreak, 1);
  });

  await test(`[${g}] pendiente de un día anterior: cuenta ese día; la racha actual caduca si ya no es ayer`, async () => {
    const bag = memoryMirror();
    const first = await boot(manifest, { diskMirror: bag.mirror });
    daily.markBattleStarted(first.stats, DATE);
    await first.recorder.idle();
    await flushHistory();
    const data = await hofRead(manifest, bag);
    const yesterday = view(manifest, data, NEXT);
    assert.equal(yesterday.shown.provisional, DATE);
    assert.equal(yesterday.dex.seen, 6);
    assert.equal(yesterday.now.dayStreak, 1, 'jugó ayer: aún puede seguirla');
    const old = view(manifest, data, '2026-12-20');
    assert.equal(old.dex.seen, 6);
    assert.deepEqual(old.now, { winStreak: 0, dayStreak: 0 }, 'hace días: racha perdida');
    assert.equal(old.best.bestDay, 1);
  });

  await test(`[${g}] racha de días: el día provisional continúa la de los contadores y la de victorias queda en 0`, async () => {
    store.set(manifest.client.statsKey, JSON.stringify({ wins: 5, losses: 1, winStreak: 3, dayStreak: 4, lastPlayed: '2026-12-11', lastResult: 'won', pending: null }));
    const bag = memoryMirror();
    const first = await boot(manifest, { diskMirror: bag.mirror });
    daily.markBattleStarted(first.stats, DATE);
    await first.recorder.idle();
    await flushHistory();
    const data = await hofRead(manifest, bag);
    const v = view(manifest, data, DATE);
    assert.deepEqual(v.now, { winStreak: 0, dayStreak: 5 });
    // y es lo mismo que acabará diciendo el runner al cerrarlo
    await boot(manifest, { diskMirror: bag.mirror, emulator: null });
    assert.deepEqual(daily.currentStreaks(daily.loadStats(), DATE), v.now);
  });

  await test(`[${g}] combate en curso: sin resultado, nunca derrota ni victoria en ningún recuento`, async () => {
    const bag = memoryMirror();
    const first = await boot(manifest, { diskMirror: bag.mirror });
    daily.markBattleStarted(first.stats, DATE);
    await first.recorder.idle();
    await flushHistory();
    const data = await hofRead(manifest, bag);
    const { shown } = view(manifest, data, DATE);
    const day = shown.history.days[DATE];
    assert.deepEqual([day.result, day.end, day.provisional], [null, null, true]);
    assert.ok(!Object.values(shown.history.days).some((d) => d.result === 'lost' || d.result === 'won'));
    // Hall of Fame y logros (solo victorias) no cambian con el día provisional.
    assert.deepEqual(hallOfFame(shown.history, manifest, shown.stats).entries, hallOfFame(data.history, manifest, data.stats).entries);
    const catalog = [{ id: g, name: g, boss: 'X' }];
    assert.deepEqual(achievementsFor(catalog, { [g]: shown.history }), achievementsFor(catalog, { [g]: data.history }));
  });

  await test(`[${g}] sin pendiente, o pendiente que no es el intento gastado: la vista no cambia`, async () => {
    const bag = memoryMirror();
    const first = await boot(manifest, { diskMirror: bag.mirror });
    daily.recordResult(first.stats, DATE, true, 'battle');
    await flushHistory();
    const data = await hofRead(manifest, bag);
    const same = withPendingDay(data.history, data.stats);
    assert.equal(same.history, data.history);
    assert.equal(same.stats, data.stats);
    assert.equal(same.provisional, null);
    // Historial con pendiente (archivo importado o copia vieja) pero los contadores no lo reconocen.
    const withP = { ...data.history, pending: { date: NEXT, at: 1, content: null, rom: null, team: TEAM, teamSource: 'rom' } };
    assert.equal(withPendingDay(withP, data.stats).provisional, null, 'stats.pending vacío');
    assert.equal(withPendingDay(withP, { ...data.stats, pending: '2026-12-14' }).provisional, null, 'otra fecha');
    assert.equal(withPendingDay(withP, null).provisional, null, 'sin stats');
    assert.equal(withPendingDay({ ...withP, pending: { ...withP.pending, date: DATE } }, { ...data.stats, pending: DATE }).provisional, null, 'ese día ya tiene resultado');
  });
  await test(`[${g}] estados incoherentes (a mano): no se pisa un día cerrado ni se cuenta dos veces`, async () => {
    const pending = { date: DATE, at: 1, content: null, rom: null, team: TEAM, teamSource: 'rom' };
    const closed = { v: 2, game: g, days: { [DATE]: { result: 'won', end: 'battle', at: 1, content: null, rom: null, team: null, teamSource: null } }, pending };
    const stats = { wins: 1, losses: 0, winStreak: 1, dayStreak: 1, lastPlayed: DATE, lastResult: 'won', pending: DATE };
    assert.equal(withPendingDay(closed, stats).provisional, null, 'el día ya está cerrado en el historial');
    assert.equal(withPendingDay(closed, stats).history, closed);
    const open = { ...closed, days: {} };
    assert.equal(withPendingDay(open, stats).provisional, null, 'los contadores ya lo dan por jugado');
    const later = { ...closed, days: { [NEXT]: closed.days[DATE] } };
    assert.equal(withPendingDay(later, { ...stats, lastPlayed: NEXT }).provisional, null, 'hay un día posterior: el pendiente no sirve');
    const none = { v: 2, game: g, days: {}, pending };
    assert.equal(withPendingDay(none, { ...stats, lastPlayed: NEXT }).provisional, null, 'los contadores van por delante del pendiente');
    // No muta lo que recibe.
    const h0 = structuredClone(none);
    const s0 = { ...stats, lastPlayed: '2026-12-11' };
    const s1 = structuredClone(s0);
    assert.equal(withPendingDay(none, s0).provisional, DATE);
    assert.deepEqual([none, s0], [h0, s1]);
  });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
