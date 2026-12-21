#!/usr/bin/env node
// ROM instalada que el launcher no conoce (runner/rom-coverage.js): aviso en consola al cargar los
// símbolos y aviso visible en la pantalla del Hall of Fame, desde el historial.
import assert from 'node:assert/strict';

const { romCoverage, warnRomCoverage, coverageWarnings } = await import('../runner/rom-coverage.js');
const { readWarnings } = await import('../runner/hall-of-fame.js');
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
const UNKNOWN2 = 'e'.repeat(64);
const hp = [{ hp: 10, max: 20 }];
const won = (rom, final, extra = {}) => ({ result: 'won', end: 'battle', at: 1, content: null, rom, team: null, teamSource: null, ...(final ? { final } : {}), ...extra });
const game = (name, days) => ({ name, history: { v: 2, days, pending: null } });

await test('romCoverage: Red 0.2.2 conocido, sin variantes por familia', () => {
  const c = romCoverage('gen3-party', { gPlayerParty: 0x02024284, romSha256: RED });
  assert.deepEqual(c, { rom: RED, turns: true, rivalSupported: false, rival: false });
});

await test('romCoverage: ROM desconocida sin turnos; con gBattleResults en los símbolos sí', () => {
  assert.equal(romCoverage('gen3-party', { gPlayerParty: 1, romSha256: UNKNOWN }).turns, false);
  assert.equal(romCoverage('gen3-party', { gPlayerParty: 1, romSha256: UNKNOWN, gBattleResults: 0x03000000 }).turns, true);
});

await test('romCoverage: Cintia conocida tiene variantes; desconocida no', () => {
  assert.equal(romCoverage('steven-archive', { gPlayerParty: 1, romSha256: CINTIA }).rival, true);
  const c = romCoverage('steven-archive', { gPlayerParty: 1, romSha256: UNKNOWN });
  assert.equal(c.rivalSupported, true);
  assert.equal(c.rival, false);
});

await test('warnRomCoverage: avisa de lo que falta, calla con lo conocido y nunca lanza', () => {
  const logs = [];
  const log = (m) => logs.push(m);
  warnRomCoverage('gen3-party', { gPlayerParty: 1, romSha256: RED }, 'Daily Red', log);
  assert.equal(logs.length, 0);
  warnRomCoverage('steven-archive', { gPlayerParty: 1, romSha256: UNKNOWN }, 'Daily X', log);
  assert.equal(logs.length, 2);
  assert.match(logs[0], /Daily X.*sin turnos/);
  assert.match(logs[1], /variantes del rival/);
  warnRomCoverage('gen3-party', null, '', log);
  warnRomCoverage(null, { romSha256: 5 }, '', () => { throw new Error('x'); });
  assert.equal(logs.length, 2);
});

await test('coverageWarnings: victoria con ROM desconocida sin turnos → aviso con el nombre', () => {
  const w = coverageWarnings([game('Daily Red', { '2026-12-14': won(UNKNOWN, { turns: null, hp }) })]);
  assert.equal(w.length, 1);
  assert.match(w[0], /^Daily Red: /);
  assert.match(w[0], /sin el número de turnos/);
});

await test('coverageWarnings: sin avisos con ROM conocida, sin victorias con final o con turnos de los símbolos', () => {
  assert.deepEqual(coverageWarnings([game('A', { '2026-12-14': won(RED, { turns: 5, hp }) })]), []);
  assert.deepEqual(coverageWarnings([game('A', { '2026-12-14': won(UNKNOWN, null) })]), []);
  assert.deepEqual(coverageWarnings([game('A', { '2026-12-14': won(UNKNOWN, { turns: 7, hp }) })]), []);
  assert.deepEqual(coverageWarnings([game('A', { '2026-12-14': { result: 'lost', end: 'battle', rom: UNKNOWN } })]), []);
  assert.deepEqual(coverageWarnings([game('A', {})]), []);
});

await test('coverageWarnings: mira la ROM del día más reciente (una actualización conocida quita el aviso)', () => {
  const days = {
    '2026-12-13': won(UNKNOWN, { turns: null, hp }),
    '2026-12-14': won(RED, { turns: 9, hp }),
  };
  assert.deepEqual(coverageWarnings([game('A', days)]), []);
  const back = { ...days, '2026-12-15': { result: 'lost', end: 'battle', rom: UNKNOWN } };
  assert.equal(coverageWarnings([game('A', back)]).length, 1);
});

await test('coverageWarnings: rival solo en dailies que ya tuvieron variantes', () => {
  const steven = {
    '2026-12-12': won(CINTIA, null, { rival: { v: 'dp' } }),
    '2026-12-14': won(UNKNOWN2, null),
  };
  const w = coverageWarnings([game('Daily Cintia', steven)]);
  assert.equal(w.length, 1);
  assert.match(w[0], /^Daily Cintia: .*sello del rival/);
  // Un daily sin variantes (Red) con ROM desconocida no avisa del rival.
  assert.deepEqual(coverageWarnings([game('Daily Red', { '2026-12-14': won(UNKNOWN, null) })]), []);
  // Si la ROM nueva ya trae variantes (símbolos del pack), no avisa.
  const ok = { ...steven, '2026-12-14': won(UNKNOWN2, null, { rival: { v: 'pt' } }) };
  assert.deepEqual(coverageWarnings([game('Daily Cintia', ok)]), []);
});

await test('coverageWarnings: el aviso no nombra variantes ni cuenta cuántas hay', () => {
  const days = { '2026-12-12': won(CINTIA, null, { rival: { v: 'dp' } }), '2026-12-14': won(UNKNOWN2, null) };
  const [w] = coverageWarnings([game('Daily Cintia', days)]);
  for (const v of RIVAL_VARIANTS_BY_ROM[CINTIA]) assert.ok(!w.toLowerCase().includes(` ${v.id} `));
  assert.doesNotMatch(w, /\d+\s*\/\s*\d+/);
});

await test('readWarnings: incluye los de cobertura y salta los historiales bloqueados', () => {
  const bad = { name: 'Daily Red', history: { v: 2, days: { '2026-12-14': won(UNKNOWN, { turns: null, hp }) } } };
  assert.equal(readWarnings([bad]).length, 1);
  assert.equal(readWarnings([{ ...bad, blocked: true }]).length, 1); // solo el de versión más nueva
  assert.match(readWarnings([{ ...bad, blocked: true }])[0], /versión más nueva/);
});

await test('aviso de ROM desconocida: escritorio igual que siempre; web dice que se recargue la página', () => {
  const noTurns = game('Daily Red', { '2026-12-14': won(UNKNOWN, { turns: null, hp }) });
  const noRival = game('Daily Cintia', { '2026-12-12': won(CINTIA, null, { rival: { v: 'dp' } }), '2026-12-14': won(UNKNOWN2, null) });
  for (const g of [noTurns, noRival]) {
    const [desktop] = coverageWarnings([g]);
    const [desktop2] = coverageWarnings([g], { web: false });
    const [web] = coverageWarnings([g], { web: true });
    assert.match(desktop, /Actualiza el launcher cuando puedas\.$/);
    assert.equal(desktop2, desktop, 'sin opciones = escritorio');
    assert.match(web, /Recarga la página para actualizar\.$/);
    assert.doesNotMatch(web, /Actualiza el launcher/);
    assert.equal(web.replace(/Recarga la página para actualizar\.$/, ''), desktop.replace(/Actualiza el launcher cuando puedas\.$/, ''), 'solo cambia el final');
  }
});

await test('readWarnings pasa web a los avisos de cobertura y no toca el de versión más nueva', () => {
  const bad = { name: 'Daily Red', history: { v: 2, days: { '2026-12-14': won(UNKNOWN, { turns: null, hp }) } } };
  assert.match(readWarnings([bad])[0], /Actualiza el launcher cuando puedas\./);
  assert.match(readWarnings([bad], { web: true })[0], /Recarga la página para actualizar\./);
  assert.match(readWarnings([{ ...bad, blocked: true }], { web: true })[0], /versión más nueva/);
});

await test('historial de una versión más nueva: escritorio «Actualiza el launcher para verlo», web «Recarga la página para verlo»', () => {
  const newer = { name: 'Daily Red', blocked: true, history: null };
  const [desktop] = readWarnings([newer]);
  const [desktop2] = readWarnings([newer], { web: false });
  const [web] = readWarnings([newer], { web: true });
  assert.match(desktop, /es de una versión más nueva del launcher: no se muestra ni se ha cambiado nada\. Actualiza el launcher para verlo\.$/);
  assert.equal(desktop2, desktop, 'sin opciones = escritorio');
  assert.match(web, /Recarga la página para verlo\.$/);
  assert.doesNotMatch(web, /Actualiza el launcher/);
  assert.equal(web.replace(/Recarga la página para verlo\.$/, ''), desktop.replace(/Actualiza el launcher para verlo\.$/, ''), 'solo cambia el final');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
