#!/usr/bin/env node
/**
 * Tests de exportar/importar el progreso (paso 9): runner/progress-transfer.js (lógica) y
 * shell/progress-store.js (localStorage + disco, copia de seguridad y deshacer), sobre los
 * cuatro dailies.
 * Run: node scripts/test-progress-transfer.mjs
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const store = new Map();
let quotaFull = false;
let failKeys = new Set(); // claves cuya escritura falla (localStorage lleno a mitad)
let failWrite = () => false; // o una función (clave) => true para fallar a voluntad
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (quotaFull || failKeys.has(k) || failWrite(k)) throw new Error('QuotaExceededError');
    store.set(k, String(v));
  },
  removeItem: (k) => { store.delete(k); },
  clear: () => { store.clear(); },
};

const {
  PROGRESS_FORMAT, PROGRESS_VERSION, MAX_PROGRESS_BYTES, ProgressError,
  buildProgressFile, parseProgressFile, planGameImport, planImport, mergeImportedHistory, normalizeStats,
  progressFileName,
} = await import('../runner/progress-transfer.js');
const { createProgressStore, gamesFromCatalog, BACKUP_KEY } = await import('../shell/progress-store.js');
const { emptyHistory, historyKeyFor, HISTORY_VERSION } = await import('../runner/history.js');
const historyStore = await import('../runner/history-store.js');

let passed = 0;
let failed = 0;
const quietWarn = console.warn;
const quietError = console.error;

async function test(name, fn) {
  store.clear();
  quotaFull = false;
  failKeys = new Set();
  failWrite = () => false;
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
    console.warn = quietWarn;
    console.error = quietError;
  }
}

// Los dailies salen de games/*: un juego nuevo entra en los tests solo con su manifest.
const gamesDir = new URL('../games/', import.meta.url);
const manifests = readdirSync(gamesDir, { withFileTypes: true }).filter((d) => d.name !== 'mundodecampeones')
  .filter((d) => d.isDirectory())
  .map((d) => JSON.parse(readFileSync(new URL(`${d.name}/game.manifest.json`, gamesDir), 'utf8')));
const catalog = manifests.map((manifest) => ({ id: manifest.id, name: manifest.name, manifest }));
const games = gamesFromCatalog(catalog);
assert.ok(games.length >= 4, 'los cuatro dailies');

const TODAY = '2026-12-12';
const ROM = 'a'.repeat(64);
const team = (base = 1) => Array.from({ length: 6 }, (_, i) => ({
  id: base + i, level: 100, item: false, moves: [1, 2], personality: 1000 + i, otId: 7, shiny: null,
}));
const day = (result, at, extra = {}) => ({
  mode: 'daily', result, end: 'battle', at, content: '0.1.0', rom: ROM, team: team(), teamSource: 'rom', ...extra,
});
const hist = (game, days, pending = null) => ({ v: HISTORY_VERSION, game, days, pending });
const stats = (wins, losses, lastPlayed, extra = {}) => ({
  wins, losses, winStreak: 0, dayStreak: 1, lastPlayed, lastResult: lastPlayed ? 'won' : null, pending: null, ...extra,
});
const at = (date, hour = 10) => Date.parse(`${date}T${String(hour).padStart(2, '0')}:00:00Z`);
const localState = (game, s, h) => ({ stats: s ? normalizeStats(s) : null, history: h, blocked: null });

function memoryDisk(initial = {}, { failLoad = false, failSave = false } = {}) {
  const data = new Map(Object.entries(initial).map(([k, v]) => [k, structuredClone(v)]));
  const ctl = { failSave };
  return {
    data,
    ctl,
    disk: {
      load: async (key) => {
        if (failLoad) throw new Error('timeout');
        return data.has(key) ? structuredClone(data.get(key)) : null;
      },
      save: async (key, value) => {
        if (ctl.failSave === true || (ctl.failSave instanceof Set && ctl.failSave.has(key))) throw new Error('disk full');
        data.set(key, structuredClone(value));
      },
    },
  };
}
const readLocal = (key) => JSON.parse(store.get(key));

// --- Archivo

await test('exportar: stats e historial por juego, @ normalizado, sin id de dispositivo ni ranking', () => {
  const file = buildProgressFile({
    games: games.map((g, i) => ({
      id: g.id,
      stats: stats(i + 1, 0, '2026-12-10'),
      history: hist(g.id, { '2026-12-10': day('won', at('2026-12-10')) }),
    })),
    instagram: '@Hortelano.Fan',
    launcher: '0.5.0',
    now: new Date('2026-12-12T18:00:00Z'),
  });
  assert.equal(file.format, PROGRESS_FORMAT);
  assert.equal(file.v, PROGRESS_VERSION);
  assert.equal(file.instagram, 'hortelano.fan');
  assert.equal(file.exportedAt, '2026-12-12T18:00:00.000Z');
  assert.deepEqual(Object.keys(file.games).sort(), games.map((g) => g.id).sort());
  for (const g of games) {
    assert.deepEqual(Object.keys(file.games[g.id]).sort(), ['history', 'stats']);
    assert.equal(file.games[g.id].history.game, g.id);
  }
  const text = JSON.stringify(file);
  assert.ok(!/device|ranking|avatar|cache/i.test(text), 'solo datos locales');
  assert.equal(progressFileName('2026-12-12'), 'hortelanos-daily-progreso-2026-12-12.json');
});

await test('resumen del combate: viaja al exportar, importar y en el espejo de disco', async () => {
  const fight = { turns: 11, alive: 0, rivals: 4 };
  const mine = hist('dailyred', { '2026-12-01': day('lost', at('2026-12-01')) });
  const theirs = hist('dailyred', { '2026-12-01': day('lost', at('2026-12-01'), { fight }), '2026-12-02': day('won', at('2026-12-02'), { fight: { turns: 7, alive: 5, rivals: 6 } }) });
  const file = parseProgressFile(JSON.stringify(buildProgressFile({ games: [{ id: 'dailyred', stats: stats(1, 1, '2026-12-02'), history: theirs }] })));
  const plan = planImport({ file, local: { dailyred: localState('dailyred', null, mine) }, catalog, today: TODAY }).games[0];
  assert.equal(plan.changed, true);
  assert.deepEqual(plan.history.after.days['2026-12-01'].fight, fight, 'el mismo combate se completa');
  assert.equal(plan.history.after.days['2026-12-02'].fight.rivals, 6);
  const key = 'hortelano:dailyred:history';
  const bag = memoryDisk({ [key]: theirs });
  historyStore.configureHistory({ key, game: 'dailyred', diskMirror: { load: () => bag.disk.load(key), save: (h) => bag.disk.save(key, h) } });
  store.set(key, JSON.stringify(mine));
  await historyStore.hydrateHistoryFromDisk();
  await historyStore.flushHistory();
  assert.deepEqual(readLocal(key).days['2026-12-01'].fight, fight);
  assert.deepEqual(bag.data.get(key).days['2026-12-01'].fight, fight);
});

await test('exportar: los juegos sin nada se omiten; un @ no válido queda en null', () => {
  const file = buildProgressFile({
    games: [
      { id: 'dailyred', stats: stats(0, 0, null), history: emptyHistory('dailyred') },
      { id: 'dailygold', stats: null, history: null },
      { id: 'dailycintia', stats: stats(0, 1, '2026-12-01'), history: null },
    ],
    instagram: 'no vale con espacios',
  });
  assert.deepEqual(Object.keys(file.games), ['dailycintia']);
  assert.equal(file.instagram, null);
});

await test('leer archivo: rechaza lo que no es un progreso o es de una versión más nueva', () => {
  const code = (input) => { try { parseProgressFile(input); return 'ok'; } catch (err) { assert.ok(err instanceof ProgressError); return err.code; } };
  assert.equal(code('{no es json'), 'not-json');
  assert.equal(code(JSON.stringify({ format: 'otra-cosa', v: 1, games: {} })), 'not-progress');
  assert.equal(code(JSON.stringify([1, 2])), 'not-progress');
  assert.equal(code(JSON.stringify({ format: PROGRESS_FORMAT, games: {} })), 'bad-version');
  assert.equal(code(JSON.stringify({ format: PROGRESS_FORMAT, v: PROGRESS_VERSION + 1, games: {} })), 'newer-version');
  assert.equal(code(JSON.stringify({ format: PROGRESS_FORMAT, v: 1, games: [] })), 'no-games');
  assert.equal(code(' '.repeat(MAX_PROGRESS_BYTES + 1)), 'too-large');
  assert.equal(code(JSON.stringify({ format: PROGRESS_FORMAT, v: 1, games: {} })), 'ok');
});

// --- Fusión del historial, en los cuatro juegos

for (const g of games) {
  await test(`[${g.id}] unión de fechas: añade los días que faltan y gana el intento que empezó antes`, () => {
    const local = hist(g.id, {
      '2026-12-01': day('won', at('2026-12-01', 9)),
      '2026-12-02': day('lost', at('2026-12-02', 20)),
    });
    const file = hist(g.id, {
      '2026-12-02': day('won', at('2026-12-02', 8), { team: team(50) }), // empezó antes: gana
      '2026-12-01': day('lost', at('2026-12-01', 12)), // empezó después: pierde
      '2026-12-03': day('won', at('2026-12-03')),
    });
    const { history, report } = mergeImportedHistory(local, file, TODAY);
    assert.deepEqual(report.added, ['2026-12-03']);
    assert.deepEqual(report.conflicts.map((c) => [c.date, c.winner]), [['2026-12-01', 'local'], ['2026-12-02', 'file']]);
    assert.equal(history.days['2026-12-01'].result, 'won');
    assert.equal(history.days['2026-12-02'].result, 'won');
    assert.equal(history.days['2026-12-02'].team[0].id, 50);
    assert.deepEqual(Object.keys(history.days), ['2026-12-01', '2026-12-02', '2026-12-03']);
  });

  await test(`[${g.id}] combate a medias del archivo: cuenta como intento (derrota por abandono con su hora y equipo)`, () => {
    const local = hist(g.id, { '2026-12-05': day('won', at('2026-12-05', 18)) });
    const pendingDay = { date: '2026-12-05', at: at('2026-12-05', 7), content: '0.1.0', rom: ROM, team: team(80), teamSource: 'rom' };
    const file = hist(g.id, {}, pendingDay);
    const { history, report } = mergeImportedHistory(local, file, TODAY);
    // El del archivo empezó antes: ese es el intento del día.
    assert.deepEqual(report.abandoned, [{ date: '2026-12-05', side: 'file' }]);
    assert.equal(report.conflicts[0].winner, 'file');
    assert.deepEqual(history.days['2026-12-05'], {
      mode: 'daily', result: 'lost', end: 'abandoned', at: pendingDay.at, content: '0.1.0', rom: ROM, team: team(80), teamSource: 'rom',
    });
    assert.equal(history.pending, null);
  });

  await test(`[${g.id}] combate a medias de este PC (día pasado): cuenta como intento y no lo borra un día posterior del archivo`, () => {
    const local = hist(g.id, {}, { date: '2026-12-06', at: at('2026-12-06'), content: '0.1.0', rom: ROM, team: team(), teamSource: 'rom' });
    const file = hist(g.id, { '2026-12-08': day('won', at('2026-12-08')) });
    const { history, report } = mergeImportedHistory(local, file, TODAY);
    assert.equal(history.days['2026-12-06'].end, 'abandoned');
    assert.equal(history.days['2026-12-06'].at, at('2026-12-06'));
    assert.ok(history.days['2026-12-08']);
    assert.equal(history.pending, null);
    assert.deepEqual(report.abandoned, [{ date: '2026-12-06', side: 'local' }]);
  });

  await test(`[${g.id}] combate de hoy a medias en este PC frente a un día de hoy del archivo`, () => {
    const pending = { date: TODAY, at: at(TODAY, 12), content: '0.1.0', rom: ROM, team: team(), teamSource: 'rom' };
    const local = hist(g.id, {}, pending);
    // El archivo empezó antes: gana y el pendiente sobra.
    let r = mergeImportedHistory(local, hist(g.id, { [TODAY]: day('won', at(TODAY, 9)) }), TODAY);
    assert.equal(r.history.days[TODAY].result, 'won');
    assert.equal(r.history.pending, null);
    assert.equal(r.report.conflicts[0].winner, 'file');
    // El archivo empezó después: se queda el pendiente (quizá el combate sigue en otra ventana).
    r = mergeImportedHistory(local, hist(g.id, { [TODAY]: day('won', at(TODAY, 15)) }), TODAY);
    assert.equal(r.history.days[TODAY], undefined);
    assert.deepEqual(r.history.pending, pending);
    assert.equal(r.report.conflicts[0].winner, 'local');
    // Hora desconocida en el archivo: pierde frente a una conocida.
    r = mergeImportedHistory(local, hist(g.id, { [TODAY]: day('won', null) }), TODAY);
    assert.deepEqual(r.history.pending, pending);
  });
}

await test('hora desconocida: pierde frente a una conocida; mismo resultado completa el equipo que faltaba', () => {
  const local = hist('dailyred', { '2026-11-30': day('won', null, { team: null, teamSource: null, end: 'migrated' }) });
  const file = hist('dailyred', { '2026-11-30': day('won', at('2026-11-30')) });
  const { history, report } = mergeImportedHistory(local, file, TODAY);
  assert.equal(report.conflicts[0].winner, 'file');
  assert.equal(history.days['2026-11-30'].at, at('2026-11-30'));
  // Al revés: el local con hora gana, y su equipo vacío se completa con el del archivo.
  const r = mergeImportedHistory(
    hist('dailyred', { '2026-11-30': day('won', at('2026-11-30'), { team: null, teamSource: null }) }),
    hist('dailyred', { '2026-11-30': day('won', at('2026-11-30', 20)) }),
    TODAY,
  );
  assert.equal(r.report.conflicts[0].winner, 'local');
  assert.equal(r.report.conflicts[0].teamFromOther, true);
  assert.deepEqual(r.history.days['2026-11-30'].team, team());
});

await test('el aviso «con el equipo del otro intento» solo sale si se copió el equipo (no por la variante o el final)', () => {
  const r = mergeImportedHistory(
    hist('dailyred', { '2026-11-30': day('won', at('2026-11-30')) }),
    hist('dailyred', { '2026-11-30': day('won', at('2026-11-30'), { rival: { v: 'pt' }, final: { turns: 9, hp: null } }) }),
    TODAY,
  );
  const kept = r.history.days['2026-11-30'];
  assert.deepEqual(kept.rival, { v: 'pt' }, 'mismo combate: llega la variante');
  assert.equal(kept.final.turns, 9);
  assert.equal(r.report.conflicts[0].teamFromOther, false);
});

await test('días del archivo posteriores a hoy en este PC: se ignoran con aviso', () => {
  const plan = planGameImport({
    gameId: 'dailygold',
    local: localState('dailygold', null, null),
    incoming: { stats: null, history: hist('dailygold', { '2026-12-13': day('won', at('2026-12-13')), '2026-12-11': day('won', at('2026-12-11')) }) },
    today: TODAY,
  });
  assert.deepEqual(Object.keys(plan.history.after.days), ['2026-12-11']);
  assert.deepEqual(plan.history.ignoredFuture, ['2026-12-13']);
  assert.ok(plan.warnings.some((w) => /posterior a hoy/.test(w)));
});

// --- Plan por juego: normalizar y rechazar

await test('rechaza el historial de otro juego o de una versión más nueva; y si el local no se puede tocar', () => {
  const wrong = planGameImport({ gameId: 'dailyred', local: localState('dailyred', null, null), incoming: { stats: stats(1, 0, '2026-12-01'), history: hist('dailygold', {}) }, today: TODAY });
  assert.equal(wrong.ok, false);
  assert.match(wrong.reason, /otro juego/);
  const newer = planGameImport({ gameId: 'dailyred', local: localState('dailyred', null, null), incoming: { stats: null, history: { v: HISTORY_VERSION + 1, game: 'dailyred', days: {} } }, today: TODAY });
  assert.equal(newer.ok, false);
  assert.match(newer.reason, /más nueva/);
  const blocked = planGameImport({ gameId: 'dailyred', local: { stats: null, history: null, blocked: new Error('Historial de una versión más nueva (v3).') }, incoming: { stats: null, history: hist('dailyred', {}) }, today: TODAY });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.changed, false);
});

await test('normaliza antes de fusionar: días mal formados se avisan y se ignoran; historial v1 se migra', () => {
  const plan = planGameImport({
    gameId: 'dailysteven',
    local: localState('dailysteven', null, null),
    incoming: {
      stats: null,
      history: {
        v: 1,
        game: 'dailysteven',
        days: {
          '2026-12-01': { result: 'won', end: 'battle', at: at('2026-12-01'), content: '0.1.11', team: [{ id: 213, name: 'SHUCKLE', icon: null, level: 100, item: { id: 472, name: 'RESTOS' }, moves: [{ id: 360, name: 'GIRO BOLA' }] }], teamSource: 'rom' },
          '2026-13-40': { result: 'won' },
          '2026-12-02': { result: 'empate' },
        },
        pending: null,
      },
    },
    today: TODAY,
  });
  assert.equal(plan.ok, true);
  assert.deepEqual(Object.keys(plan.history.after.days), ['2026-12-01']);
  assert.equal(plan.history.after.days['2026-12-01'].team[0].item, 472); // v1 → v2
  assert.ok(plan.warnings.some((w) => /2 día\(s\) del archivo no se pudieron leer/.test(w)));
});

// --- stats: pickRicherStats, sin recalcular

await test('stats: se queda la copia con más progreso; los contadores no se recalculan desde el historial', () => {
  const local = localState('dailycintia', stats(3, 1, '2026-12-10'), hist('dailycintia', { '2026-12-10': day('won', at('2026-12-10')) }));
  // El archivo trae más combates: gana el archivo.
  let plan = planGameImport({ gameId: 'dailycintia', local, incoming: { stats: stats(10, 2, '2026-12-09'), history: null }, today: TODAY });
  assert.equal(plan.stats.chosen, 'file');
  assert.equal(plan.stats.after.wins, 10);
  // El archivo trae menos combates pero días nuevos: stats de este PC, historial unido.
  plan = planGameImport({ gameId: 'dailycintia', local, incoming: { stats: stats(1, 0, '2026-12-11'), history: hist('dailycintia', { '2026-12-11': day('won', at('2026-12-11')) }) }, today: TODAY });
  assert.equal(plan.stats.chosen, 'local');
  assert.equal(plan.stats.after.wins, 3); // no se suma el día importado
  assert.deepEqual(plan.history.added, ['2026-12-11']);
  assert.equal(plan.changed, true);
  // Stats no válidas: se avisan y se ignoran.
  plan = planGameImport({ gameId: 'dailycintia', local, incoming: { stats: 'basura', history: null }, today: TODAY });
  assert.ok(plan.warnings.some((w) => /estadísticas del archivo no son válidas/.test(w)));
  assert.equal(plan.changed, false);
});

await test('aviso: hoy ya se jugó en el otro PC pero los contadores de este PC no lo saben', () => {
  const local = localState('dailyred', stats(5, 0, '2026-12-11'), hist('dailyred', {}));
  const plan = planGameImport({ gameId: 'dailyred', local, incoming: { stats: stats(1, 0, TODAY), history: hist('dailyred', { [TODAY]: day('won', at(TODAY)) }) }, today: TODAY });
  assert.equal(plan.stats.chosen, 'local');
  assert.ok(plan.warnings.some((w) => /Hoy ya se jugó en el otro PC/.test(w)));
});

// --- Plan completo

await test('plan: juego desconocido y @ distinto se avisan; importar lo mismo que hay no cambia nada', () => {
  const local = Object.fromEntries(games.map((g) => [g.id, localState(g.id, stats(2, 1, '2026-12-10'), hist(g.id, { '2026-12-10': day('won', at('2026-12-10')) }))]));
  const exported = buildProgressFile({ games: games.map((g) => ({ id: g.id, ...local[g.id] })), instagram: 'otro_pc' });
  exported.games.dailyfuturo = { stats: stats(1, 0, '2026-12-01'), history: null };
  const file = parseProgressFile(JSON.stringify(exported));
  const plan = planImport({ file, local, catalog, today: TODAY, localInstagram: 'este_pc' });
  assert.equal(plan.hasChanges, false);
  assert.equal(plan.games.length, games.length);
  assert.ok(plan.warnings.some((w) => /dailyfuturo/.test(w)));
  assert.ok(!plan.warnings.some((w) => /@otro_pc/.test(w)), 'el @ va en su propio aviso, no entre los avisos');
  assert.equal(plan.instagram.file, 'otro_pc');
  assert.equal(plan.instagram.local, 'este_pc');
  assert.match(plan.instagram.notice, /@otro_pc no se ha activado en este PC: aquí sigue @este_pc/);
  assert.match(plan.instagram.notice, /rechazaría/);
  assert.match(plan.instagram.notice, /no se pierden/);
  const noLocal = planImport({ file, local, catalog, today: TODAY, localInstagram: null });
  assert.match(noLocal.instagram.notice, /^@otro_pc no se ha activado en este PC\. /);
  const same = planImport({ file, local, catalog, today: TODAY, localInstagram: 'otro_pc' });
  assert.equal(same.instagram.notice, null, 'mismo @ en los dos: nada que avisar');
});

await test('importar dos veces el mismo archivo: la segunda no cambia nada', () => {
  const local = { dailygold: localState('dailygold', stats(1, 0, '2026-12-01'), hist('dailygold', { '2026-12-01': day('won', at('2026-12-01')) })) };
  const file = parseProgressFile(buildProgressFile({ games: [{ id: 'dailygold', stats: stats(4, 0, '2026-12-04'), history: hist('dailygold', { '2026-12-04': day('won', at('2026-12-04')) }, { date: '2026-12-05', at: at('2026-12-05'), content: null, rom: null, team: null, teamSource: null }) }] }));
  const first = planImport({ file, local, catalog, today: TODAY });
  assert.equal(first.hasChanges, true);
  const g = first.games[0];
  const after = { dailygold: localState('dailygold', g.stats.after, g.history.after) };
  const second = planImport({ file, local: after, catalog, today: TODAY });
  assert.equal(second.hasChanges, false);
});

// --- Guardado: localStorage + disco, copia y deshacer

const gold = games.find((g) => g.id === 'dailygold');

await test('gamesFromCatalog: claves de stats e historial de los cuatro, y de un daily nuevo solo con su manifest', () => {
  for (const m of manifests) {
    const g = games.find((x) => x.id === m.id);
    assert.equal(g.statsKey, m.client.statsKey);
    assert.equal(g.historyKey, historyKeyFor(m));
  }
  const nuevo = gamesFromCatalog([{ manifest: { id: 'dailynuevo', name: 'Daily Nuevo', client: { statsKey: 'hortelano:dailynuevo:stats' } } }]);
  assert.deepEqual(nuevo, [{ id: 'dailynuevo', name: 'Daily Nuevo', statsKey: 'hortelano:dailynuevo:stats', historyKey: 'hortelano:dailynuevo:history' }]);
});

for (const g of games) {
  await test(`[${g.id}] leer: une localStorage y disco como al arrancar el runner`, async () => {
    store.set(g.statsKey, JSON.stringify(stats(1, 0, '2026-12-01')));
    store.set(g.historyKey, JSON.stringify(hist(g.id, { '2026-12-01': day('won', at('2026-12-01')) })));
    const { disk } = memoryDisk({
      [g.statsKey]: stats(5, 2, '2026-12-03'),
      [g.historyKey]: hist(g.id, { '2026-12-03': day('lost', at('2026-12-03')) }),
    });
    const now = await createProgressStore({ disk }).readGame(g);
    assert.equal(now.stats.wins, 5);
    assert.deepEqual(Object.keys(now.history.days), ['2026-12-01', '2026-12-03']);
    assert.equal(now.diskError, null);
  });

  await test(`[${g.id}] leer para el Hall of Fame: avisa si el disco falla o el historial es más nuevo`, async () => {
    const { readWarnings } = await import('../runner/hall-of-fame.js');
    store.set(g.historyKey, JSON.stringify(hist(g.id, { '2026-12-01': day('won', at('2026-12-01')) })));
    const failing = { load: async () => { throw new Error('disco roto'); }, save: async () => {} };
    const broken = await createProgressStore({ disk: failing }).readGame(g);
    assert.ok(broken.diskError, 'el error del disco llega a quien lee');
    assert.deepEqual(Object.keys(broken.history.days), ['2026-12-01'], 'y se muestra lo local');
    const w1 = readWarnings([{ name: g.name, ...broken }]);
    assert.equal(w1.length, 1);
    assert.match(w1[0], new RegExp(`copia en disco de ${g.name}`));
    store.set(g.historyKey, JSON.stringify({ v: 99, game: g.id, days: {} }));
    const newer = await createProgressStore({}).readGame(g);
    assert.ok(newer.blocked);
    const w2 = readWarnings([{ name: g.name, ...newer }]);
    assert.match(w2[0], /versión más nueva del launcher/);
    assert.deepEqual(readWarnings([{ name: g.name, diskError: null, blocked: null }]), [], 'sin problemas, sin aviso');
  });

  await test(`[${g.id}] importar, guardar copia y deshacer: vuelve exactamente a lo de antes (local y disco)`, async () => {
    const before = { s: stats(1, 0, '2026-12-01'), h: hist(g.id, { '2026-12-01': day('won', at('2026-12-01')) }) };
    store.set(g.statsKey, JSON.stringify(before.s));
    store.set(g.historyKey, JSON.stringify(before.h));
    const { disk, data } = memoryDisk({ [g.statsKey]: before.s, [g.historyKey]: before.h });
    const progress = createProgressStore({ disk });
    const file = parseProgressFile(JSON.stringify(buildProgressFile({ games: [{ id: g.id, stats: stats(9, 0, '2026-12-09'), history: hist(g.id, { '2026-12-09': day('won', at('2026-12-09')) }) }] })));
    const plan = planImport({ file, local: await progress.readAll(games), catalog, today: TODAY });
    const res = await progress.applyImport(plan, games);
    assert.deepEqual(res.applied, [g.id]);
    assert.equal(readLocal(g.statsKey).wins, 9);
    assert.deepEqual(Object.keys(readLocal(g.historyKey).days), ['2026-12-01', '2026-12-09']);
    assert.deepEqual(data.get(g.historyKey), readLocal(g.historyKey));
    assert.ok(store.has(BACKUP_KEY) && data.has(BACKUP_KEY));
    assert.equal((await progress.checkUndo(games)).ok, true);
    const undo = await progress.undoImport(games);
    assert.equal(undo.ok, true);
    assert.deepEqual(readLocal(g.statsKey), normalizeStats(before.s));
    assert.deepEqual(readLocal(g.historyKey), before.h);
    assert.deepEqual(data.get(g.statsKey), normalizeStats(before.s));
    assert.deepEqual(data.get(g.historyKey), before.h);
    assert.equal(await progress.loadBackup(), null);
  });
}

await test('deshacer: no se permite si se ha jugado después de importar (borraría esa partida)', async () => {
  const { disk } = memoryDisk();
  const progress = createProgressStore({ disk });
  const file = parseProgressFile(JSON.stringify(buildProgressFile({ games: [{ id: 'dailygold', stats: stats(2, 0, '2026-12-02'), history: hist('dailygold', { '2026-12-02': day('won', at('2026-12-02')) }) }] })));
  await progress.applyImport(planImport({ file, local: await progress.readAll(games), catalog, today: TODAY }), games);
  // El runner registra hoy (como lo hace history-store.js) sobre lo importado.
  historyStore.configureHistory({ key: gold.historyKey, game: 'dailygold' });
  historyStore.startBattle(TODAY, { at: at(TODAY), content: '0.1.17', team: team(), teamSource: 'rom', rom: ROM });
  historyStore.recordBattleResult(TODAY, { result: 'won', end: 'battle' });
  assert.deepEqual(Object.keys(historyStore.loadHistory().days), ['2026-12-02', TODAY]); // ve lo importado
  const check = await progress.checkUndo(games);
  assert.equal(check.ok, false);
  assert.deepEqual(check.changed, ['dailygold']);
  const undo = await progress.undoImport(games);
  assert.equal(undo.ok, false);
  assert.ok(readLocal(gold.historyKey).days[TODAY], 'la partida de hoy sigue');
});

await test('disco ilegible: readGame lo dice (la interfaz no importa); sin escritorio no hay disco', async () => {
  const { disk } = memoryDisk({}, { failLoad: true });
  const now = await createProgressStore({ disk }).readGame(gold);
  assert.ok(now.diskError);
  const browser = await createProgressStore({ disk: null }).readGame(gold);
  assert.equal(browser.diskError, null);
});

await test('si la copia de seguridad no se puede guardar, no se importa nada', async () => {
  store.set(gold.statsKey, JSON.stringify(stats(1, 0, '2026-12-01')));
  const { disk } = memoryDisk({}, { failSave: true });
  const progress = createProgressStore({ disk });
  const file = parseProgressFile(JSON.stringify(buildProgressFile({ games: [{ id: 'dailygold', stats: stats(7, 0, '2026-12-07'), history: null }] })));
  const plan = planImport({ file, local: await progress.readAll(games), catalog, today: TODAY });
  await assert.rejects(() => progress.applyImport(plan, games));
  assert.equal(readLocal(gold.statsKey).wins, 1);
  assert.equal(store.has(BACKUP_KEY), false);
});

await test('stats del archivo con más combates pero más antiguas: se conserva que hoy ya se jugó aquí (y el combate a medias)', () => {
  const local = { dailygold: localState('dailygold', stats(5, 0, TODAY, { lastResult: 'won' }), hist('dailygold', { [TODAY]: day('won', at(TODAY)) })) };
  const file = parseProgressFile(JSON.stringify(buildProgressFile({ games: [{ id: 'dailygold', stats: stats(10, 2, '2026-12-09', { lastResult: 'lost' }), history: hist('dailygold', { '2026-12-09': day('lost', at('2026-12-09')) }) }] })));
  const g = planImport({ file, local, catalog, today: TODAY }).games[0];
  assert.equal(g.stats.after.wins, 10, 'los contadores son los del archivo');
  assert.equal(g.stats.after.losses, 2);
  assert.equal(g.stats.after.lastPlayed, TODAY, 'hoy ya jugado en este PC: no se puede volver a jugar');
  assert.equal(g.stats.after.lastResult, 'won');
  assert.ok(g.warnings.some((w) => /se conserva que en este PC se jugó por última vez el 2026-12-12/.test(w)));

  const midBattle = { dailygold: localState('dailygold', stats(5, 0, '2026-12-11', { pending: TODAY }), hist('dailygold', { '2026-12-11': day('won', at('2026-12-11')) }, { date: TODAY, at: at(TODAY), content: null, rom: null, team: null, teamSource: null })) };
  const g2 = planImport({ file, local: midBattle, catalog, today: TODAY }).games[0];
  assert.equal(g2.stats.after.pending, TODAY, 'el combate de hoy a medias sigue pendiente (se cerrará como abandono si no acaba)');
  assert.equal(g2.stats.after.lastPlayed, '2026-12-11');
});

await test('importar falla a mitad (localStorage lleno en el segundo juego): todo vuelve como estaba y no queda copia', async () => {
  const [g1, g2] = games;
  const before1 = { s: stats(1, 0, '2026-12-01'), h: hist(g1.id, { '2026-12-01': day('won', at('2026-12-01')) }) };
  const before2 = { s: stats(2, 0, '2026-12-02'), h: hist(g2.id, { '2026-12-02': day('won', at('2026-12-02')) }) };
  store.set(g1.statsKey, JSON.stringify(before1.s)); store.set(g1.historyKey, JSON.stringify(before1.h));
  store.set(g2.statsKey, JSON.stringify(before2.s)); store.set(g2.historyKey, JSON.stringify(before2.h));
  const { disk, data } = memoryDisk({ [g1.statsKey]: before1.s, [g1.historyKey]: before1.h, [g2.statsKey]: before2.s, [g2.historyKey]: before2.h });
  const progress = createProgressStore({ disk });
  const file = parseProgressFile(JSON.stringify(buildProgressFile({ games: [g1, g2].map((g) => ({ id: g.id, stats: stats(9, 0, '2026-12-09'), history: hist(g.id, { '2026-12-09': day('won', at('2026-12-09')) }) })) })));
  const plan = planImport({ file, local: await progress.readAll(games), catalog, today: TODAY });
  failKeys = new Set([g2.historyKey]);
  await assert.rejects(() => progress.applyImport(plan, games), /Quota/);
  failKeys = new Set();
  assert.deepEqual(readLocal(g1.statsKey), normalizeStats(before1.s));
  assert.deepEqual(readLocal(g1.historyKey), before1.h);
  assert.deepEqual(readLocal(g2.statsKey), normalizeStats(before2.s), 'el juego que falló a medias también vuelve');
  assert.deepEqual(data.get(g1.historyKey), before1.h);
  assert.equal(store.has(BACKUP_KEY), false);
  assert.equal(await progress.loadBackup(), null);
});

await test('importar falla a mitad y volver atrás también falla: queda la copia y se puede deshacer', async () => {
  const [g1, g2] = games;
  const before1 = { s: stats(1, 0, '2026-12-01'), h: hist(g1.id, { '2026-12-01': day('won', at('2026-12-01')) }) };
  store.set(g1.statsKey, JSON.stringify(before1.s)); store.set(g1.historyKey, JSON.stringify(before1.h));
  const { disk } = memoryDisk({ [g1.statsKey]: before1.s, [g1.historyKey]: before1.h });
  const progress = createProgressStore({ disk });
  const file = parseProgressFile(JSON.stringify(buildProgressFile({ games: [g1, g2].map((g) => ({ id: g.id, stats: stats(9, 0, '2026-12-09'), history: hist(g.id, { '2026-12-09': day('won', at('2026-12-09')) }) })) })));
  const plan = planImport({ file, local: await progress.readAll(games), catalog, today: TODAY });
  // El primer juego se escribe; el segundo falla en el historial; volver atrás sus stats
  // (segunda escritura de esa clave) también falla.
  let g2StatsWrites = 0;
  failWrite = (k) => k === g2.historyKey || (k === g2.statsKey && ++g2StatsWrites > 1);
  await assert.rejects(() => progress.applyImport(plan, games));
  failWrite = () => false;
  assert.ok(store.has(BACKUP_KEY), 'la copia se queda');
  failKeys = new Set();
  const check = await progress.checkUndo(games);
  assert.equal(check.ok, true, `juegos como antes o como se escribieron: ${check.changed}`);
  assert.equal((await progress.undoImport(games)).ok, true);
  assert.deepEqual(readLocal(g1.historyKey), before1.h);
});

await test('deshacer con el disco fallando: no se da por hecho y se puede repetir; lo importado no vuelve', async () => {
  const before = { s: stats(1, 0, '2026-12-01'), h: hist('dailygold', { '2026-12-01': day('won', at('2026-12-01')) }) };
  store.set(gold.statsKey, JSON.stringify(before.s)); store.set(gold.historyKey, JSON.stringify(before.h));
  const { disk, ctl } = memoryDisk({ [gold.statsKey]: before.s, [gold.historyKey]: before.h });
  const progress = createProgressStore({ disk });
  const file = parseProgressFile(JSON.stringify(buildProgressFile({ games: [{ id: 'dailygold', stats: stats(9, 0, '2026-12-09'), history: hist('dailygold', { '2026-12-09': day('won', at('2026-12-09')) }) }] })));
  await progress.applyImport(planImport({ file, local: await progress.readAll(games), catalog, today: TODAY }), games);
  ctl.failSave = new Set([gold.historyKey]);
  const first = await progress.undoImport(games);
  assert.equal(first.ok, false);
  assert.equal(first.incomplete, true);
  assert.ok(await progress.loadBackup(), 'la copia sigue para repetir');
  ctl.failSave = false;
  const second = await progress.undoImport(games);
  assert.equal(second.ok, true);
  const now = await createProgressStore({ disk }).readGame(gold);
  assert.deepEqual(Object.keys(now.history.days), ['2026-12-01'], 'al unir local y disco no reaparece lo importado');
  assert.equal(now.stats.wins, 1);
});

await test('historial local de una versión más nueva (launcher anterior): ese juego no se importa', async () => {
  store.set(gold.historyKey, JSON.stringify({ v: HISTORY_VERSION + 1, game: 'dailygold', days: {} }));
  const progress = createProgressStore();
  const local = await progress.readAll(games);
  assert.ok(local.dailygold.blocked);
  const file = parseProgressFile(JSON.stringify(buildProgressFile({ games: [{ id: 'dailygold', stats: stats(7, 0, '2026-12-07'), history: hist('dailygold', { '2026-12-07': day('won', at('2026-12-07')) }) }] })));
  const plan = planImport({ file, local, catalog, today: TODAY });
  assert.equal(plan.games[0].ok, false);
  assert.equal(plan.hasChanges, false);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
