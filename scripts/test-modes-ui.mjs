#!/usr/bin/env node
// Interfaz de los modos (daily | lloron): qué se ofrece, tarjeta de compartir, ranking.
// Lógica pura (sin DOM): runner/game-mode.js, mode-state.js, mode-picker.js, hall-of-fame.js,
// share-card.js. Los cuatro dailies salen de games/*.
// Run: node scripts/test-modes-ui.mjs
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const { hallOfFame } = await import('../runner/hall-of-fame.js');
const { HISTORY_VERSION, normalizeHistory, dayKey } = await import('../runner/history.js');
const { cardModel, cardFileName } = await import('../runner/share-card.js');
const { teamReaderFor } = await import('../runner/history-team.js');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL ${name}`);
    console.error(err);
  }
}

const games = readdirSync(new URL('../games/', import.meta.url), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => JSON.parse(readFileSync(new URL(`../games/${d.name}/game.manifest.json`, import.meta.url), 'utf8')))
  .map((m) => (teamReaderFor(m) ? m : { ...m, archive: { format: 'steven-expansion-v1', symbols: 'archive/symbols.json' } }));

const mon = (id) => ({ id, level: 100, item: false, moves: [1, 2, 3, 4], personality: 0x88888888, otId: 0x12345678, shiny: null });
const team = (ids = [6, 9, 3, 25, 130, 149]) => ids.map(mon);
const at = (date) => Date.parse(`${date}T10:00:00Z`);
const DATE = '2026-12-12';
const day = (result, mode, extra = {}) => ({ mode, result, end: 'battle', at: at(DATE), content: null, rom: null, team: team(), teamSource: 'rom', ...extra });

for (const manifest of games) {
  const g = manifest.id;
  const gameInfo = { id: g, name: manifest.name, boss: manifest.client.bossLabel };
  const history = normalizeHistory({
    v: HISTORY_VERSION,
    game: g,
    days: {
      [DATE]: day('won', 'daily', { dayNumber: 2, streak: 2 }),
      [dayKey(DATE, 'lloron')]: day('won', 'lloron', { dayNumber: 77, streak: 40 }),
      '2026-12-13': day('lost', 'daily'),
    },
    pending: null,
  }, g);

  await test(`[${g}] tarjeta de lloron: dice «Modo llorón», sin día ni racha, y otro nombre de archivo`, () => {
    const hof = hallOfFame(history, manifest, null, { mode: 'lloron' });
    assert.equal(hof.entries.length, 1);
    assert.equal(hof.entries[0].mode, 'lloron');
    const model = cardModel(hof.entries[0], { game: gameInfo, instagram: null });
    assert.equal(model.banner, 'MODO LLORÓN');
    assert.equal(model.streak, null, 'la racha de días es del daily');
    assert.equal(model.firstWin, false);
    assert.equal(model.filename, `hortelanos-daily-${g}-${DATE}-lloron.png`);
    assert.equal(model.team.length, 6);
  });

  await test(`[${g}] tarjeta de daily: no cambia (ni cartel ni nombre de archivo) y no ve la victoria de lloron`, () => {
    const hof = hallOfFame(history, manifest, null);
    assert.deepEqual(hof.entries.map((e) => e.date), [DATE]);
    const model = cardModel(hof.entries[0], { game: gameInfo, instagram: 'hortelano.fan' });
    assert.equal(model.banner, 'DÍA 2');
    assert.equal(model.streak, 'RACHA DE DÍAS: 2');
    assert.equal(model.filename, `hortelanos-daily-${g}-${DATE}.png`);
    assert.equal(model.filename, cardFileName(g, DATE));
    // Una entrada de antes de los modos (sin mode) da la misma tarjeta.
    const { mode, ...legacy } = hof.entries[0];
    assert.deepEqual(cardModel(legacy, { game: gameInfo, instagram: 'hortelano.fan' }), model);
  });

  await test(`[${g}] el Hall of Fame de siempre no incluye lloron aunque exista`, () => {
    const hof = hallOfFame(history, manifest, null);
    assert.equal(hof.wins, 1);
    assert.ok(hof.entries.every((e) => e.mode === 'daily'));
  });
}

// ---- Qué se ofrece según los modos de la room ----
{
  const { resolveModes, modesFor } = await import('../runner/game-mode.js');
  const { modePickerView } = await import('../runner/mode-picker.js');
  const { attemptStatus, canPlay, canPublishToRanking, offersArchive, STATUS } = await import('../runner/mode-state.js');
  const { setPending, recordDay, emptyHistory, abandonPending } = await import('../runner/history.js');

  await test('con modesFor = [daily] la interfaz no cambia: ningún selector, ni con ?modes= fuera de desarrollo', () => {
    // Solo los juegos que no declaran modos (Red y Gold; Steven y Cintia los declaran desde sus packs con lloron).
    const soloDaily = games.filter((g) => !g.modes);
    assert.ok(soloDaily.length > 0, 'tiene que haber algún juego sin modos');
    for (const manifest of soloDaily) {
      assert.deepEqual(modesFor(manifest), ['daily'], manifest.id);
      assert.deepEqual(resolveModes(manifest, { search: '', hostname: 'localhost' }), ['daily']);
      assert.equal(modePickerView({ modes: resolveModes(manifest), selected: 'daily' }), null);
      // En producción el parámetro de prueba no hace nada.
      assert.deepEqual(resolveModes(manifest, { search: '?modes=lloron', hostname: 'hortelanos.example' }), ['daily']);
      assert.deepEqual(resolveModes(manifest, { search: '?modes=lloron', hostname: 'tauri.localhost' }), ['daily']);
    }
    assert.equal(modePickerView({ modes: ['daily'], selected: 'daily' }), null);
    assert.equal(modePickerView({ modes: [], selected: 'daily' }), null);
  });

  await test('?modes=lloron solo en desarrollo (localhost / 127.0.0.1) trata el juego como ["daily","lloron"]', () => {
    const m = { ...games.find((g) => !g.modes) };
    for (const hostname of ['localhost', '127.0.0.1']) {
      assert.deepEqual(resolveModes(m, { search: '?game=x&modes=lloron', hostname }), ['daily', 'lloron']);
      assert.deepEqual(resolveModes(m, { search: '?modes=daily,lloron', hostname }), ['daily', 'lloron']);
      assert.deepEqual(resolveModes(m, { search: '?modes=otro', hostname }), ['daily']);
    }
    // Un manifiesto que declara lloron lo ofrece siempre, también en producción.
    assert.deepEqual(resolveModes({ ...m, modes: ['daily', 'lloron'] }, { search: '', hostname: 'x.example' }), ['daily', 'lloron']);
  });

  await test('selector: dos opciones, «Modo daily» y «Modo llorón», con su línea y su estado', () => {
    const view = modePickerView({ modes: ['daily', 'lloron'], selected: 'lloron', statuses: { daily: STATUS.WON, lloron: STATUS.IN_PROGRESS } });
    assert.deepEqual(view.map((o) => o.label), ['Modo daily', 'Modo llorón']);
    assert.deepEqual(view.map((o) => o.selected), [false, true]);
    assert.deepEqual(view.map((o) => o.stateText), ['Ganado', 'En curso']);
    assert.match(view[1].blurb, /facilita el equipo del jugador/);
    assert.match(view[1].blurb, /Mismo rival/);
    // Un modo elegido que no existe cae en daily; sin estados todo está disponible.
    assert.equal(modePickerView({ modes: ['daily', 'lloron'], selected: 'otro' })[0].selected, true);
    assert.deepEqual(modePickerView({ modes: ['daily', 'lloron'], selected: 'daily' }).map((o) => o.stateText), ['Disponible', 'Disponible']);
  });

  await test('estado de cada modo independiente: daily sale de las stats, lloron del historial', () => {
    const stats = { wins: 1, losses: 0, lastPlayed: DATE, lastResult: 'won', pending: null };
    let h = emptyHistory('dailyred');
    const s = (mode, st = stats) => attemptStatus({ mode, date: DATE, stats: st, history: h });
    assert.equal(s('daily'), 'won');
    assert.equal(s('lloron'), 'free');
    h = setPending(h, DATE, { at: 1, mode: 'lloron' }).history;
    assert.equal(s('lloron'), 'inprogress');
    assert.equal(s('daily'), 'won', 'lo de lloron no cambia el daily');
    h = recordDay(h, DATE, { mode: 'lloron', result: 'lost', end: 'battle', at: 1 }).history;
    assert.equal(s('lloron'), 'lost');
    assert.equal(s('daily', { ...stats, lastResult: 'lost' }), 'lost');
    // Daily en curso (stats.pending) no afecta a lloron.
    assert.equal(attemptStatus({ mode: 'daily', date: '2026-12-20', stats: { lastPlayed: DATE, lastResult: 'won', pending: '2026-12-20' }, history: h }), 'inprogress');
    assert.equal(attemptStatus({ mode: 'lloron', date: '2026-12-20', stats, history: h }), 'free');
    // Otro día, todo libre.
    assert.equal(attemptStatus({ mode: 'lloron', date: '2026-12-21', stats, history: h }), 'free');
  });

  await test('se pueden jugar los dos el mismo día; un intento por modo (también abandonado)', () => {
    assert.equal(canPlay('daily', 'free'), true);
    assert.equal(canPlay('lloron', 'free'), true);
    for (const mode of ['daily', 'lloron']) {
      assert.equal(canPlay(mode, 'won'), false, `${mode} ganado`);
      assert.equal(canPlay(mode, 'lost'), false, `${mode} perdido`);
    }
    assert.equal(canPlay('daily', 'inprogress'), true, 'daily en curso: como siempre');
    assert.equal(canPlay('lloron', 'inprogress'), false, 'lloron en curso: no se abre otro');
    // Abandonado = derrota guardada, y por tanto sin segundo intento.
    let h = setPending(emptyHistory('dailyred'), DATE, { at: 1, mode: 'lloron' }).history;
    h = abandonPending(h, 'lloron').history;
    const st = attemptStatus({ mode: 'lloron', date: DATE, stats: null, history: h });
    assert.equal(st, 'lost');
    assert.equal(canPlay('lloron', st), false);
    assert.equal(attemptStatus({ mode: 'daily', date: DATE, stats: null, history: h }), 'free');
  });

  await test('ranking: solo la victoria del daily (ni lloron, ni práctica, ni simulada, ni derrotas)', () => {
    assert.equal(canPublishToRanking({ won: true, mode: 'daily' }), true);
    assert.equal(canPublishToRanking({ won: true, mode: undefined }), true, 'sin modo = daily');
    assert.equal(canPublishToRanking({ won: true, mode: 'lloron' }), false);
    assert.equal(canPublishToRanking({ won: true, mode: 'cualquiera' }), true, 'un valor raro es daily, como en la ROM');
    assert.equal(canPublishToRanking({ won: false, mode: 'daily' }), false);
    assert.equal(canPublishToRanking({ won: true, mode: 'daily', practice: true }), false);
    assert.equal(canPublishToRanking({ won: true, mode: 'daily', simulating: true }), false);
  });

  await test('archivo y práctica: solo con el modo daily', () => {
    assert.equal(offersArchive('daily'), true);
    assert.equal(offersArchive('lloron'), false);
    assert.equal(offersArchive(undefined), true);
  });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
