#!/usr/bin/env node
/**
 * Unit tests for runner/history-store.js (historial en localStorage + espejo en disco),
 * sobre los cuatro dailies.
 * Run: node scripts/test-history-store.mjs
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

// Minimal localStorage for Node.
const store = new Map();
let storageBroken = false;
let quotaFull = false; // setItem falla por cuota, pero getItem sigue devolviendo la copia vieja
globalThis.localStorage = {
  getItem: (k) => {
    if (storageBroken) throw new Error('blocked');
    return store.has(k) ? store.get(k) : null;
  },
  setItem: (k, v) => {
    if (storageBroken) throw new Error('blocked');
    if (quotaFull) throw new Error('QuotaExceededError');
    store.set(k, String(v));
  },
  removeItem: (k) => { store.delete(k); },
  clear: () => { store.clear(); },
};
const quiet = console.warn;
const quietError = console.error;

const {
  configureHistory,
  loadHistory,
  hydrateHistoryFromDisk,
  startBattle,
  recordBattleResult,
  attachTeam,
  migrateHistoryFromStats,
  historyBlocked,
  flushHistory,
} = await import('../runner/history-store.js');
const { historyKeyFor, emptyHistory } = await import('../runner/history.js');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  store.clear();
  storageBroken = false;
  quotaFull = false;
  console.warn = () => {};
  console.error = () => {};
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.error = quietError;
    console.error(`  FAIL ${name}`);
    console.error(err);
  } finally {
    console.warn = quiet;
    console.error = quietError;
  }
}

function memoryMirror(initial = null, { failLoad = false } = {}) {
  let disk = initial ? structuredClone(initial) : null;
  const saves = [];
  return {
    mirror: {
      load: async () => {
        if (failLoad) throw new Error('timeout');
        return disk ? structuredClone(disk) : null;
      },
      save: async (h) => {
        disk = structuredClone(h);
        saves.push(structuredClone(h));
      },
    },
    get disk() { return disk; },
    get saves() { return saves; },
  };
}

const gamesDir = new URL('../games/', import.meta.url);
const manifests = readdirSync(gamesDir, { withFileTypes: true }).filter((d) => d.name !== 'mundodecampeones')
  .filter((d) => d.isDirectory())
  .map((d) => JSON.parse(readFileSync(new URL(`${d.name}/game.manifest.json`, gamesDir), 'utf8')));

// Esquema v2: solo ids.
const teamA = [1, 2, 3, 4, 5, 6].map((id, i) => ({
  id, level: 100,
  item: i % 2 ? false : 100 + i,
  moves: [10 + i],
  personality: 0x80000000 + i, otId: i % 2 ? null : 0x0001E240, shiny: i === 0 ? true : null,
}));
const day = (overrides = {}) => ({
  result: 'won', end: 'battle', at: 1_000, content: '0.1.0', team: null, teamSource: null, ...overrides,
});

await test('sin configureHistory() lanza', () => {
  configureHistory({ key: null, game: null });
  assert.throws(() => loadHistory(), /configureHistory/);
});

for (const manifest of manifests) {
  const game = manifest.id;
  const key = historyKeyFor(manifest);
  const date = '2026-12-12';
  const setup = (mirror = null) => configureHistory({ key, game, diskMirror: mirror });

  await test(`[${game}] vacío al empezar`, () => {
    setup();
    assert.deepEqual(loadHistory(), emptyHistory(game));
  });

  await test(`[${game}] combate completo: pendiente con equipo, resultado, localStorage y disco`, async () => {
    const bag = memoryMirror();
    setup(bag.mirror);
    await hydrateHistoryFromDisk();
    startBattle(date, { at: 10, content: manifest.contentVersion, team: teamA, teamSource: 'rom' });
    assert.equal(JSON.parse(store.get(key)).pending.date, date);
    recordBattleResult(date, { result: 'won', end: 'battle', at: 20, content: manifest.contentVersion });
    await flushHistory();
    const saved = JSON.parse(store.get(key));
    assert.equal(saved.pending, null);
    assert.deepEqual(saved.days[date].team, teamA);
    assert.deepEqual(bag.disk, saved);
    // No usa la clave de stats.
    assert.equal(store.has(manifest.client.statsKey), false);
  });

  await test(`[${game}] partida abandonada: el equipo guardado al empezar sobrevive al reinicio`, async () => {
    const bag = memoryMirror();
    setup(bag.mirror);
    await hydrateHistoryFromDisk();
    startBattle(date, { at: 10, team: teamA, teamSource: 'rom' });
    await flushHistory();
    // Se cierra la app y se borra localStorage; queda el disco.
    store.clear();
    setup(bag.mirror);
    const h = await hydrateHistoryFromDisk();
    assert.deepEqual(h.pending.team, teamA);
    recordBattleResult(date, { result: 'lost', end: 'abandoned', at: 99 });
    const saved = loadHistory();
    assert.equal(saved.days[date].end, 'abandoned');
    assert.deepEqual(saved.days[date].team, teamA);
  });

  await test(`[${game}] lectura del equipo que llega tarde completa pendiente o día`, () => {
    setup();
    startBattle(date, { at: 10 });
    assert.equal(attachTeam(date, teamA, 'rom').changed, true);
    assert.deepEqual(loadHistory().pending.team, teamA);
    store.clear();
    setup();
    recordBattleResult(date, day());
    assert.equal(attachTeam(date, teamA, 'rom').changed, true);
    assert.deepEqual(loadHistory().days[date].team, teamA);
    assert.equal(attachTeam(date, teamA, 'rom').changed, false);
  });

  await test(`[${game}] llamadas repetidas no escriben de nuevo`, async () => {
    const bag = memoryMirror();
    setup(bag.mirror);
    await hydrateHistoryFromDisk();
    const before = bag.saves.length;
    startBattle(date, { at: 10, team: teamA, teamSource: 'rom' });
    for (let i = 0; i < 5; i++) startBattle(date, { at: 11 + i });
    recordBattleResult(date, day({ at: 30 }));
    for (let i = 0; i < 5; i++) recordBattleResult(date, day({ result: 'lost', at: 31 + i }));
    await flushHistory();
    assert.equal(bag.saves.length - before, 2);
    assert.equal(loadHistory().days[date].result, 'won');
  });

  await test(`[${game}] hydrate une disco y localStorage por fecha`, async () => {
    const diskCopy = { v: 2, game, days: { '2026-12-10': day({ at: 1 }) }, pending: null };
    store.set(key, JSON.stringify({ v: 2, game, days: { '2026-12-11': day({ at: 2, result: 'lost' }) }, pending: null }));
    const bag = memoryMirror(diskCopy);
    setup(bag.mirror);
    const h = await hydrateHistoryFromDisk();
    assert.deepEqual(Object.keys(h.days), ['2026-12-10', '2026-12-11']);
    assert.deepEqual(Object.keys(JSON.parse(store.get(key)).days), ['2026-12-10', '2026-12-11']);
    assert.deepEqual(Object.keys(bag.disk.days), ['2026-12-10', '2026-12-11']);
  });

  await test(`[${game}] hydrate restaura el disco si localStorage está vacío`, async () => {
    const bag = memoryMirror({ v: 2, game, days: { [date]: day({ team: teamA, teamSource: 'rom' }) }, pending: null });
    setup(bag.mirror);
    const h = await hydrateHistoryFromDisk();
    assert.deepEqual(h.days[date].team, teamA);
    assert.deepEqual(loadHistory().days[date].team, teamA);
  });

  await test(`[${game}] historial v1 en disco y en localStorage: se migra a v2 sin perder nada`, async () => {
    // v1: nombres e icono junto a los ids (formato guardado antes del paso 8).
    const v1Team = [
      { id: 213, name: 'SHUCKLE', icon: 'a91', level: 100, item: { id: 472, name: 'RESTOS' },
        moves: [{ id: 360, name: 'GIRO BOLA' }, { id: 445, name: 'SEDUCCIÓN' }], personality: 1788796307, otId: 106102784 },
      { id: 471, name: 'GLACEON', icon: null, level: 100, item: false, moves: null },
    ];
    const v1 = { v: 1, game, days: { '2026-12-10': day({ team: v1Team, teamSource: 'rom' }) }, pending: { date, at: 5, content: '0.1.3', team: v1Team, teamSource: 'rom' } };
    const bag = memoryMirror(v1);
    setup(bag.mirror);
    store.set(key, JSON.stringify({ v: 1, game, days: { '2026-12-11': day({ result: 'lost' }) }, pending: null }));
    const h = await hydrateHistoryFromDisk();
    await flushHistory();
    assert.equal(h.v, 2);
    const [shuckle, glaceon] = h.days['2026-12-10'].team;
    assert.deepEqual(shuckle, {
      id: 213, level: 100, item: 472, moves: [360, 445], personality: 1788796307, otId: 106102784, shiny: null,
      legacy: { name: 'SHUCKLE', icon: 'a91', item: 'RESTOS', moves: ['GIRO BOLA', 'SEDUCCIÓN'] },
    });
    assert.deepEqual(glaceon, {
      id: 471, level: 100, item: false, moves: null, personality: null, otId: null, shiny: null, legacy: { name: 'GLACEON', icon: null, item: null, moves: null },
    });
    assert.deepEqual(h.pending.team, h.days['2026-12-10'].team);
    assert.equal(h.days['2026-12-11'].result, 'lost'); // el día que solo estaba en localStorage
    // Las dos copias quedan reescritas en v2.
    assert.equal(JSON.parse(store.get(key)).v, 2);
    assert.equal(bag.disk.v, 2);
    assert.deepEqual(bag.disk.days['2026-12-10'].team, h.days['2026-12-10'].team);
  });

  await test(`[${game}] si leer el disco falla, esa sesión no escribe en disco`, async () => {
    const bag = memoryMirror({ v: 2, game, days: { '2026-12-01': day() }, pending: null }, { failLoad: true });
    setup(bag.mirror);
    await hydrateHistoryFromDisk();
    recordBattleResult(date, day());
    await flushHistory();
    assert.equal(bag.saves.length, 0);
    assert.deepEqual(Object.keys(bag.disk.days), ['2026-12-01']);
    assert.ok(loadHistory().days[date]);
  });

  await test(`[${game}] un historial de versión más nueva en disco no se sobrescribe`, async () => {
    const future = { v: 99, game, days: { '2026-12-01': { result: 'won', futuro: true } } };
    const bag = memoryMirror(future);
    setup(bag.mirror);
    await hydrateHistoryFromDisk();
    assert.equal(historyBlocked()?.code, 'newer-version');
    recordBattleResult(date, day());
    startBattle('2026-12-13', { team: teamA, teamSource: 'rom' });
    await flushHistory();
    assert.equal(bag.saves.length, 0);
    assert.deepEqual(bag.disk, future);
    assert.equal(store.has(key), false);
  });

  await test(`[${game}] un historial de versión más nueva en localStorage no se sobrescribe`, async () => {
    const future = JSON.stringify({ v: 99, game, days: {} });
    store.set(key, future);
    const bag = memoryMirror();
    setup(bag.mirror);
    await hydrateHistoryFromDisk();
    recordBattleResult(date, day());
    await flushHistory();
    assert.equal(store.get(key), future);
    assert.equal(bag.saves.length, 0);
  });

  await test(`[${game}] localStorage bloqueado: sigue en memoria y en disco`, async () => {
    storageBroken = true;
    const bag = memoryMirror();
    setup(bag.mirror);
    await hydrateHistoryFromDisk();
    recordBattleResult(date, day({ team: teamA, teamSource: 'rom' }));
    await flushHistory();
    assert.deepEqual(loadHistory().days[date].team, teamA);
    assert.deepEqual(bag.disk.days[date].team, teamA);
  });

  await test(`[${game}] localStorage lleno: no se pierden días ni equipos (escenario del día 11)`, async () => {
    const bag = memoryMirror();
    // Sesión del día 10: todo bien.
    setup(bag.mirror);
    await hydrateHistoryFromDisk();
    startBattle('2026-12-10', { at: 10, team: teamA, teamSource: 'rom' });
    recordBattleResult('2026-12-10', day({ at: 11 }));
    await flushHistory();
    // localStorage se llena: ya no admite escrituras, pero sigue devolviendo la copia del día 10.
    quotaFull = true;
    // Sesión del día 11.
    setup(bag.mirror);
    await hydrateHistoryFromDisk();
    startBattle('2026-12-11', { at: 20 });
    attachTeam('2026-12-11', teamA, 'rom');
    recordBattleResult('2026-12-11', day({ at: 21 }));
    await flushHistory();
    assert.deepEqual(Object.keys(bag.disk.days), ['2026-12-10', '2026-12-11']);
    assert.deepEqual(bag.disk.days['2026-12-11'].team, teamA); // antes: sin equipo
    // Sesión del día 12.
    setup(bag.mirror);
    await hydrateHistoryFromDisk();
    recordBattleResult('2026-12-12', day({ at: 30 }));
    await flushHistory();
    assert.deepEqual(Object.keys(bag.disk.days), ['2026-12-10', '2026-12-11', '2026-12-12']); // antes: el 11 desaparecía
    assert.deepEqual(Object.keys(loadHistory().days), ['2026-12-10', '2026-12-11', '2026-12-12']);
    // Se libera espacio: el siguiente guardado deja localStorage completo otra vez.
    quotaFull = false;
    startBattle('2026-12-13', { at: 40 });
    assert.deepEqual(Object.keys(JSON.parse(store.get(key)).days), ['2026-12-10', '2026-12-11', '2026-12-12']);
    assert.equal(JSON.parse(store.get(key)).pending.date, '2026-12-13');
  });

  await test(`[${game}] localStorage lleno sin disco (web): la sesión sigue completa en memoria`, () => {
    setup();
    recordBattleResult('2026-12-10', day());
    quotaFull = true;
    startBattle('2026-12-11', { at: 5, team: teamA, teamSource: 'rom' });
    recordBattleResult('2026-12-11', day({ at: 6 }));
    assert.deepEqual(Object.keys(loadHistory().days), ['2026-12-10', '2026-12-11']);
    assert.deepEqual(loadHistory().days['2026-12-11'].team, teamA);
  });

  await test(`[${game}] migración desde stats: solo el último día`, () => {
    setup();
    const res = migrateHistoryFromStats(
      { wins: 30, losses: 4, lastPlayed: '2026-12-11', lastResult: 'lost' },
      { content: manifest.contentVersion },
    );
    assert.equal(res.added, true);
    assert.deepEqual(Object.keys(loadHistory().days), ['2026-12-11']);
    assert.equal(migrateHistoryFromStats({ lastPlayed: '2026-12-11', lastResult: 'lost' }).added, false);
  });

  await test(`[${game}] los cuatro juegos no se pisan entre sí`, () => {
    for (const other of manifests) {
      configureHistory({ key: historyKeyFor(other), game: other.id });
      recordBattleResult(date, day({ result: other.id === game ? 'won' : 'lost' }));
    }
    setup();
    assert.equal(loadHistory().days[date].result, 'won');
    assert.equal(loadHistory().game, game);
  });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
