#!/usr/bin/env node
// Lo que calculan las pantallas de «Tu progreso» (shell/progress/*-model.js), sin navegador: «Te falta poco»,
// metas y cromos del álbum, listas de la de todos, galería y calendario. Nada puede delatar un logro oculto
// ni dejar contar derrotas.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const V = await import('../shell/progress/vitrina-model.js');
const A = await import('../shell/progress/album-model.js');
const R = await import('../shell/progress/ranking-model.js');
const { softCaps } = await import('../shell/progress/soft-caps.js');
const C = await import('../shell/progress/calendar-model.js');
const F = await import('../shell/progress/fama-model.js');
const { achievementsFor, ALL_ACHIEVEMENTS } = await import('../runner/achievements.js');
const { stampsView, NEXT_HIDDEN_TEXT } = await import('../runner/achievement-view.js');
const { sampleGame, GAMES } = await import('./progreso-datos.mjs');
const { readFileSync } = await import('node:fs');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed += 1; } catch (err) { failed += 1; console.error(`  FAIL ${name}`); console.error(err); }
}

const manifest = (id) => JSON.parse(readFileSync(new URL(`../games/${id}/game.manifest.json`, import.meta.url), 'utf8'));
const games = GAMES.map((id) => ({ id, name: id, boss: id.replace('daily', '').toUpperCase(), manifest: manifest(id) }));
const until = '2026-12-31';
const today = '2027-01-01';
const sample = (days) => Object.fromEntries(GAMES.map((id) => [id, sampleGame(id, days, { until }).history]));
const stamps = (histories) => stampsView(games, histories, { today, table: ALL_ACHIEVEMENTS });
const cabinets = (histories) => V.cabinetsFor(stamps(histories), achievementsFor(games, histories), (id) => id.replace('daily', ''));

// ——— Logros ———
const cell = (id, value, target, extra = {}) => ({ id, keys: [id], done: false, nextHidden: false, bar: value === null ? null : { value, target }, ...extra });

test('«Te falta poco»: por porcentaje, tres, sin los de 0, los terminados ni los de nivel oculto', () => {
  const list = V.almostThere([
    { id: null, cells: [cell('a', 1, 10), cell('b', 9, 10), cell('cero', 0, 2), cell('hecho', 5, 5), cell('sin', null)] },
    { id: 'x', cells: [cell('c', 45, 50), cell('d', 40, 50), cell('oculto', 99, 100, { nextHidden: true })] },
  ]);
  assert.deepEqual(list.map((x) => [x.cabinet, x.cell.id]), [[null, 'b'], ['x', 'c'], ['x', 'd']]);
});

test('logros: lo que no se ha conseguido y es oculto no sale en ningún hueco, recuento ni texto', () => {
  const hiddenFamilies = new Set(ALL_ACHIEVEMENTS.filter((d) => d.hidden).map((d) => d.family));
  assert.ok(hiddenFamilies.size > 3);
  for (const days of [0, 3, 75]) {
    const histories = sample(days);
    const cabs = cabinets(histories);
    const earned = new Set(stamps(histories).doneKeys);
    for (const c of cabs) {
      assert.equal(c.total, c.cells.length, 'el recuento es el de lo que se ve');
      for (const x of c.cells) if (hiddenFamilies.has(x.family)) assert.ok(x.done && x.keys.some((k) => earned.has(k)), `${days} días: un oculto sin conseguir`);
    }
    for (const x of cabs.flatMap((c) => c.cells).filter((y) => y.nextHidden)) {
      assert.equal(x.bar, null, `${x.id}: un nivel oculto no dice cuánto falta`);
    }
  }
  assert.ok(NEXT_HIDDEN_TEXT === undefined || !/\d/.test(String(NEXT_HIDDEN_TEXT)));
});

test('logros: la primera visita no tapa nada; después, hasta seis tapados y con más solo la etiqueta', () => {
  const cabs = [{ id: null, cells: Array.from({ length: 9 }, (_, i) => cell(`k${i}`, null, null, { done: true })) }];
  const keys = cabs[0].cells.map((c) => c.id);
  const first = V.freshIn(cabs, null, keys, true);
  assert.deepEqual([first.ids.size, first.covered], [0, false]);
  assert.ok(first.save);
  const some = V.freshIn(cabs, JSON.stringify(keys.slice(6)), keys, true);
  assert.deepEqual([some.ids.size, some.covered], [6, true]);
  const many = V.freshIn(cabs, JSON.stringify(keys.slice(7)), keys, true);
  assert.deepEqual([many.ids.size, many.covered], [7, false]);
  assert.deepEqual(JSON.parse(V.withSeen('["z"]', ['a', 'z'])), ['a', 'z'], 'nunca quita nada');
});

// ——— Álbum ———
test('metas: 25, 50, 75 y 100 % hacia arriba', () => {
  assert.deepEqual(A.goalsOf(386, 0).goals.map((g) => g.at), [97, 193, 290, 386]);
  assert.deepEqual(A.goalsOf(493, 0).goals.map((g) => g.at), [124, 247, 370, 493]);
  assert.deepEqual(A.goalsOf(493, 105).next, { percent: 25, at: 124, done: false, left: 19 });
  assert.equal(A.goalsOf(386, 97).next.at, 193, 'la cifra justa ya cuenta');
  assert.equal(A.goalsOf(386, 386).next, null);
  assert.deepEqual(A.goalsOf(0, 0), { goals: [], next: null });
});

test('el total sale de la tabla del daily; lo que no está en ella se ve, pero no suma', () => {
  const ids = A.albumIds({ species: { 1: 'A', 2: 'B', 3: 'C', 0: 'x', 4: '' } });
  assert.deepEqual(ids, [1, 2, 3]);
  const e = (id, wins) => ({ id, name: `n${id}`, sprite: null, days: 2, wins, lastWin: null });
  const a = A.albumOf(ids, [e(2, 1), e(3, 0), e(900, 1)]);
  assert.deepEqual([a.total, a.seen, a.won], [3, 2, 1]);
  assert.deepEqual(a.slots.map((s) => [s.id, s.state]), [[1, 'missing'], [2, 'won'], [3, 'seen'], [900, 'won']]);
  assert.equal(a.slots[0].name, null, 'de lo que falta no se dice el nombre');
  const size = (id) => A.albumIds(JSON.parse(readFileSync(new URL(`../games/${id}/archive/names-es.json`, import.meta.url), 'utf8'))).length;
  assert.deepEqual(GAMES.map(size), [386, 386, 386, 493]);
});

test('filtros, búsqueda y páginas; los nuevos, primero', () => {
  const s = (id, state, name = null) => ({ id, state, name });
  const slots = [s(1, 'won', 'Flabébé'), s(2, 'missing'), s(3, 'seen', 'Mew'), s(12, 'won', 'Mewtwo')];
  const ids = (list) => list.map((x) => x.id);
  assert.deepEqual(ids(A.filterSlots(slots, 'mine')), [1, 3, 12]);
  assert.deepEqual(ids(A.filterSlots(slots, 'mine', new Set([12]))), [12, 1, 3]);
  assert.deepEqual(ids(A.filterSlots(slots, 'won')), [1, 12]);
  assert.deepEqual(ids(A.filterSlots(slots, 'seen')), [3]);
  assert.deepEqual(ids(A.filterSlots(slots, 'missing')), [2]);
  assert.equal(A.filterSlots(slots, 'all').length, 4);
  assert.deepEqual(ids(A.searchSlots(slots, 'flabebe')), [1]);
  assert.deepEqual(ids(A.searchSlots(slots, 'mew', new Set([12]))), [3], 'uno tapado no se descubre por su nombre');
  assert.deepEqual(ids(A.searchSlots(slots, '002')), [2]);
  assert.deepEqual(A.pageOf([1, 2, 3, 4, 5], 9, 2), { page: 2, pages: 3, items: [5] });
  assert.deepEqual(A.pageOf([], 0, 2), { page: 0, pages: 1, items: [] });
});

test('cromos nuevos: la primera vez de cada daily, ninguno; después, solo los que no estaban', () => {
  const first = A.freshStickers(null, 'a', [3, 1]);
  assert.equal(first.fresh.size, 0);
  assert.deepEqual(JSON.parse(first.save), { a: [1, 3] });
  const later = A.freshStickers(first.save, 'a', [1, 2, 3]);
  assert.deepEqual([[...later.fresh], later.save], [[2], null]);
  assert.equal(A.freshStickers(first.save, 'b', [5]).fresh.size, 0, 'otro daily empieza de cero');
  assert.deepEqual(JSON.parse(A.withStickers(first.save, 'a', [2])), { a: [1, 2, 3] });
  assert.equal(A.freshStickers('{roto', 'a', [1]).fresh.size, 0);
});

test('cromos nuevos: un álbum vacío no es una visita, así que importar después no los tapa', () => {
  assert.deepEqual(A.freshStickers(null, 'a', []), { fresh: new Set(), covered: false, save: null });
  const ids = Array.from({ length: 200 }, (_, i) => i + 1);
  for (const raw of [null, '{"a":[],"b":[7]}']) { // la segunda, de quien ya la tenía vacía
    const r = A.freshStickers(raw, 'a', ids);
    assert.deepEqual([r.fresh.size, r.covered], [0, false]);
    assert.deepEqual(JSON.parse(r.save), { ...(raw ? { b: [7] } : {}), a: ids });
  }
});

test('cromos nuevos: con 12 se tapan; con 13, solo la etiqueta', () => {
  const ids = Array.from({ length: 14 }, (_, i) => i + 1);
  const twelve = A.freshStickers('{"a":[1,2]}', 'a', ids);
  assert.deepEqual([twelve.fresh.size, twelve.covered, twelve.save], [12, true, null]);
  const thirteen = A.freshStickers('{"a":[1]}', 'a', ids);
  assert.deepEqual([thirteen.fresh.size, thirteen.covered, thirteen.save], [13, false, null]);
  assert.deepEqual(JSON.parse(A.withStickers('{"a":[1,300],"b":[7]}', 'a', [...thirteen.fresh])), { a: [...ids, 300], b: [7] }, 'lo ya visto no se pierde');
});

// ——— Nombres ———
test('objetos y ataques: solo la primera letra de cada palabra, salvo las pequeñas, las siglas y los números', () => {
  for (const [from, to] of [
    ['DANZA ESPADA', 'Danza Espada'], ['GOTA DE MAR', 'Gota de Mar'], ['A BOCAJARRO', 'A Bocajarro'], ['PAZ Y AMOR', 'Paz y Amor'],
    ['ÉTER MÁX.', 'Éter Máx.'], ['POL.CURACIÓN', 'Pol.Curación'], ['LECHE MU-MU', 'Leche Mu-Mu'], ['MÁS PS', 'Más PS'], ['MÁX. PP', 'Máx. PP'],
    ['TIJERA X', 'Tijera X'], ['POKé BALL', 'Poké Ball'], ['MT01', 'MT01'], ['#605', '#605'], ['Danza Espada', 'Danza Espada'],
  ]) assert.equal(softCaps(from), to);
});

// ——— La de todos ———
test('listas: salen, ganan, cuestan y sin estrenar; con menos de 20 combates no se habla de victorias', () => {
  const sp = (species, fights, wins) => ({ species, fights, wins });
  const r = R.rankingOf({ species: [sp(1, 100, 10), sp(2, 19, 19), sp(3, 50, 25), sp(4, 200, 2), sp(5, 20, 4), sp(6, 0, 0)] }, [{ id: 4, days: 2, wins: 1 }], [1, 2, 3, 4, 5, 6, 7]);
  const ids = (l) => r[l].map((m) => m.id);
  assert.deepEqual(ids('most'), [4, 1, 3, 5, 2]);
  assert.deepEqual(ids('wins'), [3, 5, 1, 4]);
  assert.deepEqual(ids('hard'), [4, 1, 5, 3]);
  assert.deepEqual(ids('unused'), [6, 7]);
  assert.deepEqual(r.byId.get(4).place, { most: 1, wins: 4 });
  assert.deepEqual([r.byId.get(2).share, r.byId.get(2).place.wins], [null, null]);
  assert.deepEqual([r.byId.get(4).mine, r.byId.get(4).won, r.byId.get(1).mine], [2, 1, 0]);
});

// ——— Galería ———
test('galería: solo victorias del daily, la más reciente primero, y lo que no se guardó no sale', () => {
  const histories = sample(10);
  histories.dailygold.days['2026-12-31#lloron'] = { ...Object.values(histories.dailygold.days)[0], result: 'won', mode: 'lloron' };
  const list = games.map((g) => ({ ...g, history: histories[g.id], stats: { wins: 50 } }));
  const { photos, halls } = F.galleryOf(list);
  const won = games.reduce((n, g) => n + Object.entries(histories[g.id].days).filter(([k, d]) => d.result === 'won' && !k.includes('#')).length, 0);
  assert.equal(photos.length, won);
  assert.deepEqual(photos.map((p) => p.entry.date), photos.map((p) => p.entry.date).sort().reverse());
  assert.deepEqual([F.hallTotals(halls).countedWins, F.hallTotals(halls).withoutTeam], [200, 200 - won]);
  assert.equal(F.hallTotals(halls, 'dailyred').countedWins, 50);
  assert.equal(F.standing({ hp: [{ hp: 3 }, { hp: 0 }] }, [1, 2]), 1);
  assert.equal(F.standing(null, [1]), null);
  assert.equal(F.standing({ hp: [{ hp: 3 }] }, [1, 2]), null);
  assert.deepEqual([F.stood(null, 0), F.stood({ hp: [{ hp: 0 }] }, 0), F.stood({ hp: [{ hp: 9 }] }, 0)], [null, false, true]);
});

// ——— Calendario ———
test('calendario: quién cayó cada día, y un día perdido es idéntico a uno sin jugar', () => {
  const h = (days) => ({ v: 2, game: 'x', days: Object.fromEntries(Object.entries(days).map(([d, result]) => [d, { result }])), pending: null });
  const list = [{ id: 'a', history: h({ '2026-12-01': 'won', '2026-12-02': 'lost', '2026-12-04#lloron': 'won' }) }, { id: 'b', history: h({ '2026-12-01': 'won', '2026-11-30': 'won' }) }];
  const days = C.winDays(list);
  assert.deepEqual([...days], [['2026-12-01', ['a', 'b']], ['2026-11-30', ['b']]]);
  const m = C.monthOf(days, '2026-12');
  assert.deepEqual([m.offset, m.days.length, m.wins], [1, 31, 2], 'el 1 de diciembre de 2026 es martes');
  const plain = ({ date: _d, day: _n, ...rest }) => rest;
  assert.deepEqual(plain(m.days[1]), plain(m.days[2]), 'perdido = sin jugar');
  assert.deepEqual(plain(m.days[3]), plain(m.days[2]), 'el Modo Chill no cuenta');
  assert.equal(C.monthOf(days, '2026-12', 'a').wins, 1);
  assert.deepEqual(C.monthRange(days, '2027-01-01'), { first: '2026-11', last: '2027-01', latest: '2026-12' });
  assert.deepEqual(C.monthRange(new Map(), '2027-01-01'), { first: '2027-01', last: '2027-01', latest: '2027-01' });
  assert.deepEqual([C.shiftMonth('2026-12', 1), C.shiftMonth('2027-01', -1)], ['2027-01', '2026-12']);
  assert.equal(C.monthOf(new Map(), '2028-02').days.length, 29);
});

test('los colores de los cromos son los de los sprites del repo', () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('./gen-species-hues.mjs', import.meta.url)), '--check'], { stdio: 'pipe' });
});

console.log(`progress-views: ${passed} bien, ${failed} mal`);
process.exit(failed ? 1 : 0);
