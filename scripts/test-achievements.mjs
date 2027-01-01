#!/usr/bin/env node
// Logros (runner/achievements.js): regresión de los tres actuales (primer intento, completar todos,
// ocultos por variante) y de la tabla declarativa que los calcula (contexto, semanas, niveles).
// Todo sale de historiales de prueba; los dailies salen de games/*, sin ids escritos a mano.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const A = await import('../runner/achievements.js');
const { achievementsFor } = A;
const { normalizeHistory, HISTORY_VERSION } = await import('../runner/history.js');
const { teamReaderFor } = await import('../runner/history-team.js');
const { RIVAL_VARIANTS_BY_ROM } = await import('../runner/legacy/rival-variants.js');
const { rivalStampView } = await import('../runner/rival-stamp.js');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; } catch (err) { failed += 1; console.error(`  FAIL ${name}`); console.error(err); }
}

const manifests = readdirSync(new URL('../games/', import.meta.url), { withFileTypes: true }).filter((d) => d.name !== 'mundodecampeones')
  .filter((d) => d.isDirectory())
  .map((d) => JSON.parse(readFileSync(new URL(`../games/${d.name}/game.manifest.json`, import.meta.url), 'utf8')))
  .map((m) => (teamReaderFor(m) ? m : { ...m, archive: { format: 'steven-expansion-v1', symbols: 'archive/symbols.json' } }));
const catalog = manifests.map((m) => ({ id: m.id, name: m.name, boss: m.id.replace('daily', '').toUpperCase() }));
const withManifest = (list) => list.map((g) => ({ ...g, manifest: manifests.find((m) => m.id === g.id) ?? null }));

const day = (result, extra = {}) => ({ result, end: 'battle', at: 1, content: null, rom: null, team: null, teamSource: null, ...extra });
const norm = (g, days) => normalizeHistory({ v: HISTORY_VERSION, game: g, days, pending: null }, g);
const hist = (list, byGame) => Object.fromEntries(list.map((g) => [g.id, norm(g.id, byGame[g.id] ?? {})]));
const firstTryOf = (ach, id) => ach.firstTry.find((f) => f.id === id);

// Variante con logro y su ROM, buscadas en la tabla (sin escribir su id).
const [SECRET_ROM, SECRET_VARIANT] = Object.entries(RIVAL_VARIANTS_BY_ROM)
  .flatMap(([rom, list]) => list.filter((v) => v.achievement).map((v) => [rom, v]))[0];
const OTHER_ROM = Object.keys(RIVAL_VARIANTS_BY_ROM).find((r) => r !== SECRET_ROM);
const PLAIN_VARIANT = Object.values(RIVAL_VARIANTS_BY_ROM).flat().find((v) => !v.achievement);
const SECRET_KEY = `secret:${SECRET_VARIANT.achievement.id}`;
const secretDay = (result, extra = {}) => day(result, { rom: SECRET_ROM, rival: { v: SECRET_VARIANT.id }, ...extra });
// Un daily del catálogo cuyo manifest sabe dibujar el sello de la variante (si alguno puede).
const stampGame = withManifest(catalog).find((g) => rivalStampView(secretDay('won'), g.manifest));
const [g0, g1, g2, g3] = catalog;

// ---------- Regresión: primer intento ----------
await test('firstTry: victoria con dayNumber 1 da la fecha', () => {
  const ach = achievementsFor(catalog, hist(catalog, { [g0.id]: { '2026-12-01': day('won', { dayNumber: 1 }) } }));
  assert.deepEqual(firstTryOf(ach, g0.id), { key: `firstTry:${g0.id}`, id: g0.id, name: g0.name, boss: g0.boss, done: true, date: '2026-12-01' });
});

await test('firstTry: dayNumber 1 pero perdido no cuenta', () => {
  const ach = achievementsFor(catalog, hist(catalog, { [g0.id]: { '2026-12-01': day('lost', { dayNumber: 1 }), '2026-12-02': day('won', { dayNumber: 2 }) } }));
  assert.deepEqual([firstTryOf(ach, g0.id).done, firstTryOf(ach, g0.id).date], [false, null]);
});

await test('firstTry: victoria sin dayNumber (días antiguos) no cuenta', () => {
  const ach = achievementsFor(catalog, hist(catalog, { [g0.id]: { '2026-12-01': day('won') } }));
  assert.deepEqual([firstTryOf(ach, g0.id).done, firstTryOf(ach, g0.id).date], [false, null]);
});

await test('firstTry: con varios días coge la primera fecha válida', () => {
  const ach = achievementsFor(catalog, hist(catalog, { [g0.id]: {
    '2026-12-09': day('won', { dayNumber: 1 }),
    '2026-12-03': day('won', { dayNumber: 1 }),
    '2026-12-01': day('lost', { dayNumber: 1 }),
    '2026-12-02': day('won'),
  } }));
  assert.equal(firstTryOf(ach, g0.id).date, '2026-12-03');
});

await test('firstTry: un juego sin historial (o sin entrada en histories) sale sin hacer', () => {
  const ach = achievementsFor(catalog, {});
  assert.equal(ach.firstTry.length, catalog.length);
  for (const f of ach.firstTry) assert.deepEqual([f.done, f.date], [false, null]);
  const sinName = achievementsFor([{ id: 'dailyx' }], {});
  assert.deepEqual(sinName.firstTry, [{ key: 'firstTry:dailyx', id: 'dailyx', name: 'dailyx', boss: '', done: false, date: null }]);
});

// ---------- Regresión: completar ----------
await test('complete: solo hecho si todos los dailies tienen una victoria; fecha = la mayor de las primeras', () => {
  const days = Object.fromEntries(catalog.map((g, i) => [g.id, {
    [`2026-12-0${i + 2}`]: day('won'), // la primera victoria de cada uno
    '2026-12-20': day('won'),
  }]));
  days[g1.id] = { '2026-12-01': day('lost'), ...days[g1.id] }; // una derrota antes no cuenta
  const all = achievementsFor(catalog, hist(catalog, days)).complete;
  assert.deepEqual([all.key, all.done, all.beaten, all.total], ['complete', true, catalog.length, catalog.length]);
  assert.equal(all.date, `2026-12-0${catalog.length + 1}`, 'la mayor de las primeras victorias, no la última del historial');
  assert.deepEqual(all.games.map((g) => g.id), catalog.map((g) => g.id));
  assert.equal(all.games[1].date, '2026-12-03');
  // sin la victoria del último
  delete days[catalog.at(-1).id];
  const part = achievementsFor(catalog, hist(catalog, days)).complete;
  assert.deepEqual([part.done, part.date, part.beaten, part.total], [false, null, catalog.length - 1, catalog.length]);
  assert.deepEqual(part.games.at(-1), { id: catalog.at(-1).id, name: catalog.at(-1).name, done: false, date: null });
});

await test('complete: con 0 juegos no hay nada que completar', () => {
  assert.deepEqual(achievementsFor([], {}).complete, { key: 'complete', done: false, date: null, beaten: 0, total: 0, games: [] });
});

await test('complete: funciona con un 5.º y un 6.º daily inventados (manifest clonado con otro id)', () => {
  const extra = [5, 6].map((n) => ({ ...manifests[0], id: `dailyextra${n}`, name: `Extra ${n}` }));
  const six = [...catalog, ...extra.map((m) => ({ id: m.id, name: m.name }))];
  const days = Object.fromEntries(six.map((g, i) => [g.id, { [`2026-12-${String(i + 1).padStart(2, '0')}`]: day('won') }]));
  const all = achievementsFor(six, hist(six, days));
  assert.deepEqual([all.complete.done, all.complete.beaten, all.complete.total, all.complete.date], [true, 6, 6, '2026-12-06']);
  assert.equal(all.firstTry.length, 6);
  delete days.dailyextra6;
  const miss = achievementsFor(six, hist(six, days)).complete;
  assert.deepEqual([miss.done, miss.beaten, miss.total], [false, 5, 6]);
});

// ---------- Regresión: ocultos ----------
await test('secret: la tabla de variantes tiene un logro (si no, estos tests no miden nada)', () => {
  assert.ok(SECRET_VARIANT.achievement.title && SECRET_VARIANT.achievement.desc && OTHER_ROM && PLAIN_VARIANT);
});

await test('secret: victoria con la variante y la ROM correcta da el logro, con su forma completa', () => {
  const g = stampGame ?? { ...withManifest(catalog)[0] };
  const list = catalog.map((c) => (c.id === g.id ? g : c));
  const ach = achievementsFor(list, hist(list, { [g.id]: { '2026-12-04': secretDay('won') } }));
  assert.equal(ach.secret.length, 1);
  const s = ach.secret[0];
  assert.deepEqual(Object.keys(s).sort(), ['date', 'desc', 'gameId', 'key', 'stamp', 'title']);
  assert.deepEqual([s.key, s.title, s.desc, s.date, s.gameId], [SECRET_KEY, SECRET_VARIANT.achievement.title, SECRET_VARIANT.achievement.desc, '2026-12-04', g.id]);
  assert.deepEqual(s.stamp, rivalStampView(secretDay('won'), g.manifest ?? null));
  if (stampGame) assert.ok(s.stamp.parts.length > 0, 'con manifest, el sello trae su imagen');
});

await test('secret: sin manifest el logro sale igual, con stamp null', () => {
  const ach = achievementsFor(catalog, hist(catalog, { [g0.id]: { '2026-12-04': secretDay('won') } }));
  assert.equal(ach.secret.length, 1);
  assert.equal(ach.secret[0].stamp, null);
});

await test('secret: una derrota no lo desbloquea', () => {
  const ach = achievementsFor(catalog, hist(catalog, { [g0.id]: { '2026-12-04': secretDay('lost') } }));
  assert.deepEqual(ach.secret, []);
});

await test('secret: sin ROM, con otra ROM, con variante sin logro o sin variante: no aparece', () => {
  const cases = {
    sinRom: day('won', { rival: { v: SECRET_VARIANT.id } }),
    otraRom: day('won', { rom: OTHER_ROM, rival: { v: SECRET_VARIANT.id } }),
    sinLogro: day('won', { rom: SECRET_ROM, rival: { v: PLAIN_VARIANT.id } }),
    sinVariante: day('won', { rom: SECRET_ROM }),
  };
  for (const [name, d] of Object.entries(cases)) {
    const ach = achievementsFor(catalog, hist(catalog, { [g0.id]: { '2026-12-04': d } }));
    assert.deepEqual(ach.secret, [], name);
  }
});

await test('secret: con dos días gana la fecha más antigua (también entre dailies)', () => {
  const ach = achievementsFor(catalog, hist(catalog, {
    [g0.id]: { '2026-12-09': secretDay('won'), '2026-12-05': secretDay('won') },
    [g1.id]: { '2026-12-03': secretDay('won') },
  }));
  assert.equal(ach.secret.length, 1, 'una sola clave aunque se haya ganado varias veces');
  assert.deepEqual([ach.secret[0].date, ach.secret[0].gameId], ['2026-12-03', g1.id]);
});

await test('secret: no conseguido, no aparece en absoluto (ni contado, ni en el resto de la salida)', () => {
  const ach = achievementsFor(catalog, hist(catalog, { [g0.id]: { '2026-12-04': secretDay('lost') } }));
  assert.deepEqual(ach.secret, []);
  assert.ok(!JSON.stringify(ach).includes('secret:'), 'ni una pista');
  assert.ok(!JSON.stringify(ach).includes(SECRET_VARIANT.achievement.title));
  assert.deepEqual(Object.keys(ach).sort(), ['complete', 'firstTry', 'secret']);
});

// ---------- Regresión: forma de salida completa ----------
// Calculado con el achievements.js de antes del refactor.
const SNAPSHOT = {
  secret: [
    {
      key: 'secret:ev',
      title: 'EL DÍA QUE NADIE ESPERABA',
      desc: 'Has ganado el combate secreto de Daily Cintia.',
      date: '2026-12-07',
      gameId: 'dailycintia',
      stamp: {
        id: 'ev',
        label: 'Combate secreto',
        parts: [
          {
            kind: 'species',
            path: 'sprites/front/expansion-8fb02c6/493.png'
          }
        ],
        onCard: false
      }
    }
  ],
  firstTry: [
    {
      key: 'firstTry:dailycintia',
      id: 'dailycintia',
      name: 'Daily Cintia',
      boss: 'CINTIA',
      done: true,
      date: '2026-12-07'
    },
    {
      key: 'firstTry:dailygold',
      id: 'dailygold',
      name: 'Daily Gold',
      boss: 'GOLD',
      done: false,
      date: null
    },
    {
      key: 'firstTry:dailyred',
      id: 'dailyred',
      name: 'Daily Red',
      boss: 'RED',
      done: false,
      date: null
    },
    {
      key: 'firstTry:dailysteven',
      id: 'dailysteven',
      name: 'Daily Steven',
      boss: 'STEVEN',
      done: false,
      date: null
    }
  ],
  complete: {
    key: 'complete',
    done: false,
    date: null,
    beaten: 3,
    total: 4,
    games: [
      {
        id: 'dailycintia',
        name: 'Daily Cintia',
        done: true,
        date: '2026-12-07'
      },
      {
        id: 'dailygold',
        name: 'Daily Gold',
        done: true,
        date: '2026-12-03'
      },
      {
        id: 'dailyred',
        name: 'Daily Red',
        done: false,
        date: null
      },
      {
        id: 'dailysteven',
        name: 'Daily Steven',
        done: true,
        date: '2026-12-06'
      }
    ]
  }
};
const MIXED = withManifest(catalog.slice(0, 4));
const mixedHist = () => hist(MIXED, {
  [g0.id]: { '2026-12-01': day('won', { dayNumber: 1 }), '2026-12-05': day('lost', { dayNumber: 2 }) },
  [g1.id]: { '2026-12-02': day('lost', { dayNumber: 1 }), '2026-12-03': day('won', { dayNumber: 2 }) },
  [g2.id]: {},
  [g3.id]: { '2026-12-06': day('won') },
  [stampGame.id]: { ...(stampGame.id === g3.id ? { '2026-12-06': day('won') } : {}), '2026-12-07': secretDay('won', { dayNumber: 1 }), '2026-12-08': day('lost') },
});

await test('forma de salida: historial mixto de 4 dailies contra un snapshot', () => {
  assert.equal(MIXED.length, 4, 'el snapshot es de cuatro dailies');
  assert.deepEqual(achievementsFor(MIXED, mixedHist()), SNAPSHOT);
});

// ---------- Tabla declarativa: contexto, semanas, niveles ----------
const { buildContext, evaluateAll, ACHIEVEMENTS, dateAtCount, weekOf, streakReachDates } = A;
const LEGACY = ['firstTry', 'complete', 'secret'];
const legacyOnly = (list) => list.filter((e) => LEGACY.includes(e.family));

await test('buildContext: fechas jugadas unidas y ordenadas, y quién ganó cada día', () => {
  const hs = hist(catalog, {
    [g0.id]: { '2026-12-05': day('won'), '2026-12-01': day('lost'), '2026-12-03': day('won') },
    [g1.id]: { '2026-12-03': day('won'), '2026-12-02': day('lost') },
  });
  const ctx = buildContext(catalog, hs, { today: '2026-12-10' });
  assert.deepEqual(ctx.playedDates, ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-05']);
  assert.deepEqual([...ctx.wonByDate.keys()], ['2026-12-03', '2026-12-05'], 'solo días con victoria, por fecha');
  assert.deepEqual([...ctx.wonByDate.get('2026-12-03')].sort(), [g0.id, g1.id].sort());
  assert.deepEqual([...ctx.wonByDate.get('2026-12-05')], [g0.id]);
  const c0 = ctx.byId.get(g0.id);
  assert.deepEqual([c0.dates, c0.wonDates, c0.firstWin], [['2026-12-01', '2026-12-03', '2026-12-05'], ['2026-12-03', '2026-12-05'], '2026-12-03']);
  assert.deepEqual([c0.name, c0.boss], [g0.name, g0.boss]);
  assert.equal(ctx.byId.get(g2.id).firstWin, null);
  assert.deepEqual(ctx.games.map((g) => g.id), catalog.map((g) => g.id), 'el orden del catálogo');
});

await test('buildContext: rachas con el today inyectado y Pokédex perezosa que no rompe sin manifest', () => {
  const hs = hist(catalog, { [g0.id]: { '2026-12-08': day('won'), '2026-12-09': day('won') } });
  assert.equal(buildContext(catalog, hs, { today: '2026-12-10' }).byId.get(g0.id).streaks.win, 2);
  assert.equal(buildContext(catalog, hs, { today: '2026-12-20' }).byId.get(g0.id).streaks.win, 0, 'la racha ya no vive');
  assert.equal(buildContext(catalog, hs, { today: '2026-12-20' }).byId.get(g0.id).streaks.bestWin, 2);
  const ctx = buildContext(catalog, hs, { today: '2026-12-10' }); // sin manifest en el catálogo
  assert.equal(ctx.byId.get(g0.id).manifest, null);
  assert.equal(ctx.byId.get(g0.id).dex.seen, 0);
  assert.equal(ctx.byId.get(g0.id).dex, ctx.byId.get(g0.id).dex, 'se calcula una vez');
  const conManifest = buildContext(withManifest(catalog), hs, { today: '2026-12-10' });
  assert.equal(conManifest.byId.get(g0.id).dex.seen, 0);
});

await test('buildContext: sin historiales, sin juegos y today por defecto = la fecha local de hoy', () => {
  const empty = buildContext([], {});
  assert.deepEqual([empty.games, empty.playedDates, [...empty.wonByDate]], [[], [], []]);
  const d = new Date();
  const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  assert.equal(buildContext(catalog, {}).today, local);
  assert.match(buildContext(catalog, {}).today, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(buildContext(catalog, {}, { today: '2027-01-02' }).today, '2027-01-02');
});

await test('semana lunes-domingo: solo depende del texto de la fecha', () => {
  const w = buildContext(catalog, {}).weekOf;
  assert.equal(w, weekOf);
  assert.deepEqual([w('2026-12-16').start, w('2026-12-16').end], ['2026-12-14', '2026-12-20'], 'un miércoles');
  assert.deepEqual([w('2026-12-14').start, w('2026-12-14').end], ['2026-12-14', '2026-12-20'], 'el lunes abre la semana');
  assert.deepEqual([w('2026-12-20').start, w('2026-12-20').end], ['2026-12-14', '2026-12-20'], 'el domingo cierra la suya, no abre otra');
  assert.deepEqual([w('2026-12-21').start, w('2026-12-21').end], ['2026-12-21', '2026-12-27'], 'el lunes siguiente ya es otra');
  assert.deepEqual(w('2026-12-14').dates, ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
});

await test('semana lunes-domingo: cambio de año y años bisiestos', () => {
  for (const d of ['2026-12-28', '2026-12-31', '2027-01-01', '2027-01-03']) {
    assert.deepEqual([weekOf(d).start, weekOf(d).end], ['2026-12-28', '2027-01-03'], d);
  }
  assert.equal(weekOf('2027-01-04').start, '2027-01-04');
  assert.deepEqual(weekOf('2028-03-01').dates.slice(0, 3), ['2028-02-28', '2028-02-29', '2028-03-01'], '29 de febrero');
  assert.equal(weekOf('2026-12-20').dates.length, 7);
});

await test('dateAtCount: la fecha en que el contador llega a n', () => {
  const dates = ['2026-12-01', '2026-12-02', '2026-12-02', '2026-12-05'];
  assert.equal(dateAtCount(dates, 1), '2026-12-01');
  assert.equal(dateAtCount(dates, 2), '2026-12-02');
  assert.equal(dateAtCount(dates, 3), '2026-12-02', 'dos sucesos el mismo día: el umbral se cruza ese día');
  assert.equal(dateAtCount(dates, 4), '2026-12-05');
  assert.equal(dateAtCount(dates, 5), null, 'aún no llega');
  assert.equal(dateAtCount([], 1), null);
  assert.equal(dateAtCount(dates, 0), null);
  assert.equal(dateAtCount(dates, -1), null);
  assert.equal(dateAtCount(dates, 1.5), null);
});

await test('evaluateAll: claves únicas, orden estable y campos de cada entrada', () => {
  const hs = mixedHist();
  const a = evaluateAll(buildContext(MIXED, hs, { today: '2026-12-10' }));
  const b = evaluateAll(buildContext(MIXED, hs, { today: '2026-12-10' }));
  assert.deepEqual(a, b, 'mismo historial, misma lista y mismo orden');
  const keys = a.map((x) => x.key);
  assert.equal(new Set(keys).size, keys.length, 'claves únicas');
  assert.deepEqual(legacyOnly(a).map((x) => x.key), [...MIXED.map((g) => `firstTry:${g.id}`), 'complete', SECRET_KEY], 'el orden de la tabla, y dentro, el del catálogo');
  for (const e of a) {
    assert.ok(['game', 'global', 'variant'].includes(e.scope));
    assert.equal(typeof e.done, 'boolean');
    assert.equal(e.done, Boolean(e.date));
    assert.equal(typeof e.hidden, 'boolean');
    assert.ok(e.key.startsWith(e.family) || e.key === e.family);
  }
  assert.deepEqual(a.find((x) => x.key === 'complete'), { key: 'complete', family: 'complete', scope: 'global', hidden: false, done: false, date: null, progress: 3 });
  assert.equal(a.find((x) => x.key === `firstTry:${g0.id}`).gameId, g0.id);
});

await test('evaluateAll: un oculto no conseguido no se devuelve; conseguido, sí', () => {
  const lost = evaluateAll(buildContext(catalog, hist(catalog, { [g0.id]: { '2026-12-04': secretDay('lost') } })));
  assert.ok(!lost.some((e) => e.family === 'secret'), 'ausente, no como «done: false»');
  assert.equal(legacyOnly(lost).length, catalog.length + 1);
  const won = evaluateAll(buildContext(catalog, hist(catalog, { [g0.id]: { '2026-12-04': secretDay('won') } })));
  const sec = won.filter((e) => e.family === 'secret');
  assert.deepEqual(sec.map((e) => [e.key, e.done, e.hidden, e.date, e.gameId]), [[SECRET_KEY, true, true, '2026-12-04', g0.id]]);
});

await test('tabla: familias únicas y definiciones bien formadas, con niveles incluidos', () => {
  assert.deepEqual(ACHIEVEMENTS.map((d) => d.family), [...LEGACY, 'wins', 'winsIn', 'firstWin', 'winStreak', 'playDays', 'playStreak', 'anyWinStreak', 'fullHouse', 'weekTour', 'perfectWeek', 'dex', 'loyal', 'variants', 'allVariants', 'allFirstTry', 'noLoss', 'lastStand', 'early', 'nightOwl', 'dateXmas', 'dateTuesday13', 'meta']);
  for (const d of ACHIEVEMENTS) {
    assert.equal(typeof d.name, 'function', d.family);
    assert.equal(typeof d.desc, 'function', d.family);
    assert.ok(['game', 'global', 'variant'].includes(d.scope), d.family);
    assert.equal(typeof d.key, 'function');
    assert.equal(typeof d.evaluate, 'function');
    if (d.scope === 'variant') assert.equal(typeof d.subjects, 'function');
  }
  // Una definición con niveles (la de los futuros logros de volumen) da una clave por nivel.
  const tiered = {
    family: 'winsTest', scope: 'game',
    tiers: [{ n: 1, tier: 'bronze' }, { n: 3, tier: 'silver' }, { n: 5, tier: 'master', hidden: true }],
    key: (g, t) => `winsTest:${g.id}:${t.n}`,
    name: () => 'x', desc: () => 'y',
    evaluate: (ctx, g, t) => dateAtCount(g.wonDates, t.n),
    progress: (ctx, g) => g.wonDates.length,
  };
  ACHIEVEMENTS.push(tiered);
  try {
    const hs = hist(catalog, { [g0.id]: { '2026-12-01': day('won'), '2026-12-02': day('lost'), '2026-12-03': day('won'), '2026-12-04': day('won') } });
    const mine = evaluateAll(buildContext(catalog, hs)).filter((e) => e.family === 'winsTest' && e.gameId === g0.id);
    assert.deepEqual(mine.map((e) => [e.key, e.tier, e.n, e.done, e.date, e.progress]), [
      [`winsTest:${g0.id}:1`, 'bronze', 1, true, '2026-12-01', 3],
      [`winsTest:${g0.id}:3`, 'silver', 3, true, '2026-12-04', 3],
    ], 'el nivel maestro (oculto) no sale hasta conseguirlo');
    assert.equal(evaluateAll(buildContext(catalog, hs)).filter((e) => e.family === 'winsTest').length, 2 + 2 * (catalog.length - 1));
    tiered.since = '2026-12-04';
    assert.deepEqual(evaluateAll(buildContext(catalog, hs)).filter((e) => e.family === 'winsTest' && e.done).map((e) => e.n), [3], '«since»: lo anterior no vale');
  } finally { ACHIEVEMENTS.pop(); }
  assert.equal(ACHIEVEMENTS.length, 25);
});

await test('achievementsFor y evaluateAll dan lo mismo en fechas y claves', () => {
  const hs = mixedHist();
  const ach = achievementsFor(MIXED, hs);
  const flat = evaluateAll(buildContext(MIXED, hs));
  const dates = Object.fromEntries(flat.map((e) => [e.key, e.date]));
  for (const f of ach.firstTry) assert.equal(f.date, dates[f.key]);
  for (const sec of ach.secret) assert.equal(sec.date, dates[sec.key]);
  assert.equal(ach.complete.date, dates.complete);
});

// ---------- Tanda (a): victorias, rachas, constancia y pleno ----------
const mk = (list, byGame, today = '2027-12-31') => evaluateAll(buildContext(list, hist(list, byGame), { today }));
const ent = (all, key) => all.find((e) => e.key === key);
// n fechas seguidas desde `start`, todas con el mismo resultado.
const run = (start, n, result = 'won') => Object.fromEntries(Array.from({ length: n }, (_, i) => {
  const d = new Date(`${start}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + i);
  return [d.toISOString().slice(0, 10), day(result)];
}));
const dateOf = (start, i) => { const d = new Date(`${start}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10); };
const NEW_FAMILIES = ['wins', 'winsIn', 'firstWin', 'winStreak', 'playDays', 'playStreak', 'anyWinStreak', 'fullHouse'];
const { streaksFor } = await import('../runner/daily-dex.js');

await test('streakReachDates: fecha en que la mejor racha llega a 1, 2, 3… (récords, no rachas viejas)', () => {
  assert.deepEqual(streakReachDates([]), []);
  assert.deepEqual(streakReachDates(['2026-12-01']), ['2026-12-01']);
  // racha de 2, hueco, racha de 3: el 3 llega el 06; el 2 sigue siendo el de la primera
  assert.deepEqual(streakReachDates(['2026-12-01', '2026-12-02', '2026-12-04', '2026-12-05', '2026-12-06']), ['2026-12-01', '2026-12-02', '2026-12-06']);
  // cambio de mes, de año y 29 de febrero
  assert.deepEqual(streakReachDates(['2026-12-31', '2027-01-01']), ['2026-12-31', '2027-01-01']);
  assert.deepEqual(streakReachDates(['2028-02-28', '2028-02-29', '2028-03-01']).length, 3);
  assert.equal(streakReachDates(['2027-02-28', '2027-03-01']).length, 2);
  assert.equal(streakReachDates(['2027-02-27', '2027-03-01']).length, 1, 'el 28 falta');
  assert.deepEqual(streakReachDates(['1', '2', '4'], (a, b) => Number(b) - Number(a) === 1), ['1', '2']);
});

await test('nuevas familias: claves únicas con el formato pedido, name y desc en cada entrada de la definición', () => {
  const all = mk(catalog, Object.fromEntries(catalog.map((g) => [g.id, run('2026-12-01', 400)])));
  const keys = all.map((e) => e.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const k of ['wins:10', 'wins:365', `winsIn:${g0.id}:100`, 'firstWin', `winStreak:${g1.id}:30`, 'playDays:365', 'playStreak:100', 'anyWinStreak:30', 'fullHouse:100']) assert.ok(keys.includes(k), k);
  assert.ok(!keys.includes('anyWinStreak:365') && !keys.includes(`winsIn:${g0.id}:365`));
  const fam = (f) => all.filter((e) => e.family === f).length;
  assert.deepEqual(NEW_FAMILIES.map(fam), [4, 3 * catalog.length, 1, 4 * catalog.length, 4, 4, 3, 4]);
  for (const e of all.filter((x) => NEW_FAMILIES.includes(x.family))) assert.match(e.key, /^[A-Za-z]+(:[a-z0-9]+)*$/);
});

await test('wins: cruce exacto de cada umbral sumando dailies, con dos victorias el mismo día', () => {
  // 9 victorias entre g0 y g1, la 10.ª el 12-06 (dos el mismo día)
  const byGame = { [g0.id]: { ...run('2026-12-01', 4), '2026-12-09': day('lost') }, [g1.id]: { ...run('2026-12-01', 4), '2026-12-06': day('won') } };
  let all = mk(catalog, byGame);
  assert.deepEqual([ent(all, 'wins:10').done, ent(all, 'wins:10').progress], [false, 9]);
  byGame[g2.id] = { '2026-12-07': day('won') };
  all = mk(catalog, byGame);
  assert.deepEqual([ent(all, 'wins:10').done, ent(all, 'wins:10').date, ent(all, 'wins:10').progress, ent(all, 'wins:10').tier], [true, '2026-12-07', 10, 'bronze']);
  assert.equal(ent(all, 'wins:50').done, false);
  // el cruce lo marca la fecha ordenada: dos victorias el mismo día cuentan dos
  const two = mk(catalog, { [g0.id]: run('2026-12-01', 9), [g1.id]: { '2026-12-09': day('won') } });
  assert.equal(ent(two, 'wins:10').date, '2026-12-09', 'dos victorias el 09: la 9.ª y la 10.ª');
  assert.equal(ent(two, 'wins:10').progress, 10);
  // 50, 150 y 365 con un solo daily (365 oculto hasta conseguirlo)
  const big = (n) => mk(catalog, { [g0.id]: run('2026-01-01', n) });
  assert.equal(ent(big(49), 'wins:50').done, false);
  assert.deepEqual([ent(big(50), 'wins:50').done, ent(big(50), 'wins:50').date], [true, dateOf('2026-01-01', 49)]);
  assert.equal(ent(big(150), 'wins:150').date, dateOf('2026-01-01', 149));
  assert.equal(ent(big(364), 'wins:365'), undefined, 'maestro oculto: ni aparece');
  assert.equal(ent(big(365), 'wins:365').date, '2026-12-31');
  assert.equal(ent(big(365), 'wins:365').hidden, true);
  assert.equal(ent(big(364), 'wins:150').hidden, false);
});

await test('winsIn: por daily, umbral exacto y solo victorias de ese daily', () => {
  const byGame = { [g0.id]: { ...run('2026-12-01', 9), '2026-12-20': day('lost') }, [g1.id]: run('2026-12-01', 30) };
  let all = mk(catalog, byGame);
  assert.deepEqual([ent(all, `winsIn:${g0.id}:10`).done, ent(all, `winsIn:${g0.id}:10`).progress], [false, 9]);
  assert.deepEqual([ent(all, `winsIn:${g1.id}:10`).done, ent(all, `winsIn:${g1.id}:10`).date], [true, '2026-12-10']);
  assert.equal(ent(all, `winsIn:${g1.id}:50`).done, false);
  assert.equal(ent(all, `winsIn:${g2.id}:10`).progress, 0);
  byGame[g0.id]['2026-12-30'] = day('won');
  all = mk(catalog, byGame);
  assert.equal(ent(all, `winsIn:${g0.id}:10`).date, '2026-12-30', 'la derrota no suma');
  assert.equal(ent(all, `winsIn:${g0.id}:100`).gameId, g0.id);
  assert.equal(ent(mk(catalog, { [g0.id]: run('2026-01-01', 100) }), `winsIn:${g0.id}:100`).date, '2026-04-10');
  assert.equal(ent(mk(catalog, { [g0.id]: run('2026-01-01', 99) }), `winsIn:${g0.id}:100`).done, false);
  assert.equal(ent(mk(catalog, { [g0.id]: run('2026-01-01', 50) }), `winsIn:${g0.id}:50`).tier, 'silver');
});

await test('firstWin: la victoria más antigua de cualquier daily; sin victorias, sin hacer', () => {
  assert.deepEqual([ent(mk(catalog, {}), 'firstWin').done, ent(mk(catalog, {}), 'firstWin').date], [false, null]);
  assert.equal(ent(mk(catalog, { [g0.id]: { '2026-12-01': day('lost') } }), 'firstWin').done, false);
  const all = mk(catalog, { [g0.id]: { '2026-12-09': day('won') }, [g3.id]: { '2026-12-04': day('won'), '2026-12-01': day('lost') } });
  assert.equal(ent(all, 'firstWin').date, '2026-12-04');
  assert.equal(ent(all, 'firstWin').scope, 'global');
});

await test('winStreak: cruce exacto de 3, 7, 14 y 30, día anterior no conseguido y progress = bestWin', () => {
  for (const [n, tier] of [[3, 'bronze'], [7, 'silver'], [14, 'gold'], [30, 'master']]) {
    const key = `winStreak:${g0.id}:${n}`;
    const before = mk(catalog, { [g0.id]: run('2026-12-01', n - 1) });
    assert.equal(ent(before, key)?.done ?? false, false, `${n - 1} días: no`);
    assert.equal(ent(before, key)?.progress ?? n - 1, n - 1);
    const at = mk(catalog, { [g0.id]: run('2026-12-01', n) });
    assert.deepEqual([ent(at, key).done, ent(at, key).date, ent(at, key).tier, ent(at, key).progress], [true, dateOf('2026-12-01', n - 1), tier, n]);
    // al día siguiente la fecha sigue siendo la del cruce
    assert.equal(ent(mk(catalog, { [g0.id]: run('2026-12-01', n + 3) }), key).date, dateOf('2026-12-01', n - 1));
  }
  const nada = mk(catalog, { [g0.id]: run('2026-12-01', 29) });
  assert.equal(ent(nada, `winStreak:${g0.id}:30`), undefined, 'maestro oculto hasta conseguirlo');
});

await test('winStreak: una derrota o un hueco cortan; cambio de mes y año; coherente con streaksFor().bestWin', () => {
  const cases = [
    { ...run('2026-12-01', 2), '2026-12-03': day('lost'), ...run('2026-12-04', 2) }, // derrota en medio
    { ...run('2026-12-01', 2), ...run('2026-12-04', 2) }, // hueco de un día
    run('2026-12-29', 6), // cruza el año
    { ...run('2027-02-26', 4), '2027-03-02': day('won') }, // febrero no bisiesto y hueco
    { ...run('2028-02-27', 4), ...run('2028-03-02', 1) }, // 29 de febrero
    { ...run('2026-12-01', 3), '2026-12-04': day('lost'), ...run('2026-12-05', 2), ...run('2026-12-07', 1) },
    {},
  ];
  for (const days of cases) {
    const h = hist(catalog, { [g0.id]: days });
    const best = streaksFor(h[g0.id], '2030-01-01').bestWin;
    const all = evaluateAll(buildContext(catalog, h, { today: '2030-01-01' }));
    assert.equal(all.find((e) => e.key === `winStreak:${g0.id}:3`).progress, best, JSON.stringify(Object.keys(days)));
    for (const n of [3, 7]) assert.equal(ent(all, `winStreak:${g0.id}:${n}`).done, best >= n);
  }
  const cut = mk(catalog, { [g0.id]: { ...run('2026-12-01', 2), '2026-12-03': day('lost'), ...run('2026-12-04', 2) } });
  assert.deepEqual([ent(cut, `winStreak:${g0.id}:3`).done, ent(cut, `winStreak:${g0.id}:3`).progress], [false, 2]);
  const year = mk(catalog, { [g0.id]: run('2026-12-30', 3) });
  assert.equal(ent(year, `winStreak:${g0.id}:3`).date, '2027-01-01');
});

await test('winStreak: nunca muestra la racha actual rota (progress = mejor racha, con o sin today vivo)', () => {
  const days = { ...run('2026-12-01', 5), '2026-12-06': day('lost') };
  for (const today of ['2026-12-06', '2026-12-07', '2027-06-01']) {
    assert.equal(ent(mk(catalog, { [g0.id]: days }, today), `winStreak:${g0.id}:3`).progress, 5, today);
  }
});

await test('playDays: días distintos jugados con cualquier resultado, unión de dailies', () => {
  const days = (n) => mk(catalog, { [g0.id]: run('2026-12-01', n, 'lost') }); // todo perdido: cuenta
  assert.equal(ent(days(6), 'playDays:7').done, false);
  assert.equal(ent(days(6), 'playDays:7').progress, 6);
  assert.deepEqual([ent(days(7), 'playDays:7').done, ent(days(7), 'playDays:7').date, ent(days(7), 'playDays:7').tier], [true, '2026-12-07', 'bronze']);
  // el mismo día en dos dailies es un solo día; con huecos
  const un = mk(catalog, { [g0.id]: { ...run('2026-12-01', 3), '2026-12-10': day('lost') }, [g1.id]: { '2026-12-02': day('won'), '2026-12-03': day('lost'), '2026-12-20': day('won'), '2026-12-25': day('lost'), '2026-12-26': day('won') } });
  assert.equal(ent(un, 'playDays:7').progress, 7);
  assert.equal(ent(un, 'playDays:7').date, '2026-12-26');
  const big = (n) => mk(catalog, { [g0.id]: run('2026-01-01', n, 'lost') });
  assert.equal(ent(big(29), 'playDays:30').done, false);
  assert.equal(ent(big(30), 'playDays:30').date, '2026-01-30');
  assert.equal(ent(big(100), 'playDays:100').date, '2026-04-10');
  assert.equal(ent(big(364), 'playDays:365'), undefined);
  assert.equal(ent(big(365), 'playDays:365').date, '2026-12-31');
  assert.equal(ent(big(365), 'playDays:365').hidden, true);
});

await test('playStreak: derrotas no cortan, un hueco sí; unión de dailies; cruce exacto y master oculto', () => {
  const key = (n) => `playStreak:${n}`;
  const mixto = { ...run('2026-12-01', 3), '2026-12-04': day('lost'), '2026-12-05': day('lost'), '2026-12-06': day('won'), '2026-12-07': day('lost') };
  const all = mk(catalog, { [g0.id]: mixto });
  assert.deepEqual([ent(all, key(7)).done, ent(all, key(7)).date, ent(all, key(7)).progress], [true, '2026-12-07', 7]);
  // los días los aportan distintos dailies
  const union = mk(catalog, { [g0.id]: { '2026-12-01': day('won'), '2026-12-03': day('won'), '2026-12-05': day('lost'), '2026-12-07': day('won') }, [g1.id]: { '2026-12-02': day('lost'), '2026-12-04': day('won'), '2026-12-06': day('lost') } });
  assert.equal(ent(union, key(7)).date, '2026-12-07');
  // un hueco de un día corta
  const hueco = mk(catalog, { [g0.id]: { ...run('2026-12-01', 6, 'lost'), ...run('2026-12-08', 6, 'lost') } });
  assert.deepEqual([ent(hueco, key(7)).done, ent(hueco, key(7)).progress], [false, 6]);
  const year = mk(catalog, { [g0.id]: run('2026-12-28', 7, 'lost') });
  assert.equal(ent(year, key(7)).date, '2027-01-03');
  assert.equal(ent(mk(catalog, { [g0.id]: run('2026-01-01', 29, 'lost') }), key(30)).done, false);
  assert.equal(ent(mk(catalog, { [g0.id]: run('2026-01-01', 30, 'lost') }), key(30)).date, '2026-01-30');
  assert.equal(ent(mk(catalog, { [g0.id]: run('2026-01-01', 364) }), key(365)), undefined);
  assert.deepEqual([ent(mk(catalog, { [g0.id]: run('2026-01-01', 365) }), key(365)).date, ent(mk(catalog, { [g0.id]: run('2026-01-01', 365) }), key(365)).hidden], ['2026-12-31', true]);
  assert.equal(ent(mk(catalog, { [g0.id]: run('2026-01-01', 99, 'lost') }), key(100)).done, false);
  assert.equal(ent(mk(catalog, { [g0.id]: run('2026-01-01', 100, 'lost') }), key(100)).date, '2026-04-10');
});

await test('anyWinStreak: días seguidos con alguna victoria; una derrota o un día sin ganar cortan', () => {
  const key = (n) => `anyWinStreak:${n}`;
  // cada día gana uno distinto; las derrotas del resto no cuentan como victoria
  const days = (n) => mk(catalog, { [g0.id]: Object.fromEntries(Object.entries(run('2026-12-01', n)).filter((_, i) => i % 2 === 0)), [g1.id]: Object.fromEntries(Object.entries(run('2026-12-01', n)).filter((_, i) => i % 2 === 1)), [g2.id]: { '2026-12-03': day('lost') } });
  assert.equal(ent(days(6), key(7)).done, false);
  assert.equal(ent(days(6), key(7)).progress, 6);
  assert.deepEqual([ent(days(7), key(7)).date, ent(days(7), key(7)).progress, ent(days(7), key(7)).tier], ['2026-12-07', 7, 'bronze']);
  // un día solo con derrotas corta
  const cut = mk(catalog, { [g0.id]: { ...run('2026-12-01', 3), '2026-12-04': day('lost'), ...run('2026-12-05', 4) }, [g1.id]: { '2026-12-04': day('lost') } });
  assert.deepEqual([ent(cut, key(7)).done, ent(cut, key(7)).progress], [false, 4]);
  const year = mk(catalog, { [g0.id]: run('2026-12-28', 7) });
  assert.equal(ent(year, key(7)).date, '2027-01-03');
  assert.equal(ent(mk(catalog, { [g0.id]: run('2026-01-01', 29) }), key(30)).done, false);
  assert.equal(ent(mk(catalog, { [g0.id]: run('2026-01-01', 30) }), key(30)).date, '2026-01-30');
  assert.equal(ent(mk(catalog, { [g0.id]: run('2026-01-01', 100) }), key(100)).date, '2026-04-10');
  assert.equal(mk(catalog, { [g0.id]: run('2026-01-01', 400) }).some((e) => e.key === key(365)), false, 'no hay nivel master');
});

await test('fullHouse: solo si ganan todos los dailies del catálogo el mismo día (4 y 6 dailies)', () => {
  const key = (n) => `fullHouse:${n}`;
  const everyone = (list, dates) => Object.fromEntries(list.map((g) => [g.id, Object.fromEntries(dates.map((d) => [d, day('won')]))]));
  // con 4
  const one = mk(catalog, everyone(catalog, ['2026-12-05']));
  assert.deepEqual([ent(one, key(1)).done, ent(one, key(1)).date, ent(one, key(1)).progress, ent(one, key(1)).tier], [true, '2026-12-05', 1, 'bronze']);
  assert.equal(ent(one, key(5)).done, false);
  // un daily perdió ese día: no hay pleno
  const lostOne = everyone(catalog, ['2026-12-05']);
  lostOne[g2.id] = { '2026-12-05': day('lost') };
  assert.deepEqual([ent(mk(catalog, lostOne), key(1)).done, ent(mk(catalog, lostOne), key(1)).progress], [false, 0]);
  // un daily sin jugar: tampoco
  const missing = everyone(catalog, ['2026-12-05']); delete missing[g3.id];
  assert.equal(ent(mk(catalog, missing), key(1)).done, false);
  // varios plenos: 5 y 25 en el día exacto, aunque falte un día en medio
  const dates = Array.from({ length: 25 }, (_, i) => dateOf('2026-11-01', i * 2));
  const many = (n) => mk(catalog, everyone(catalog, dates.slice(0, n)));
  assert.equal(ent(many(4), key(5)).done, false);
  assert.equal(ent(many(5), key(5)).date, dates[4]);
  assert.equal(ent(many(24), key(25)).done, false);
  assert.equal(ent(many(25), key(25)).date, dates[24]);
  assert.equal(ent(many(25), key(25)).progress, 25);
  // 100 plenos, nivel oculto
  const cien = Array.from({ length: 100 }, (_, i) => dateOf('2026-01-01', i));
  assert.equal(ent(mk(catalog, everyone(catalog, cien.slice(0, 99))), key(100)), undefined);
  assert.equal(ent(mk(catalog, everyone(catalog, cien)), key(100)).date, cien[99]);
  // con 6 dailies: ganar solo los 4 primeros ya no basta
  const extra = [5, 6].map((n) => ({ ...manifests[0], id: `dailyextra${n}`, name: `Extra ${n}` }));
  const six = [...catalog, ...extra.map((m) => ({ id: m.id, name: m.name }))];
  const four = everyone(catalog, ['2026-12-05']);
  assert.equal(ent(mk(six, four), key(1)).done, false);
  const all6 = ent(mk(six, everyone(six, ['2026-12-05'])), key(1));
  assert.deepEqual([all6.done, all6.date], [true, '2026-12-05']);
  const five = everyone(six.slice(0, 5), ['2026-12-05']);
  assert.equal(ent(mk(six, five), key(1)).done, false);
  // sin dailies, nunca hay pleno
  assert.equal(ent(mk([], {}), key(1)).done, false);
});

await test('nuevas familias con historial vacío: sin ocultos, todo sin hacer y progress 0', () => {
  const all = mk(catalog, {});
  const nuevos = all.filter((e) => NEW_FAMILIES.includes(e.family));
  assert.ok(nuevos.length > 0);
  for (const e of nuevos) {
    assert.deepEqual([e.done, e.date, e.hidden], [false, null, false], e.key);
    if (e.progress !== undefined) assert.equal(e.progress, 0, e.key);
  }
  assert.equal(nuevos.filter((e) => e.tier === 'master').length, 0);
  assert.equal(ent(all, 'firstWin').progress, undefined);
});

await test('las fechas salen de las claves del historial, nunca de «at»', () => {
  const at = (d) => new Date(`${d}T03:00:00Z`).getTime() + 86400000 * 400; // «at» muy distinto de la clave
  const days = Object.fromEntries(Object.entries(run('2026-12-01', 7)).map(([d, v]) => [d, { ...v, at: at(d) }]));
  const all = mk(catalog, { [g0.id]: days });
  for (const k of ['firstWin', `winStreak:${g0.id}:7`, 'anyWinStreak:7', 'playDays:7', 'playStreak:7']) assert.ok(String(ent(all, k).date).startsWith('2026-12-0'), k);
});

await test('textos: name y desc de las familias nuevas existen, hablan en español y no mencionan derrotas', () => {
  const subjectG = { id: 'dailyx', name: 'Daily X', boss: 'XAVI' };
  for (const d of ACHIEVEMENTS.filter((x) => NEW_FAMILIES.includes(x.family))) {
    for (const t of d.tiers ?? [undefined]) {
      const subject = d.scope === 'game' ? subjectG : null;
      const name = d.name(subject, t); const desc = d.desc(subject, t);
      for (const text of [name, desc]) {
        assert.equal(typeof text, 'string', d.family);
        assert.ok(text.length > 3, d.family);
        assert.doesNotMatch(text, /perd|derrot|fall/i, `${d.family}: ${text}`);
        assert.doesNotMatch(text, /undefined|null|NaN/, `${d.family}: ${text}`);
      }
      if (t) assert.ok(desc.includes(String(t.n)) || t.n === 1, `${d.family}: el umbral sale en la descripción`);
    }
  }
  const g = ACHIEVEMENTS.find((d) => d.family === 'winsIn');
  assert.equal(g.name(subjectG, g.tiers[0]), 'Veterano de XAVI');
  assert.match(ACHIEVEMENTS.find((d) => d.family === 'winStreak').desc(subjectG, { n: 7 }), /XAVI/);
});

await test('achievementsFor no cambia con las nuevas familias: mismas claves y misma forma', () => {
  const ach = achievementsFor(MIXED, mixedHist());
  assert.deepEqual(Object.keys(ach).sort(), ['complete', 'firstTry', 'secret']);
  assert.deepEqual(ach, SNAPSHOT);
});


// ---------- Tanda (b): gira semanal, semana redonda, Pokédex y compañero fiel ----------
const { DEX_TIERS, LOYAL_TIERS } = A;
const { dexFor } = await import('../runner/daily-dex.js');
const { teamView } = await import('../runner/history-view.js');
const extra2 = [5, 6].map((n) => ({ id: `dailyextra${n}`, name: `Extra ${n}` }));
const six = [...catalog, ...extra2];
const won = (...dates) => Object.fromEntries(dates.map((d) => [d, day('won')]));
const everyone = (list, dates) => Object.fromEntries(list.map((g) => [g.id, won(...dates)]));
const tour = (list, byGame, n) => ent(mk(list, byGame), `weekTour:${n}`);

await test('weekTour: semana completada con 4 y con 6 dailies, fecha = día de completado', () => {
  // lunes 14 … domingo 20/12/2026; cada daily gana un día distinto, el último el jueves
  const dates = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'];
  const four = Object.fromEntries(catalog.map((g, i) => [g.id, won(dates[i])]));
  const t = tour(catalog, four, 1);
  assert.deepEqual([t.done, t.date, t.tier, t.progress, t.scope], [true, '2026-12-17', 'bronze', 1, 'global']);
  const sixDays = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-20'];
  const six6 = Object.fromEntries(six.map((g, i) => [g.id, won(sixDays[i])]));
  assert.equal(tour(six, six6, 1).date, '2026-12-20');
  const sinUno = { ...six6 }; delete sinUno.dailyextra6;
  assert.deepEqual([tour(six, sinUno, 1).done, tour(six, sinUno, 1).progress], [false, 0]);
  assert.equal(tour(six, everyone(catalog, ['2026-12-14']), 1).done, false, 'con 6 dailies no bastan 4');
});

await test('weekTour: falta un daily, una derrota o un daily sin jugar no completan; varias victorias del mismo no adelantan', () => {
  const miss = { ...everyone(catalog, ['2026-12-14']), [g3.id]: { '2026-12-14': day('lost'), '2026-12-15': day('lost') } };
  assert.equal(tour(catalog, miss, 1).done, false);
  const rep = { ...everyone(catalog.slice(0, 3), ['2026-12-14', '2026-12-15', '2026-12-16']), [g3.id]: won('2026-12-18') };
  assert.equal(tour(catalog, rep, 1).date, '2026-12-18', 'las repeticiones de los otros tres no cambian la fecha');
  const rep2 = { ...everyone(catalog.slice(0, 3), ['2026-12-14']), [g3.id]: won('2026-12-16', '2026-12-17', '2026-12-18') };
  assert.equal(tour(catalog, rep2, 1).date, '2026-12-16', 'la primera victoria de cada uno en la semana');
  assert.equal(tour(catalog, rep2, 1).progress, 1);
  assert.equal(tour([], {}, 1).done, false, 'sin dailies, nunca');
});

await test('weekTour: dos semanas distintas, niveles 1/4/12 y fecha del nivel = la n-ésima semana por completado', () => {
  const weeks = Array.from({ length: 12 }, (_, i) => dateOf('2026-01-05', i * 7)); // lunes
  const all = (n) => everyone(catalog, weeks.slice(0, n));
  assert.deepEqual([tour(catalog, all(2), 1).date, tour(catalog, all(2), 1).progress], ['2026-01-05', 2]);
  assert.equal(tour(catalog, all(3), 4).done, false);
  assert.deepEqual([tour(catalog, all(4), 4).date, tour(catalog, all(4), 4).tier], [weeks[3], 'silver']);
  assert.equal(tour(catalog, all(11), 12).done, false);
  assert.deepEqual([tour(catalog, all(12), 12).date, tour(catalog, all(12), 12).tier], [weeks[11], 'gold']);
  // dos victorias de cada daily en semanas distintas: una semana a medias más una completa
  const two = { ...everyone(catalog.slice(0, 3), ['2026-12-07']), [g3.id]: won('2026-12-10'), ...{ } };
  two[g0.id] = won('2026-12-07', '2026-12-14'); two[g1.id] = won('2026-12-08', '2026-12-15');
  two[g2.id] = won('2026-12-09', '2026-12-16'); two[g3.id] = won('2026-12-10', '2026-12-20');
  assert.deepEqual([tour(catalog, two, 1).date, tour(catalog, two, 1).progress, tour(catalog, two, 4).done], ['2026-12-10', 2, false]);
});

await test('weekTour: cambio de año con semanas lunes-domingo (29/12/2025-04/01/2026 y 30/12/2024-05/01/2025)', () => {
  for (const [mon, sun] of [['2025-12-29', '2026-01-04'], ['2024-12-30', '2025-01-05']]) {
    const w = weekOf(mon);
    assert.deepEqual([w.start, w.end], [mon, sun]);
    for (const d of w.dates) assert.equal(weekOf(d).start, mon, d);
  }
  const byGame = (ds) => Object.fromEntries(catalog.map((g, i) => [g.id, won(ds[i])]));
  const a = tour(catalog, byGame(['2025-12-30', '2025-12-31', '2026-01-01', '2026-01-02']), 1);
  assert.deepEqual([a.done, a.date], [true, '2026-01-02'], 'una gira repartida entre dos años es una sola semana');
  const b = tour(catalog, byGame(['2024-12-31', '2025-01-01', '2025-01-02', '2025-01-05']), 1);
  assert.deepEqual([b.done, b.date], [true, '2025-01-05']);
  const c = tour(catalog, byGame(['2025-12-28', '2025-12-28', '2025-12-29', '2025-12-29']), 1);
  assert.deepEqual([c.done, c.progress], [false, 0], 'domingo 28 y lunes 29 son semanas distintas');
  const d = tour(catalog, byGame(['2025-12-27', '2025-12-28', '2025-12-29', '2025-12-30']), 1);
  assert.equal(d.done, false);
});

await test('weekTour: usa la clave de fecha del historial, no «at»', () => {
  const at = new Date('2026-12-30T12:00:00Z').getTime();
  const byGame = Object.fromEntries(catalog.map((g, i) => [g.id, { [dateOf('2026-12-14', i)]: { ...day('won'), at } }]));
  assert.equal(ent(mk(catalog, byGame), 'weekTour:1').date, '2026-12-17');
});

const perfect = (g, days) => ent(mk(catalog, { [g.id]: days }), `perfectWeek:${g.id}`);

await test('perfectWeek: 7 de 7 da el domingo; 6 de 7, o un día perdido, no', () => {
  const p = perfect(g0, run('2026-12-14', 7));
  assert.deepEqual([p.done, p.date, p.scope, p.gameId, p.tier], [true, '2026-12-20', 'game', g0.id, undefined]);
  assert.equal(perfect(g0, run('2026-12-14', 6)).done, false, 'semana en curso a medias');
  assert.equal(perfect(g0, { ...run('2026-12-14', 3), ...run('2026-12-18', 3) }).done, false, 'falta un día');
  assert.equal(perfect(g0, { ...run('2026-12-14', 3), '2026-12-17': day('lost'), ...run('2026-12-18', 3) }).done, false);
  assert.equal(perfect(g0, {}).done, false);
  assert.equal(ent(mk(catalog, { [g0.id]: run('2026-12-14', 7) }), `perfectWeek:${g1.id}`).done, false, 'solo ese daily');
});

await test('perfectWeek: cambio de año y siete días seguidos que no empiezan en lunes', () => {
  const y = perfect(g0, run('2025-12-29', 7));
  assert.deepEqual([y.done, y.date], [true, '2026-01-04']);
  assert.equal(perfect(g0, run('2025-12-30', 7)).done, false, 'martes a lunes: cruza dos semanas');
  assert.equal(perfect(g0, run('2026-12-13', 7)).done, false, 'domingo a sábado');
  const dentro = perfect(g0, run('2026-12-09', 14)); // miércoles a martes (14 días): contiene lunes 14 a domingo 20
  assert.deepEqual([dentro.done, dentro.date], [true, '2026-12-20']);
  const dos = perfect(g0, { ...run('2026-12-21', 7), ...run('2026-12-14', 7) });
  assert.equal(dos.date, '2026-12-20', 'la primera semana redonda');
});

// Equipos: ids de especie, resultado y fecha.
const mon = (id) => ({ id, level: 100, item: false, moves: [1, 2, 3, 4], personality: 0x88888888, otId: 0x12345678, shiny: null });
const tday = (result, ids) => day(result, { team: ids ? ids.map(mon) : null, teamSource: ids ? 'rom' : null });
const MG = withManifest(catalog);
const dg = MG[0];
const dexOf = (days, key) => ent(evaluateAll(buildContext(MG, hist(MG, { [dg.id]: days }), { today: '2027-12-31' })), key);
const dexKey = (n) => `dex:${dg.id}:${n}`;
const loyalKey = (n) => `loyal:${dg.id}:${n}`;

await test('dex: cuadra con dexFor().wonWith; especie repetida, derrotas y días sin equipo no suman', () => {
  const days = {
    '2026-12-01': tday('lost', [1, 2, 3, 4, 5, 6]),
    '2026-12-02': tday('won', [10, 10, 11, 12, 13, 14]), // 5
    '2026-12-03': tday('won', null),
    '2026-12-04': tday('won', [10, 11, 20, 21, 22, 23]), // 9
    '2026-12-05': tday('lost', [30, 31, 32, 33, 34, 35]),
    '2026-12-07': tday('won', [40, 41, 42, 43, 44, 45]), // 15
    '2026-12-08': tday('won', [50, 51, 52, 53, 54, 55]), // 21
    '2026-12-09': tday('won', [60, 61, 62]), // 24
  };
  const h = hist(MG, { [dg.id]: days });
  const wonWith = dexFor(h[dg.id], dg.manifest).wonWith;
  assert.equal(wonWith, 24);
  assert.equal(ent(evaluateAll(buildContext(MG, h)), dexKey(25)).progress, wonWith);
  assert.equal(dexOf(days, dexKey(25)).done, false);
  days['2026-12-10'] = tday('won', [70, 10]);
  assert.deepEqual([dexOf(days, dexKey(25)).done, dexOf(days, dexKey(25)).date, dexOf(days, dexKey(25)).progress], [true, '2026-12-10', 25]);
  assert.equal(dexFor(hist(MG, { [dg.id]: days })[dg.id], dg.manifest).wonWith, 25);
});

await test('dex: fecha exacta del cruce, aunque llegue a mitad de un día con varias especies nuevas', () => {
  const days = {
    '2026-12-01': tday('won', [1, 2, 3, 4, 5, 6]),
    '2026-12-02': tday('won', [1, 2, 3, 7, 8, 9]), // 9 especies
    '2026-12-03': tday('won', [1, 2, 3, 4, 5, 6]), // nada nuevo
    '2026-12-04': tday('won', [10, 11, 12, 13, 14, 15]), // 15
    '2026-12-05': tday('won', [16, 17, 18, 19, 20, 21]), // 21
    '2026-12-06': tday('won', [21, 22, 23, 24, 25, 26]), // 26: la 25.ª llega este día
  };
  assert.equal(dexOf(days, dexKey(25)).date, '2026-12-06');
  const run = {};
  for (let i = 0; i < 5; i++) run[`2026-12-0${i + 1}`] = tday('won', [1, 2, 3, 4, 5, 6].map((x) => x + i * 6));
  assert.equal(dexOf(run, dexKey(25)).date, '2026-12-05');
  assert.equal(dexOf(run, dexKey(100)).done, false);
});

await test('dex y loyal: usan las constantes exportadas (cambiarlas cambia los niveles)', () => {
  assert.deepEqual(DEX_TIERS.map((t) => [t.n, t.tier, Boolean(t.hidden)]), [[25, 'bronze', false], [100, 'silver', false], [250, 'gold', false], [300, 'master', true]]);
  assert.deepEqual(LOYAL_TIERS.map((t) => [t.n, t.tier]), [[3, 'bronze'], [5, 'silver'], [10, 'gold']]);
  const days = { '2026-12-01': tday('won', [1, 2, 3, 4, 5, 6]), '2026-12-02': tday('won', [1, 7, 8, 9, 10, 11]) };
  const keys = (fam) => evaluateAll(buildContext(MG, hist(MG, { [dg.id]: days }))).filter((e) => e.family === fam && e.gameId === dg.id).map((e) => e.n);
  const dexOrig = DEX_TIERS.splice(0, DEX_TIERS.length, { n: 2, tier: 'bronze' }, { n: 11, tier: 'gold' });
  const loyalOrig = LOYAL_TIERS.splice(0, LOYAL_TIERS.length, { n: 2, tier: 'bronze' });
  try {
    assert.deepEqual(keys('dex'), [2, 11]);
    assert.deepEqual(keys('loyal'), [2]);
    assert.deepEqual([dexOf(days, dexKey(11)).done, dexOf(days, dexKey(11)).date], [true, '2026-12-02']);
    assert.equal(dexOf(days, loyalKey(2)).date, '2026-12-02');
  } finally { DEX_TIERS.splice(0, DEX_TIERS.length, ...dexOrig); LOYAL_TIERS.splice(0, LOYAL_TIERS.length, ...loyalOrig); }
  assert.deepEqual(keys('dex'), [25, 100, 250], 'el maestro oculto (300) no sale sin conseguirlo');
});

await test('loyal: fecha exacta en que una especie llega a n; dos veces el mismo día cuenta una; derrotas no', () => {
  const days = {
    '2026-12-01': tday('won', [1, 2, 3, 4, 5, 6]),
    '2026-12-02': tday('lost', [1, 9, 9, 9, 9, 9]),
    '2026-12-03': tday('won', [1, 1, 1, 7, 8, 9]), // el 1 repetido en el equipo: una victoria
    '2026-12-04': tday('won', [9, 9, 10, 11, 12, 13]),
    '2026-12-05': tday('won', null), // sin equipo
  };
  assert.deepEqual([dexOf(days, loyalKey(3)).done, dexOf(days, loyalKey(3)).progress], [false, 2]);
  days['2026-12-06'] = tday('won', [1, 14, 15, 16, 17, 18]);
  const l3 = dexOf(days, loyalKey(3));
  assert.deepEqual([l3.done, l3.date, l3.progress, l3.tier], [true, '2026-12-06', 3, 'bronze']);
  assert.equal(dexOf(days, loyalKey(5)).done, false);
  // otra especie llega antes a 3: gana la primera que llega
  days['2026-12-04'] = tday('won', [9, 9, 3, 11, 12, 13]);
  days['2026-12-05'] = tday('won', [3, 20, 21, 22, 23, 24]);
  days['2026-12-03'] = tday('won', [1, 1, 3, 7, 8, 9]);
  assert.equal(dexOf(days, loyalKey(3)).date, '2026-12-04', 'la especie 3 llega a 3 el 04, antes que la 1 (el 06)');
});

await test('loyal: umbrales 5 y 10 con la misma especie, y progress = máximo de victorias de una especie', () => {
  const run10 = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [dateOf('2026-12-01', i), tday(i === 4 ? 'lost' : 'won', [25, 1, 2, 3, 4, 5])]));
  assert.deepEqual([dexOf(run10, loyalKey(5)).date, dexOf(run10, loyalKey(5)).progress], ['2026-12-06', 9]);
  assert.equal(dexOf(run10, loyalKey(10)).done, false, 'la derrota no cuenta');
  run10['2026-12-11'] = tday('won', [25]);
  assert.deepEqual([dexOf(run10, loyalKey(10)).date, dexOf(run10, loyalKey(10)).tier], ['2026-12-11', 'gold']);
});

await test('dex y loyal: sin manifest o sin equipos todo en 0; el mismo historial sin victorias no da nada', () => {
  const all = mk(catalog, { [g0.id]: won('2026-12-01') });
  for (const e of all.filter((x) => x.family === 'dex' || x.family === 'loyal')) assert.deepEqual([e.done, e.progress], [false, 0], e.key);
  const lost = dexOf({ '2026-12-01': tday('lost', [1, 2, 3, 4, 5, 6]) }, dexKey(25));
  assert.deepEqual([lost.done, lost.progress], [false, 0]);
});

await test('textos de la tanda (b): en español, con su umbral y sin palabras de derrota', () => {
  const subjectG = { id: 'dailyx', name: 'Daily X', boss: 'XAVI' };
  for (const fam of ['weekTour', 'perfectWeek', 'dex', 'loyal']) {
    const d = ACHIEVEMENTS.find((x) => x.family === fam);
    for (const t of d.tiers ?? [undefined]) {
      const subject = d.scope === 'game' ? subjectG : null;
      const name = d.name(subject, t); const desc = d.desc(subject, t);
      for (const text of [name, desc]) {
        assert.ok(typeof text === 'string' && text.length > 3, fam);
        assert.doesNotMatch(text, /perd|derrot|fall/i, text);
        assert.doesNotMatch(text, /undefined|null|NaN/, text);
      }
      if (t && t.n > 1) assert.ok(desc.includes(String(t.n)), `${fam}: ${desc}`);
    }
  }
  assert.equal(ACHIEVEMENTS.find((x) => x.family === 'weekTour').name(null, { n: 1 }), 'Gira semanal');
  assert.match(ACHIEVEMENTS.find((x) => x.family === 'perfectWeek').name(subjectG), /Semana redonda.*XAVI/);
});

await test('tanda (b): achievementsFor sigue igual y las claves nuevas salen solo por evaluateAll', () => {
  assert.deepEqual(achievementsFor(MIXED, mixedHist()), SNAPSHOT);
  const keys = mk(six, {}).map((e) => e.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const k of ['weekTour:1', 'weekTour:4', 'weekTour:12', `perfectWeek:${g0.id}`, 'perfectWeek:dailyextra6', `dex:${g0.id}:250`, 'dex:dailyextra5:25', `loyal:${g3.id}:10`]) assert.ok(keys.includes(k), k);
  assert.equal(keys.filter((k) => k.startsWith('weekTour:')).length, 3, 'global: una vez, no por daily');
  assert.equal(keys.filter((k) => k.startsWith('dex:')).length, 6 * DEX_TIERS.filter((t) => !t.hidden).length, 'el maestro oculto no sale sin conseguirlo');
  assert.ok(!JSON.stringify(achievementsFor(MIXED, mixedHist())).includes('weekTour'));
});

// ---------- Tanda (c): variantes del rival, sin bajas, por los pelos y «a la primera en todos» ----------
const { visibleVariantIds } = await import('../runner/rival-variant.js');
const { FINAL_SINCE } = A;
const HIDDEN_VARIANT = RIVAL_VARIANTS_BY_ROM[SECRET_ROM].find((v) => v.hideOnCard);
const VISIBLE = visibleVariantIds(SECRET_ROM);
const OTHER_VISIBLE = visibleVariantIds(OTHER_ROM);
const vkey = (g) => `variants:${g.id}`;
// Un día ganado/perdido contra una variante concreta de una ROM.
const vday = (result, rom, v, extra = {}) => day(result, { rom, rival: { v }, ...extra });
// Gana cada variante de la lista, un día por variante desde `start`.
const winAll = (rom, ids, start) => Object.fromEntries(ids.map((id, i) => [dateOf(start, i), vday('won', rom, id)]));
const allEntries = (list, byGame) => mk(list, byGame);

await test('A) variantes: la tabla real tiene una variante oculta y varias visibles', () => {
  assert.ok(HIDDEN_VARIANT && HIDDEN_VARIANT.achievement, 'hay una variante con hideOnCard y logro');
  assert.ok(VISIBLE.length >= 2 && VISIBLE.length < RIVAL_VARIANTS_BY_ROM[SECRET_ROM].length);
  assert.ok(!VISIBLE.includes(HIDDEN_VARIANT.id), 'visibleVariantIds nunca devuelve la oculta');
  assert.deepEqual(visibleVariantIds('rom-que-no-existe'), []);
  assert.deepEqual(visibleVariantIds(null), []);
  assert.deepEqual(visibleVariantIds('constructor'), [], 'solo claves propias de la tabla');
});

await test('A) variants: el total son las visibles (menos que las de la tabla) y nunca cuenta la oculta', () => {
  const e = ent(allEntries(catalog, { [g0.id]: { '2026-12-01': vday('won', SECRET_ROM, VISIBLE[0]) } }), vkey(g0));
  assert.equal(e.total, VISIBLE.length);
  assert.ok(e.total < RIVAL_VARIANTS_BY_ROM[SECRET_ROM].length);
  assert.deepEqual([e.progress, e.done, e.scope, e.gameId, e.hidden], [1, false, 'game', g0.id, false]);
});

await test('A) variants: ganar solo la oculta no suma (progress 0, no hecho) pero el secreto sí aparece', () => {
  const all = allEntries(catalog, { [g0.id]: { '2026-12-01': vday('won', SECRET_ROM, HIDDEN_VARIANT.id) } });
  const e = ent(all, vkey(g0));
  assert.deepEqual([e.progress, e.total, e.done, e.date], [0, VISIBLE.length, false, null]);
  assert.equal(ent(all, SECRET_KEY).done, true, 'el comportamiento del secreto no cambia');
});

await test('A) variants: todas las visibles dan el logro con la fecha de la última, sin ganar nunca la oculta', () => {
  const days = winAll(SECRET_ROM, VISIBLE, '2026-12-01');
  const all = allEntries(catalog, { [g0.id]: days });
  const e = ent(all, vkey(g0));
  assert.deepEqual([e.done, e.date, e.progress, e.total], [true, dateOf('2026-12-01', VISIBLE.length - 1), VISIBLE.length, VISIBLE.length]);
  assert.equal(ent(all, SECRET_KEY), undefined, 'la oculta sigue sin ganarse');
  // una derrota contra una visible no cuenta; la fecha es la de la victoria que completa
  const falta = { ...days, [dateOf('2026-12-01', VISIBLE.length - 1)]: vday('lost', SECRET_ROM, VISIBLE.at(-1)), '2026-12-20': vday('won', SECRET_ROM, VISIBLE.at(-1)) };
  const e2 = ent(allEntries(catalog, { [g0.id]: falta }), vkey(g0));
  assert.deepEqual([e2.done, e2.date, e2.progress], [true, '2026-12-20', VISIBLE.length]);
  // repetir una variante no la cuenta dos veces
  const rep = ent(allEntries(catalog, { [g0.id]: { '2026-12-01': vday('won', SECRET_ROM, VISIBLE[0]), '2026-12-02': vday('won', SECRET_ROM, VISIBLE[0]) } }), vkey(g0));
  assert.equal(rep.progress, 1);
});

await test('A) variants: todas las visibles + la oculta → progress === total (no total + 1) y la misma fecha', () => {
  const days = { ...winAll(SECRET_ROM, VISIBLE, '2026-12-01'), '2026-12-30': vday('won', SECRET_ROM, HIDDEN_VARIANT.id) };
  const all = allEntries(catalog, { [g0.id]: days });
  const e = ent(all, vkey(g0));
  assert.deepEqual([e.progress, e.total, e.done, e.date], [VISIBLE.length, VISIBLE.length, true, dateOf('2026-12-01', VISIBLE.length - 1)]);
  assert.equal(ent(all, SECRET_KEY).done, true);
});

await test('A) ninguna entrada tiene progress > total, ni con todo ganado, la oculta incluida', () => {
  const days = { ...winAll(SECRET_ROM, VISIBLE, '2026-12-01'), '2026-12-30': vday('won', SECRET_ROM, HIDDEN_VARIANT.id) };
  const full = Object.fromEntries(catalog.map((g, i) => [g.id, i === 0 ? days : { ...winAll(OTHER_ROM, OTHER_VISIBLE, '2026-12-01') }]));
  for (const all of [allEntries(catalog, full), allEntries(catalog, { [g0.id]: days }), allEntries(catalog, {})]) {
    for (const e of all) if (e.total !== undefined) assert.ok(e.progress <= e.total, `${e.key}: ${e.progress}/${e.total}`);
  }
});

await test('A) la oculta no se insinúa: ni su id, ni su título, ni su etiqueta, ni un número de variantes en name/desc ni en la salida', () => {
  const subj = { id: 'dailyx', name: 'Daily X', boss: 'XAVI' };
  const days = { ...winAll(SECRET_ROM, VISIBLE, '2026-12-01') }; // sin ganar la oculta
  const out = JSON.stringify(allEntries(catalog, { [g0.id]: days }));
  const secretWords = [HIDDEN_VARIANT.achievement.title, HIDDEN_VARIANT.label, HIDDEN_VARIANT.achievement.desc];
  for (const w of secretWords) assert.ok(!out.includes(w), `la salida no menciona «${w}»`);
  assert.ok(!new RegExp(`\\b${HIDDEN_VARIANT.id}\\b`, 'i').test(out.replace(/"key":"[^"]*"/g, '')), 'ni el id');
  for (const fam of ['variants', 'allVariants']) {
    const d = ACHIEVEMENTS.find((x) => x.family === fam);
    const texts = [d.name(d.scope === 'game' ? subj : null), d.desc(d.scope === 'game' ? subj : null)];
    for (const t of texts) {
      for (const w of secretWords) assert.ok(!t.includes(w), t);
      assert.doesNotMatch(t, new RegExp(`\\b${HIDDEN_VARIANT.id}\\b`, 'i'), t);
      assert.doesNotMatch(t, /\d/, `${fam}: sin números de variantes en el texto: ${t}`);
      assert.doesNotMatch(t, /secret|oculta|reservad|escondid/i, t);
    }
  }
});

await test('A) allVariants: el total son los dailies con variantes visibles; la oculta no influye', () => {
  const g0all = winAll(SECRET_ROM, VISIBLE, '2026-12-01');
  const g1all = winAll(OTHER_ROM, OTHER_VISIBLE, '2026-12-05');
  const key = 'allVariants';
  // solo el primer daily completo: 1 de 2
  let all = allEntries(catalog, { [g0.id]: g0all, [g1.id]: { '2026-12-05': vday('won', OTHER_ROM, OTHER_VISIBLE[0]) } });
  assert.deepEqual([ent(all, key).done, ent(all, key).progress, ent(all, key).total, ent(all, key).scope], [false, 1, 2, 'global']);
  // la oculta no lo adelanta
  all = allEntries(catalog, { [g0.id]: { '2026-12-01': vday('won', SECRET_ROM, HIDDEN_VARIANT.id) }, [g1.id]: g1all });
  assert.deepEqual([ent(all, key).done, ent(all, key).progress, ent(all, key).total], [false, 1, 2]);
  // ambos completos: la fecha es la mayor
  all = allEntries(catalog, { [g0.id]: g0all, [g1.id]: g1all });
  assert.deepEqual([ent(all, key).done, ent(all, key).date, ent(all, key).progress, ent(all, key).total], [true, dateOf('2026-12-05', OTHER_VISIBLE.length - 1), 2, 2]);
  // con tres dailies con variantes, el total es 3
  all = allEntries(catalog, { [g0.id]: g0all, [g1.id]: g1all, [g2.id]: { '2026-12-01': vday('lost', OTHER_ROM, OTHER_VISIBLE[0]) } });
  assert.deepEqual([ent(all, key).total, ent(all, key).progress, ent(all, key).done], [3, 2, false]);
});

await test('A) daily sin variantes (sin ROM, ROM desconocida, ROM sin tabla): no hay variants: y nada se rompe', () => {
  const unknown = 'f'.repeat(64);
  const all = allEntries(catalog, {
    [g0.id]: { '2026-12-01': day('won'), '2026-12-02': day('won', { rom: unknown, rival: { v: VISIBLE[0] } }) },
    [g1.id]: { '2026-12-01': vday('won', unknown, 'aura') },
  });
  assert.equal(all.filter((e) => e.family === 'variants').length, 0);
  assert.equal(ent(all, 'allVariants'), undefined, 'sin ningún daily con variantes no se genera');
  // mezcla: la ROM desconocida en un daily no impide el de otro
  const mix = allEntries(catalog, { [g0.id]: { '2026-12-01': vday('won', unknown, 'aura') }, [g1.id]: winAll(SECRET_ROM, VISIBLE, '2026-12-01') });
  assert.deepEqual(mix.filter((e) => e.family === 'variants').map((e) => e.key), [vkey(g1)]);
  assert.deepEqual([ent(mix, 'allVariants').progress, ent(mix, 'allVariants').total], [1, 1]);
  // un daily con ROMs de dos packs usa la unión de sus variantes visibles
  const dos = ent(allEntries(catalog, { [g0.id]: { '2026-12-01': vday('won', SECRET_ROM, VISIBLE[0]), '2026-12-02': vday('lost', OTHER_ROM, OTHER_VISIBLE[0]) } }), vkey(g0));
  assert.equal(dos.total, new Set([...VISIBLE, ...OTHER_VISIBLE]).size);
});

await test('A) achievementsFor (snapshot) no cambia con las variantes nuevas', () => {
  assert.deepEqual(achievementsFor(MIXED, mixedHist()), SNAPSHOT);
  const days = { ...winAll(SECRET_ROM, VISIBLE, '2026-12-01') };
  const ach = achievementsFor(catalog, hist(catalog, { [g0.id]: days }));
  assert.deepEqual(Object.keys(ach).sort(), ['complete', 'firstTry', 'secret']);
  assert.ok(!JSON.stringify(ach).includes('variants'));
});

// ----- noLoss / lastStand -----
const TEAM6 = [1, 2, 3, 4, 5, 6];
const hpOf = (...list) => list.map((x) => (x === null ? null : { hp: x[0], max: x[1] }));
const ALIVE = hpOf([50, 100], [30, 100], [100, 100], [1, 100], [80, 120], [20, 60]);
const fwon = (hp, extra = {}) => day('won', { team: TEAM6.map(mon), teamSource: 'rom', final: { turns: 12, hp }, ...extra });
const nl = (days, key = `noLoss:${g0.id}:1`) => ent(mk(catalog, { [g0.id]: days }), key);
// Lo mismo pero con el historial SIN normalizar: así se prueba la defensa propia del logro.
const rawMk = (days) => evaluateAll(buildContext(catalog, { [g0.id]: { days } }, { today: '2027-12-31' }));
const lastStand = (days) => ent(mk(catalog, { [g0.id]: days }), `lastStand:${g0.id}`);

await test('B) noLoss: victoria con los 6 en pie el 13/12 cuenta; el 12/12 con final perfecto, no (since)', () => {
  assert.equal(FINAL_SINCE, '2026-12-13');
  const ok = nl({ [FINAL_SINCE]: fwon(ALIVE) });
  assert.deepEqual([ok.done, ok.date, ok.progress, ok.tier, ok.since], [true, '2026-12-13', 1, 'bronze', '2026-12-13']);
  const antes = nl({ '2026-12-12': fwon(ALIVE) });
  assert.deepEqual([antes.done, antes.date, antes.progress], [false, null, 0]);
  const mix = nl({ '2026-12-12': fwon(ALIVE), '2026-12-14': fwon(ALIVE) });
  assert.deepEqual([mix.date, mix.progress], ['2026-12-14', 1], 'la anterior al 13/12 no suma');
});

await test('B) noLoss: un null, longitud distinta, sin final, sin team, un hp 0 o una derrota no cuentan', () => {
  const D = '2026-12-14';
  const casos = {
    conNull: fwon(hpOf([10, 10], null, [10, 10], [10, 10], [10, 10], [10, 10])),
    longitudDistinta: fwon(hpOf([10, 10], [10, 10], [10, 10])),
    sinFinal: day('won', { team: TEAM6.map(mon), teamSource: 'rom' }),
    sinTeam: day('won', { final: { turns: 5, hp: ALIVE } }),
    unoA0: fwon(hpOf([10, 10], [0, 10], [10, 10], [10, 10], [10, 10], [10, 10])),
    derrota: fwon(ALIVE, { result: 'lost' }),
    soloTurnos: day('won', { team: TEAM6.map(mon), teamSource: 'rom', final: { turns: 5, hp: null } }),
  };
  for (const [name, d] of Object.entries(casos)) {
    assert.equal(nl({ [D]: d }).done, false, `normalizado: ${name}`);
    assert.equal(nl({ [D]: d }).progress, 0, name);
  }
  // sin normalizar (datos a medias que normalizeHistory ya habría limpiado): el logro también se defiende
  const raw = {
    maxCero: fwon(hpOf([0, 0], [10, 10], [10, 10], [10, 10], [10, 10], [10, 10])),
    hpNoNumerico: fwon(hpOf(['x', 10], [10, 10], [10, 10], [10, 10], [10, 10], [10, 10])),
    equipoVacio: { ...fwon([]), team: [] },
    hpNoArray: fwon(null),
  };
  for (const [name, d] of Object.entries({ ...casos, ...raw })) {
    const e = ent(rawMk({ [D]: d }), `noLoss:${g0.id}:1`);
    assert.equal(e.done, false, `sin normalizar: ${name}`);
  }
  assert.equal(ent(rawMk({ [D]: fwon(ALIVE) }), `noLoss:${g0.id}:1`).done, true, 'el caso bueno sí, también sin normalizar');
});

await test('B) noLoss: niveles 1/5/20 con fechas exactas y progress; las victorias con bajas no suman', () => {
  const ones = hpOf([5, 5], [5, 5], [5, 5], [5, 5], [5, 5], [5, 5]);
  const baja = hpOf([5, 5], [0, 5], [5, 5], [5, 5], [5, 5], [5, 5]);
  const days = {};
  const clean = [];
  for (let i = 0; i < 24; i++) {
    const d = dateOf(FINAL_SINCE, i);
    const isClean = i % 4 !== 1; // cada cuarto día termina con una baja
    days[d] = fwon(isClean ? ones : baja);
    if (isClean) clean.push(d);
  }
  const at = (n) => nl(days, `noLoss:${g0.id}:${n}`);
  assert.deepEqual([at(1).tier, at(5).tier, at(20).tier], ['bronze', 'silver', 'gold']);
  assert.deepEqual([at(1).date, at(5).date, at(20).date], [clean[0], clean[4], null]);
  assert.deepEqual([at(1).progress, at(20).progress, at(20).done], [18, 18, false], '24 días, 18 limpios: el nivel 20 aún no');
  assert.equal(at(5).n, 5);
  // sin la 20.ª todavía; con otra victoria limpia llega
  days[dateOf(FINAL_SINCE, 30)] = fwon(ones); days[dateOf(FINAL_SINCE, 31)] = fwon(ones);
  assert.deepEqual([at(20).done, at(20).date, at(20).progress], [true, dateOf(FINAL_SINCE, 31), 20]);
  assert.deepEqual([at(5).date], [clean[4]], 'un nivel ya conseguido no cambia de fecha');
  // 4 limpias: el 5 no
  const cuatro = Object.fromEntries(clean.slice(0, 4).map((d) => [d, fwon(ones)]));
  assert.deepEqual([nl(cuatro, `noLoss:${g0.id}:5`).done, nl(cuatro, `noLoss:${g0.id}:5`).progress], [false, 4]);
});

await test('B) lastStand: 1 en pie al 25 % exacto sí; al 26 %, no; 2 en pie, no; con un null, no; antes del 13/12, no; max 0, no', () => {
  const D = '2026-12-14';
  const uno = (hp, max) => hpOf([0, 100], [0, 100], [hp, max], [0, 100], [0, 100], [0, 100]);
  const ok = lastStand({ [D]: fwon(uno(25, 100)) });
  assert.deepEqual([ok.done, ok.date, ok.since, ok.tier], [true, D, '2026-12-13', undefined]);
  assert.equal(lastStand({ [D]: fwon(uno(1, 4)) }).done, true, '1/4 = 25 % exacto');
  assert.equal(lastStand({ [D]: fwon(uno(1, 100)) }).done, true);
  assert.equal(lastStand({ [D]: fwon(uno(26, 100)) }).done, false, '26 %');
  assert.equal(lastStand({ [D]: fwon(uno(2, 7)) }).done, false, '28,6 %');
  assert.equal(lastStand({ [D]: fwon(uno(100, 100)) }).done, false, 'con la vida llena no es por los pelos');
  assert.equal(lastStand({ [D]: fwon(hpOf([0, 100], [0, 100], [10, 100], [10, 100], [0, 100], [0, 100])) }).done, false, 'dos en pie');
  assert.equal(lastStand({ [D]: fwon(hpOf([0, 100], [0, 100], [10, 100], null, [0, 100], [0, 100])) }).done, false, 'con un null');
  assert.equal(lastStand({ [D]: fwon(hpOf([0, 100], [0, 100], [10, 100], [0, 100], [0, 100])) }).done, false, 'longitud distinta');
  assert.equal(lastStand({ '2026-12-12': fwon(uno(10, 100)) }).done, false, 'antes del 13/12');
  assert.equal(lastStand({ [D]: fwon(uno(10, 100), { result: 'lost' }) }).done, false, 'derrota');
  assert.equal(lastStand({ [D]: day('won', { team: TEAM6.map(mon), teamSource: 'rom' }) }).done, false, 'sin final');
  assert.equal(lastStand({ [D]: day('won', { final: { turns: 5, hp: null } }) }).done, false, 'sin team');
  // sin normalizar: max 0 y todos a 0
  const rawOf = (hp) => ent(rawMk({ [D]: fwon(hp) }), `lastStand:${g0.id}`).done;
  assert.equal(rawOf(uno(0, 0)), false, 'max 0');
  assert.equal(rawOf(hpOf([0, 100], [0, 100], [0, 100], [0, 100], [0, 100], [0, 100])), false, 'ninguno en pie');
  assert.equal(rawOf(uno(25, 100)), true);
});

await test('B) lastStand: la fecha es la de la primera victoria que lo cumple', () => {
  const uno = (hp) => hpOf([0, 100], [hp, 100], [0, 100], [0, 100], [0, 100], [0, 100]);
  const e = lastStand({ '2026-12-20': fwon(uno(10)), '2026-12-15': fwon(uno(50)), '2026-12-16': fwon(uno(20)) });
  assert.equal(e.date, '2026-12-16');
});

await test('B) la entrada de noLoss y lastStand lleva since en todos los niveles; las demás no', () => {
  const all = mk(catalog, {});
  const mine = all.filter((e) => e.family === 'noLoss' || e.family === 'lastStand');
  assert.equal(mine.length, catalog.length * 4);
  for (const e of mine) assert.equal(e.since, '2026-12-13', e.key);
  assert.ok(all.filter((e) => !['noLoss', 'lastStand'].includes(e.family)).every((e) => e.since === undefined));
  assert.equal(ent(all, `noLoss:${g0.id}:20`).tier, 'gold');
  assert.equal(ent(all, `lastStand:${g0.id}`).progress, undefined);
});

await test('C) allFirstTry: con 4 y con 6 dailies; si falta uno no; la fecha es la mayor', () => {
  const ft = (list, dates) => Object.fromEntries(list.map((g, i) => [g.id, dates[i] ? { [dates[i]]: day('won', { dayNumber: 1 }) } : {}]));
  const key = 'allFirstTry';
  const all4 = ent(mk(catalog, ft(catalog, ['2026-12-03', '2026-12-09', '2026-12-01', '2026-12-05'])), key);
  assert.deepEqual([all4.done, all4.date, all4.progress, all4.total, all4.scope], [true, '2026-12-09', 4, 4, 'global']);
  const falta = ent(mk(catalog, ft(catalog, ['2026-12-03', '2026-12-09', null, '2026-12-05'])), key);
  assert.deepEqual([falta.done, falta.date, falta.progress, falta.total], [false, null, 3, 4]);
  const noPrimero = { ...ft(catalog, ['2026-12-03', '2026-12-09', '2026-12-01', '2026-12-05']), [g2.id]: { '2026-12-01': day('won', { dayNumber: 2 }) } };
  assert.equal(ent(mk(catalog, noPrimero), key).done, false, 'ganar el día 2 no es a la primera');
  // 6 dailies
  const dates6 = ['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-02'];
  const all6 = ent(mk(six, ft(six, dates6)), key);
  assert.deepEqual([all6.done, all6.date, all6.progress, all6.total], [true, '2026-12-07', 6, 6]);
  const cinco = ent(mk(six, ft(six, dates6.slice(0, 5))), key);
  assert.deepEqual([cinco.done, cinco.progress, cinco.total], [false, 5, 6]);
  const cuatroDeSeis = ent(mk(six, ft(catalog, dates6.slice(0, 4))), key);
  assert.deepEqual([cuatroDeSeis.done, cuatroDeSeis.progress, cuatroDeSeis.total], [false, 4, 6], 'con 6 en el catálogo no bastan 4');
  assert.equal(ent(mk([], {}), key).done, false, 'sin dailies, nunca');
});

await test('textos y claves de la tanda (c): en español, sin palabras de derrota y claves únicas', () => {
  const subj = { id: 'dailyx', name: 'Daily X', boss: 'XAVI' };
  for (const fam of ['variants', 'allVariants', 'allFirstTry', 'noLoss', 'lastStand']) {
    const d = ACHIEVEMENTS.find((x) => x.family === fam);
    assert.ok(d, fam);
    for (const t of d.tiers ?? [undefined]) {
      for (const text of [d.name(d.scope === 'game' ? subj : null, t), d.desc(d.scope === 'game' ? subj : null, t)]) {
        assert.ok(typeof text === 'string' && text.length > 3, fam);
        assert.doesNotMatch(text, /perd|derrot|fall/i, text);
        assert.doesNotMatch(text, /undefined|null|NaN/, text);
        if (d.scope === 'game') assert.match(text, /XAVI/, text);
      }
      if (t && t.n > 1) assert.ok(d.desc(subj, t).includes(String(t.n)), fam);
    }
  }
  assert.equal(ACHIEVEMENTS.find((x) => x.family === 'variants').name(subj), 'Todos los caminos: XAVI');
  assert.equal(ACHIEVEMENTS.find((x) => x.family === 'allVariants').name(), 'Coleccionista de sellos');
  assert.equal(ACHIEVEMENTS.find((x) => x.family === 'allFirstTry').name(), 'A la primera, en todos');
  const full = mk(six, Object.fromEntries(six.map((g) => [g.id, winAll(SECRET_ROM, [...VISIBLE, HIDDEN_VARIANT.id], '2026-12-13')])));
  const keys = full.map((e) => e.key);
  assert.equal(new Set(keys).size, keys.length, 'claves únicas');
  for (const k of [`variants:${g0.id}`, 'allVariants', 'allFirstTry', `noLoss:${g0.id}:1`, `noLoss:${g0.id}:5`, `noLoss:${g0.id}:20`, `lastStand:${g0.id}`]) assert.ok(keys.includes(k), k);
});

// ---------- Tanda (d): Madrugador, Noctámbulo, fechas señaladas y Vitrina ----------
const LT = (y, m, d, h, mi = 0) => new Date(y, m - 1, d, h, mi).getTime(); // hora LOCAL: estable en cualquier zona
const hourOf = (key, h, mi, result = 'won', extra = {}) => ent(mk(catalog, { [g0.id]: { '2026-12-14': day(result, { at: LT(2026, 12, 14, h, mi), ...extra }) } }), key);

await test('early/nightOwl: límites horarios (04:59, 05:00, 08:59, 09:00, 00:00)', () => {
  const r = (h, mi) => [hourOf('early', h, mi).done, hourOf('nightOwl', h, mi).done];
  assert.deepEqual(r(4, 59), [false, true]);
  assert.deepEqual(r(5, 0), [true, false]);
  assert.deepEqual(r(8, 59), [true, false]);
  assert.deepEqual(r(9, 0), [false, false]);
  assert.deepEqual(r(0, 0), [false, true]);
  assert.deepEqual(r(12, 0), [false, false]);
  assert.deepEqual(r(23, 59), [false, false]);
  const e = hourOf('early', 6, 0);
  assert.deepEqual([e.scope, e.hidden, e.tier, e.date, e.family], ['global', false, undefined, '2026-12-14', 'early']);
});

await test('early/nightOwl: solo victorias; sin hora fiable (at null o día migrado) no cuenta', () => {
  assert.equal(hourOf('early', 6, 0, 'lost').done, false);
  assert.equal(hourOf('nightOwl', 3, 0, 'lost').done, false);
  assert.equal(ent(mk(catalog, { [g0.id]: { '2026-12-14': day('won', { at: null }) } }), 'early').done, false);
  assert.equal(ent(mk(catalog, { [g0.id]: { '2026-12-14': day('won', { at: null }) } }), 'nightOwl').done, false);
  assert.equal(ent(mk(catalog, { [g0.id]: { '2026-12-14': day('won', { end: 'migrated', at: null }) } }), 'nightOwl').done, false);
  // aunque un día migrado trajera `at` a esa hora, se ignora
  const ctx = buildContext(catalog, hist(catalog, { [g0.id]: { '2026-12-14': day('won', { end: 'migrated', at: LT(2026, 12, 14, 6) }) } }));
  ctx.byId.get(g0.id).days['2026-12-14'].at = LT(2026, 12, 14, 6);
  ctx.byId.get(g0.id).days['2026-12-14'].end = 'migrated';
  assert.equal(ent(evaluateAll(ctx), 'early').done, false);
  // at no numérico (sin normalizar)
  const raw = buildContext(catalog, hist(catalog, {}));
  raw.byId.get(g0.id).days['2026-12-14'] = { result: 'won', end: 'battle', at: '2026-12-14T06:00' };
  raw.byId.get(g0.id).wonDates.push('2026-12-14');
  assert.equal(ent(evaluateAll(raw), 'early').done, false);
});

await test('early/nightOwl: la fecha es la clave del día, nunca la derivada de `at`; la más antigua de todos los dailies', () => {
  const e = ent(mk(catalog, { [g0.id]: { '2026-12-14': day('won', { at: LT(2026, 12, 15, 6) }) } }), 'early');
  assert.equal(e.date, '2026-12-14');
  const n = ent(mk(catalog, { [g0.id]: { '2026-12-14': day('won', { at: LT(2026, 12, 13, 2) }) } }), 'nightOwl');
  assert.equal(n.date, '2026-12-14');
  const dos = ent(mk(catalog, {
    [g0.id]: { '2026-12-20': day('won', { at: LT(2026, 12, 20, 7) }), '2026-12-10': day('won', { at: LT(2026, 12, 10, 12) }) },
    [g1.id]: { '2026-12-05': day('won', { at: LT(2026, 12, 5, 8, 30) }), '2026-12-02': day('lost', { at: LT(2026, 12, 2, 7) }) },
  }), 'early');
  assert.equal(dos.date, '2026-12-05');
});

await test('date:xmas: victoria el 25/12 (oculto hasta conseguirlo); derrota, 24 o 26 no; la primera de varios años', () => {
  const x = (days) => ent(mk(catalog, { [g0.id]: days }), 'date:xmas');
  const e = x({ '2026-12-25': day('won') });
  assert.deepEqual([e.done, e.date, e.hidden, e.scope, e.tier], [true, '2026-12-25', true, 'global', undefined]);
  assert.equal(x({ '2026-12-25': day('lost') }), undefined, 'derrota: no aparece');
  assert.equal(x({ '2026-12-24': day('won'), '2026-12-26': day('won'), '2026-11-25': day('won') }), undefined);
  assert.equal(x({ '2027-12-25': day('won'), '2026-12-25': day('won'), '2028-12-25': day('won') }).date, '2026-12-25');
  assert.equal(ent(mk(catalog, { [g0.id]: { '2026-12-25': day('lost') }, [g2.id]: { '2027-12-25': day('won') } }), 'date:xmas').date, '2027-12-25', 'vale cualquier daily');
});

// Martes 13 y viernes 13 reales, comprobados con el calendario local (sin pasar por UTC ni por `at`).
const days13 = [2026, 2027, 2028].flatMap((y) => Array.from({ length: 12 }, (_, m) => [y, m + 1, new Date(y, m, 13).getDay()]))
  .map(([y, m, wd]) => ({ date: `${y}-${String(m).padStart(2, '0')}-13`, wd }));
const TUE13 = days13.filter((d) => d.wd === 2).map((d) => d.date);
const FRI13 = days13.find((d) => d.wd === 5).date;

await test('date:tuesday13: martes y 13 reales dan el logro; viernes 13, martes que no es 13 y derrota no', () => {
  assert.ok(TUE13.length >= 3, 'hay martes 13 en 2026-2028');
  const t = (days) => ent(mk(catalog, { [g0.id]: days }), 'date:tuesday13');
  const first = TUE13[0];
  const e = t({ [first]: day('won') });
  assert.deepEqual([e.done, e.date, e.hidden, e.scope], [true, first, true, 'global']);
  assert.equal(new Date(`${first}T12:00:00`).getDay(), 2);
  assert.equal(t({ [FRI13]: day('won') }), undefined, 'viernes 13 no cuenta');
  assert.equal(t({ [first]: day('lost') }), undefined, 'derrota: no aparece');
  const martesNo13 = new Date(`${first}T12:00:00Z`); martesNo13.setUTCDate(martesNo13.getUTCDate() + 7);
  assert.equal(t({ [martesNo13.toISOString().slice(0, 10)]: day('won') }), undefined, 'martes que no es 13');
  const dia13Lunes = new Date(`${first}T12:00:00Z`); dia13Lunes.setUTCDate(dia13Lunes.getUTCDate() - 1);
  assert.equal(t({ [dia13Lunes.toISOString().slice(0, 10)]: day('won') }), undefined);
  assert.equal(t({ [TUE13[2]]: day('won'), [TUE13[1]]: day('won'), [first]: day('won') }).date, first, 'la primera');
  assert.equal(t({ [first]: day('lost'), [TUE13[1]]: day('won') }).date, TUE13[1], 'la derrota no cuenta, la siguiente victoria sí');
});

await test('date:tuesday13: el día de la semana sale de la fecha, no de `at`', () => {
  const first = TUE13[0];
  const [y, m, d] = first.split('-').map(Number);
  // `at` cae en un día de otra semana y hora: no influye
  const e = ent(mk(catalog, { [g0.id]: { [first]: day('won', { at: LT(y, m, d + 2, 3) }) } }), 'date:tuesday13');
  assert.equal(e.date, first);
  const fri = ent(mk(catalog, { [g0.id]: { [FRI13]: day('won', { at: LT(y, m, d, 10) }) } }), 'date:tuesday13');
  assert.equal(fri, undefined);
});

// Definiciones temporales que dan n logros ya conseguidos, para controlar el recuento de la Vitrina.
const fillDates = (n, start = '2026-03-01') => Array.from({ length: n }, (_, i) => dateOf(start, i));
async function withFill(n, fn, start) {
  const dates = fillDates(n, start);
  ACHIEVEMENTS.push({
    family: 'fillTest', scope: 'global',
    tiers: dates.map((_, i) => ({ n: i + 1, tier: 'bronze' })),
    key: (_, t) => `fillTest:${t.n}`, name: () => 'x', desc: () => 'x',
    evaluate: (ctx, _, t) => dates[t.n - 1],
  });
  try { return await fn(dates); } finally { ACHIEVEMENTS.pop(); }
}
const metaOf = (all) => all.filter((e) => e.family === 'meta');

await test('meta: con 9 logros no hay Vitrina 10; con 10 sí, con la fecha del 10.º desbloqueo', async () => {
  await withFill(9, () => {
    const all = mk(catalog, {});
    assert.equal(all.filter((e) => e.done && e.family !== 'meta').length, 9);
    const m10 = ent(all, 'meta:10');
    assert.deepEqual([m10.done, m10.date, m10.progress, m10.tier, m10.n], [false, null, 9, 'bronze', 10]);
  });
  await withFill(10, (dates) => {
    const m10 = ent(mk(catalog, {}), 'meta:10');
    assert.deepEqual([m10.done, m10.date, m10.progress], [true, dates[9], 10]);
  });
  // los 10 desbloqueos en orden desordenado de tabla: la fecha es la 10.ª ordenada, no la última de la lista
  await withFill(10, () => {
    const hs = { [g0.id]: { '2025-01-01': day('won') } }; // un logro más, más antiguo (firstWin, etc.)
    const all = mk(catalog, hs);
    const sorted = all.filter((e) => e.done && e.family !== 'meta').map((e) => e.date).sort();
    assert.equal(ent(all, 'meta:10').date, sorted[9]);
    assert.equal(ent(all, 'meta:10').progress, sorted.length);
  });
});

await test('meta: historial real; con un solo daily, 6 días seguidos no llegan a 10 y el 7.º cruza el umbral', () => {
  const run7 = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [dateOf('2026-01-01', i), day('won', { at: LT(2026, 1, 1 + i, 13) })]));
  const a6 = mk([g0], { [g0.id]: run7(6) });
  assert.equal(ent(a6, 'meta:10').done, false);
  assert.equal(ent(a6, 'meta:10').progress, a6.filter((e) => e.done && e.family !== 'meta').length);
  const a7 = mk([g0], { [g0.id]: run7(7) });
  assert.deepEqual([ent(a7, 'meta:10').done, ent(a7, 'meta:10').date], [true, '2026-01-07']);
  assert.equal(ent(a7, 'meta:25').done, false);
});

await test('meta: un secreto conseguido cuenta; el recuento sube en uno al ganar la variante', () => {
  const base = { [g0.id]: { '2026-12-01': day('won') } };
  const sin = mk(catalog, base);
  const con = mk(catalog, { [g0.id]: { ...base[g0.id], '2026-12-04': secretDay('won') } });
  assert.equal(ent(con, SECRET_KEY).done, true);
  const n = (all) => all.filter((e) => e.done && e.family !== 'meta').length;
  assert.equal(ent(con, 'meta:10').progress, n(con));
  assert.equal(ent(con, 'meta:10').progress - ent(sin, 'meta:10').progress, n(con) - n(sin));
  assert.ok(n(con) > n(sin), 'el secreto suma');
  // con exactamente 9 + el secreto = 10
  return withFill(8, () => {
    const all = mk(catalog, { [g0.id]: { '2026-12-04': secretDay('won') } });
    const sinSecreto = mk(catalog, {});
    assert.equal(ent(sinSecreto, 'meta:10').progress, 8);
    assert.equal(ent(all, 'meta:10').progress, all.filter((e) => e.done && e.family !== 'meta').length);
    assert.equal(ent(all, SECRET_KEY).done, true);
  });
});

await test('meta: las entradas meta no se cuentan (25 logros → meta:10 y meta:25 hechos, progress 25)', () =>
  withFill(25, (dates) => {
    const all = mk(catalog, {});
    const metas = metaOf(all);
    assert.deepEqual(metas.map((e) => e.key), ['meta:10', 'meta:25', 'meta:50']);
    assert.deepEqual(metas.map((e) => e.done), [true, true, false]);
    for (const e of metas) assert.equal(e.progress, 25, e.key);
    assert.deepEqual([ent(all, 'meta:10').date, ent(all, 'meta:25').date], [dates[9], dates[24]]);
    assert.equal(ent(all, 'meta:50').date, null);
  }));

await test('meta: el nivel maestro (100) está oculto hasta conseguirlo', async () => {
  await withFill(99, () => {
    const all = mk(catalog, {});
    assert.equal(ent(all, 'meta:100'), undefined);
    assert.equal(ent(all, 'meta:50').done, true);
    assert.equal(ent(all, 'meta:50').progress, 99);
  });
  await withFill(100, (dates) => {
    const m = ent(mk(catalog, {}), 'meta:100');
    assert.deepEqual([m.done, m.hidden, m.tier, m.date, m.progress], [true, true, 'master', dates[99], 100]);
  });
});

await test('meta: sin logros todo a cero y las meta van las últimas de la salida', () => {
  const all = mk(catalog, {});
  assert.deepEqual(metaOf(all).map((e) => [e.key, e.done, e.progress, e.tier]), [['meta:10', false, 0, 'bronze'], ['meta:25', false, 0, 'silver'], ['meta:50', false, 0, 'gold']]);
  assert.deepEqual(all.slice(-3).map((e) => e.family), ['meta', 'meta', 'meta']);
  assert.equal(ent(mk([], {}), 'meta:10').progress, 0);
});

await test('textos y claves de la tanda (d): en español, sin palabras de derrota y claves únicas', () => {
  for (const fam of ['early', 'nightOwl', 'dateXmas', 'dateTuesday13', 'meta']) {
    const d = ACHIEVEMENTS.find((x) => x.family === fam);
    assert.ok(d, fam);
    for (const t of d.tiers ?? [undefined]) {
      for (const text of [d.name(null, t), d.desc(null, t)]) {
        assert.ok(typeof text === 'string' && text.length > 3, fam);
        assert.doesNotMatch(text, /perd|derrot|fall/i, text);
        assert.doesNotMatch(text, /undefined|null|NaN/, text);
      }
      if (t) assert.ok(d.desc(null, t).includes(String(t.n)), fam);
    }
  }
  const names = Object.fromEntries(['early', 'nightOwl', 'dateXmas', 'dateTuesday13', 'meta'].map((f) => [f, ACHIEVEMENTS.find((x) => x.family === f).name()]));
  assert.deepEqual(names, { early: 'Madrugador', nightOwl: 'Noctámbulo', dateXmas: 'Turrón y Poké Balls', dateTuesday13: 'Martes y 13', meta: 'Vitrina' });
  assert.equal(ACHIEVEMENTS.at(-1).family, 'meta', 'la Vitrina es la última');
  const keys = ACHIEVEMENTS.flatMap((d) => (d.tiers ?? [undefined]).map((t) => d.scope === 'global' ? d.key(null, t) : null)).filter(Boolean);
  assert.equal(new Set(keys).size, keys.length);
  for (const k of ['early', 'nightOwl', 'date:xmas', 'date:tuesday13', 'meta:10', 'meta:25', 'meta:50', 'meta:100']) assert.ok(keys.includes(k), k);
  assert.deepEqual(ACHIEVEMENTS.filter((d) => d.afterAll).map((d) => d.family), ['meta']);
});

await test('la forma de achievementsFor no cambia con la tanda (d)', () => {
  assert.deepEqual(achievementsFor(MIXED, mixedHist()), SNAPSHOT);
  assert.deepEqual(Object.keys(achievementsFor(catalog, {})), ['secret', 'firstTry', 'complete']);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
