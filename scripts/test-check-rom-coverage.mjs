#!/usr/bin/env node
// Comprobación de ROM cubierta (scripts/check-rom-coverage.mjs): la parte de decisión, sin red.
import assert from 'node:assert/strict';

const { evaluatePack, describeResult } = await import('./check-rom-coverage.mjs');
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

console.log(`check-rom-coverage: ${passed} ok, ${failed} fallos`);
process.exit(failed ? 1 : 0);
