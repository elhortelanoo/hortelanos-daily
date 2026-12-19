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

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
