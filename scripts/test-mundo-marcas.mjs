// Las marcas, el combate a medias, la configuración de la ROM, las direcciones del pack, las medallas y los
// sellos simulados de «Mundo de Campeones», sin navegador.
//   node scripts/test-mundo-marcas.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { injectConf, findConf, CONF_MAGIC } from '../mundo/conf.js';
import { HOTKEY_CONFIG } from '../mundo/hotkeys.js';
import { hasPrize, payPrize, settlePrizes } from '../mundo/prizes.js';
import {
  ADDRESS_NAMES, createFightStore, loadSymbols, parseSymbols, FIGHT_KEY,
} from '../mundo/fight.js';
import {
  MARKS_KEY, createKeeper, createLedger, emptyMark, mergeMark, mergeRuns, pendingOf, resumePlan,
} from '../mundo/marks.js';
import { BLOCK_SIZE, MODE, RESULT, SIGNATURE, WHERE, medalFor, parseBlock, stampFor } from '../mundo/protocol.js';
import { ALBUM_COUNT, albumCount, championName, loadName, medalCount } from '../shared/mundo-album.js';
import { loadPack } from '../shared/mundo-extra.js';
import {
  addMedal, announced, emptyMedals, emptySeen, loadMedals, loadSeen, mask, saveMedals, saveSeen,
} from '../shared/mundo-medallas.js';
import {
  CHAMPION_COUNT, addStamp, emptyStamps, loadStamps, normalizeStamps, saveStamps, unlockedCount,
} from '../shared/mundo-sellos.js';
import { buildProgressFile, parseProgressFile, planImport } from '../runner/progress-transfer.js';
import { createProgressStore } from '../shell/progress-store.js';
import { MAX_STAMPS, takeStamps, withStamps } from './sellos-de-prueba.mjs';

const root = new URL('../', import.meta.url);
let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ok  ${name}`); } catch (err) { failed += 1; console.error(`  FAIL ${name}\n`, err); }
}
const storage = (data = {}) => ({
  data,
  getItem: (k) => data[k] ?? null,
  setItem: (k, v) => { data[k] = String(v); },
  removeItem: (k) => { delete data[k]; },
});

// --- Un mundo que se puede cortar en cualquier momento ---------------------------------------------------------
// `disk` es lo que sobrevive al cierre. Lo de IndexedDB llega cuando se hace `commit`; lo de localStorage, ya.
function world() {
  const disk = { local: storage(), marks: {} };
  let waiting = [];
  const store = {
    getMarks: async () => disk.marks,
    mergeMarks: (runs) => new Promise((done) => {
      waiting.push(() => { disk.marks = mergeRuns(disk.marks, runs); done(true); });
    }),
  };
  return {
    disk,
    ledger: () => createLedger({ store, storage: disk.local }),
    commit() { for (const write of waiting.splice(0)) write(); },
    /** El navegador muere: lo que no había llegado a IndexedDB se pierde. */
    kill() { waiting = []; },
  };
}
const block = (fields = {}) => ({
  version: 2, lost: 0, announced: 255, where: WHERE.BETWEEN, mode: MODE.ARCADE, format: 0, champion: 3,
  wins: 0, continued: 0, result: RESULT.NONE, game: 1, saves: 1, ...fields,
});
const fightBlock = (fields) => block({ where: WHERE.BATTLE, ...fields });

/** El guion de una partida: mapa, combate ganado, mapa. Cada paso deja escrito lo que escribiría la web. */
function script(w, { lose = false } = {}) {
  const keeper = createKeeper({ ledger: w.ledger(), uuid: () => 'partida-1' });
  const disk = { record: null, fight: null };
  const point = () => {
    const covers = keeper.mark.fight;
    disk.record = { game: 1, ...keeper.record(covers) };
    keeper.saved(covers);
  };
  const steps = [
    ['mapa', () => { keeper.frame(block()); point(); }],
    ['empieza el combate', () => { keeper.frame(fightBlock()); }],
    ['se guarda el estado', () => { disk.fight = { status: 'ok', run: 'partida-1', fight: 1 }; }],
    ['elige acción', () => { keeper.frame(fightBlock(), { chosen: true, outcome: 0 }); }],
    ...(lose
      ? [['cae el último', () => { keeper.frame(fightBlock({ lost: 1 }), { outcome: 0 }); }]]
      : [
        ['gana', () => { keeper.frame(fightBlock(), { outcome: 1 }); }],
        ['pantallas de después', () => { keeper.frame(block({ where: WHERE.ROOM, wins: 1 })); }],
        ['sale el mapa, sin escribir aún', () => { keeper.frame(block({ wins: 1, saves: 2 })); }],
        ['mapa escrito', () => { point(); }],
      ]),
  ];
  return { keeper, disk, steps };
}
/** Lo que se decidiría al abrir después de cortar tras `n` pasos, con o sin tiempo para IndexedDB. */
async function cutAfter(n, { lose = false, commit = true, breakFight = false } = {}) {
  const w = world();
  const { disk, steps } = script(w, { lose });
  for (const [, step] of steps.slice(0, n)) { step(); if (commit) w.commit(); }
  w.kill();
  const stored = await w.ledger().read('partida-1');
  const fight = breakFight && disk.fight ? { ...disk.fight, status: 'corrupt' } : disk.fight ?? { status: 'none' };
  return { plan: resumePlan(disk.record, stored, fight), name: steps[n - 1][0] };
}

await test('ganando: se cierre donde se cierre, no se pierde el dorado y se vuelve donde se estaba', async () => {
  const expected = ['map', 'map', 'fight', 'fight', 'fight', 'fight', 'fight', 'map'];
  for (const commit of [true, false]) {
    for (let n = 1; n <= expected.length; n += 1) {
      const { plan, name } = await cutAfter(n, { commit });
      assert.equal(plan.kind, expected[n - 1], `${name} (${commit})`);
      assert.equal(plan.lost, false, name);
      assert.equal(plan.mark.reopened, n >= 2 && n < 8, name);
    }
  }
});

await test('perdiendo: desde que cae el último no se vuelve a ese combate ni hay dorado', async () => {
  for (const commit of [true, false]) {
    const { plan } = await cutAfter(5, { lose: true, commit });
    assert.equal(plan.kind, 'map');
    assert.equal(plan.lost, true);
    assert.equal(plan.unresumable, false);
  }
});

await test('sin poder retomar: jugado es perdido y se dice; solo empezado, no', async () => {
  for (const commit of [true, false]) {
    const started = await cutAfter(3, { breakFight: true, commit });
    assert.deepEqual([started.plan.kind, started.plan.lost, started.plan.mark.reopened], ['map', false, true]);
    for (let n = 4; n <= 7; n += 1) {
      const { plan, name } = await cutAfter(n, { breakFight: true, commit });
      assert.deepEqual([plan.kind, plan.lost, plan.unresumable], ['map', true, true], name);
    }
    const written = await cutAfter(8, { breakFight: true, commit });
    assert.equal(written.plan.lost, false);
  }
});

await test('registro borrado, de otra partida o de otro combate: como si no estuviera', () => {
  const record = { run: 'a', mark: emptyMark(), game: 1 };
  const played = { ...emptyMark(), fight: 2, played: 2, cleared: 1 };
  for (const fight of [{ status: 'none' }, { status: 'ok', run: 'b', fight: 2 }, { status: 'ok', run: 'a', fight: 1 }]) {
    assert.deepEqual([resumePlan(record, played, fight).kind, resumePlan(record, played, fight).lost], ['map', true]);
  }
  assert.equal(resumePlan(record, played, { status: 'ok', run: 'a', fight: 2 }).kind, 'fight');
  // Que no se haya podido leer no es que esté roto: se reintenta, sin caer al mapa.
  assert.equal(resumePlan(record, played, { status: 'unknown' }).kind, 'retry');
});

await test('lo avisado no se olvida al reintentar si el mapa no llega a cargar', () => {
  const record = { run: 'a', mark: emptyMark(), game: 1 };
  const first = resumePlan(record, { ...emptyMark(), fight: 1, played: 1 }, { status: 'corrupt' });
  assert.equal(first.unresumable, true);
  const again = resumePlan(record, first.mark, { status: 'none' });
  assert.deepEqual([again.unresumable, again.lost, again.kind], [true, true, 'map']);
});

await test('continuar tras perder: el combate nuevo sí se retoma, y la partida sigue marcada', () => {
  const record = { run: 'a', mark: emptyMark(), game: 1 };
  const mark = { ...emptyMark(), fight: 2, played: 2, lostAt: 1 };
  const plan = resumePlan(record, mark, { status: 'ok', run: 'a', fight: 2 });
  assert.deepEqual([plan.kind, plan.lost], ['fight', true]);
});

await test('vale la más grave de las dos copias, y la que viaja en la partida', () => {
  const a = { ...emptyMark(), fight: 2, played: 1, cleared: 1 };
  const b = { ...emptyMark(), fight: 2, played: 2, lostAt: 2, done: true };
  assert.deepEqual(mergeMark(a, b), mergeMark(b, a));
  assert.deepEqual(mergeMark(a, b), { ...emptyMark(), fight: 2, played: 2, cleared: 1, lostAt: 2, done: true });
  assert.equal(pendingOf(mergeMark(a, b)), 'played');
  // Borrado todo lo del navegador menos la partida guardada: su marca sigue.
  assert.equal(resumePlan({ run: 'a', mark: { ...emptyMark(), lostAt: 0 } }, null).lost, true);
  assert.deepEqual(mergeMark(null, { fight: -1, played: 'x', lostAt: 'no' }), emptyMark());
});

await test('localStorage se escribe en el mismo fotograma; roto, queda IndexedDB', async () => {
  const w = world();
  const keeper = createKeeper({ ledger: w.ledger(), uuid: () => 'u' });
  keeper.frame(block());
  keeper.frame(fightBlock());
  keeper.frame(fightBlock(), { chosen: true });
  assert.equal(JSON.parse(w.disk.local.data[MARKS_KEY]).runs.u.played, 1);
  w.disk.local.data[MARKS_KEY] = 'basura';
  w.commit();
  assert.equal((await w.ledger().read('u')).played, 1);
  const blocked = createLedger({
    store: { getMarks: async () => ({}), mergeMarks: async () => false },
    storage: { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } },
  });
  await blocked.write('u', emptyMark());
  assert.deepEqual(await blocked.read('u'), emptyMark());
});

await test('acabada la partida no vuelve a ofrecerse aunque no dé tiempo a borrarla', async () => {
  const w = world();
  const { keeper, disk, steps } = script(w);
  for (const [, step] of steps) step();
  assert.equal(keeper.finish(block({ game: 9, result: RESULT.WON })), false, 'un final de otra partida no la acaba');
  assert.ok(keeper.finish(block({ result: RESULT.WON })));
  w.kill();
  const plan = resumePlan(disk.record, await w.ledger().read('partida-1'), { status: 'none' });
  assert.equal(plan.kind, 'gone');
});

await test('premios: dorado y medalla solo sin continuar, sin byte 25 y sin marca', () => {
  const won = block({ result: RESULT.WON });
  assert.equal(stampFor(won).sello, 'oro');
  assert.equal(stampFor(won, true).sello, 'plata');
  assert.equal(stampFor(block({ result: RESULT.WON, lost: 1 })).sello, 'plata');
  const league = { mode: MODE.LEAGUE, result: RESULT.WON };
  assert.equal(medalFor(block(league)), 3);
  assert.equal(medalFor(block(league), true), null);
  assert.equal(medalFor(block({ ...league, lost: 1 })), null);
  assert.equal(medalFor(block({ ...league, continued: 1 })), null);
  assert.equal(medalFor(block({ ...league, format: 1 })), null);
  assert.equal(medalFor(block({ ...league, champion: 20 })), null);
  assert.equal(medalFor(block({ result: RESULT.WON })), null);
  const keeper = createKeeper({ ledger: world().ledger() });
  keeper.frame(block());
  keeper.frame(fightBlock({ lost: 1 }));
  // Aunque el juego diga después que no: la web lo sabe.
  assert.equal(keeper.rewards(won).stamp.sello, 'plata');
});

await test('el empate cuenta como derrota; un resultado de antes del combate, no', () => {
  const keeper = createKeeper({ ledger: world().ledger() });
  keeper.frame(block());
  keeper.frame(fightBlock(), { outcome: 2 }); // lo que quedó del combate anterior
  assert.equal(keeper.lost, false);
  keeper.frame(fightBlock(), { outcome: 0 });
  keeper.frame(fightBlock(), { outcome: 3 });
  assert.equal(keeper.lost, true);
});

await test('una pestaña que no guarda no toca las marcas', () => {
  const w = world();
  const keeper = createKeeper({ ledger: w.ledger(), persist: false });
  keeper.frame(block());
  keeper.frame(fightBlock({ lost: 1 }), { chosen: true });
  assert.equal(keeper.lost, true);
  assert.deepEqual(w.disk.local.data, {});
});

await test('Combate suelto y pack 0.1.5 no marcan nada; sin direcciones, empezado ya es jugado', () => {
  for (const fields of [{ mode: MODE.BATTLE }, { version: 1 }]) {
    const keeper = createKeeper({ ledger: world().ledger() });
    keeper.frame(block(fields));
    keeper.frame(fightBlock(fields), { chosen: true });
    assert.equal(keeper.mark.fight, 0);
  }
  const keeper = createKeeper({ ledger: world().ledger() });
  keeper.frame(block());
  keeper.frame(fightBlock(), { blind: true });
  assert.equal(keeper.pending, 'played');
});

await test('el bloque versión 2 y los anunciados', () => {
  const b = new Uint8Array(BLOCK_SIZE);
  b.set([...SIGNATURE].map((c) => c.charCodeAt(0)));
  b.set([2, 3, 2, 0, 20, 255, 4, 0, 0, 1, 17], 16);
  new DataView(b.buffer).setUint16(36, 300, true);
  new DataView(b.buffer).setUint16(38, 7, true);
  assert.deepEqual([parseBlock(b).lost, parseBlock(b).announced, parseBlock(b).champion, parseBlock(b).turns, parseBlock(b).fainted], [1, 17, 20, 300, 7]);
  assert.equal(parseBlock(b.subarray(0, 36)), null);
  assert.deepEqual(announced(emptySeen(), 18).vistos, [16, 17, 18]);
  assert.deepEqual(announced(emptySeen(), 255).vistos, []);
});

await test('CONF01: se escribe en una copia, una sola vez y alineado; sin bloque, nada', () => {
  const rom = new Uint8Array(256);
  rom.set(new TextEncoder().encode(CONF_MAGIC), 64);
  new DataView(rom.buffer).setUint32(80, 1, true);
  const out = injectConf(rom, { gold: mask([0, 16, 20]), seen: mask([16]), lostGame: 7 });
  const view = new DataView(out.buffer);
  assert.deepEqual([view.getUint32(84, true), view.getUint32(88, true), view.getUint32(92, true)], [(1 | (1 << 16) | (1 << 20)) >>> 0, 1 << 16, 7]);
  assert.equal(new DataView(rom.buffer).getUint32(84, true), 0, 'la ROM original no cambia');
  assert.equal(injectConf(new Uint8Array(64)), null);
  rom.set(new TextEncoder().encode(CONF_MAGIC), 128);
  assert.equal(findConf(rom), -1, 'dos veces: no se sabe cuál');
});

const addresses = Object.fromEntries(ADDRESS_NAMES.map((n, i) => [n, 0x02000000 + i * 4 + 4]));
const symbols = { format: 'mundo-v1', romSha256: 'ab'.repeat(32), addresses };

await test('direcciones del pack: faltar una, otra ROM u otro formato no valen', () => {
  assert.ok(parseSymbols(symbols, symbols.romSha256));
  assert.equal(parseSymbols(symbols, 'cd'.repeat(32)), null);
  assert.equal(parseSymbols({ ...symbols, format: 'x' }), null);
  for (const name of ADDRESS_NAMES) {
    assert.equal(parseSymbols({ ...symbols, addresses: { ...addresses, [name]: undefined } }), null, name);
  }
});

await test('cada idioma lleva las direcciones de su ROM, nunca las de la otra', async () => {
  const manifest = {
    id: 'mundodecampeones', rom: { path: 'rom/a' }, symbols: 'symbols/es', locales: { en: { rom: 'rom/b', symbols: 'symbols/en' } },
  };
  const get = (m) => async () => ({ ok: true, json: async () => structuredClone(m) });
  const entry = { packPath: 'games/mundodecampeones' };
  assert.equal((await loadPack(entry, 'es', get(manifest))).symbols, 'symbols/es');
  assert.equal((await loadPack(entry, 'en', get(manifest))).symbols, 'symbols/en');
  const without = { ...manifest, locales: { en: { rom: 'rom/b' } } };
  assert.equal((await loadPack(entry, 'en', get(without))).symbols, null);
});

// Con el pack en games/ (no va al repositorio): si la ROM admite configuración, trae las direcciones de las dos.
await test('el pack instalado trae las direcciones de sus dos ROM', () => {
  const base = new URL('games/mundodecampeones/', root);
  if (!existsSync(new URL('game.manifest.json', base))) { console.log('      (sin pack: no se comprueba)'); return; }
  const manifest = JSON.parse(readFileSync(new URL('game.manifest.json', base), 'utf8'));
  const english = manifest.locales?.en;
  for (const [rom, file] of [[manifest.rom.path, manifest.symbols], [english?.rom, english?.symbols]]) {
    const bytes = new Uint8Array(gunzipSync(readFileSync(new URL(rom, base))));
    if (findConf(bytes) < 0) { console.log('      (pack sin CONF01: no se comprueba)'); continue; }
    assert.ok(file, `faltan las direcciones de ${rom}`);
    const sha = createHash('sha256').update(bytes).digest('hex');
    assert.ok(parseSymbols(JSON.parse(readFileSync(new URL(file, base), 'utf8')), sha), file);
  }
});

await test('el combate guardado tiene su propio sitio, aparte de los dailies', async () => {
  const local = storage();
  const writes = [];
  const fights = createFightStore({ storage: local, backend: { writeJournal: async (k) => writes.push(k), remove: async () => {} } });
  fights.journal(FIGHT_KEY, { id: 'a', entries: [[1, 0]], seen: 1 });
  assert.deepEqual(Object.keys(local.data), ['hortelano:mundo:diario:mundo']);
});

// --- Volver atrás, premios y descargas (revisión externa) ------------------------------------------------------
/** Una partida de Arcade que ha perdido su primer combate y vuelve al mapa tras continuar. */
function afterLoss() {
  const w = world();
  let n = 0;
  const keeper = createKeeper({ ledger: w.ledger(), uuid: () => `p${n += 1}` });
  keeper.frame(block());
  keeper.frame(fightBlock());
  keeper.frame(fightBlock({ lost: 1 }), { chosen: true });
  keeper.frame(block({ continued: 1 }));
  return { w, keeper };
}
const won = (fields = {}) => block({ result: RESULT.WON, ...fields });

await test('volver atrás dentro de la partida no borra la derrota ni deja ganar el dorado', () => {
  const { keeper } = afterLoss();
  // Cargar un estado de antes de perder: el juego ya no sabe nada de la derrota.
  keeper.reset({ rewound: true, block: block() });
  keeper.frame(block());
  assert.equal(keeper.run.id, 'p1', 'la misma partida');
  assert.equal(keeper.lost, true);
  assert.equal(keeper.rewards(won()).stamp.sello, 'plata');
  assert.equal(keeper.rewards(won({ mode: MODE.LEAGUE })).medal, null);
});

await test('volver atrás sin haber perdido tampoco da dorado, aunque aún no se lea a qué partida', () => {
  for (const seen of [block(), null, block({ game: 3 })]) {
    const keeper = createKeeper({ ledger: world().ledger(), uuid: () => 'p' });
    keeper.frame(block());
    keeper.reset({ rewound: true, block: seen });
    const back = seen?.game === 3 ? block({ game: 3 }) : block();
    keeper.frame(back);
    assert.equal(keeper.mark.rewound, true);
    assert.equal(keeper.rewards(won({ game: back.game })).stamp.sello, 'plata');
    assert.equal(resumePlan({ ...keeper.record(0), game: back.game }, keeper.mark).lost, true, 'y al seguir se le dice al juego');
  }
});

await test('el reinicio por botones no castiga: la partida siguiente es limpia aunque repita número', () => {
  // Con el fotograma hacia atrás (lo que pasa al reiniciar) y sin él (solo las teclas).
  for (const rewound of [false, true]) {
    const { keeper } = afterLoss();
    keeper.reset({ rewound: false });
    if (rewound) keeper.reset({ rewound: true, block: null });
    keeper.frame(block({ game: 0, saves: 0 }));
    assert.equal(keeper.run, null);
    keeper.frame(block());
    assert.equal(keeper.run.id, 'p2');
    assert.deepEqual([keeper.lost, keeper.mark.rewound], [false, false]);
    assert.equal(keeper.rewards(won()).stamp.sello, 'oro');
  }
});

await test('los botones pulsados sin que el juego reinicie no borran la derrota', () => {
  const { keeper } = afterLoss();
  keeper.reset();
  keeper.frame(block());
  assert.deepEqual([keeper.run.id, keeper.lost, keeper.mark.rewound], ['p1', true, false]);
});

const PRIZE = { champion: 3, sello: 'oro', medal: null, date: '2027-01-02' };
/** Un almacenamiento lleno: se lee, pero las claves de premios no se pueden escribir. */
const full = (data = {}) => ({ ...storage(data), setItem: () => { throw new Error('QuotaExceededError'); } });

await test('el premio va con «acabada»; lleno el almacenamiento se debe, y se repone una sola vez', async () => {
  const w = world();
  const { keeper, steps } = script(w);
  for (const [, step] of steps) step();
  w.commit();
  const finished = keeper.finish(won(), keeper.rewards(won()).stamp ? PRIZE : null);
  assert.equal(payPrize(PRIZE, full()), false);
  w.commit();
  assert.equal(await finished.written, true);
  // El navegador muere aquí: localStorage no llegó a tener el sello.
  w.disk.local.data = {};
  const local = storage();
  const owed = settlePrizes(w.ledger(), full());
  assert.deepEqual(await owed, { paid: 0, owed: 1 });
  const paying = settlePrizes(w.ledger(), local);
  await new Promise((done) => { setTimeout(done, 10); });
  w.commit();
  assert.deepEqual(await paying, { paid: 1, owed: 0 });
  assert.equal(loadStamps(local).sellos[3].sello, 'oro');
  assert.deepEqual(await settlePrizes(w.ledger(), local), { paid: 0, owed: 0 });
  assert.equal(Object.keys(loadStamps(local).sellos).length, 1);
});

await test('un premio dado que se pierde del disco se repone; nunca mejora lo ganado', async () => {
  const w = world();
  const { keeper, steps } = script(w);
  for (const [, step] of steps) step();
  keeper.finish(won(), { ...PRIZE, sello: 'plata', medal: 3 });
  keeper.paid();
  w.commit();
  const local = storage();
  await settlePrizes(w.ledger(), local);
  assert.equal(loadStamps(local).sellos[3].sello, 'plata');
  assert.deepEqual(Object.keys(loadMedals(local).medallas), ['3']);
  assert.equal(hasPrize({ ...PRIZE, sello: 'plata' }, local), true);
  assert.equal(hasPrize(PRIZE, local), false);
});

await test('un premio sin guardar no se olvida por antiguo', () => {
  const runs = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`r${i}`, { ...emptyMark(), at: 100 + i }]));
  runs.vieja = { ...emptyMark(), at: 1, done: true, prize: { ...PRIZE, paid: false } };
  runs.dada = { ...emptyMark(), at: 2, done: true, prize: { ...PRIZE, paid: true } };
  const kept = mergeRuns(runs, {});
  assert.ok(kept.vieja);
  assert.equal(kept.dada, undefined);
});

await test('las direcciones del pack se piden otra vez si la descarga falla', async () => {
  const names = Object.fromEntries(ADDRESS_NAMES.map((name) => [name, 0x02000000]));
  const good = { ok: true, json: async () => ({ format: 'mundo-v1', romSha256: 'AB', addresses: names }) };
  const answers = (list) => { let i = 0; const fetchFn = async () => { const a = list[i] ?? list.at(-1); i += 1; if (a instanceof Error) throw a; return a; }; return { fetchFn, asked: () => i }; };
  const opts = { tries: 3, romSha: 'ab', pause: 1 };
  const manifest = { symbols: 'symbols/mundo.json' };
  const flaky = answers([new TypeError('sin red'), { ok: false }, good]);
  assert.ok(await loadSymbols(manifest, 'http://x/', flaky.fetchFn, opts));
  assert.equal(flaky.asked(), 3);
  const down = answers([new TypeError('sin red')]);
  assert.equal(await loadSymbols(manifest, 'http://x/', down.fetchFn, opts), null);
  assert.equal(down.asked(), 3);
  assert.equal(await loadSymbols(manifest, 'http://x/', answers([good]).fetchFn, { ...opts, romSha: 'cd' }), null, 'de otra ROM');
});

await test('no queda abierto ningún atajo del emulador', () => {
  const vendor = readFileSync(new URL('runner/vendor/nostalgist.js', root), 'utf8');
  const theirs = [...vendor.split('function getDefaultRetroarchConfig')[1].split('\n}')[0].matchAll(/(input_[a-z_]+): "nul"/g)].map((m) => m[1]);
  assert.ok(theirs.length > 25);
  for (const key of [...theirs, 'input_menu_toggle', 'input_menu_toggle_btn']) assert.equal(HOTKEY_CONFIG[key], 'nul', key);
  assert.equal(HOTKEY_CONFIG.input_menu_toggle_gamepad_combo, 0);
  assert.ok(!Object.keys(HOTKEY_CONFIG).some((key) => key.startsWith('input_player')), 'los botones del jugador no se tocan');
  assert.match(readFileSync(new URL('mundo/app.js', root), 'utf8'), /\.\.\.HOTKEY_CONFIG,/);
});

const golds = (numbers, sello = 'oro', from = emptyStamps()) => numbers.reduce((s, n) => addStamp(s, n, sello, '2026-12-01'), from);
const first = (n) => Array.from({ length: n }, (_, i) => i);

await test('desbloqueo: los 16 dorados abren el siguiente y luego uno por dorado, en orden', () => {
  assert.equal(CHAMPION_COUNT, 21);
  assert.equal(ALBUM_COUNT, 16);
  for (const [count, open] of [[0, 16], [15, 16], [16, 17], [17, 18], [18, 19], [19, 20], [20, 21], [21, 21]]) {
    assert.equal(unlockedCount(golds(first(count))), open, `${count} dorados`);
  }
  // Un plateado no abre: ni entre los 16 ni después.
  assert.equal(unlockedCount(golds([7], 'plata', golds(first(16).filter((n) => n !== 7)))), 16);
  assert.equal(unlockedCount(golds([16], 'plata', golds(first(16)))), 17);
  // Dorados sueltos de una copia no saltan la cadena.
  assert.equal(unlockedCount(golds([17, 18, 19], 'oro', golds(first(16)))), 17);
  assert.equal(unlockedCount(golds([16, 17, 18, 19, 20])), 16);
});

await test('el álbum cuenta solo lo abierto, y la Liga nunca al último', () => {
  assert.match(albumCount(golds([17, 20])), /^0 (de|of) 16$/);
  assert.match(albumCount(golds(first(16))), /^16 (de|of) 17$/);
  assert.match(albumCount(golds(first(21))), /^21 (de|of) 21$/);
  const medals = [0, 5, 16, 19, 20].reduce((m, n) => addMedal(m, n, '2026-12-01'), emptyMedals());
  assert.match(medalCount(medals, emptyStamps()), /: 2 (de|of) 16$/);
  assert.match(medalCount(medals, golds(first(16))), /: 3 (de|of) 17$/);
  assert.match(medalCount(medals, golds(first(21))), /: 4 (de|of) 20$/);
});

await test('los nombres de los que se abren, uno a uno y solo cuando se piden', async () => {
  const requested = [];
  const fetchFn = async (url) => {
    const name = String(url).split('/shared/').pop();
    requested.push(name);
    return { ok: true, json: async () => JSON.parse(readFileSync(new URL(`shared/${name}`, root), 'utf8')) };
  };
  await loadName(5, fetchFn);
  await loadName(21, fetchFn);
  assert.equal(championName(18), '');
  assert.deepEqual(requested, []);
  await Promise.all([loadName(18, fetchFn), loadName(18, fetchFn)]);
  assert.deepEqual(requested, ['mundo-campeones/18.json']);
  assert.ok(championName(18, 'es') && championName(18, 'en') && championName(18, 'es') !== championName(18, 'en'));
  assert.equal(championName(17), '');
  // Ninguno de esos nombres está escrito en el código que descarga todo el mundo.
  for (let n = 16; n < 20; n += 1) await loadName(n, fetchFn);
  const names = [16, 17, 18, 19].flatMap((n) => [championName(n, 'es'), championName(n, 'en')]);
  for (const path of ['shared/mundo-album.js', 'shared/mundo-sellos.js', 'shell/mundo-tab.js', 'mundo/app.js', 'mundo/index.html', 'sw.js']) {
    const text = readFileSync(new URL(path, root), 'utf8');
    for (const name of names) assert.doesNotMatch(text, new RegExp(`\\b${name}\\b`), `${path}`);
  }
});

await test('copia del progreso: medallas y anunciados van, no borran y se deshacen', async () => {
  const store = storage();
  saveStamps(addStamp(emptyStamps(), 1, 'oro', '2026-12-01'), store);
  saveMedals(addMedal(emptyMedals(), 2, '2026-12-02'), store);
  const old = parseProgressFile(buildProgressFile({ games: [], stamps: addStamp(emptyStamps(), 3, 'oro', '2026-12-03') }));
  const other = parseProgressFile(buildProgressFile({
    games: [], medals: addMedal(emptyMedals(), 5, '2026-12-04'), seen: announced(emptySeen(), 17),
  }));
  const progress = createProgressStore({ storage: store });
  const plan = (file) => planImport({
    file, local: {}, catalog: [], today: '2026-12-10', localStamps: loadStamps(store), localMedals: loadMedals(store), localSeen: loadSeen(store),
  });
  await progress.applyImport(plan(old), []);
  assert.deepEqual(Object.keys(loadMedals(store).medallas), ['2'], 'un archivo sin medallas no borra las que hay');
  await progress.applyImport(plan(other), []);
  assert.deepEqual(Object.keys(loadMedals(store).medallas), ['2', '5']);
  assert.deepEqual(loadSeen(store).vistos, [16, 17]);
  assert.equal(plan(other).hasChanges, false);
  assert.equal((await progress.undoImport([])).ok, true);
  assert.deepEqual(Object.keys(loadMedals(store).medallas), ['2']);
  assert.deepEqual(loadSeen(store).vistos, []);
  assert.deepEqual(Object.keys(loadStamps(store).sellos), ['1', '3']);
  await progress.applyImport(plan(other), []);
  saveMedals(addMedal(loadMedals(store), 9, '2026-12-10'), store);
  assert.equal((await progress.undoImport([])).ok, false, 'con una medalla ganada después no se deshace');
});

// --- Los sellos simulados solo existen en el servidor de este PC ------------------------------------------------
await test('--sellos: se entiende, se aplica una vez por arranque y solo en el servidor', () => {
  assert.deepEqual(takeStamps(['--sellos', '15']), { count: 15, rest: [] });
  assert.deepEqual(takeStamps(['8000', '--sellos', '0']), { count: 0, rest: ['8000'] });
  assert.equal(takeStamps([]).count, null);
  for (const bad of [['--sellos'], ['--sellos', '-1'], ['--sellos', String(MAX_STAMPS + 1)], ['--sellos', 'x']]) {
    assert.throws(() => takeStamps(bad));
  }
  const page = withStamps('<html><head><title>x</title></head></html>', 16, 1);
  const local = storage({ 'hortelano:mundo:vistos': 'x' });
  const run = new Function('localStorage', page.match(/<script>([\s\S]*)<\/script>/)[1]);
  run(local);
  assert.equal(Object.keys(loadStamps(local).sellos).length, 16);
  assert.equal(local.data['hortelano:mundo:vistos'], undefined);
  saveStamps(addStamp(loadStamps(local), 16, 'oro', '2026-12-01'), local);
  run(local);
  assert.equal(Object.keys(loadStamps(local).sellos).length, 17, 'no se pisa lo ganado al recargar');
});

await test('nada de lo que se publica admite simular sellos', async () => {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(new URL(dir, root))) {
      const path = dir + name;
      if (statSync(new URL(path, root)).isDirectory()) walk(`${path}/`);
      else if (/\.(js|mjs|html|json)$/.test(name) && !path.includes('vendor/')) files.push(path);
    }
  };
  for (const dir of ['mundo/', 'shell/', 'shared/', 'runner/', 'catalog/']) walk(dir);
  files.push('index.html', 'sw.js');
  for (const path of files) {
    const text = readFileSync(new URL(path, root), 'utf8');
    assert.doesNotMatch(text, /prueba:mundo|sellos-de-prueba|servirHtml|--sellos|get\(['"]sellos['"]\)/, path);
  }
  // Y el servidor de siempre no toca las páginas.
  const server = spawn(process.execPath, [new URL('scripts/serve.mjs', root).pathname.replace(/^\/([A-Za-z]:)/, '$1'), '0'], { stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    const port = await new Promise((resolve) => server.stdout.on('data', (d) => resolve(/localhost:(\d+)/.exec(String(d))?.[1])));
    const page = await (await fetch(`http://localhost:${port}/mundo/?sellos=16`)).text();
    assert.equal(page, readFileSync(new URL('mundo/index.html', root), 'utf8'));
  } finally {
    server.kill();
  }
});

if (failed) { console.error(`marcas de Mundo: ${failed} fallos.`); process.exit(1); }
console.log('marcas de Mundo: todo bien.');
process.exit(0);
