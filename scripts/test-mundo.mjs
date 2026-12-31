// «Mundo de Campeones» sin navegador: bloque de la ROM, sellos, partida guardada, copia del progreso y que
// no toca nada de los dailies.
//   node scripts/test-mundo.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { BLOCK_SIZE, MODE, RESULT, SIGNATURE, createTracker, findBlocks, nextFight, parseBlock, stampFor, wouldLose } from '../mundo/protocol.js';
import { createSaveLock, savedProblem } from '../mundo/save-store.js';
import { STAMPS_KEY, addStamp, emptyStamps, loadStamps, mergeStamps, saveStamps, stampCount } from '../shared/mundo-sellos.js';
import { loadExtra, loadPack, previewOn } from '../shared/mundo-extra.js';
import { buildProgressFile, parseProgressFile, planImport } from '../runner/progress-transfer.js';
import { createProgressStore } from '../shell/progress-store.js';

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ok  ${name}`); } catch (err) { failed += 1; console.error(`  FAIL ${name}\n`, err); }
}

function bytes(fields = {}) {
  const b = new Uint8Array(BLOCK_SIZE);
  b.set([...SIGNATURE].map((c) => c.charCodeAt(0)));
  const f = { where: 1, mode: MODE.ARCADE, format: 0, champion: 3, partner: 255, wins: 4, continued: 0, result: 0, game: 2, saves: 5, ...fields };
  b.set([1, f.where, f.mode, f.format, f.champion, f.partner, f.wins, f.continued, f.result], 16);
  new DataView(b.buffer).setUint32(28, f.game, true);
  new DataView(b.buffer).setUint32(32, f.saves, true);
  return b;
}
const block = (fields) => parseBlock(bytes(fields));
const types = (events) => events.map((e) => e.type);

await test('el bloque se lee, y una firma o versión distintas no', () => {
  assert.equal(block({ champion: 12, saves: 70000 }).champion, 12);
  assert.equal(block({ saves: 70000 }).saves, 70000);
  const other = bytes();
  other[16] = 2;
  assert.equal(parseBlock(other), null);
  assert.equal(parseBlock(bytes().subarray(0, 20)), null);
  const ram = new Uint8Array(256);
  ram.set(bytes(), 64);
  assert.deepEqual(findBlocks(ram), [64]);
});

await test('guardar cuando sube el contador; el combate suelto no guarda', () => {
  const t = createTracker();
  assert.deepEqual(types(t.step(block({ saves: 0 }))), []);
  assert.deepEqual(types(t.step(block({ saves: 1 }))), ['save']);
  assert.deepEqual(types(t.step(block({ saves: 1 }))), []);
  assert.deepEqual(types(t.step(block({ saves: 2, mode: MODE.BATTLE }))), []);
});

await test('el final se cuenta una vez, y un reinicio se nota', () => {
  const t = createTracker();
  t.sync(block({ saves: 5 }));
  assert.deepEqual(types(t.step(block({ result: RESULT.WON, saves: 5 }))), ['end']);
  assert.deepEqual(types(t.step(block({ result: RESULT.WON, saves: 5 }))), []);
  assert.deepEqual(types(t.step(block({ game: 0, saves: 0 }))), ['reset']);
});

await test('sello: solo el Arcade ganado; dorado sin continuar', () => {
  assert.deepEqual(stampFor(block({ result: RESULT.WON })), { champion: 3, sello: 'oro' });
  assert.deepEqual(stampFor(block({ result: RESULT.WON, continued: 1 })), { champion: 3, sello: 'plata' });
  assert.equal(stampFor(block({ result: RESULT.LOST })), null);
  assert.equal(stampFor(block({ result: RESULT.WON, mode: MODE.LEAGUE })), null);
});

await test('el aviso al salir solo si se pierde algo, y el texto de seguir', () => {
  assert.equal(wouldLose(block({ game: 0 }), null), false);
  assert.deepEqual(nextFight({ mode: MODE.ARCADE, wins: 4 }), { n: 5, total: 8 });
  assert.deepEqual(nextFight({ mode: MODE.LEAGUE, wins: 0 }), { n: 1, total: 5 });
  assert.deepEqual(nextFight({ mode: MODE.ARCADE, wins: 8 }), { final: true });
});

await test('partida guardada: otra ROM u otro idioma no valen', () => {
  const now = { romSha: 'a', lang: 'es' };
  const record = { v: 1, state: new Uint8Array(4), game: 1, ...now };
  assert.equal(savedProblem(record, now), null);
  assert.equal(savedProblem(null, now), 'none');
  assert.equal(savedProblem({ ...record, lang: 'en' }, now), 'lang');
  assert.equal(savedProblem({ ...record, romSha: 'b' }, now), 'rom');
  assert.equal(savedProblem({ ...record, v: 2 }, now), 'format');
});

await test('sin candados del navegador no se guarda', async () => {
  const lock = createSaveLock(null);
  assert.equal(await lock.claim(), false);
  assert.equal(lock.held, false);
});

const stamps = (entries) => entries.reduce((s, [n, sello, fecha]) => addStamp(s, n, sello, fecha), emptyStamps());
const storage = (data = {}) => ({
  data,
  getItem: (k) => data[k] ?? null,
  setItem: (k, v) => { data[k] = String(v); },
  removeItem: (k) => { delete data[k]; },
});

await test('sellos: el dorado no baja, y lo de una versión más nueva no se pisa', () => {
  const gold = stamps([[0, 'oro', '2026-12-01']]);
  assert.equal(addStamp(gold, 0, 'plata', '2026-12-02').sellos[0].sello, 'oro');
  assert.equal(mergeStamps(stamps([[0, 'plata', '2026-12-01']]), gold).sellos[0].sello, 'oro');
  assert.equal(stampCount(gold), 1);
  const newer = storage({ [STAMPS_KEY]: '{"v":2,"sellos":{}}' });
  assert.equal(saveStamps(gold, newer), false);
  assert.deepEqual(loadStamps(storage({ [STAMPS_KEY]: 'x' })), emptyStamps());
});

await test('copia del progreso: sin sellos el archivo es el de siempre', () => {
  const now = new Date('2026-12-10T10:00:00Z');
  assert.deepEqual(buildProgressFile({ games: [], now, stamps: emptyStamps() }), buildProgressFile({ games: [], now }));
  assert.equal('mundo' in buildProgressFile({ games: [], now }), false);
});

await test('copia del progreso: un archivo sin sellos no borra, y con sellos se suman', () => {
  const mine = stamps([[1, 'oro', '2026-12-01']]);
  const plain = parseProgressFile(buildProgressFile({ games: [] }));
  const none = planImport({ file: plain, local: {}, catalog: [], today: '2026-12-10', localStamps: mine });
  assert.equal(none.mundo, undefined);
  assert.equal(none.hasChanges, false);
  const file = parseProgressFile(JSON.stringify(buildProgressFile({ games: [], stamps: stamps([[1, 'plata', '2026-11-01'], [2, 'plata', '2026-12-03']]) })));
  const plan = planImport({ file, local: {}, catalog: [], today: '2026-12-10', localStamps: mine });
  assert.equal(plan.hasChanges, true);
  assert.equal(plan.mundo.added, 1);
  assert.equal(plan.mundo.after.sellos[1].sello, 'oro');
});

await test('importar y deshacer los sellos; no se deshace si se ha ganado otro después', async () => {
  const store = storage();
  saveStamps(stamps([[1, 'oro', '2026-12-01']]), store);
  const file = parseProgressFile(buildProgressFile({ games: [], stamps: stamps([[2, 'plata', '2026-12-03']]) }));
  const progress = createProgressStore({ storage: store });
  const plan = () => planImport({ file, local: {}, catalog: [], today: '2026-12-10', localStamps: loadStamps(store) });
  await progress.applyImport(plan(), []);
  assert.equal(stampCount(loadStamps(store)), 2);
  assert.equal((await progress.undoImport([])).ok, true);
  assert.equal(stampCount(loadStamps(store)), 1);
  await progress.applyImport(plan(), []);
  saveStamps(addStamp(loadStamps(store), 5, 'oro', '2026-12-10'), store);
  assert.equal((await progress.undoImport([])).ok, false);
  assert.equal(stampCount(loadStamps(store)), 3);
});

await test('sin pack o sin la entrada, nada; ?mundo=1 se recuerda en la pestaña', async () => {
  const answers = (map) => async (url, opts) => {
    const key = Object.keys(map).find((k) => String(url).endsWith(k));
    const ok = key !== undefined && (opts?.method !== 'HEAD' || map[key] !== false);
    return { ok, json: async () => map[key] };
  };
  const entry = JSON.parse(readFileSync(new URL('../catalog/extras.json', import.meta.url), 'utf8')).extras[0];
  assert.equal(entry.enabled, false, 'no se publica encendido sin decidirlo');
  assert.equal((await loadExtra(answers({ 'extras.json': { extras: [entry] } }))).id, entry.id);
  assert.equal(await loadExtra(answers({})), null);
  const manifest = { id: entry.id, rom: { path: 'rom/a.gba.gz' }, locales: { en: { rom: 'rom/b.gba.gz' } } };
  assert.equal(await loadPack(entry, 'es', answers({})), null);
  assert.equal((await loadPack(entry, 'en', answers({ 'game.manifest.json': manifest, 'b.gba.gz': true }))).rom.path, 'rom/b.gba.gz');
  assert.equal(await loadPack(entry, 'es', answers({ 'game.manifest.json': manifest })), null);
  const session = storage();
  assert.equal(previewOn('', session), false);
  assert.equal(previewOn('?mundo=1', session), true);
  assert.equal(previewOn('', session), true);
  assert.equal(previewOn('?mundo=0', session), false);
});

await test('no entra en el catálogo de dailies ni escribe sus claves', () => {
  const root = new URL('../', import.meta.url);
  const catalog = readFileSync(new URL('catalog/catalog.json', root), 'utf8');
  assert.equal(catalog.includes('mundodecampeones'), false);
  const own = ['mundo/app.js', 'mundo/save-store.js', 'mundo/live.js', 'mundo/protocol.js', 'shared/mundo-sellos.js', 'shared/mundo-extra.js', 'shared/mundo-album.js', 'shell/mundo-entry.js'];
  for (const path of own) {
    const text = readFileSync(new URL(path, root), 'utf8');
    assert.doesNotMatch(text, /:stats|:history|hortelano-partida|history-store|ranking-client|attempts\.js|daily\.js|workers\.dev/, path);
  }
  // Los logros, el marcador, el Hall of Fame y la Pokédex no saben que existe.
  for (const dir of ['shell/', 'runner/', 'shared/']) {
    for (const name of readdirSync(new URL(dir, root)).filter((n) => n.endsWith('.js') && !n.startsWith('mundo'))) {
      const text = readFileSync(new URL(dir + name, root), 'utf8');
      assert.doesNotMatch(text, /extras\.json|mundo-extra/, dir + name);
    }
  }
});

if (failed) { console.error(`mundo: ${failed} fallos.`); process.exit(1); }
console.log('mundo: todo bien.');
