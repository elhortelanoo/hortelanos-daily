#!/usr/bin/env node
// Comprobación de ROM cubierta (scripts/check-rom-coverage.mjs): la parte de decisión, sin red.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { evaluatePack, describeResult, latestRelease } = await import('./check-rom-coverage.mjs');
const { BATTLE_RESULTS_BY_ROM } = await import('../runner/legacy/battle-results.js');
const { RIVAL_VARIANTS_BY_ROM } = await import('../runner/legacy/rival-variants.js');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; } catch (err) { failed += 1; console.error(`  FAIL ${name}`); console.error(err); }
}

const RED = Object.keys(BATTLE_RESULTS_BY_ROM).find((k) => BATTLE_RESULTS_BY_ROM[k] === 0x0300531c);
const CINTIA = Object.keys(RIVAL_VARIANTS_BY_ROM).find((k) => RIVAL_VARIANTS_BY_ROM[k].some((v) => v.id === 'dp'));
const UNKNOWN = 'f'.repeat(64);
const gen3 = { id: 'dailyred', name: 'Daily Red', contentVersion: '9.9.9', protocolId: 'dailyred-conf-v2+status-v1' };
const exp = { id: 'dailycintia', name: 'Daily Cintia', contentVersion: '9.9.9', archive: { format: 'steven-expansion-v1' } };

await test('Red con ROM conocida: OK', () => {
  const r = evaluatePack(gen3, { gPlayerParty: 1, romSha256: RED });
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.missing, []);
  assert.match(describeResult(r), /^OK /);
});

await test('Red con ROM desconocida: faltan turnos, no variante (la familia no la lee)', () => {
  const r = evaluatePack(gen3, { gPlayerParty: 1, romSha256: UNKNOWN });
  assert.equal(r.status, 'falta');
  assert.deepEqual(r.missing, ['turnos']);
  assert.match(describeResult(r), /BATTLE_RESULTS_BY_ROM/);
  assert.match(describeResult(r), /ffffffffffff/);
});

await test('Red con ROM desconocida pero gBattleResults en los símbolos: OK', () => {
  assert.equal(evaluatePack(gen3, { gPlayerParty: 1, romSha256: UNKNOWN, gBattleResults: 0x03000000 }).status, 'ok');
});

await test('Cintia con ROM conocida: OK', () => {
  assert.equal(evaluatePack(exp, { gPlayerParty: 1, romSha256: CINTIA }).status, 'ok');
});

await test('Cintia con turnos pero sin tabla de variantes: falta solo la variante', () => {
  const r = evaluatePack(exp, { gPlayerParty: 1, romSha256: UNKNOWN, gBattleResults: 0x03000000 });
  assert.equal(r.status, 'falta');
  assert.deepEqual(r.missing, ['variante del rival']);
  assert.match(describeResult(r), /RIVAL_VARIANTS_BY_ROM/);
});

await test('Cintia con ROM desconocida y variantes declaradas en el pack: lo que falta son solo los turnos', () => {
  const rivalVariants = [{ id: 'a', species: [1, 2] }, { id: 'b', species: [3, 4] }];
  const r = evaluatePack(exp, { gPlayerParty: 1, romSha256: UNKNOWN, rivalVariants });
  assert.deepEqual(r.missing, ['turnos']);
});

await test('símbolos sin romSha256: no comprobable', () => {
  const r = evaluatePack(gen3, { gPlayerParty: 1 });
  assert.equal(r.status, 'no-comprobable');
  assert.match(describeResult(r), /NO SE PUDO COMPROBAR/);
});

await test('sin símbolos o manifest irreconocible: no comprobable', () => {
  assert.equal(evaluatePack(gen3, null).status, 'no-comprobable');
  assert.equal(evaluatePack({ id: 'x' }, { romSha256: RED }).status, 'no-comprobable');
});

const fixture = (file) => JSON.parse(readFileSync(new URL(`../tests/fixtures/${file}`, import.meta.url), 'utf8'));
// ROM que no está en ninguna tabla legada: solo vale lo que declare el propio pack.
const unknownRom = (dir) => ({ ...fixture(`${dir}/archive/symbols.json`), romSha256: UNKNOWN });

await test('pack v1 conocido (manifest sin manifestVersion, ROM en las tablas): OK', () => {
  const manifest = fixture('pack-v1/dailycintia/game.manifest.json');
  const r = evaluatePack(manifest, { ...fixture('pack-v1/dailycintia/archive/symbols.json'), romSha256: CINTIA });
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.missing, []);
});

await test('pack v2 con variantes en el manifiesto y ROM fuera de las tablas: OK', () => {
  const manifest = fixture('pack-v2/dailycintia/game.manifest.json');
  assert.ok(manifest.rival.variants.length > 0);
  const r = evaluatePack(manifest, unknownRom('pack-v2/dailycintia'));
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.missing, []);
});

await test('pack v2 sin variantes y ROM fuera de las tablas: OK, no hay variante que echar en falta', () => {
  const { rival, ...manifest } = fixture('pack-v2/dailycintia/game.manifest.json');
  const r = evaluatePack(manifest, unknownRom('pack-v2/dailycintia'));
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.missing, []);
});

// latestRelease con la API de GitHub simulada.
const GAME = { repo: 'o/r', asset: 'pack.zip', tagPrefix: 'dailycintia-v' };
const release = (version, extra = {}) => ({
  tag_name: `dailycintia-v${version}`, draft: false, prerelease: false,
  assets: [{ name: 'pack.zip', url: `https://api.test/${version}` }], ...extra,
});
async function latestOf(releases) {
  const real = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url) => { urls.push(String(url)); return { ok: true, status: 200, json: async () => releases }; };
  try { return { picked: await latestRelease(GAME), urls }; } finally { globalThis.fetch = real; }
}

await test('última release: una pre-release o un borrador más altos se ignoran', async () => {
  const { picked } = await latestOf([release('0.3.0', { draft: true }), release('0.2.0', { prerelease: true }), release('0.1.7')]);
  assert.deepEqual(picked, { tag: 'dailycintia-v0.1.7', url: 'https://api.test/0.1.7' });
});

await test('última release: con versiones desordenadas gana la más alta, y se piden 100 por página', async () => {
  const { picked, urls } = await latestOf([release('0.1.9'), release('0.1.10'), release('0.1.2'), release('9.0.0', { tag_name: 'dailysteven-v9.0.0' })]);
  assert.equal(picked.tag, 'dailycintia-v0.1.10');
  assert.match(urls[0], /\/repos\/o\/r\/releases\?per_page=100$/);
});

await test('última release: si solo hay borradores y pre-releases, falla', async () => {
  await assert.rejects(latestOf([release('0.1.7', { draft: true }), release('0.1.8', { prerelease: true })]), /no hay ninguna release publicada/);
});

console.log(`check-rom-coverage: ${passed} ok, ${failed} fallos`);
process.exit(failed ? 1 : 0);
