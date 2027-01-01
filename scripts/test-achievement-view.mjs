#!/usr/bin/env node
// Rejilla de sellos de Logros (runner/achievement-view.js): iconos, estructura, niveles, ocultos,
// variantes y aviso de logros nuevos. Los dailies salen de games/*; las variantes, de la tabla real.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const A = await import('../runner/achievements.js');
const V = await import('../runner/achievement-view.js');
const { stampsView, newAchievements, noticeText, sinceLabel, ACHIEVEMENT_ICONS, NEXT_HIDDEN_TEXT, HIDDEN_LABEL } = V;
const { normalizeHistory, HISTORY_VERSION } = await import('../runner/history.js');
const { teamReaderFor } = await import('../runner/history-team.js');
const { RIVAL_VARIANTS_BY_ROM } = await import('../runner/legacy/rival-variants.js');
const { visibleVariantIds } = await import('../runner/rival-variant.js');
const { trainerPicFor } = await import('../runner/trainer-pics.js');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; } catch (err) { failed += 1; console.error(`  FAIL ${name}`); console.error(err); }
}

const manifests = readdirSync(new URL('../games/', import.meta.url), { withFileTypes: true }).filter((d) => d.name !== 'mundodecampeones')
  .filter((d) => d.isDirectory())
  .map((d) => JSON.parse(readFileSync(new URL(`../games/${d.name}/game.manifest.json`, import.meta.url), 'utf8')))
  .map((m) => (teamReaderFor(m) ? m : { ...m, archive: { format: 'steven-expansion-v1', symbols: 'archive/symbols.json' } }));
const asGame = (m, id = m.id) => ({ id, name: m.name, boss: m.id.replace('daily', '').toUpperCase(), manifest: { ...m, id } });
const catalog = manifests.map((m) => asGame(m));
const six = Array.from({ length: 6 }, (_, i) => asGame(manifests[i % manifests.length], `dailyclone${i}`));

const day = (result, extra = {}) => ({ result, end: 'battle', at: 1, content: null, rom: null, team: null, teamSource: null, ...extra });
const norm = (g, days) => normalizeHistory({ v: HISTORY_VERSION, game: g, days, pending: null }, g);
const hist = (list, byGame = {}) => Object.fromEntries(list.map((g) => [g.id, norm(g.id, byGame[g.id] ?? {})]));
const addDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const winsRun = (start, n, extra = {}) => Object.fromEntries(Array.from({ length: n }, (_, i) => [addDays(start, i), day('won', extra)]));
const view = (list, byGame) => stampsView(list, hist(list, byGame), { today: '2027-06-01' });
const cellsOf = (v) => v.sections.flatMap((s) => s.cells);
const find = (v, family, gameId) => cellsOf(v).find((c) => c.family === family && (gameId === undefined || c.gameId === gameId));
const [g0] = catalog;

// Tabla de variantes: ROM con variante reservada (hideOnCard) y sus visibles, sin escribir ids.
const [HID_ROM, HID_LIST] = Object.entries(RIVAL_VARIANTS_BY_ROM).find(([, l]) => l.some((v) => v.hideOnCard));
const HIDDEN = HID_LIST.find((v) => v.hideOnCard);
const VISIBLE = HID_LIST.filter((v) => !v.hideOnCard);

// ---------- Iconos ----------
await test('iconos: cubren todas las familias salvo las que tienen tarjeta o icono propio', () => {
  const skip = new Set(['firstTry', 'complete', 'secret', 'winsIn', 'variants']);
  const families = [...new Set(A.ACHIEVEMENTS.map((d) => d.family))].filter((f) => !skip.has(f));
  assert.deepEqual(Object.keys(ACHIEVEMENT_ICONS).sort(), families.sort());
});

await test('iconos: cada archivo existe y no hay iconos repetidos', () => {
  const paths = Object.values(ACHIEVEMENT_ICONS);
  for (const p of paths) assert.ok(existsSync(new URL(`../runner/${p}`, import.meta.url)), `falta ${p}`);
  assert.equal(new Set(paths).size, paths.length);
});

// ---------- Estructura ----------
for (const [label, list] of [['los 4 dailies de games/*', catalog], ['6 dailies clonados', six]]) {
  await test(`estructura (${label}): global + una sección por daily, una celda por familia`, () => {
    const v = view(list);
    assert.deepEqual(v.sections.map((s) => s.id), ['global', ...list.map((g) => g.id)]);
    assert.deepEqual(v.sections.slice(1).map((s) => s.title), list.map((g) => g.name));
    for (const s of v.sections) {
      const fams = s.cells.map((c) => c.family);
      assert.equal(new Set(fams).size, fams.length, `familia repetida en ${s.id}`);
      for (const f of ['firstTry', 'complete', 'secret']) assert.ok(!fams.includes(f));
    }
    for (const g of list) {
      const s = v.sections.find((x) => x.id === g.id);
      for (const c of s.cells) assert.equal(c.gameId, g.id);
      for (const f of ['winsIn', 'winStreak', 'perfectWeek', 'dex', 'loyal', 'noLoss', 'lastStand']) assert.ok(s.cells.some((c) => c.family === f), `${g.id} sin ${f}`);
    }
    assert.ok(v.sections[0].cells.some((c) => c.family === 'wins'));
  });
}

await test('estructura: winsIn usa la imagen del entrenador del daily', () => {
  const v = view(catalog);
  for (const g of catalog) {
    const c = find(v, 'winsIn', g.id);
    assert.deepEqual(c.icon, { kind: 'trainer', path: trainerPicFor(g.id) });
  }
  assert.deepEqual(find(v, 'wins').icon, { kind: 'item', path: ACHIEVEMENT_ICONS.wins });
});

await test('estructura: la celda de variantes solo existe en dailies con variantes visibles', () => {
  // Sin ROM conocida en el historial, ningún daily la tiene (Red y Gold nunca).
  assert.equal(cellsOf(view(catalog)).filter((c) => c.family === 'variants').length, 0);
  const byGame = Object.fromEntries(catalog.map((g) => [g.id, { '2026-12-01': day('won', { rom: g.id.includes('red') || g.id.includes('gold') ? null : HID_ROM }) }]));
  const v = view(catalog, byGame);
  for (const g of catalog) {
    const has = Boolean(find(v, 'variants', g.id));
    assert.equal(has, !(g.id.includes('red') || g.id.includes('gold')), g.id);
  }
});

// ---------- Niveles ----------
await test('niveles: nivel más alto, fecha y barra hacia el siguiente visible', () => {
  const v = view(catalog, { [g0.id]: winsRun('2026-01-01', 12) });
  const c = find(v, 'wins');
  assert.equal(c.done, true);
  assert.equal(c.tier, 'bronze');
  assert.equal(c.date, '2026-01-10');
  assert.deepEqual(c.tiers.map((t) => [t.tier, t.done, t.hidden]), [['bronze', true, false], ['silver', false, false], ['gold', false, false], ['master', false, true]]);
  assert.deepEqual(c.bar, { value: 12, target: 50 });
  assert.equal(c.nextHidden, false);
  assert.match(c.desc, /50/); // texto del siguiente nivel pendiente
  assert.deepEqual(c.keys.sort(), ['wins:10', 'wins:150', 'wins:50'].sort());
});

await test('niveles: sin conseguir nada, tier null y barra al primer nivel', () => {
  const c = find(view(catalog), 'wins');
  assert.deepEqual([c.done, c.tier, c.date], [false, null, null]);
  assert.deepEqual(c.bar, { value: 0, target: 10 });
});

await test('niveles: el oculto sin conseguir sale con n null, sin número en ningún texto; el siguiente oculto no tiene barra', () => {
  const v = view(catalog, { [g0.id]: winsRun('2026-01-01', 150) });
  const c = find(v, 'wins');
  assert.equal(c.tier, 'gold');
  const hiddenTier = c.tiers.find((t) => t.hidden);
  assert.deepEqual([hiddenTier.n, hiddenTier.done, hiddenTier.date], [null, false, null]);
  assert.equal(c.bar, null);
  assert.equal(c.nextHidden, true);
  const master = A.ACHIEVEMENTS.find((d) => d.family === 'wins').tiers.find((t) => t.hidden).n;
  assert.ok(!JSON.stringify(c).includes(String(master)), 'el número del nivel oculto no debe salir');
  assert.ok(!c.keys.some((k) => k.endsWith(`:${master}`)));
  assert.match(c.desc, /150/); // el texto es el del último nivel conseguido
});

await test('niveles: todos conseguidos, sin barra y con el nivel maestro visible', () => {
  const v = view(catalog, { [g0.id]: winsRun('2025-01-01', 400) });
  const c = find(v, 'wins');
  assert.equal(c.tier, 'master');
  assert.equal(c.bar, null);
  assert.equal(c.nextHidden, false);
  assert.deepEqual(c.tiers.at(-1).n, 365);
});

await test('niveles: sin niveles y con total, la barra es progreso/total; sin total, no hay barra', () => {
  const v = view(catalog, { [g0.id]: { '2026-12-01': day('won', { dayNumber: 1 }) } });
  const c = find(v, 'allFirstTry');
  assert.deepEqual(c.bar, { value: 1, target: catalog.length });
  assert.equal(c.done, false);
  assert.equal(find(v, 'early').bar, null);
  assert.equal(find(v, 'perfectWeek', g0.id).bar, null);
});

await test('niveles: un logro sin niveles conseguido es de oro y lleva su fecha', () => {
  const v = view(catalog, { [g0.id]: { '2026-12-01': day('won') } });
  const c = find(v, 'firstWin');
  assert.deepEqual([c.done, c.tier, c.date, c.tiers], [true, 'gold', '2026-12-01', []]);
});

// ---------- Ocultos ----------
await test('ocultos: las fechas especiales no salen hasta conseguirlas, y luego con su icono', () => {
  const v0 = view(catalog, { [g0.id]: { '2026-12-01': day('won') } });
  assert.ok(!find(v0, 'dateXmas') && !find(v0, 'dateTuesday13'));
  let tue13 = null;
  for (let y = 2026; y < 2030 && !tue13; y += 1) for (let m = 1; m <= 12; m += 1) {
    const d = `${y}-${String(m).padStart(2, '0')}-13`;
    if (new Date(`${d}T12:00:00Z`).getUTCDay() === 2) { tue13 = d; break; }
  }
  const v1 = view(catalog, { [g0.id]: { '2026-12-25': day('won'), [tue13]: day('won') } });
  const x = find(v1, 'dateXmas');
  assert.deepEqual([x.done, x.date, x.icon], [true, '2026-12-25', { kind: 'item', path: ACHIEVEMENT_ICONS.dateXmas }]);
  const t = find(v1, 'dateTuesday13');
  assert.deepEqual([t.done, t.date, t.icon.path], [true, tue13, ACHIEVEMENT_ICONS.dateTuesday13]);
});

await test('ocultos: el logro secreto cuenta en doneKeys pero no sale en la rejilla', () => {
  const g = catalog.find((x) => x.manifest) ?? g0;
  const v = view(catalog, { [g.id]: { '2026-12-01': day('won', { rom: HID_ROM, rival: { v: HIDDEN.id } }) } });
  const key = `secret:${HIDDEN.achievement.id}`;
  assert.ok(v.doneKeys.includes(key));
  assert.ok(!cellsOf(v).some((c) => c.keys.includes(key) || c.family === 'secret'));
});

await test('doneKeys: ordenadas, sin repetir, e incluyen los niveles y los logros del resto de tarjetas', () => {
  const v = view(catalog, { [g0.id]: { ...winsRun('2026-01-01', 12), '2026-02-01': day('won', { dayNumber: 1 }) } });
  assert.deepEqual(v.doneKeys, [...new Set(v.doneKeys)].sort());
  for (const k of ['wins:10', 'firstWin', `firstTry:${g0.id}`]) assert.ok(v.doneKeys.includes(k), k);
});

// ---------- since ----------
await test('since: «Sin bajas» y «Por los pelos» cuentan desde la fecha de final', () => {
  const v = view(catalog);
  for (const g of catalog) {
    assert.equal(find(v, 'noLoss', g.id).since, '2026-12-13');
    assert.equal(find(v, 'lastStand', g.id).since, '2026-12-13');
  }
  assert.equal(find(v, 'wins').since, undefined);
  assert.equal(sinceLabel('2026-12-13'), 'Cuentan desde el 13/12');
  assert.equal(sinceLabel('2026-03-05'), 'Cuentan desde el 5/3');
});

// ---------- Variantes ----------
const variantsFor = (days) => {
  const g = catalog.find((x) => !/red|gold/.test(x.id)) ?? g0;
  return { g, cell: find(view(catalog, { [g.id]: days }), 'variants', g.id) };
};
const vday = (id, result = 'won') => day(result, { rom: HID_ROM, rival: { v: id } });

await test('variantes: si la última ganada es la oculta, el sello es de una visible', () => {
  const { cell } = variantsFor({ '2026-12-01': vday(VISIBLE[0].id), '2026-12-02': vday(HIDDEN.id) });
  assert.equal(cell.icon.kind, 'seal');
  assert.equal(cell.icon.day.rival.v, VISIBLE[0].id);
  assert.equal(cell.icon.day.rom, HID_ROM);
});

await test('variantes: el sello es el de la visible ganada más recientemente', () => {
  const { cell } = variantsFor({ '2026-12-01': vday(VISIBLE[1].id), '2026-12-02': vday(VISIBLE[0].id), '2026-12-03': vday(HIDDEN.id) });
  assert.equal(cell.icon.day.rival.v, VISIBLE[0].id);
  assert.deepEqual(cell.bar, { value: 2, target: VISIBLE.length });
});

await test('variantes: si solo se ganó la oculta, el sello es el de la primera visible y la barra 0/visibles', () => {
  const { cell } = variantsFor({ '2026-12-01': vday(HIDDEN.id) });
  assert.equal(cell.icon.day.rival.v, visibleVariantIds(HID_ROM)[0]);
  assert.deepEqual(cell.bar, { value: 0, target: VISIBLE.length });
  assert.equal(cell.done, false);
});

await test('variantes: sin victorias, el sello es el de la primera visible de la ROM del día más reciente', () => {
  const { cell } = variantsFor({ '2026-12-01': vday(VISIBLE[1].id, 'lost') });
  assert.equal(cell.icon.day.rival.v, VISIBLE[0].id);
});

await test('variantes: el id y los textos de la variante oculta nunca aparecen en la celda', () => {
  for (const days of [{ '2026-12-01': vday(HIDDEN.id) }, { '2026-12-01': vday(VISIBLE[0].id), '2026-12-02': vday(HIDDEN.id) }]) {
    const { cell } = variantsFor(days);
    const text = JSON.stringify(cell);
    assert.ok(!text.includes(`"v":"${HIDDEN.id}"`), 'id oculto');
    assert.ok(!text.includes(HIDDEN.label) && !text.includes(HIDDEN.achievement.title));
    assert.ok(!cell.keys.some((k) => k.includes(HIDDEN.id)));
  }
});

await test('variantes: ganadas todas las visibles, la celda está hecha', () => {
  const days = Object.fromEntries(VISIBLE.map((v, i) => [`2026-12-0${i + 1}`, vday(v.id)]));
  const { cell } = variantsFor(days);
  assert.deepEqual([cell.done, cell.tier, cell.bar], [true, 'gold', { value: VISIBLE.length, target: VISIBLE.length }]);
});

// ---------- Aviso de logros nuevos ----------
await test('aviso: la primera vez (sin nada guardado o ilegible) todo cuenta como nuevo', () => {
  for (const raw of [null, '', 'no es json', '{"a":1}', '42']) {
    const r = newAchievements(raw, ['a', 'b'], true);
    assert.deepEqual([r.count, r.first], [2, true], String(raw));
  }
});

await test('aviso: las siguientes veces solo cuentan las claves que no se habían visto', () => {
  const r = newAchievements(JSON.stringify(['a']), ['a', 'b', 'c'], true);
  assert.deepEqual([r.count, r.first], [2, false]);
  assert.equal(newAchievements(JSON.stringify(['a', 'b']), ['a', 'b'], true).count, 0);
  assert.equal(newAchievements(JSON.stringify(['a', 'z']), ['a'], true).count, 0);
});

await test('aviso: claves repetidas no se cuentan dos veces y nextSeen va ordenado y sin repetir', () => {
  const r = newAchievements(null, ['b', 'a', 'b', 'a'], true);
  assert.equal(r.count, 2);
  assert.equal(r.nextSeen, JSON.stringify(['a', 'b']));
  assert.equal(newAchievements(JSON.stringify(['a', 'a', 7, null]), ['a', 'b'], true).count, 1);
});

await test('aviso: sin historial no hay aviso ni se guarda nada', () => {
  const r = newAchievements(null, [], false);
  assert.deepEqual([r.count, r.first, r.nextSeen], [0, true, null]); // sin historial no se guarda nada
  assert.equal(newAchievements(null, ['a'], false).count, 0);
  assert.equal(noticeText(r), null);
});

await test('aviso: lo visto se acumula (una apertura con datos incompletos no hace que vuelva a salir como nuevo)', () => {
  const r = newAchievements(JSON.stringify(['a', 'b', 'c']), ['a'], true); // p. ej. un daily sin leer
  assert.equal(r.count, 0);
  assert.equal(r.nextSeen, JSON.stringify(['a', 'b', 'c']));
  assert.equal(newAchievements(r.nextSeen, ['a', 'b', 'c'], true).count, 0);
  assert.equal(newAchievements(r.nextSeen, ['a', 'b', 'c', 'd'], true).count, 1);
});

await test('aviso: textos, singular y plural, y nada si X no es positivo', () => {
  assert.equal(noticeText({ count: 3, first: true }), 'Logros calculados desde tu historial: 3 nuevos.');
  assert.equal(noticeText({ count: 1, first: true }), 'Logros calculados desde tu historial: 1 nuevo.');
  assert.equal(noticeText({ count: 2, first: false }), '2 logros nuevos desde la última vez.');
  assert.equal(noticeText({ count: 1, first: false }), '1 logro nuevo desde la última vez.');
  for (const count of [0, -1, NaN, undefined]) assert.equal(noticeText({ count, first: false }), null);
});

// ---------- Textos ----------
await test('textos: ninguno de la vista habla de perder, derrotas o fallos', () => {
  const rich = { [g0.id]: { ...winsRun('2026-01-01', 150), '2026-12-25': day('won'), '2026-12-14': day('lost') } };
  const v = view(catalog, rich);
  const texts = [];
  for (const c of cellsOf(v)) texts.push(c.name, c.desc, ...(c.since ? [sinceLabel(c.since)] : []));
  texts.push(noticeText({ count: 1, first: true }), noticeText({ count: 4, first: false }), NEXT_HIDDEN_TEXT);
  const ui = readFileSync(new URL('../shell/hall-of-fame-ui.js', import.meta.url), 'utf8');
  const uiTexts = [...ui.slice(ui.indexOf('const TIER_NAMES')).matchAll(/'([^'\n]{3,})'/g)].map((m) => m[1]).filter((s) => /\s|[A-Z]/.test(s) && !/^(ach-|hof-)/.test(s));
  for (const t of [...texts, ...uiTexts.slice(0, 40)]) assert.ok(!/perd|derrot|fall/i.test(t), t);
});

await test('textos: lo oculto se escribe «???» desde el módulo puro (la pantalla no lleva pistas)', () => {
  assert.equal(NEXT_HIDDEN_TEXT, 'Siguiente: ???');
  assert.equal(HIDDEN_LABEL, '???');
  assert.ok(!/\?\?\?/.test(readFileSync(new URL('../shell/hall-of-fame-ui.js', import.meta.url), 'utf8')));
});

await test('la pantalla lee y escribe solo la clave de «vistos» y usa la rejilla', () => {
  const ui = readFileSync(new URL('../shell/hall-of-fame-ui.js', import.meta.url), 'utf8');
  assert.match(ui, /hortelano:achievements:seen/);
  assert.match(ui, /stampsView\(/);
  assert.match(ui, /achNotice/);
  const setItems = [...ui.matchAll(/localStorage\.setItem\(([^,]+),/g)].map((m) => m[1]);
  assert.deepEqual(setItems, ['SEEN_KEY']);
});

// --- Panel al tocar un sello (solo táctil): stampTitle y stampDetail ---
const { stampTitle, stampDetail, TIER_NAMES } = V;
const progressView = () => view(catalog, { [g0.id]: winsRun('2027-01-01', 12) });

await test('stampTitle: el tooltip del ratón es exactamente el de siempre (escritorio idéntico)', () => {
  const cells = cellsOf(progressView());
  assert.ok(cells.length > 30);
  for (const c of cells) {
    const legacy = [c.desc, ...c.tiers.map((t) => `${TIER_NAMES[t.tier]}: ${t.n == null ? HIDDEN_LABEL : t.n}${t.done ? ' (conseguido)' : ''}`)].join('\n');
    assert.equal(stampTitle(c), legacy, c.family);
  }
  assert.deepEqual(TIER_NAMES, { bronze: 'Bronce', silver: 'Plata', gold: 'Oro', master: 'Maestro' });
});

await test('stampDetail: nombre, descripción y niveles de cada sello, los mismos que el tooltip', () => {
  for (const c of cellsOf(progressView())) {
    const d = stampDetail(c);
    assert.equal(d.name, c.name);
    assert.equal(d.desc, c.desc);
    assert.equal(d.levels.length, c.tiers.length);
    assert.deepEqual(d.levels.map((l) => l.text), stampTitle(c).split('\n').slice(1), 'niveles = líneas del tooltip');
    assert.equal(d.done, Boolean(c.done));
  }
});

await test('stampDetail: un nivel oculto nunca enseña su número', () => {
  const hiddenCells = cellsOf(progressView()).filter((c) => c.tiers.some((t) => t.n == null));
  assert.ok(hiddenCells.length > 0, 'hay sellos con niveles ocultos para probarlo');
  for (const c of hiddenCells) {
    const d = stampDetail(c);
    c.tiers.forEach((t, i) => {
      if (t.n != null) return;
      assert.equal(d.levels[i].n, null);
      assert.equal(d.levels[i].text, `${TIER_NAMES[t.tier]}: ${HIDDEN_LABEL}${t.done ? ' (conseguido)' : ''}`);
    });
  }
  assert.equal(stampDetail({ name: 'X', desc: 'd', done: false, tiers: [{ tier: 'gold', n: null, done: false }], nextHidden: true }).levels[0].n, null);
});

await test('stampDetail: conseguido con fecha; si no, progreso o «Siguiente: ???»; el progreso no se inventa', () => {
  const cells = cellsOf(progressView());
  const done = cells.find((c) => c.done && c.date);
  assert.deepEqual([stampDetail(done).done, stampDetail(done).date, stampDetail(done).progress], [true, done.date, null]);
  const bar = cells.find((c) => !c.done && c.bar?.target > 0);
  assert.equal(stampDetail(bar).progress, `Progreso: ${bar.bar.value}/${bar.bar.target}`);
  assert.equal(stampDetail(bar).date, null);
  const hiddenNext = stampDetail({ name: 'N', desc: 'd', done: false, nextHidden: true, bar: { value: 7, target: 99 }, tiers: [] });
  assert.equal(hiddenNext.progress, NEXT_HIDDEN_TEXT);
  assert.ok(!JSON.stringify(hiddenNext).includes('99'), 'el objetivo oculto no se cuela');
  assert.equal(stampDetail({ name: 'S', done: false, tiers: [] }).progress, null);
  assert.equal(stampDetail({ name: 'S', done: false, tiers: [] }).desc, '');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
