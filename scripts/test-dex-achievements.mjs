#!/usr/bin/env node
// Pokédex del daily, rachas visibles (paso 11) y logros (paso 12): todo desde el historial, en
// los cuatro dailies (salen de games/*), y el logro «todos» desde la lista del catálogo.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const { dexFor, streaksFor } = await import('../runner/daily-dex.js');
const { achievementsFor } = await import('../runner/achievements.js');
const { normalizeHistory, HISTORY_VERSION } = await import('../runner/history.js');
const { teamReaderFor } = await import('../runner/history-team.js');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; } catch (err) { failed += 1; console.error(`  FAIL ${name}`); console.error(err); }
}

const games = readdirSync(new URL('../games/', import.meta.url), { withFileTypes: true }).filter((d) => d.name !== 'mundodecampeones')
  .filter((d) => d.isDirectory())
  .map((d) => JSON.parse(readFileSync(new URL(`../games/${d.name}/game.manifest.json`, import.meta.url), 'utf8')))
  .map((m) => (teamReaderFor(m) ? m : { ...m, archive: { format: 'steven-expansion-v1', symbols: 'archive/symbols.json' } }));

const mon = (id, extra = {}) => ({ id, level: 100, item: false, moves: [1, 2, 3, 4], personality: 0x88888888, otId: 0x12345678, shiny: null, ...extra });
const team = (ids) => ids.map((id) => mon(id));
const day = (result, t, extra = {}) => ({ result, end: 'battle', at: 1, content: null, rom: null, team: t, teamSource: t ? 'rom' : null, ...extra });
const norm = (g, days) => normalizeHistory({ v: HISTORY_VERSION, game: g, days, pending: null }, g);

for (const manifest of games) {
  const g = manifest.id;
  await test(`[${g}] Pokédex: especies que te han tocado, veces y con cuáles has ganado`, () => {
    const h = norm(g, {
      '2026-12-01': day('lost', team([25, 6, 9, 130, 149, 143])),
      '2026-12-02': day('won', team([25, 3, 9, 65, 94, 131])),
      '2026-12-03': day('won', null), // sin equipo: no aporta especies
      '2026-12-04': day('won', team([25, 25, 6, 1, 4, 7])), // la misma especie dos veces cuenta un día
    });
    const dex = dexFor(h, manifest);
    assert.equal(dex.since, '2026-12-01');
    assert.equal(dex.daysWithTeam, 3);
    const byId = Object.fromEntries(dex.entries.map((e) => [e.id, e]));
    assert.deepEqual(dex.entries.map((e) => e.id), [...dex.entries.map((e) => e.id)].sort((a, b) => a - b), 'por número');
    assert.deepEqual([byId[25].days, byId[25].wins], [3, 2]);
    assert.deepEqual([byId[130].days, byId[130].wins], [1, 0], 'solo en una derrota: visto, sin victoria');
    assert.deepEqual([byId[6].days, byId[6].wins, byId[6].first, byId[6].lastWin], [2, 1, '2026-12-01', '2026-12-04']);
    assert.equal(dex.seen, 13);
    assert.equal(dex.wonWith, dex.entries.filter((e) => e.wins).length);
    assert.equal(dex.entries.filter((e) => e.wins === 0).map((e) => e.id).join(','), '130,143,149');
    for (const e of dex.entries) {
      assert.ok(e.name, `${g} #${e.id} sin nombre`);
      assert.ok(e.sprite, `${g} #${e.id} sin sprite`);
      assert.ok(!e.sprite.includes('/shiny/'), 'la ficha usa el sprite normal');
    }
  });
}

await test('Pokédex vacía: historial sin días', () => {
  const dex = dexFor(norm('dailyred', {}), games.find((m) => m.id === 'dailyred') ?? games[0]);
  assert.deepEqual([dex.seen, dex.wonWith, dex.daysWithTeam, dex.since], [0, 0, 0, null]);
});

await test('rachas: mismas reglas que las stats; la actual solo vive si jugaste hoy o ayer', () => {
  const h = norm('dailyred', {
    '2026-12-01': day('won', null), '2026-12-02': day('won', null), '2026-12-03': day('won', null),
    '2026-12-04': day('lost', null), '2026-12-05': day('won', null),
    '2026-12-07': day('won', null), '2026-12-08': day('won', null),
  });
  assert.deepEqual(streaksFor(h, '2026-12-08'), { day: 2, win: 2, bestDay: 5, bestWin: 3, lastPlayed: '2026-12-08', since: '2026-12-01' });
  assert.equal(streaksFor(h, '2026-12-09').day, 2, 'ayer cuenta: aún puedes seguirla hoy');
  const lapsed = streaksFor(h, '2026-12-10');
  assert.deepEqual([lapsed.day, lapsed.win, lapsed.bestDay, lapsed.bestWin], [0, 0, 5, 3], 'perdida, pero el récord queda');
  assert.deepEqual(streaksFor(norm('dailyred', {}), '2026-12-10'), { day: 0, win: 0, bestDay: 0, bestWin: 0, lastPlayed: null, since: null });
});

await test('rachas: una derrota corta las victorias pero no los días', () => {
  const h = norm('dailyred', { '2026-12-01': day('won', null), '2026-12-02': day('lost', null), '2026-12-03': day('won', null) });
  const s = streaksFor(h, '2026-12-03');
  assert.deepEqual([s.day, s.win, s.bestWin], [3, 1, 1]);
});

const catalog = games.map((m) => ({ id: m.id, name: m.name, boss: m.id.replace('daily', '').toUpperCase() }));

await test('logro «primer intento»: solo con un día guardado con dayNumber 1 ganado', () => {
  const hs = {};
  for (const g of catalog) hs[g.id] = norm(g.id, {});
  const [a, b, c] = catalog;
  hs[a.id] = norm(a.id, { '2026-12-01': day('won', null, { dayNumber: 1, streak: 1 }) });
  hs[b.id] = norm(b.id, { '2026-12-01': day('lost', null, { dayNumber: 1, streak: 1 }), '2026-12-02': day('won', null, { dayNumber: 2, streak: 2 }) });
  hs[c.id] = norm(c.id, { '2026-12-01': day('won', null) }); // anterior al paso 10: no se sabe si fue el primero
  const ach = achievementsFor(catalog, hs);
  const byId = Object.fromEntries(ach.firstTry.map((x) => [x.id, x]));
  assert.deepEqual([byId[a.id].done, byId[a.id].date], [true, '2026-12-01']);
  assert.equal(byId[b.id].done, false, 'perdiste el primero');
  assert.equal(byId[c.id].done, false, 'sin dayNumber no se inventa');
});

await test('logro «todos los dailies»: el total sale del catálogo, no está escrito', () => {
  const hs = Object.fromEntries(catalog.map((g, i) => [g.id, norm(g.id, { [`2026-12-0${i + 1}`]: day('won', null) })]));
  const all = achievementsFor(catalog, hs);
  assert.deepEqual([all.complete.done, all.complete.beaten, all.complete.total], [true, catalog.length, catalog.length]);
  assert.equal(all.complete.date, `2026-12-0${catalog.length}`, 'el día que ganaste al último que faltaba');
  // Con un daily más en el catálogo (seis, por ejemplo), deja de estar completo.
  const more = [...catalog, { id: 'dailynuevo', name: 'Daily Nuevo' }];
  const partial = achievementsFor(more, hs);
  assert.deepEqual([partial.complete.done, partial.complete.beaten, partial.complete.total], [false, catalog.length, catalog.length + 1]);
  // Una derrota no cuenta como completado.
  const lostOne = { ...hs, [catalog[0].id]: norm(catalog[0].id, { '2026-12-01': day('lost', null) }) };
  assert.equal(achievementsFor(catalog, lostOne).complete.done, false);
  assert.equal(achievementsFor([], {}).complete.done, false, 'catálogo vacío: nada que completar');
});

const CINTIA_ROM = '131961127d0a9963d831b9dd1fd6eb26056fecd7365548d2d8798d1a9799b929';
const cintiaGame = games.find((g) => g.id === 'dailycintia');
const withEv = (days) => ({ [cintiaGame.id]: norm(cintiaGame.id, days) });
const evDay = (result, extra = {}) => day(result, team([376]), { rom: CINTIA_ROM, rival: { v: 'ev' }, ...extra });

await test('logro oculto: no existe mientras no se gane la variante reservada, ni para quien solo juega días normales', () => {
  const plain = achievementsFor(catalog, withEv({
    '2026-12-01': day('won', team([376]), { rom: CINTIA_ROM, rival: { v: 'dp' }, dayNumber: 1 }),
    '2026-12-02': day('won', team([376]), { rom: CINTIA_ROM, rival: { v: 'new' } }),
    '2026-12-03': day('won', team([376]), { rom: CINTIA_ROM }),
  }));
  assert.deepEqual(plain.secret, [], 'nada oculto que enseñar');
  assert.deepEqual(achievementsFor(catalog, {}).secret, []);
  // el resto de la lista es idéntico haya o no días con la variante reservada
  const base = { '2026-12-01': day('won', team([376]), { rom: CINTIA_ROM, dayNumber: 1 }) };
  const a = achievementsFor(catalog, withEv(base));
  const b = achievementsFor(catalog, withEv({ ...base, '2026-12-05': evDay('lost') }));
  assert.deepEqual({ ...a, secret: null }, { ...b, secret: null });
});

await test('logro oculto: se desbloquea solo con una victoria con la variante, el primer día que se ganó', () => {
  const lost = achievementsFor(catalog, withEv({ '2026-12-04': evDay('lost') }));
  assert.deepEqual(lost.secret, [], 'una derrota no desbloquea');
  const withManifest = catalog.map((g) => (g.id === cintiaGame.id ? { ...g, manifest: cintiaGame } : g));
  const ach = achievementsFor(withManifest, withEv({ '2026-12-09': evDay('won'), '2026-12-04': evDay('won'), '2026-12-02': evDay('lost') }));
  assert.equal(ach.secret.length, 1, 'un solo logro');
  assert.equal(ach.secret[0].key, 'secret:ev');
  assert.equal(ach.secret[0].date, '2026-12-04');
  assert.ok(ach.secret[0].title && ach.secret[0].desc);
  assert.deepEqual(ach.secret[0].stamp.parts.map((p) => p.path), ['sprites/front/expansion-8fb02c6/493.png'], 'icono de Arceus');
  // sin la variante guardada (día de antes de guardarla), sin ROM o con la ROM de otro juego: no se inventa
  const old = day('won', team([376]), { rom: CINTIA_ROM });
  assert.deepEqual(achievementsFor(catalog, withEv({ '2026-06-09': old })).secret, []);
  assert.deepEqual(achievementsFor(catalog, withEv({ '2026-06-09': day('won', team([376]), { rival: { v: 'ev' } }) })).secret, [], 'sin ROM no se entiende el id');
  assert.deepEqual(achievementsFor(catalog, withEv({ '2026-06-09': day('won', team([376]), { rom: 'e17e37919fbd9b613b49e024ab4cac2aa62ac44ab2b6ca8bf3473c447d939ab5', rival: { v: 'ev' } }) })).secret, [], 'la ROM de Steven no tiene `ev`');
});

await test('la variante reservada no cambia la Pokédex ni las rachas', () => {
  const normal = norm(cintiaGame.id, { '2026-12-04': day('won', team([376, 130]), { rom: CINTIA_ROM, dayNumber: 1 }) });
  const withVariant = norm(cintiaGame.id, { '2026-12-04': day('won', team([376, 130]), { rom: CINTIA_ROM, dayNumber: 1, rival: { v: 'ev' } }) });
  assert.deepEqual(dexFor(withVariant, cintiaGame), dexFor(normal, cintiaGame));
  assert.deepEqual(streaksFor(withVariant, '2026-12-05'), streaksFor(normal, '2026-12-05'));
});

await test('cada logro lleva una clave estable (por si un día el servidor los enlaza con insignias)', () => {
  const ach = achievementsFor(catalog, {});
  assert.equal(ach.complete.key, 'complete');
  assert.deepEqual(ach.firstTry.map((f) => f.key), catalog.map((g) => `firstTry:${g.id}`));
});

await test('la pantalla de logros solo pinta los ocultos que ya se han conseguido', () => {
  const ui = readFileSync(new URL('../shell/progress/vitrina-model.js', import.meta.url), 'utf8');
  assert.match(ui, /for \(const sec of ach\.secret\)/);
  assert.ok(!/\?\?\?/.test(ui), 'sin «???» ni pistas');
});

await test('no existe el logro «ganar sin perder ningún Pokémon»', () => {
  const ach = achievementsFor(catalog, {});
  assert.deepEqual(Object.keys(ach).sort(), ['complete', 'firstTry', 'secret']);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
