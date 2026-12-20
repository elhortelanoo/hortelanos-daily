// scripts/updater-owner.mjs: where the launcher looks for updates and which key it trusts.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLACES, inspect, keyId, problems, setOwner } from './updater-owner.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Public half of a throwaway key made with `tauri signer generate` only for this test.
const OTHER_PUB = 'dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDYyRTQ4QUQ1OTczODczNEIKUldSTGN6aVgxWXJrWWg4SlFHWHVhdWZEUEI2eXk0NjZ4Z1FjU3VMRDVIbkM0UHhNSnFlWTFnSW8K';

let ok = 0;
function test(name, fn) { fn(); ok += 1; console.log(`  ok  ${name}`); }

function copyRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'updater-owner-'));
  for (const file of [...PLACES.map((p) => p.file), 'catalog/catalog.json']) {
    cpSync(join(root, file), join(dir, file), { recursive: true });
  }
  return dir;
}

test('el repo es coherente: un solo repo en todos los sitios y una clave válida', () => {
  const report = inspect(root);
  assert.deepEqual(problems(report), []);
  assert.equal(new Set(report.places.map((p) => p.repo)).size, 1);
  assert.match(report.keyId, /^[0-9A-F]{16}$/);
});

test('keyId lee el id de una clave pública de Tauri y rechaza lo demás', () => {
  assert.equal(keyId(OTHER_PUB), '62E48AD59738734B');
  assert.equal(keyId('hola'), null);
  assert.equal(keyId(''), null);
});

test('set cambia repo y clave en todos los sitios, sin tocar nada más de tauri.conf.json', () => {
  const dir = copyRepo();
  try {
    const before = JSON.parse(readFileSync(join(dir, 'src-tauri/tauri.conf.json'), 'utf8'));
    setOwner(dir, { repo: 'elhortelanoo/hortelanos-daily', pubkey: `${OTHER_PUB}\n` });
    const report = inspect(dir);
    assert.deepEqual(problems(report, 'elhortelanoo/hortelanos-daily'), []);
    assert.equal(report.keyId, '62E48AD59738734B');
    const after = JSON.parse(readFileSync(join(dir, 'src-tauri/tauri.conf.json'), 'utf8'));
    assert.deepEqual(after.plugins.updater.endpoints, ['https://github.com/elhortelanoo/hortelanos-daily/releases/latest/download/latest.json']);
    after.plugins.updater.pubkey = before.plugins.updater.pubkey;
    after.plugins.updater.endpoints = before.plugins.updater.endpoints;
    assert.deepEqual(after, before);
    // Sin --pubkey solo cambia el repo.
    setOwner(dir, { repo: 'otra/cuenta' });
    assert.equal(inspect(dir).keyId, '62E48AD59738734B');
    assert.deepEqual(problems(inspect(dir), 'otra/cuenta'), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('set rechaza un repo o una clave no válidos sin escribir nada', () => {
  const dir = copyRepo();
  try {
    const conf = readFileSync(join(dir, 'src-tauri/tauri.conf.json'), 'utf8');
    assert.throws(() => setOwner(dir, { repo: 'sin-barra' }), /--repo/);
    assert.throws(() => setOwner(dir, { repo: 'a/b', pubkey: 'no-es-clave' }), /--pubkey/);
    assert.equal(readFileSync(join(dir, 'src-tauri/tauri.conf.json'), 'utf8'), conf);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('check avisa si un sitio apunta a otro repo', () => {
  const report = inspect(root);
  report.places[1] = { ...report.places[1], repo: 'otra/cuenta' };
  assert.match(problems(report).join(), /mismo repo/);
  assert.match(problems(inspect(root), 'otra/cuenta').join(), /se esperaba otra\/cuenta/);
});

console.log(`updater-owner: ${ok} ok`);
