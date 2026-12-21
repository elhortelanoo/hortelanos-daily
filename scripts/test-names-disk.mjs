#!/usr/bin/env node
// Copia en disco (escritorio) de las tablas de nombres: runner/names-cache.js + useNamesDisk.
// Run: node scripts/test-names-disk.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { forgetNames, knownNames, prefetchNames, rememberNames, useNamesDisk } from '../runner/names-cache.js';

let ok = 0;
const test = async (name, fn) => { forgetNames(); await fn(); ok += 1; console.log(`  ok  ${name}`); };
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const bytesOf = (table, bom = false) => new TextEncoder().encode(`${bom ? '\ufeff' : ''}${JSON.stringify(table)}`);
const T1 = { species: { 1: 'Bulbasaur' }, moves: { 1: 'Destructor' }, items: { 1: 'Master Ball' } };
const T2 = { species: { 1: 'Bulbasaur' }, moves: { 1: 'Arañazo' }, items: { 1: 'Master Ball' } };
const tick = () => new Promise((r) => setTimeout(r, 0));

/** Almacén falso con el mismo contrato que los comandos de Rust: sólo guarda lo que da su hash. */
const fakeDisk = () => {
  const files = new Map();
  return {
    files,
    calls: { save: 0, load: 0 },
    async save(hash, text) {
      this.calls.save += 1;
      if (sha(new TextEncoder().encode(text)) !== hash) throw new Error('no da ese hash');
      files.set(hash, text);
      return true;
    },
    async load(hash) { this.calls.load += 1; return files.get(hash) ?? null; },
  };
};
const netFor = (map) => async (url) => {
  const hash = String(url).match(/names\/([a-f0-9]{64})\.json/)?.[1];
  const bytes = map[hash];
  return bytes ? { ok: true, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) } : { ok: false };
};

await test('rememberNames copia al disco los bytes exactos (aunque lleven BOM)', async () => {
  const disk = fakeDisk(); useNamesDisk(disk);
  const plain = bytesOf(T1); const bom = bytesOf(T2, true);
  assert.ok(rememberNames(sha(plain), T1, plain));
  assert.ok(rememberNames(sha(bom), T2, bom));
  await tick();
  assert.equal(disk.files.get(sha(plain)), JSON.stringify(T1));
  assert.equal(disk.files.get(sha(bom)), `\ufeff${JSON.stringify(T2)}`, 'con el BOM: si no, el hash ya no seria el del archivo');
});
await test('sin bytes (la tabla viene del disco) no se vuelve a escribir', async () => {
  const disk = fakeDisk(); useNamesDisk(disk);
  rememberNames(sha(bytesOf(T1)), T1);
  await tick();
  assert.equal(disk.calls.save, 0);
});
await test('prefetchNames mira primero el disco y no toca la red', async () => {
  const disk = fakeDisk(); const b = bytesOf(T1);
  disk.files.set(sha(b), new TextDecoder().decode(b)); useNamesDisk(disk);
  let hits = 0;
  const loaded = await prefetchNames([sha(b)], { baseUrl: 'http://x/pack/', fetchFn: async () => { hits += 1; return { ok: false }; } });
  assert.deepEqual(loaded, [sha(b)]);
  assert.equal(hits, 0);
  assert.deepEqual(knownNames(sha(b)), T1);
});
await test('una copia del disco que no da su hash se ignora y se prueba la red', async () => {
  const disk = fakeDisk(); const b = bytesOf(T1); const hash = sha(b);
  disk.files.set(hash, JSON.stringify(T2)); useNamesDisk(disk);
  const loaded = await prefetchNames([hash], { baseUrl: 'http://x/pack/', fetchFn: netFor({ [hash]: b }) });
  assert.deepEqual(loaded, [hash]);
  assert.deepEqual(knownNames(hash), T1, 'la de la red, no la dañada del disco');
  await tick();
  assert.equal(disk.files.get(hash), JSON.stringify(T1), 'y la copia buena queda en el disco');
});
await test('si falta en el disco y en la red, no se carga y no lanza', async () => {
  useNamesDisk(fakeDisk());
  assert.deepEqual(await prefetchNames([sha(bytesOf(T1))], { baseUrl: 'http://x/pack/', fetchFn: netFor({}) }), []);
});
await test('un disco que falla nunca rompe la cache', async () => {
  useNamesDisk({ save: async () => { throw new Error('disco lleno'); }, load: async () => { throw new Error('sin permiso'); } });
  const b = bytesOf(T1);
  assert.ok(rememberNames(sha(b), T1, b));
  await tick();
  assert.deepEqual(knownNames(sha(b)), T1);
  const other = bytesOf(T2);
  assert.deepEqual(await prefetchNames([sha(other)], { baseUrl: 'http://x/pack/', fetchFn: netFor({ [sha(other)]: other }) }), [sha(other)]);
  useNamesDisk({ save: () => { throw new Error('sincrono'); }, load: () => { throw new Error('sincrono'); } });
  assert.ok(rememberNames(sha(b), T1, b));
});
await test('sin almacen (web) todo sigue como antes', async () => {
  useNamesDisk(null);
  const b = bytesOf(T1);
  assert.ok(rememberNames(sha(b), T1, b));
  assert.deepEqual(knownNames(sha(b)), T1);
  useNamesDisk({ save: 1 }); // contrato incompleto: se ignora
  assert.deepEqual(await prefetchNames([sha(bytesOf(T2))], { baseUrl: 'http://x/', fetchFn: netFor({}) }), []);
});
console.log(`\n${ok} pruebas ok`);
