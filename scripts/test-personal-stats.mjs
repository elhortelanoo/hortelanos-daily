#!/usr/bin/env node
// Estadísticas personales (runner/personal-stats.js): cifras por daily y entre todos, solo del
// daily, y nada que permita contar derrotas, ni en el modelo ni en los textos.
import assert from 'node:assert/strict';

const { personalStats, statsBlocks, formatAverage, TOP_MONS } = await import('../runner/personal-stats.js');
const { HISTORY_VERSION } = await import('../runner/history.js');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
  } catch (err) {
    failed += 1;
    console.error(`  FAIL ${name}`);
    console.error(err);
  }
}

const manifest = (id) => ({ id, archive: { format: 'steven-expansion-v1', symbols: 'archive/symbols.json' } });
const team = (ids) => ids.map((id) => ({ id, level: 50, item: false, moves: [1], personality: 1, otId: 2, shiny: null }));
const day = (result, ids = [6], turns = null, extra = {}) => ({ result, end: 'battle', at: 1, team: ids ? team(ids) : null, teamSource: 'rom', ...(turns ? { final: { turns, hp: null } } : {}), ...extra });
const game = (id, days, stats = null) => ({ id, name: `Daily ${id}`, manifest: manifest(id), history: { v: HISTORY_VERSION, game: id, days, pending: null }, stats });
const today = '2026-12-10';
const model = (...games) => personalStats(games, { today });
const texts = (m, gameId) => JSON.stringify(statsBlocks(m, { gameId }));

test('victorias: las de los contadores si hay más que en el historial', () => {
  const m = model(game('a', { '2026-12-10': day('won') }, { wins: 5, losses: 9, lastPlayed: today, winStreak: 1, dayStreak: 1 }), game('b', { '2026-12-10': day('won') }));
  assert.deepEqual(m.games.map((g) => g.wins), [5, 1]);
  assert.equal(m.total.wins, 6);
});

test('rachas: la de victorias actual sale de los contadores y el modo llorón no cuenta', () => {
  const days = {
    '2026-12-01': day('won'), '2026-12-02': day('won'), '2026-12-03': day('won'), '2026-12-04': day('lost'),
    '2026-12-09': day('won'), '2026-12-10': day('won'),
    '2026-12-05#lloron': day('won', [25], 1, { mode: 'lloron' }),
  };
  const g = model(game('a', days, { wins: 5, lastPlayed: today, winStreak: 2, dayStreak: 2 })).games[0];
  assert.equal(g.wins, 5);
  assert.equal(g.winStreak, 2);
  assert.equal(g.bestWinStreak, 3);
  assert.equal(g.bestWinSince, '2026-12-01');
  assert.equal(g.turns, null);
  assert.deepEqual(g.mons.map((x) => [x.id, x.wins]), [[6, 5]]);
});

test('la racha de días jugados no sale nunca: junto a la de victorias dejaría contar derrotas', () => {
  // 21 victorias en los contadores y 1 en los 10 días del historial.
  const days = {};
  for (let i = 1; i <= 10; i += 1) days[`2026-12-${String(i).padStart(2, '0')}`] = day(i === 6 ? 'won' : 'lost');
  const m = model(game('a', days, { wins: 21, losses: 30, lastPlayed: today, dayStreak: 10, winStreak: 0 }));
  assert.ok(!Object.keys(m.games[0]).some((k) => /day/i.test(k)));
  assert.doesNotMatch(texts(m, 'a'), /JUGAD|"value":"10"/i);
});

test('una racha en marcha anterior al historial: sin «desde el», y «entre todos» no se queda corto', () => {
  const days = { '2026-12-08': day('won'), '2026-12-09': day('won'), '2026-12-10': day('won') };
  const m = model(game('a', days, { wins: 12, lastPlayed: today, winStreak: 12, dayStreak: 12 }));
  assert.equal(m.games[0].bestWinStreak, 12);
  assert.equal(m.games[0].bestWinSince, null);
  assert.equal(m.total.bestWinDays, 12);
  assert.match(texts(m, 'a'), /"mejor racha de victorias"/);
});

test('turnos: media con coma, de cuántas victorias y la mejor marca con su primera fecha', () => {
  const days = { '2026-12-07': day('won', [6], 9), '2026-12-08': day('won', null, 4), '2026-12-09': day('won', [6], 4), '2026-12-10': day('won') };
  const g = model(game('a', days)).games[0];
  assert.equal(g.turns.count, 3);
  assert.equal(formatAverage(g.turns.average), '5,7');
  assert.deepEqual(g.turns.best, { turns: 4, date: '2026-12-08' });
  const t = texts(model(game('a', days)), 'a');
  assert.match(t, /"5,7","label":"turnos de media, en 3 victorias"/);
});

test('Pokémon: seis, uno por día, y con las mismas victorias antes el que llegó primero', () => {
  const days = {
    '2026-12-01': day('won', [9, 9, 9]),
    '2026-12-02': day('won', [3]),
    '2026-12-03': day('won', [9]),
    '2026-12-04': day('won', [3, 1, 2, 4, 5, 7]),
    '2026-12-05': day('lost', [150]),
  };
  const g = model(game('a', days)).games[0];
  assert.equal(g.mons.length, TOP_MONS);
  assert.deepEqual(g.mons.slice(0, 2).map((x) => [x.id, x.wins]), [[9, 2], [3, 2]]);
  assert.ok(!g.mons.some((x) => x.id === 150));
  assert.ok(g.mons[0].name && g.mons[0].sprite);
});

test('Pokémon: entre dailies y entre las dos ROM de Red, una especie es una sola', () => {
  // Treecko: 277 en Rojo Fuego y 252 en la expansión.
  const rojo = { id: 'r', manifest: { id: 'dailyred' }, history: { v: HISTORY_VERSION, game: 'r', days: { '2026-12-01': day('won', [277]) }, pending: null } };
  const m = model(rojo, game('e', { '2026-12-02': day('won', [252, 6]) }));
  assert.deepEqual(m.total.mons.map((x) => [x.id, x.wins]), [[252, 2], [6, 1]]);
});

test('entre todos: victorias, días seguidos ganando algún daily y mejor marca con su daily', () => {
  const m = model(
    game('a', { '2026-12-01': day('won', [6], 8), '2026-12-03': day('won', [6], 7), '2026-12-05': day('lost') }),
    game('b', { '2026-12-02': day('won', [25], 3), '2026-12-03': day('won', [6]), '2026-12-06': day('won', [25]) }),
  );
  assert.equal(m.total.wins, 5);
  assert.equal(m.total.bestWinDays, 3);
  assert.deepEqual([m.total.bestTurns.turns, m.total.bestTurns.date, m.total.bestTurns.gameName], [3, '2026-12-02', 'Daily b']);
  assert.deepEqual(m.total.mons.map((x) => [x.id, x.wins]), [[6, 3], [25, 2]]);
  assert.equal(m.since, '2026-12-01');
});

test('sin victorias: una frase, sin cifras', () => {
  const empty = model(game('a', { '2026-12-10': day('lost') }, { wins: 0, losses: 3, lastPlayed: today }), game('b', {}));
  const blocks = statsBlocks(empty, { gameId: 'a' });
  assert.equal(blocks.length, 1);
  assert.doesNotMatch(blocks[0].empty, /\d/);
  const one = model(game('a', {}), game('b', { '2026-12-10': day('won') }));
  const own = statsBlocks(one, { gameId: 'a' }).at(-1);
  assert.doesNotMatch(own.empty, /\d/);
  assert.equal(own.tiles, undefined);
});

test('nunca derrotas, porcentajes ni partidas jugadas, ni en el modelo ni en los textos', () => {
  // 4 victorias y 7 derrotas: ningún número del modelo ni de los textos puede ser el 7 ni el 11.
  const days = {};
  for (let i = 1; i <= 11; i += 1) days[`2026-11-${String(i).padStart(2, '0')}`] = day(i % 3 === 0 || i === 1 ? 'won' : 'lost', [6]);
  const m = model(game('a', days, { wins: 4, losses: 7, lastPlayed: '2026-11-11', dayStreak: 11, winStreak: 0 }));
  const keys = [];
  const values = [];
  const walk = (v, k) => {
    if (v && typeof v === 'object') { for (const [key, x] of Object.entries(v)) { keys.push(key); walk(x, key); } return; }
    if (typeof v === 'number' && k !== 'id') values.push(v);
  };
  walk(m);
  assert.deepEqual(keys.filter((k) => /loss|lost|played|battle|rate|percent|ratio|games_/i.test(k)), []);
  assert.ok(!values.includes(7) && !values.includes(11), `valores: ${values}`);
  const all = texts(m, 'a');
  assert.doesNotMatch(all, /derrota|perdid|%|porcentaje|partidas|combates/i);
  assert.doesNotMatch(all, /"value":"(7|11|0)"/);
});

console.log(`personal-stats: ${passed} bien, ${failed} mal`);
process.exit(failed ? 1 : 0);
