// Pruebas de scripts/publish-pack.mjs (comprobaciones puras, sin red).
import assert from 'node:assert/strict';
import { namesTableFor } from '../runner/names-es.js';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  applyPack, bumpCatalogText, checkPack, collectOldNames, compareVersions, FIRST_V2_LAUNCHER, hashFromSums, loadPack, loadV2Context,
  namesHashOf, parseVersion, pickRelease, sha256, unpackZip, writeCatalogVersion,
} from './publish-pack.mjs';
import { catalogText, toCatalogV2 } from './gen-catalog-v2.mjs';
import { LIMITS, crc32, makeZip, readZip, unzipTo } from './zip-lite.mjs';

let ok = 0;
const test = (name, fn) => { fn(); ok += 1; console.log(`  ok  ${name}`); };

const SHA = 'a'.repeat(64);
const OLD = 'b'.repeat(64);
const catalogGame = { id: 'dailysteven', contentVersion: '0.1.11', protocolId: 'dailymax-conf-v1+status-v1' };
const launcher = { version: '3.0.1', minProtocolAdapters: ['dailymax-conf-v1+status-v1', 'dailyred-conf-v2+status-v1'] };
const manifest = (over = {}) => ({ id: 'dailysteven', contentVersion: '0.1.12', protocolId: 'dailymax-conf-v1+status-v1', compat: { minLauncherVersion: '2.2.2', runnerAdapters: ['dailymax-conf-v1+status-v1'] }, ...over });
const tables = (extra = {}) => ({ battle: { [SHA]: 1 }, rival: { [SHA]: [] }, names: [{ romSha256: SHA }], ...extra });
const run = (over = {}) => checkPack({ catalogGame, launcher, currentVersion: '0.1.11', tagVersion: '0.1.12', manifest: manifest(), symbols: { romSha256: SHA }, romSha: SHA, tables: tables(), ...over });
const has = (r, re) => r.errors.some((e) => re.test(e));

test('versiones', () => {
  assert.deepEqual(parseVersion('0.1.12'), [0, 1, 12]);
  assert.equal(parseVersion('0.1'), null);
  assert.ok(compareVersions('0.1.12', '0.1.11') > 0);
  assert.ok(compareVersions('0.1.9', '0.1.10') < 0, 'numerica, no de texto');
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
});
test('un pack correcto pasa sin errores', () => assert.deepEqual(run().errors, []));
test('contentVersion que no sube se rechaza (igual y menor)', () => {
  assert.ok(has(run({ manifest: manifest({ contentVersion: '0.1.11' }), tagVersion: '0.1.11' }), /no sube/));
  assert.ok(has(run({ manifest: manifest({ contentVersion: '0.1.10' }), tagVersion: '0.1.10' }), /no sube/));
});
test('contentVersion distinta de la etiqueta se rechaza', () => assert.ok(has(run({ tagVersion: '0.1.13' }), /no coincide con la etiqueta/)));
test('pack que exige un lanzador mas nuevo que la web se rechaza', () => {
  const r = run({ manifest: manifest({ compat: { minLauncherVersion: '3.1.0', runnerAdapters: [] } }) });
  assert.ok(has(r, /exige el lanzador 3\.1\.0 y la web es la 3\.0\.1/));
  assert.deepEqual(run({ manifest: manifest({ compat: { minLauncherVersion: '3.0.1', runnerAdapters: [] } }) }).errors, []);
});
test('protocolo o adapter que la web no tiene se rechaza', () => {
  assert.ok(has(run({ manifest: manifest({ protocolId: 'otro-v9' }) }), /protocolId/));
  assert.ok(has(run({ manifest: manifest({ compat: { minLauncherVersion: '2.2.2', runnerAdapters: ['nuevo-v2'] } }) }), /adapter "nuevo-v2"/));
});
test('la ROM tiene que estar en las tres tablas y lo dice', () => {
  const r = run({ tables: { battle: {}, rival: {}, names: [] } });
  assert.ok(has(r, /BATTLE_RESULTS_BY_ROM/) && has(r, /RIVAL_VARIANTS_BY_ROM/) && has(r, /names-es-data/));
  assert.equal(r.errors.length, 3);
});
test('el pack puede traer gBattleResults y rivalVariants en sus simbolos', () => {
  const r = run({ symbols: { romSha256: SHA, gBattleResults: 0x03005500, rivalVariants: [] }, tables: { battle: {}, rival: {}, names: [{ romSha256: SHA }] } });
  assert.deepEqual(r.errors, []);
});
test('el SHA declarado tiene que ser el de la ROM', () => {
  assert.ok(has(run({ symbols: { romSha256: OLD } }), /no es el de la ROM/));
  assert.ok(has(run({ romSha: null }), /No se pudo leer la ROM/));
});
test('familia pokefirered: solo se exige BATTLE_RESULTS_BY_ROM', () => {
  const g = { id: 'dailyred', contentVersion: '0.2.1', protocolId: 'dailyred-conf-v2+status-v1' };
  const m = manifest({ id: 'dailyred', contentVersion: '0.2.3', protocolId: g.protocolId, compat: { minLauncherVersion: '0.1.0', runnerAdapters: [g.protocolId] } });
  const base = { catalogGame: g, launcher, currentVersion: '0.2.1', tagVersion: '0.2.3', manifest: m, symbols: { romSha256: SHA }, romSha: SHA };
  assert.deepEqual(checkPack({ ...base, tables: { battle: { [SHA]: 1 }, rival: {}, names: [] } }).errors, []);
  const r = checkPack({ ...base, tables: { battle: {}, rival: {}, names: [] } });
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /BATTLE_RESULTS_BY_ROM/);
});
test('SHA256SUMS: formatos con espacios, asterisco y ruta', () => {
  const t = `${'c'.repeat(64)}  otro.zip\n${'D'.repeat(64)} *dailysteven-content.zip\n`;
  assert.equal(hashFromSums(t, 'dailysteven-content.zip'), 'd'.repeat(64));
  assert.equal(hashFromSums(`${'e'.repeat(64)}  dist/content/x.zip`, 'x.zip'), 'e'.repeat(64));
  assert.equal(hashFromSums(t, 'no-esta.zip'), null);
});
test('release: ignora borradores y etiquetas ajenas, elige la version mas alta', () => {
  const rel = [
    { tag_name: 'content-v0.1.10', draft: true }, { tag_name: 'content-v0.1.12', draft: false },
    { tag_name: 'content-v0.1.9', draft: false }, { tag_name: 'launcher-v9.0.0', draft: false }, { tag_name: 'content-vX', draft: false },
  ];
  assert.equal(pickRelease(rel, 'content-v').version, '0.1.12');
  assert.equal(pickRelease([{ tag_name: 'content-v1.0.0', draft: true }], 'content-v'), null);
});
test('release: una pre-release con version mas alta se ignora', () => {
  const rel = [{ tag_name: 'content-v0.1.12' }, { tag_name: 'content-v0.2.0', prerelease: true }];
  assert.equal(pickRelease(rel, 'content-v').version, '0.1.12');
  assert.equal(pickRelease([rel[1]], 'content-v'), null);
});
test('catalogo: solo cambia la version del juego pedido y deja el resto igual', () => {
  const text = '{\n "games": [\n  {\n   "id": "dailygold",\n   "contentVersion": "0.1.17",\n   "blurb": "a\\u00f1o"\n  },\n  {\n   "id": "dailyred",\n   "contentVersion": "0.2.1"\n  }\n ]\n}\n';
  const out = bumpCatalogText(text, 'dailyred', '0.2.3');
  assert.equal(out, text.replace('"0.2.1"', '"0.2.3"'));
  assert.ok(out.includes('"0.1.17"') && out.includes('a\\u00f1o'));
  assert.throws(() => bumpCatalogText(text, 'noexiste', '1.0.0'));
});
test('nombres: vale un alias SAME_TEXT_AS (hasNames), igual que el lanzador', () => {
  const hasNames = (romSha256) => Boolean(namesTableFor({ reader: 'steven-archive', romSha256 }));
  // Steven 0.1.12 y Cintia 0.1.4: sin tabla propia, pero con el texto de la version anterior.
  for (const rom of ['d408efbfa90fd68a34fdfec50340f053c80b4b6b028e59baecb3e7149b6dfde8', '27cc28a775eefd7ead2a8d6b0611f461051aeb00edb4df9d40536e16b4ba78c3']) {
    assert.ok(hasNames(rom), rom);
    const r = run({ romSha: rom, symbols: { romSha256: rom }, tables: { battle: { [rom]: 1 }, rival: { [rom]: [] }, names: [], hasNames } });
    assert.ok(!has(r, /tabla de nombres/), 'no debe pedir tabla de nombres');
  }
  assert.ok(!hasNames('0'.repeat(64)));
  const r = run({ tables: { battle: { [SHA]: 1 }, rival: { [SHA]: [] }, names: [], hasNames } });
  assert.ok(has(r, /tabla de nombres/), 'una ROM desconocida sigue pidiendo la tabla');
});

// ---------- pack v2: zip de prueba ----------
// Un pack inventado (id dailynuevo, ROM de mentira) empaquetado en un zip de verdad, descomprimido con
// zip-lite y comprobado con checkPack. No usa tests/fixtures/pack-v2/ (la suite tambien corre sin ellos).
const work = mkdtempSync(join(tmpdir(), 'test-publish-pack-'));
process.on('exit', () => rmSync(work, { recursive: true, force: true }));
let dirN = 0;
const freshDir = () => join(work, `d${dirN++}`);

const ROM = Buffer.from('rom de prueba para dailynuevo');
const ROM_SHA = sha256(ROM);
const tableOf = (name) => JSON.stringify({ species: { 1: name }, moves: { 1: 'Destructor' }, items: { 1: 'Master Ball' } });
const NAMES = tableOf('Bulbasaur');
const V2_MIN = '3.2.0';
const v2Game = { id: 'dailynuevo', contentVersion: '0.1.0', protocolId: 'dailymax-conf-v1+status-v1' };
const v2Launcher = { version: '3.2.0', minProtocolAdapters: ['dailymax-conf-v1+status-v1'] };
const v2Manifest = (over = {}) => ({
  manifestVersion: 2, id: 'dailynuevo', name: 'Daily Nuevo', contentVersion: '0.2.0', modes: ['daily'],
  protocolId: 'dailymax-conf-v1+status-v1',
  rom: { path: 'rom/nuevo.gba.gz', configMagic: 'DAILYMAX-CONF-V1', statusMagic: 'DAILYMAX-STATUS1', configLayout: 'seed_u32,wins_u16,battles_u16,daily_u8', statusLayout: 'magic16,seed_u32,phase_u8,result_u8' },
  client: { statsKey: 'hortelano:dailynuevo:stats', seedPrefix: 'dailynuevo:', bossLabel: 'NUEVO', titleAsset: 'assets/title.png', mutedKey: 'hortelano:dailynuevo:muted' },
  archive: { format: 'steven-expansion-v1', symbols: 'archive/symbols.json', names: 'archive/names-es.json', spriteSet: 'expansion-8fb02c6', speciesMax: 1572 },
  engine: { family: 'hol-expansion', gen: 3, base: '8fb02c6f' },
  battle: { turnCountOffset: 21, opponentParties: [1, 3] },
  rival: { variants: [{ id: 'uno', label: 'Equipo uno', stamp: { species: 227 }, species: [227, 346] }] },
  ui: { bossImage: 'assets/boss.png', hofRoom: 'assets/hof.png', accent: '#8fb8d8' },
  compat: { minLauncherVersion: V2_MIN, runnerAdapters: ['dailymax-conf-v1+status-v1'] },
  ...over,
});
const v2Symbols = (over = {}) => ({ format: 'steven-expansion-v1', romSha256: ROM_SHA, gPlayerParty: 1, gPlayerPartyCount: 2, gBattleResults: 3, gDailyMaxArchive: 4, ...over });
/** Entradas de un zip v2 correcto; `edit` las cambia. */
const v2Entries = ({ manifest = v2Manifest(), symbols = v2Symbols(), names = NAMES, drop = [], extra = [] } = {}) => [
  { name: 'game.manifest.json', data: JSON.stringify(manifest) },
  { name: 'rom/nuevo.gba.gz', data: gzipSync(ROM), method: 0 },
  { name: 'archive/symbols.json', data: JSON.stringify(symbols) },
  { name: 'archive/names-es.json', data: names },
  { name: 'assets/boss.png', data: 'png' }, { name: 'assets/hof.png', data: 'png' },
].filter((e) => !drop.includes(e.name)).concat(extra);
const unpack = (entries) => unpackZip(makeZip(entries), freshDir());
const checkV2 = async (entries, over = {}) => {
  const pack = loadPack(unpack(entries));
  const v2 = await loadV2Context(pack);
  // Tablas vacias a proposito: un pack v2 no las necesita.
  return checkPack({ catalogGame: v2Game, launcher: v2Launcher, currentVersion: '0.1.0', tagVersion: '0.2.0', manifest: pack.manifest, symbols: pack.symbols, romSha: pack.romSha, tables: { battle: {}, rival: {}, names: [] }, v2, ...over });
};
const atest = async (name, fn) => { await fn(); ok += 1; console.log(`  ok  ${name}`); };

await atest('v2: un zip correcto pasa sin errores y sin tocar las tablas por SHA', async () => {
  const r = await checkV2(v2Entries());
  assert.deepEqual(r.errors, []);
  assert.ok(r.notes.some((n) => /Pack v2/.test(n)));
  assert.equal(sha256(ROM), loadPack(unpack(v2Entries())).romSha, 'la ROM se calcula del .gz descomprimido');
});
await atest('v2: lo que falta en el zip o no coincide se rechaza, con su motivo', async () => {
  const bad = async (name, entries, re, over) => {
    const r = await checkV2(entries, over);
    assert.ok(r.errors.some((e) => re.test(e)), `${name}: ${JSON.stringify(r.errors)}`);
  };
  await bad('sin names-es.json', v2Entries({ drop: ['archive/names-es.json'] }), /archive\.names apunta a archive\/names-es\.json, que no esta en el zip/);
  await bad('names que no es una tabla', v2Entries({ names: '{"species":[]}' }), /no es una tabla de nombres/);
  await bad('sin imagen del jefe', v2Entries({ drop: ['assets/boss.png'] }), /ui\.bossImage apunta a assets\/boss\.png/);
  await bad('sin sala', v2Entries({ drop: ['assets/hof.png'] }), /ui\.hofRoom apunta a assets\/hof\.png/);
  await bad('ROM distinta de la declarada', v2Entries({ symbols: v2Symbols({ romSha256: 'f'.repeat(64) }) }), /romSha256 de archive\/symbols\.json/);
  await bad('falta gBattleResults', v2Entries({ symbols: v2Symbols({ gBattleResults: undefined }) }), /no declara gBattleResults/);
  await bad('falta gDailyMaxArchive en la expansion', v2Entries({ symbols: v2Symbols({ gDailyMaxArchive: undefined }) }), /no declara gDailyMaxArchive/);
  await bad('conjunto de sprites que el lanzador no conoce', v2Entries({ manifest: v2Manifest({ archive: { ...v2Manifest().archive, spriteSet: 'otro-1234567' } }) }), /spriteSet "otro-1234567" no lo conoce el lanzador/);
  await bad('lector v2 anterior al primero', v2Entries({ manifest: v2Manifest({ compat: { minLauncherVersion: '3.1.3', runnerAdapters: ['dailymax-conf-v1+status-v1'] } }) }), new RegExp(`como minimo el lanzador ${FIRST_V2_LAUNCHER.replaceAll('.', '\\.')}`));
  await bad('exige un lanzador mas nuevo que la web', v2Entries({ manifest: v2Manifest({ compat: { minLauncherVersion: '3.9.0', runnerAdapters: ['dailymax-conf-v1+status-v1'] } }) }), /exige el lanzador 3\.9\.0 y la web es la 3\.2\.0/);
  await bad('campo que el esquema no conoce', v2Entries({ manifest: v2Manifest({ extra: true }) }), /no cumple docs\/pack-v2\.schema\.json/);
  await bad('ruta que sale del pack', v2Entries({ manifest: v2Manifest({ ui: { bossImage: '../fuera.png' } }) }), /ui\.bossImage: ruta no valida/);
  await bad('especie de una variante fuera de speciesMax', v2Entries({ manifest: v2Manifest({ rival: { variants: [{ id: 'uno', label: 'Uno', stamp: { species: 227 }, species: [227, 2000] }] } }) }), /especie 2000, fuera de archive\.speciesMax \(1572\)/);
  await bad('protocolo distinto del catalogo', v2Entries(), /protocolId/, { catalogGame: { ...v2Game, protocolId: 'dailyred-conf-v2+status-v1' } });
  await bad('version que no sube', v2Entries(), /no sube/, { currentVersion: '0.2.0' });
  await bad('sin datos v2', v2Entries(), /Faltan los datos de comprobacion de un pack v2/, { v2: null });
});
await atest('v2: ROM inglesa (locales.en): las dos rutas, su SHA, sus simbolos y su firma', async () => {
  const romEn = Buffer.from('rom inglesa de prueba DAILYMAX-CONF-V1');
  const manifest = v2Manifest({ locales: { en: { rom: 'rom/nuevo-en.gba.gz', symbols: 'archive/symbols-en.json' } } });
  const symbolsEn = (over = {}) => v2Symbols({ romSha256: sha256(romEn), ...over });
  const check = ({ rom = romEn, symbols = symbolsEn(), only = null } = {}) => checkV2(v2Entries({ manifest, extra: [
    { name: 'rom/nuevo-en.gba.gz', data: gzipSync(rom), method: 0 }, { name: 'archive/symbols-en.json', data: JSON.stringify(symbols) },
  ].filter((e) => !only || e.name === only) }));
  assert.deepEqual((await check()).errors, []);
  const bad = async (opts, re) => { const r = await check(opts); assert.ok(r.errors.some((e) => re.test(e)), JSON.stringify(r.errors)); };
  await bad({ only: 'archive/symbols-en.json' }, /locales\.en\.rom apunta a rom\/nuevo-en\.gba\.gz, que no esta en el zip/);
  await bad({ only: 'rom/nuevo-en.gba.gz' }, /locales\.en\.symbols apunta a archive\/symbols-en\.json, que no esta en el zip/);
  await bad({ symbols: v2Symbols() }, /locales\.en: romSha256/);
  for (const key of ['gBattleResults', 'gPlayerParty', 'gPlayerPartyCount', 'gDailyMaxArchive']) await bad({ symbols: symbolsEn({ [key]: undefined }) }, new RegExp(`locales\\.en: .* no declara ${key}`));
  const unsigned = Buffer.from('rom sin firma');
  await bad({ rom: unsigned, symbols: symbolsEn({ romSha256: sha256(unsigned) }) }, /locales\.en: la ROM no lleva la firma DAILYMAX-CONF-V1/);
});
await atest('v2: un v1 sigue necesitando sus tablas y no se le piden las de v2', async () => {
  const m = { ...v2Manifest(), manifestVersion: undefined };
  delete m.manifestVersion;
  const r = checkPack({ catalogGame: v2Game, launcher: v2Launcher, currentVersion: '0.1.0', tagVersion: '0.2.0', manifest: m, symbols: v2Symbols(), romSha: ROM_SHA, tables: { battle: {}, rival: {}, names: [] }, v2: null });
  assert.ok(r.errors.some((e) => /RIVAL_VARIANTS_BY_ROM/.test(e)), 'un v1 de la expansion sigue pidiendo la tabla de variantes');
  assert.ok(!r.errors.some((e) => /pack-v2\.schema/.test(e)));
});

// ---------- zip-lite ----------
test('zip: stored y deflate se leen igual, con su CRC', () => {
  const zip = makeZip([{ name: 'a/b.txt', data: 'hola', method: 0 }, { name: 'c.txt', data: 'adios'.repeat(100), method: 8 }, { name: 'd/', data: '' }]);
  const es = readZip(zip);
  assert.deepEqual(es.map((e) => e.name), ['a/b.txt', 'c.txt', 'd']);
  assert.equal(es[0].read().toString(), 'hola');
  assert.equal(es[1].read().toString(), 'adios'.repeat(100));
  assert.ok(es[2].isDir);
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926, 'CRC-32 de referencia');
});
test('zip: rutas que salen de la carpeta, enlaces, repetidas y dañadas se rechazan', () => {
  const rejects = (entries, re) => assert.throws(() => unzipTo(makeZip(entries), freshDir()), re);
  rejects([{ name: '../fuera.txt', data: 'x' }], /sale de la carpeta/);
  rejects([{ name: 'a/../../fuera.txt', data: 'x' }], /sale de la carpeta/);
  rejects([{ name: '/abs.txt', data: 'x' }], /absoluta/);
  rejects([{ name: 'C:/x.txt', data: 'x' }], /absoluta/);
  rejects([{ name: 'a\\b.txt', data: 'x' }], /no valida/);
  rejects([{ name: 'enlace', data: 'a/b', symlink: true }], /enlaces simbolicos \(enlace\)/);
  rejects([{ name: 'a.txt', data: 'x' }, { name: 'a.txt', data: 'y' }], /repite la entrada a\.txt/);
  assert.throws(() => readZip(Buffer.from('esto no es un zip')), /No es un zip valido/);
  const zip = makeZip([{ name: 'a.txt', data: 'contenido', method: 0 }]);
  const tampered = Buffer.from(zip);
  tampered[30 + 'a.txt'.length] ^= 0xff; // un byte del contenido
  assert.throws(() => readZip(tampered)[0].read(), /CRC incorrecto/);
  assert.throws(() => readZip(makeZip([{ name: 'a.txt', data: 'x'.repeat(100) }]), { ...LIMITS, maxBytes: 10 }), /pasa de 10 bytes/);
  const out = freshDir();
  assert.deepEqual(unzipTo(makeZip([{ name: 'ok/a.txt', data: 'bien' }]), out), ['ok/a.txt']);
  assert.equal(readFileSync(join(out, 'ok', 'a.txt'), 'utf8'), 'bien');
  assert.ok(!existsSync(join(out, '..', 'fuera.txt')));
});

// ---------- seis rooms en un mismo repo ----------
test('release: seis prefijos <id>-v conviven en un repo sin confundirse', () => {
  const rooms = ['dailyred', 'dailygold', 'dailysteven', 'dailycintia', 'dailyroom5', 'dailyroom6'];
  const rel = [];
  rooms.forEach((room, i) => {
    rel.push({ tag_name: `${room}-v0.${i}.2` }, { tag_name: `${room}-v0.${i}.10` }, { tag_name: `${room}-v9.9.9`, draft: true });
  });
  rel.push({ tag_name: 'dailyred-v0.99.0-rc1' }, { tag_name: 'dailyred-v2' }, { tag_name: 'dailyredx-v8.8.8' }, { tag_name: 'content-v7.7.7' });
  rooms.forEach((room, i) => assert.equal(pickRelease(rel, `${room}-v`).release.tag_name, `${room}-v0.${i}.10`, room));
  assert.equal(pickRelease(rel, 'otra-v'), null);
});

// ---------- tablas de nombres de versiones anteriores ----------
const writePack = (dir, { manifest, names, extra = {} }) => {
  mkdirSync(join(dir, 'archive'), { recursive: true });
  writeFileSync(join(dir, 'game.manifest.json'), JSON.stringify(manifest));
  if (names !== undefined) writeFileSync(join(dir, 'archive', 'names-es.json'), names);
  for (const [rel, data] of Object.entries(extra)) { mkdirSync(join(dir, rel, '..'), { recursive: true }); writeFileSync(join(dir, rel), data); }
};
const namesIn = (dir) => (existsSync(join(dir, 'names')) ? readdirSync(join(dir, 'names')).sort() : []);
const A = tableOf('Bulbasaur'); const B = tableOf('Ivysaur'); const C = tableOf('Venusaur'); const D = tableOf('Charmander');
const hashOf = (t) => sha256(Buffer.from(t));

test('nombres: al sustituir el pack se conservan las tablas de las versiones anteriores', () => {
  const dest = freshDir(); const fresh = freshDir();
  writePack(dest, { manifest: v2Manifest({ contentVersion: '0.1.9' }), names: A, extra: { 'viejo.txt': 'sobra', [`names/${hashOf(B)}.json`]: B, [`names/${'0'.repeat(64)}.json`]: C, 'names/notas.json': '{}' } });
  writePack(fresh, { manifest: v2Manifest(), names: D, extra: { 'nuevo.txt': 'hay' } });
  assert.equal(namesHashOf(fresh), hashOf(D));
  const { keptNames } = applyPack({ dest, fetchedDir: fresh });
  assert.deepEqual(keptNames, [hashOf(A), hashOf(B)].sort());
  assert.deepEqual(namesIn(dest), [`${hashOf(A)}.json`, `${hashOf(B)}.json`].sort(), 'la tabla vieja y la que ya estaba; ni la de nombre falso, ni notas.json');
  assert.equal(readFileSync(join(dest, 'names', `${hashOf(A)}.json`), 'utf8'), A, 'byte a byte, para que su hash siga valiendo');
  assert.equal(readFileSync(join(dest, 'archive', 'names-es.json'), 'utf8'), D);
  assert.ok(!existsSync(join(dest, 'viejo.txt')) && existsSync(join(dest, 'nuevo.txt')), 'el resto del pack se sustituye entero');
});
test('nombres: la misma tabla no se duplica y un pack v1 no deja carpeta names/', () => {
  const dest = freshDir(); const same = freshDir();
  writePack(dest, { manifest: v2Manifest({ contentVersion: '0.1.9' }), names: A });
  writePack(same, { manifest: v2Manifest(), names: A });
  assert.deepEqual(applyPack({ dest, fetchedDir: same }).keptNames, []);
  assert.deepEqual(namesIn(dest), []);

  const v1Old = freshDir(); const v2New = freshDir();
  writePack(v1Old, { manifest: { id: 'dailynuevo', contentVersion: '0.1.0' } });
  writePack(v2New, { manifest: v2Manifest(), names: D });
  assert.deepEqual(applyPack({ dest: v1Old, fetchedDir: v2New }).keptNames, [], 'de v1 a v2 no hay nombres anteriores');

  const v2Old = freshDir(); const v1New = freshDir();
  writePack(v2Old, { manifest: v2Manifest({ contentVersion: '0.1.9' }), names: A });
  writePack(v1New, { manifest: { id: 'dailynuevo', contentVersion: '0.3.0' } });
  assert.deepEqual(applyPack({ dest: v2Old, fetchedDir: v1New }).keptNames, []);
  assert.deepEqual(namesIn(v2Old), []);
  assert.equal(collectOldNames(freshDir()).size, 0, 'sin pack publicado no hay nada que conservar');
});
test('nombres: tres versiones seguidas las conservan todas', () => {
  const dest = freshDir();
  writePack(dest, { manifest: v2Manifest({ contentVersion: '0.1.0' }), names: A });
  for (const t of [B, C, D]) {
    const next = freshDir();
    writePack(next, { manifest: v2Manifest(), names: t });
    applyPack({ dest, fetchedDir: next });
  }
  assert.deepEqual(namesIn(dest), [A, B, C].map((t) => `${hashOf(t)}.json`).sort());
  assert.equal(namesHashOf(dest), hashOf(D));
});

test('catalogo: al subir un pack se regenera tambien la vista previa v2', () => {
  const real = JSON.parse(readFileSync(new URL('../catalog/catalog.json', import.meta.url), 'utf8'));
  for (const before of [real, toCatalogV2(real, ['dailycintia'])]) {
    const root = freshDir();
    mkdirSync(join(root, 'catalog'), { recursive: true });
    writeFileSync(join(root, 'catalog', 'catalog.json'), catalogText(before));
    writeFileSync(join(root, 'catalog', 'catalog-v2.preview.json'), catalogText(toCatalogV2(before)));
    writeCatalogVersion({ root, gameId: 'dailycintia', version: '9.9.9' });
    const after = readFileSync(join(root, 'catalog', 'catalog.json'), 'utf8');
    const preview = readFileSync(join(root, 'catalog', 'catalog-v2.preview.json'), 'utf8');
    for (const text of [after, preview]) assert.equal(JSON.parse(text).games.find((g) => g.id === 'dailycintia').contentVersion, '9.9.9');
    assert.equal(preview, catalogText(toCatalogV2(JSON.parse(after))), 'la que pide gen-catalog-v2 --check');
  }
});

console.log(`\n${ok} pruebas ok`);
