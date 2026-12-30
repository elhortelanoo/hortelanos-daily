#!/usr/bin/env node
// El gancho de la victoria simulada (?simulate=1) solo existe en desarrollo: su módulo vive en dev/,
// que no se empaqueta. Se comprueba sobre el paquete construido (desktop-www, lo que copia
// prepare-desktop-www) y sobre bundle.resources de Tauri, y que la marca de simulación se quita.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; } catch (err) { failed += 1; console.error(`  FAIL ${name}`); console.error(err); }
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

await test('el paquete construido no lleva dev/ ni el gancho simulateDailyWin', () => {
  execFileSync(process.execPath, [join(root, 'scripts/prepare-desktop-www.mjs')], { stdio: 'ignore' });
  const out = join(root, 'desktop-www');
  assert.ok(existsSync(join(out, 'runner/app.js')), 'se construyó desktop-www');
  assert.ok(!existsSync(join(out, 'dev')), 'desktop-www/dev no existe');
  const hits = [];
  for (const f of walk(out)) {
    if (!/\.(m?js|html)$/.test(f)) continue;
    const text = readFileSync(f, 'utf8');
    if (text.includes('simulateDailyWin') || text.includes('probar-atajo')) hits.push(f);
  }
  assert.deepEqual(hits, [], 'ningún archivo empaquetado define el gancho');
});

await test('bundle.resources de Tauri (normal y de depuración) no incluye dev/', () => {
  for (const conf of ['src-tauri/tauri.conf.json', 'src-tauri/tauri.debug.conf.json']) {
    const json = JSON.parse(readFileSync(join(root, conf), 'utf8'));
    const res = json.bundle?.resources;
    if (!res) continue;
    const paths = Array.isArray(res) ? res : [...Object.keys(res), ...Object.values(res)];
    for (const p of paths) assert.ok(!/(^|[\\/])dev([\\/]|$)/.test(p), `${conf}: ${p}`);
  }
  const prep = readFileSync(join(root, 'scripts/prepare-desktop-www.mjs'), 'utf8');
  assert.ok(!/['"]dev['"]/.test(prep.match(/const entries = \[[^\]]*\]/)[0]), 'prepare-desktop-www no copia dev/');
});

await test('la marca de simulación se activa al empezar y se quita siempre al acabar', async () => {
  const { install } = await import('../dev/simulate.js');
  const log = [];
  let simulating = false;
  let read = null;
  const target = install({
    setSimulating: (v) => { simulating = v; log.push(`sim:${v}`); },
    states: () => [{ phase: 'battle' }, { phase: 'finished', result: 'won' }],
    startRun: (fn) => { read = fn; },
    attachTeam: () => log.push('team'),
  }, {});
  target.simulateDailyWin({ team: [1] });
  assert.equal(simulating, true);
  read();
  read(); // la victoria: aquí watchGame decide si publica, con la marca puesta
  assert.equal(simulating, true, 'sigue puesta mientras se registra la victoria');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(simulating, false, 'quitada justo después');
  assert.deepEqual(log, ['sim:true', 'team', 'sim:false']);
});

await test('aunque el bucle se pare antes de tiempo, la marca acaba quitándose', async () => {
  const { install } = await import('../dev/simulate.js');
  let simulating = false;
  const target = install({ setSimulating: (v) => { simulating = v; }, states: () => [{}, {}], startRun: () => {}, attachTeam: () => {} }, {});
  const finish = target.simulateDailyWin();
  assert.equal(simulating, true);
  finish(); // lo mismo que hace el temporizador de seguridad
  assert.equal(simulating, false);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
