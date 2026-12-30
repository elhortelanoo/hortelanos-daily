#!/usr/bin/env node
/**
 * Valida los 4 casos de prueba de tests/fixtures/pack-v2/ contra docs/pack-v2.schema.json y los
 * cruza con las tablas por SHA del lanzador, que así quedan cubiertas.
 * Run: node scripts/test-pack-v2-schema.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate } from './json-schema-lite.mjs';
import { battleEndLayout } from '../runner/battle-end.js';
import { BATTLE_RESULTS_BY_ROM } from '../runner/legacy/battle-results.js';
import { FRONT_SPRITE_SETS } from '../runner/front-sprites.js';
import { teamReaderFor } from '../runner/history-team.js';
import { getProtocolAdapter, listProtocolIds } from '../runner/protocols/index.js';
import { rivalLayout } from '../runner/rival-variant.js';
import { RIVAL_VARIANTS_BY_ROM } from '../runner/legacy/rival-variants.js';
import { SPECIES_MAX } from '../services/ranking-api/src/seed.js';

// SIN_CASOS_V2=1: la suite sin los casos de prueba v2 (ver test-pack-v2-reader.mjs).
if (process.env.SIN_CASOS_V2) {
  console.log('Sin casos de prueba v2 (SIN_CASOS_V2=1): no se validan los manifiestos de tests/fixtures/pack-v2/.');
  process.exit(0);
}

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const readJson = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const clone = (v) => JSON.parse(JSON.stringify(v));
const schema = readJson('docs/pack-v2.schema.json');
const IDS = ['dailygold', 'dailyred', 'dailysteven', 'dailycintia'];

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}
const errorsOf = (manifest) => validate(schema, manifest);

const fixtures = Object.fromEntries(IDS.map((id) => [id, {
  manifest: readJson(`tests/fixtures/pack-v2/${id}/game.manifest.json`),
  symbols: readJson(`tests/fixtures/pack-v2/${id}/archive/symbols.json`),
}]));

test('los 4 casos de prueba cumplen el esquema', () => {
  for (const id of IDS) assert.deepEqual(errorsOf(fixtures[id].manifest), [], id);
});

test('el esquema rechaza lo que debe rechazar', () => {
  const base = fixtures.dailycintia.manifest;
  const bad = (name, mutate) => {
    const m = clone(base);
    mutate(m);
    assert.notDeepEqual(errorsOf(m), [], name);
  };
  bad('sin manifestVersion', (m) => { delete m.manifestVersion; });
  bad('manifestVersion 1', (m) => { m.manifestVersion = 1; });
  bad('campo desconocido', (m) => { m.extra = true; });
  bad('protocolId desconocido', (m) => { m.protocolId = 'otro-v1'; });
  bad('magic de otro protocolo', (m) => { m.rom.configMagic = 'DAILYRED-CONF-V2'; });
  bad('versión sin semver', (m) => { m.contentVersion = '0.1'; });
  bad('sin symbols', (m) => { delete m.archive.symbols; });
  bad('ruta absoluta', (m) => { m.archive.names = '/archive/names-es.json'; });
  bad('ruta con ..', (m) => { m.ui.bossImage = '../boss.png'; });
  bad('sin spriteSet', (m) => { delete m.archive.spriteSet; });
  bad('hol-expansion sin formato', (m) => { delete m.archive.format; });
  bad('hol-expansion sin opponentParties', (m) => { delete m.battle.opponentParties; });
  bad('pokefirered con formato de expansión', (m) => { m.engine.family = 'pokefirered'; });
  bad('modo desconocido', (m) => { m.modes = ['daily', 'otro']; });
  bad('variante con una sola especie', (m) => { m.rival.variants[0].species = [1]; });
  bad('sello con dos formas a la vez', (m) => { m.rival.variants[0].stamp = { species: 1, image: 'assets/s.png' }; });
  bad('color de acento sin #', (m) => { m.ui.accent = '8fb8d8'; });
  bad('adapter desconocido en compat', (m) => { m.compat.runnerAdapters = ['otro-v1']; });
  const red = clone(fixtures.dailyred.manifest);
  red.archive.format = 'steven-expansion-v1';
  assert.notDeepEqual(errorsOf(red), [], 'pokefirered con archive.format');
});

test('el esquema admite variantes ocultas y sellos con imagen del pack', () => {
  const m = clone(fixtures.dailycintia.manifest);
  m.rival.variants.push({
    id: 'oculta',
    label: 'Variante de prueba',
    species: [1, 2, 3, 4, 5, 6],
    stamp: { image: 'assets/stamp-oculta.png' },
    hideOnCard: true,
    achievement: { id: 'oculta', title: 'TÍTULO DE PRUEBA', desc: 'Descripción de prueba.' },
  });
  assert.deepEqual(errorsOf(m), []);
  m.rival.variants[0].stamp = { trainers: ['steven', 'aura'] };
  assert.deepEqual(errorsOf(m), []);
});

test('el validador no se calla ante una palabra clave que no conoce', () => {
  assert.throws(() => validate({ type: 'object', patternProperties: {} }, {}), /no soportada/);
});

test('un pack v2 sigue siendo válido como v1: no quita ningún campo', () => {
  for (const id of IDS) {
    const real = readJson(`games/${id}/game.manifest.json`);
    const v2 = fixtures[id].manifest;
    if (real.contentVersion !== v2.contentVersion) {
      console.log(`  (omitido ${id}: el pack real va por ${real.contentVersion} y el caso de prueba por ${v2.contentVersion}; regenera con node scripts/gen-pack-v2-fixtures.mjs)`);
      continue;
    }
    for (const key of ['id', 'name', 'contentVersion', 'modes', 'protocolId', 'rom', 'client']) {
      assert.deepEqual(v2[key], real[key], `${id}.${key}`);
    }
    assert.equal(v2.archive.format, real.archive?.format, `${id}.archive.format`);
    assert.equal(v2.archive.symbols, real.archive.symbols, `${id}.archive.symbols`);
    assert.deepEqual(v2.compat.runnerAdapters, real.compat.runnerAdapters, `${id}.compat.runnerAdapters`);
    const sym = readJson(`games/${id}/archive/symbols.json`);
    for (const key of ['romSha256', 'gPlayerParty', 'gPlayerPartyCount', 'gDailyMaxArchive']) {
      assert.equal(fixtures[id].symbols[key], sym[key], `${id}.symbols.${key}`);
    }
  }
});

test('cada caso de prueba cubre su fila de las tablas por SHA', () => {
  for (const id of IDS) {
    const { manifest, symbols } = fixtures[id];
    const reader = teamReaderFor(manifest);
    assert.ok(reader, `${id}: lector de equipo`);
    // BATTLE_RESULTS_BY_ROM y el desplazamiento de turnos.
    assert.equal(symbols.gBattleResults, BATTLE_RESULTS_BY_ROM[symbols.romSha256], `${id}: gBattleResults`);
    const layout = battleEndLayout(reader, symbols);
    assert.equal(manifest.battle.turnCountOffset, layout.turnOffset, `${id}: turnCountOffset`);
    assert.equal(layout.battleResults, symbols.gBattleResults, `${id}: battleEndLayout`);
    // Conjunto de sprites y número máximo de especie.
    assert.equal(manifest.archive.spriteSet, FRONT_SPRITE_SETS[reader].dir, `${id}: spriteSet`);
    // Los casos de Gold y Red son de sus ROM antiguas (411 especies): el tope del servidor los cubre,
    // y tiene que ser justo el del pack publicado.
    assert.ok(manifest.archive.speciesMax <= SPECIES_MAX[id], `${id}: speciesMax`);
    assert.equal(readJson(`games/${id}/game.manifest.json`).archive.speciesMax ?? SPECIES_MAX[id], SPECIES_MAX[id], `${id}: speciesMax publicado`);
    // Protocolo: el adaptador existe y las firmas son las suyas.
    assert.ok(listProtocolIds().includes(manifest.protocolId), `${id}: adaptador`);
    const adapter = getProtocolAdapter(manifest.protocolId);
    assert.equal(manifest.rom.configMagic, adapter.CONFIG_MAGIC, `${id}: configMagic`);
    assert.equal(manifest.rom.statusMagic, adapter.STATUS_MAGIC, `${id}: statusMagic`);
    // Variantes del rival y huecos de gParties (RIVAL_VARIANTS_BY_ROM y OPPONENT_PARTIES).
    const legacy = rivalLayout(reader, symbols);
    if (reader === 'steven-archive') {
      assert.deepEqual(manifest.battle.opponentParties.map((i) => symbols.gPlayerParty + i * 600), legacy.parties, `${id}: opponentParties`);
      const publicVariants = RIVAL_VARIANTS_BY_ROM[symbols.romSha256].filter((v) => !v.hideOnCard);
      assert.ok(publicVariants.length > 0, `${id}: variantes públicas`);
      assert.deepEqual(manifest.rival.variants, publicVariants, `${id}: rival.variants`);
      assert.ok(legacy.variants.length >= publicVariants.length, `${id}: variantes de la tabla`);
    } else {
      assert.equal(legacy, null, `${id}: Red y Gold no tienen variantes`);
      assert.equal(manifest.rival, undefined, `${id}: sin rival.variants`);
      assert.equal(manifest.battle.opponentParties, undefined, `${id}: sin opponentParties`);
    }
    // engine.family sustituye a EXPANSION_GAMES.
    assert.equal(manifest.engine.family === 'hol-expansion', reader === 'steven-archive', `${id}: engine.family`);
  }
});

test('locales es opcional; si está, lleva la ROM y los símbolos ingleses y nada más', () => {
  const { manifest } = fixtures.dailysteven;
  const en = { rom: 'rom/x-en.gba.gz', symbols: 'archive/symbols-en.json' };
  assert.deepEqual(validate(schema, { ...manifest, locales: { en } }), []);
  for (const locales of [{}, { en: { rom: en.rom } }, { en: { ...en, names: 'archive/names.json' } }, { en: { ...en, rom: '../x.gz' } }, { fr: en }, { en, fr: en }]) {
    assert.notDeepEqual(validate(schema, { ...manifest, locales }), [], JSON.stringify(locales));
  }
});

test('symbols.json de v2 lleva siempre gBattleResults, gPlayerParty y gPlayerPartyCount', () => {
  for (const id of IDS) {
    const { manifest, symbols } = fixtures[id];
    assert.match(symbols.romSha256, /^[0-9a-f]{64}$/, id);
    for (const key of ['gBattleResults', 'gPlayerParty', 'gPlayerPartyCount']) {
      assert.ok(Number.isInteger(symbols[key]) && symbols[key] > 0, `${id}: ${key}`);
    }
    if (manifest.archive.format === 'steven-expansion-v1') {
      assert.ok(Number.isInteger(symbols.gDailyMaxArchive), `${id}: gDailyMaxArchive`);
    }
  }
});

console.log(`\n${passed} pruebas bien.`);
