#!/usr/bin/env node
// Logros de la 3.3.0 (runner/achievements.js): cada familia nueva en su umbral y uno por debajo, sus
// fechas, los datos que faltan, y que los logros de antes no cambian. Los dailies salen de games/*.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const { ACHIEVEMENTS, ACHIEVEMENTS_33, ALL_ACHIEVEMENTS, achievementsFor, buildContext, evaluateAll, FINAL_SINCE } = await import('../runner/achievements.js');
const { stampsView: stampsViewOf, newAchievements, noticeText, ACHIEVEMENT_ICONS, ACHIEVEMENT_ICONS_33 } = await import('../runner/achievement-view.js');
const { normalizeHistory, HISTORY_VERSION } = await import('../runner/history.js');
const { teamReaderFor } = await import('../runner/history-team.js');
const { RIVAL_VARIANTS_BY_ROM } = await import('../runner/legacy/rival-variants.js');
const { LEGACY_EXPANSION_GAMES, MIN_TEAM_BASE_STAT_TOTAL } = await import('../runner/legacy/games.js');
const { GEN3_NAMES_ES, EXPANSION_NAMES_ES } = await import('../runner/legacy/names-es-data.js');
const { ITEM_NAMES } = await import('../runner/archive-data.js');
const { itemKey } = await import('../runner/item-id.js');
const { packRef } = await import('../runner/pack-v2.js');
const { newPack, oldPack, NAMES_HASH } = await import('./lib-mixed-roms.mjs');

// Todo lo de aquí usa la tabla entera, como la pantalla.
const stampsView = (list, histories, opts) => stampsViewOf(list, histories, { ...opts, table: ALL_ACHIEVEMENTS });

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed += 1; } catch (err) { failed += 1; console.error(`  FAIL ${name}`); console.error(err); }
}

const manifests = readdirSync(new URL('../games/', import.meta.url), { withFileTypes: true }).filter((d) => d.name !== 'mundodecampeones')
  .filter((d) => d.isDirectory())
  .map((d) => JSON.parse(readFileSync(new URL(`../games/${d.name}/game.manifest.json`, import.meta.url), 'utf8')))
  .map((m) => (teamReaderFor(m) ? m : { ...m, archive: { format: 'steven-expansion-v1', symbols: 'archive/symbols.json' } }));
const asGame = (m) => ({ id: m.id, name: m.name, boss: m.id.replace('daily', '').toUpperCase(), manifest: m });
const catalog = manifests.map(asGame);
const expansionManifest = manifests.find((m) => LEGACY_EXPANSION_GAMES.has(m.id));
// Un quinto daily inventado, de la expansión.
const fifth = asGame({ ...expansionManifest, id: 'dailyquinto', name: 'Daily Quinto' });
const five = [...catalog, fifth];
const gen3 = catalog.find((g) => Object.hasOwn(MIN_TEAM_BASE_STAT_TOTAL, g.id));
const hol = catalog.find((g) => LEGACY_EXPANSION_GAMES.has(g.id));
const [g0, g1] = catalog;

const addDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const day = (result, extra = {}) => ({ result, end: 'battle', at: 1, content: null, rom: null, team: null, teamSource: null, ...extra });
const won = (...dates) => Object.fromEntries(dates.map((d) => [d, day('won')]));
const run = (start, n, make = () => day('won')) => Object.fromEntries(Array.from({ length: n }, (_, i) => [addDays(start, i), make(i)]));
const everyone = (list, days) => Object.fromEntries(list.map((g) => [g.id, days]));
const hist = (list, byGame) => Object.fromEntries(list.map((g) => [g.id, normalizeHistory({ v: HISTORY_VERSION, game: g.id, days: byGame[g.id] ?? {}, pending: null }, g.id)]));
const mk = (list, byGame) => evaluateAll(buildContext(list, hist(list, byGame), { today: '2040-01-01' }), ALL_ACHIEVEMENTS);
const ent = (all, key) => all.find((e) => e.key === key);
const done = (all, key) => ent(all, key)?.done ?? false;
const date = (all, key) => ent(all, key)?.date ?? null;

const mon = (id, extra = {}) => ({ id, level: 100, item: false, moves: null, personality: null, otId: null, shiny: null, ...extra });
const tday = (team, extra = {}) => day('won', { team, teamSource: 'rom', ...extra });
const hpDay = (list, extra = {}) => tday(list.map((_, i) => mon(i + 1)), { final: { turns: 10, hp: list.map(([hp, max]) => ({ hp, max })) }, ...extra });
const FULL = () => hpDay([[100, 100], [80, 80]]);
const SCRATCHED = () => hpDay([[99, 100], [80, 80]]);
const FAINTED = () => hpDay([[0, 100], [80, 80]]);
const lloron = (days) => Object.fromEntries(Object.entries(days).map(([d, v]) => [`${d}#lloron`, { ...v, mode: 'lloron' }]));

test('fullHouseStreak: 2/3/7 fechas seguidas, una por debajo no; un hueco corta; cruza mes y año', () => {
  for (const n of [2, 3, 7]) {
    assert.equal(done(mk(catalog, everyone(catalog, run('2026-12-01', n - 1))), `fullHouseStreak:${n}`), false, `${n - 1}`);
    assert.equal(date(mk(catalog, everyone(catalog, run('2026-12-28', n))), `fullHouseStreak:${n}`), addDays('2026-12-28', n - 1));
  }
  const gap = mk(catalog, everyone(catalog, won('2026-12-01', '2026-12-03')));
  assert.equal(done(gap, 'fullHouseStreak:2'), false);
  const missing = { ...everyone(catalog, won('2026-12-01', '2026-12-02')), [g1.id]: won('2026-12-01') };
  assert.equal(done(mk(catalog, missing), 'fullHouseStreak:2'), false, 'falta un daily un día');
  assert.equal(done(mk(five, everyone(catalog, won('2026-12-01', '2026-12-02'))), 'fullHouseStreak:2'), false, 'con cinco no bastan cuatro');
  assert.equal(done(mk(five, everyone(five, won('2026-12-31', '2027-01-01'))), 'fullHouseStreak:2'), true);
});

test('untouched: todos al máximo; con un PS menos, sin final o antes de FINAL_SINCE, no; oculto', () => {
  const key = `untouched:${g0.id}`;
  const one = (d, v) => mk(catalog, { [g0.id]: { [d]: v } });
  assert.equal(date(one(FINAL_SINCE, FULL()), key), FINAL_SINCE);
  assert.equal(ent(one(FINAL_SINCE, FULL()), key).hidden, true);
  for (const v of [SCRATCHED(), FAINTED(), tday([mon(1)]), day('won'), { ...FULL(), result: 'lost' }]) {
    assert.equal(ent(one(FINAL_SINCE, v), key), undefined);
  }
  assert.equal(ent(one(addDays(FINAL_SINCE, -1), FULL()), key), undefined);
});

test('date:nye y date:newyear: la clave del día manda, no la hora; ocultos', () => {
  const all = mk(catalog, { [g0.id]: { '2026-12-31': day('won', { at: Date.parse('2027-01-01T00:30:00Z') }), '2028-01-01': day('won') } });
  assert.equal(date(all, 'date:nye'), '2026-12-31');
  assert.equal(date(all, 'date:newyear'), '2028-01-01');
  const off = mk(catalog, { [g0.id]: { '2026-12-30': day('won'), '2027-01-02': day('won'), '2026-12-31': day('lost'), '2027-01-01': day('lost') } });
  assert.equal(ent(off, 'date:nye'), undefined);
  assert.equal(ent(off, 'date:newyear'), undefined);
});

test('shinyWin: solo dailies de la expansión desde siempre (también uno nuevo), con shiny === true', () => {
  const shiny = tday([mon(1), mon(2, { shiny: true })]);
  assert.ok(hol && gen3);
  assert.equal(date(mk(catalog, { [hol.id]: { '2026-12-05': shiny } }), 'shinyWin'), '2026-12-05');
  assert.equal(date(mk(five, { [fifth.id]: { '2026-12-06': shiny } }), 'shinyWin'), '2026-12-06');
  assert.equal(ent(mk(catalog, { [gen3.id]: { '2026-12-05': shiny } }), 'shinyWin'), undefined, 'empezó en Rojo Fuego');
  for (const v of [tday([mon(1, { shiny: false })]), tday([mon(1)]), { ...shiny, result: 'lost' }, day('won')]) {
    assert.equal(ent(mk(catalog, { [hol.id]: { '2026-12-05': v } }), 'shinyWin'), undefined);
  }
});

test('noLossStreak: 2/3/5 victorias sin bajas en días seguidos; baja, hueco o dato que falta cortan', () => {
  const key = (n) => `noLossStreak:${g0.id}:${n}`;
  for (const n of [2, 3, 5]) {
    assert.equal(done(mk(catalog, { [g0.id]: run('2026-12-30', n - 1, SCRATCHED) }), key(n)), false);
    assert.equal(date(mk(catalog, { [g0.id]: run('2026-12-30', n, SCRATCHED) }), key(n)), addDays('2026-12-30', n - 1));
  }
  for (const middle of [FAINTED(), day('won'), day('lost')]) {
    assert.equal(done(mk(catalog, { [g0.id]: { '2026-12-20': FULL(), '2026-12-21': middle, '2026-12-22': FULL() } }), key(2)), false);
  }
  assert.equal(done(mk(catalog, { [g0.id]: { '2026-12-20': FULL(), '2026-12-22': FULL() } }), key(2)), false, 'hueco');
  assert.equal(done(mk(catalog, { [g0.id]: run(addDays(FINAL_SINCE, -1), 2, FULL) }), key(2)), false, 'el primero es anterior a FINAL_SINCE');
});

test('noLossAll: hace falta una victoria sin bajas en cada daily, también el quinto', () => {
  const all4 = everyone(catalog, { '2026-12-20': FULL() });
  assert.equal(date(mk(catalog, all4), 'noLossAll'), '2026-12-20');
  const e = ent(mk(five, all4), 'noLossAll');
  assert.deepEqual([e.done, e.progress, e.total], [false, 4, 5]);
  assert.equal(date(mk(five, { ...all4, [fifth.id]: { '2026-12-25': SCRATCHED() } }), 'noLossAll'), '2026-12-25');
  assert.equal(done(mk(catalog, { ...all4, [g1.id]: { '2026-12-20': FAINTED() } }), 'noLossAll'), false);
});

// Equipos ganadores con `count` objetos distintos desde el id `from`, repartidos en días.
const withItems = (from, count, start = '2026-12-01') => run(start, count, (i) => tday([mon(1, { item: from + i })]));

test('itemsWon: 15/30/40 objetos distintos; repetidos, sin objeto y sin dato no suman', () => {
  for (const n of [15, 30, 40]) {
    assert.equal(done(mk(catalog, { [hol.id]: withItems(100, n - 1) }), `itemsWon:${n}`), false);
    assert.equal(date(mk(catalog, { [hol.id]: withItems(100, n) }), `itemsWon:${n}`), addDays('2026-12-01', n - 1));
  }
  const noise = { ...withItems(100, 9), '2027-02-01': tday([mon(1, { item: 100 }), mon(2), mon(3, { item: null })]), '2027-02-02': day('won'), '2027-02-03': { ...tday([mon(1, { item: 500 })]), result: 'lost' } };
  assert.equal(ent(mk(catalog, { [hol.id]: noise }), 'itemsWon:15').progress, 9);
});

test('itemsWon: ningún nivel pide más objetos distintos de los que reparten los dailies', () => {
  // Generado de las reglas de las rooms por scripts/gen-battle-items.mjs.
  const { games } = JSON.parse(readFileSync(new URL('../tests/fixtures/battle-items.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(games).sort(), catalog.map((g) => g.id).sort(), 'falta un daily: repite gen-battle-items');
  // Se cuentan como en el logro: por su número común.
  const possible = new Set(Object.values(games).flat().map((id) => itemKey('steven-archive', id)));
  assert.ok(!possible.has(null));
  const family = ACHIEVEMENTS_33.find((a) => a.family === 'itemsWon');
  for (const { n } of family.tiers) assert.ok(n <= possible.size, `itemsWon:${n} es imposible: solo salen ${possible.size} objetos`);
  // Y se consiguen de verdad con esos objetos.
  const all = mk(catalog, { [hol.id]: run('2026-12-01', possible.size, (i) => tday([mon(1, { item: [...possible][i] })])) });
  for (const { n } of family.tiers) assert.ok(done(all, `itemsWon:${n}`), `itemsWon:${n}`);
});

test('itemsWon: el mismo objeto de las dos ROM cuenta una vez; lo que no se empareja, no cuenta', () => {
  const leftoversOld = ITEM_NAMES.indexOf('LEFTOVERS');
  const leftoversNew = itemKey('gen3-party', leftoversOld);
  assert.ok(leftoversNew !== null && leftoversNew !== leftoversOld);
  // Red: un día de Rojo Fuego (pack v1, sin `pack`) y otro en la expansión (con `pack`).
  const all = mk(catalog, {
    [gen3.id]: { '2026-12-01': tday([mon(1, { item: leftoversOld })]) },
    [hol.id]: { '2026-12-02': tday([mon(1, { item: leftoversNew })]) },
  });
  assert.equal(ent(all, 'itemsWon:15').progress, 1);
  const unused = ITEM_NAMES.indexOf('ROOM_1_KEY');
  assert.equal(itemKey('gen3-party', unused), null);
  assert.equal(itemKey(null, 100), null, 'sin saber la ROM');
  assert.equal(ent(mk(catalog, { [gen3.id]: { '2026-12-01': tday([mon(1, { item: unused })]) } }), 'itemsWon:15').progress, 0);
});

test('itemsWon: Red antes y después de su cambio de ROM: el día con `pack` cuenta con la otra numeración', () => {
  const old = ITEM_NAMES.indexOf('LEFTOVERS');
  const pack = packRef(newPack(gen3.id).manifest, NAMES_HASH);
  const red = { ...gen3, manifest: oldPack(gen3.id).manifest };
  const all = mk([red], { [gen3.id]: {
    '2026-12-01': tday([mon(1, { item: old })]),
    '2026-12-29': tday([mon(1, { item: itemKey('gen3-party', old) })], { pack, rom: newPack(gen3.id).symbols.romSha256, content: pack.contentVersion }),
  } });
  assert.equal(ent(all, 'itemsWon:15').progress, 1);
});

test('item-id: cada pareja es el mismo objeto (nombres de las dos ROM) y no se pisan', () => {
  const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const table = EXPANSION_NAMES_ES[0];
  const seen = new Set();
  let same = 0;
  let total = 0;
  for (let id = 1; id < ITEM_NAMES.length; id += 1) {
    const key = itemKey('gen3-party', id);
    if (key === null) continue;
    assert.ok(!seen.has(key), `dos objetos en ${key}`);
    seen.add(key);
    const a = GEN3_NAMES_ES.items[id];
    const b = table.items[key];
    if (!a || !b) continue;
    total += 1;
    if (fold(a) === fold(b)) same += 1;
  }
  assert.ok(seen.size > 290);
  // Las que difieren son otra traducción: MT/MO (TM/HM) y CINTA ELECCIÓN.
  assert.ok(total - same <= 60, `${total - same} nombres distintos`);
  for (const [c, name] of [['LEFTOVERS', 'RESTOS'], ['CHOICE_BAND', null]]) {
    const key = itemKey('gen3-party', ITEM_NAMES.indexOf(c));
    assert.ok(key, c);
    if (name) assert.equal(table.items[key], name);
  }
});

test('movesWon: 100/200/300 movimientos distintos entre dailies; los días sin movimientos no suman', () => {
  const withMoves = (n) => run('2026-12-01', Math.ceil(n / 4), (i) => tday([mon(1, { moves: [0, 1, 2, 3].map((k) => i * 4 + k + 1).filter((m) => m <= n) })]));
  for (const n of [100, 200, 300]) {
    assert.equal(done(mk(catalog, { [g0.id]: withMoves(n - 1) }), `movesWon:${n}`), false);
    assert.equal(date(mk(catalog, { [g0.id]: withMoves(n) }), `movesWon:${n}`), addDays('2026-12-01', Math.ceil(n / 4) - 1));
  }
  const twice = mk(catalog, { [gen3.id]: withMoves(8), [hol.id]: { ...withMoves(8), '2027-01-01': tday([mon(1)]) } });
  assert.equal(ent(twice, 'movesWon:100').progress, 8);
});

test('monthWins: 15/40/75 en un mismo mes natural; partidas entre dos meses no; cambio de año', () => {
  const spread = (start, n) => Object.fromEntries(five.map((g, gi) => [g.id, run(start, Math.floor(n / 5) + (gi < n % 5 ? 1 : 0))]));
  for (const n of [15, 40, 75]) {
    assert.equal(done(mk(five, spread('2026-12-01', n - 1)), `monthWins:${n}`), false);
    assert.equal(done(mk(five, spread('2026-12-01', n)), `monthWins:${n}`), true);
  }
  assert.equal(date(mk(catalog, { [g0.id]: run('2027-02-01', 15) }), 'monthWins:15'), '2027-02-15');
  const split = mk(catalog, { [g0.id]: run('2026-12-24', 8), [g1.id]: run('2026-12-28', 8) });
  assert.equal(done(split, 'monthWins:15'), false, '8+4 en diciembre y 4 en enero');
  assert.equal(ent(split, 'monthWins:15').progress, 12);
  const year = mk(catalog, { [g0.id]: { ...run('2026-12-01', 10), ...run('2027-12-01', 10) } });
  assert.equal(done(year, 'monthWins:15'), false, 'diciembre de dos años son dos meses');
});

const [VROM, VLIST] = Object.entries(RIVAL_VARIANTS_BY_ROM).find(([, l]) => l.some((v) => v.hideOnCard));
const HIDDEN = VLIST.find((v) => v.hideOnCard);
const VISIBLE = VLIST.filter((v) => !v.hideOnCard);
const vday = (id) => day('won', { rom: VROM, rival: { v: id } });

test('variantLoyal: 10 victorias contra la misma variante, solo con las que se pueden enseñar', () => {
  const key = `variantLoyal:${hol.id}:${VISIBLE[0].id}`;
  const nine = mk(catalog, { [hol.id]: run('2026-12-01', 9, () => vday(VISIBLE[0].id)) });
  assert.deepEqual([done(nine, key), ent(nine, key).progress, ent(nine, key).total], [false, 9, 10]);
  const many = mk(catalog, { [hol.id]: run('2026-12-28', 12, () => vday(VISIBLE[0].id)) });
  assert.deepEqual([date(many, key), ent(many, key).progress], ['2027-01-06', 10]);
  const hidden = mk(catalog, { [hol.id]: run('2026-12-01', 12, () => vday(HIDDEN.id)) });
  const mine = hidden.filter((e) => e.family === 'variantLoyal');
  assert.equal(mine.length, VISIBLE.length);
  assert.ok(mine.every((e) => !e.done && e.progress === 0 && !e.key.endsWith(`:${HIDDEN.id}`)));
  const cells = stampsView(catalog, hist(catalog, { [hol.id]: run('2026-12-01', 12, () => vday(HIDDEN.id)) })).sections
    .flatMap((s) => s.cells).filter((c) => c.family === 'variantLoyal');
  assert.equal(cells.length, VISIBLE.length);
  const text = JSON.stringify(cells);
  assert.ok(!text.includes(`"v":"${HIDDEN.id}"`) && !text.includes(HIDDEN.label) && !text.includes(HIDDEN.achievement.title));
  assert.equal(mk(catalog, { [g0.id]: won('2026-12-01') }).filter((e) => e.family === 'variantLoyal').length, 0, 'sin variantes conocidas');
});

test('variantLoyal en la rejilla: en la sección de su daily, con su sello, su nombre y su barra', () => {
  const v = stampsView(catalog, hist(catalog, { [hol.id]: { '2026-12-01': vday(VISIBLE[1].id) } }));
  const section = v.sections.find((s) => s.id === hol.id);
  const cell = section.cells.find((c) => c.family === 'variantLoyal' && c.icon.day?.rival.v === VISIBLE[1].id);
  assert.ok(cell.name.startsWith('Viejos conocidos: ') && cell.name.endsWith(VISIBLE[1].label));
  assert.deepEqual([cell.gameId, cell.icon.kind, cell.bar], [hol.id, 'seal', { value: 1, target: 10 }]);
});

test('everyWeekday: los siete días de la semana, aunque no seguidos; seis no', () => {
  const key = `everyWeekday:${g0.id}`;
  // Lunes a domingo de semanas distintas, cruzando mes y año.
  const dates = Array.from({ length: 7 }, (_, i) => addDays('2026-12-07', i * 8));
  const six = mk(catalog, { [g0.id]: won(...dates.slice(0, 6), addDays(dates[0], 7)) });
  assert.deepEqual([done(six, key), ent(six, key).progress, ent(six, key).total], [false, 6, 7]);
  assert.equal(date(mk(catalog, { [g0.id]: won(...dates) }), key), dates[6]);
});

test('anniversary: justo n años después del primer día; 29 de febrero; los demás dailies cuentan', () => {
  const at = (days, n) => ent(mk(catalog, days), `anniversary:${n}`);
  assert.equal(at({ [g0.id]: { '2026-12-10': day('lost'), '2027-12-10': day('lost') } }, 1).date, '2027-12-10');
  for (const d of ['2027-12-09', '2027-12-11']) assert.equal(at({ [g0.id]: won('2026-12-10', d) }, 1), undefined);
  assert.equal(at({ [g0.id]: won('2026-12-10'), [g1.id]: won('2028-12-10') }, 2).date, '2028-12-10');
  assert.equal(at({ [g0.id]: won('2026-12-10', '2029-12-10') }, 3).date, '2029-12-10');
  assert.equal(at({ [g0.id]: won('2026-12-10', '2028-12-10') }, 1), undefined);
  assert.equal(at({ [g0.id]: won('2028-02-29', '2029-02-28') }, 1).date, '2029-02-28');
  assert.equal(at({ [g0.id]: won('2028-02-29', '2029-03-01') }, 1), undefined);
  assert.equal(at({ [g0.id]: won('2027-02-28', '2028-02-29') }, 1), undefined, 'el 28 sigue siendo el 28');
  assert.equal(at({ [g0.id]: won('2027-02-28', '2028-02-28') }, 1).date, '2028-02-28');
  assert.equal(at({}, 1), undefined);
});

const NEW = ['fullHouseStreak', 'untouched', 'dateNye', 'dateNewYear', 'shinyWin', 'noLossStreak', 'noLossAll', 'itemsWon', 'movesWon', 'monthWins', 'variantLoyal', 'everyWeekday', 'anniversary'];

test('tabla entera: las de siempre, las nuevas y la Vitrina al final; la pantalla usa esa', () => {
  assert.deepEqual(ACHIEVEMENTS_33.map((d) => d.family), NEW);
  assert.deepEqual(ALL_ACHIEVEMENTS.map((d) => d.family), [...ACHIEVEMENTS.map((d) => d.family).filter((f) => f !== 'meta'), ...NEW, 'meta']);
  assert.match(readFileSync(new URL('../shell/hall-of-fame-ui.js', import.meta.url), 'utf8'), /stampsView\([^;]*table: ALL_ACHIEVEMENTS/);
});

test('iconos: uno por familia nueva y ninguno repetido con los de antes', () => {
  assert.deepEqual(Object.keys(ACHIEVEMENT_ICONS_33).sort(), [...NEW].sort());
  const all = [...Object.values(ACHIEVEMENT_ICONS), ...Object.values(ACHIEVEMENT_ICONS_33)];
  assert.equal(new Set(all).size, all.length);
});

test('modo llorón: no cuenta para ninguna familia nueva', () => {
  const rich = run('2026-12-20', 30, (i) => ({
    ...hpDay([[100, 100]], { rom: VROM, rival: { v: VISIBLE[0].id } }),
    team: [mon(1, { item: 100 + i, moves: [i * 4 + 1, i * 4 + 2, i * 4 + 3, i * 4 + 4], shiny: true })],
  }));
  const normal = mk(five, everyone(five, rich));
  for (const f of NEW.filter((x) => x !== 'anniversary')) assert.ok(normal.some((e) => e.family === f && e.done), `${f} se consigue en daily`);
  const crying = mk(five, everyone(five, { ...lloron(rich), ...lloron(won('2027-12-20')) }));
  assert.ok(crying.filter((e) => NEW.includes(e.family)).every((e) => !e.done && !e.progress), 'en llorón, nada');
});

test('claves: el catálogo y un quinto daily generan las suyas; los textos no traen huecos', () => {
  const view = stampsView(five, hist(five, {}));
  const cells = view.sections.find((s) => s.id === fifth.id).cells.map((c) => c.family);
  for (const f of ['noLossStreak', 'everyWeekday']) assert.ok(cells.includes(f), f);
  const keys = mk(five, {}).map((e) => e.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const k of ['fullHouseStreak:7', `noLossStreak:${fifth.id}:5`, 'noLossAll', 'itemsWon:40', 'movesWon:300', 'monthWins:75', `everyWeekday:${fifth.id}`]) assert.ok(keys.includes(k), k);
  for (const k of ['date:nye', 'date:newyear', 'shinyWin', `untouched:${g0.id}`, 'anniversary:1']) assert.ok(!keys.includes(k), `${k} oculto`);
  for (const c of view.sections.flatMap((s) => s.cells)) assert.doesNotMatch(`${c.name} ${c.desc}`, /undefined|null|NaN/);
  for (const f of NEW) assert.ok(existsSync(new URL(`../runner/${ACHIEVEMENT_ICONS_33[f]}`, import.meta.url)), `icono de ${f}`);
});

// Historiales reales (tests/fixtures), tal cual y con los días con equipo pasados a victoria.
const fixtures = (asWins) => Object.fromEntries(catalog.map((g) => {
  const raw = JSON.parse(readFileSync(new URL(`../tests/fixtures/history-real/${g.id}.json`, import.meta.url), 'utf8'));
  if (asWins) {
    for (const d of Object.values(raw.days)) if (d.team) Object.assign(d, { result: 'won', end: 'battle', final: { turns: 9, hp: d.team.map(() => ({ hp: 40, max: 300 })) } });
  }
  return [g.id, normalizeHistory(raw, g.id)];
}));

test('los logros de antes salen igual con la tabla nueva; la Vitrina solo puede adelantarse', () => {
  const rich = hist(catalog, everyone(catalog, run('2026-12-13', 60, FULL)));
  for (const histories of [fixtures(false), fixtures(true), rich]) {
    const ctx = () => buildContext(catalog, histories, { today: '2027-06-01' });
    const now = evaluateAll(ctx(), ALL_ACHIEVEMENTS);
    const before = evaluateAll(ctx());
    const old = now.filter((e) => !NEW.includes(e.family));
    assert.deepEqual(old.filter((e) => e.family !== 'meta'), before.filter((e) => e.family !== 'meta'));
    for (const m of before.filter((e) => e.family === 'meta')) {
      const after = ent(now, m.key);
      assert.ok(after.progress >= m.progress);
      if (m.done) assert.ok(after.done && after.date <= m.date, m.key);
    }
    assert.ok(achievementsFor(catalog, histories).complete);
  }
});

test('aviso: quien actualiza ve de golpe los nuevos ya conseguidos, una sola vez', () => {
  const histories = hist(catalog, everyone(catalog, run('2026-12-13', 45, FULL)));
  const now = stampsView(catalog, histories, { today: '2027-06-01' }).doneKeys;
  const seen = JSON.stringify(now.filter((k) => !NEW.some((f) => k.startsWith(f)) && !/^date:(nye|newyear)$/.test(k)));
  const first = newAchievements(seen, now, true);
  assert.ok(first.count > 5 && !first.first);
  assert.equal(noticeText(first), `${first.count} logros nuevos desde la última vez.`);
  assert.equal(newAchievements(first.nextSeen, now, true).count, 0);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
