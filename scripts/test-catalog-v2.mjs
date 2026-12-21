#!/usr/bin/env node
// Catálogo v2 (bloque 6.3): preparado pero SIN activar. Run: node scripts/test-catalog-v2.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalogText, PREVIEW_PATH, ROOMS_REPO, toCatalogV2 } from './gen-catalog-v2.mjs';
import { pickRelease } from './publish-pack.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const real = JSON.parse(readFileSync(join(ROOT, 'catalog', 'catalog.json'), 'utf8'));
const preview = JSON.parse(readFileSync(PREVIEW_PATH, 'utf8'));
let ok = 0;
const test = (name, fn) => { fn(); ok += 1; console.log(`  ok  ${name}`); };

test('el catalogo real NO esta activado: schemaVersion 1 y los packs vienen de los repos actuales', () => {
  assert.equal(real.schemaVersion, 1);
  const repos = Object.fromEntries(real.games.map((g) => [g.id, g.content.repo]));
  assert.deepEqual(repos, {
    dailygold: 'elhortelanoo/dailygold', dailyred: 'elhortelanoo/dailyred', dailysteven: 'elhortelanoo/dailysteven', dailycintia: 'elhortelanoo/dailycintia-content',
  });
  assert.ok(real.games.every((g) => g.content.tagPrefix === 'content-v'), 'los lanzadores 3.1.x siguen leyendo content-v*');
  assert.ok(!JSON.stringify(real).includes('hortelanos-rooms'));
});
test('la vista previa v2 es la que sale del catalogo real (no se desincroniza)', () => {
  assert.equal(readFileSync(PREVIEW_PATH, 'utf8').replace(/\r\n/g, '\n'), catalogText(toCatalogV2(real)));
});
test('v2: schemaVersion 2, todo en hortelanos-rooms con <id>-v y <id>-content.zip', () => {
  assert.equal(preview.schemaVersion, 2);
  assert.equal(ROOMS_REPO, 'elhortelanoo/hortelanos-rooms');
  for (const g of preview.games) {
    assert.deepEqual(g.content, { repo: ROOMS_REPO, tagPrefix: `${g.id}-v`, asset: `${g.id}-content.zip` }, g.id);
  }
});
test('v2: lo demas del catalogo no cambia (versiones, protocolo, menu, lanzador)', () => {
  const strip = (c) => JSON.stringify({ ...c, schemaVersion: 0, games: c.games.map((g) => ({ ...g, content: null })) });
  assert.equal(strip(preview), strip(real));
});
test('v2: no toca el catalogo original', () => {
  const before = JSON.stringify(real);
  toCatalogV2(real);
  assert.equal(JSON.stringify(real), before);
});
test('v2: con las releases mezcladas de todas las rooms, cada juego elige la suya', () => {
  const rel = preview.games.flatMap((g, i) => [{ tag_name: `${g.id}-v0.${i}.3` }, { tag_name: `${g.id}-v0.${i}.12` }, { tag_name: `${g.id}-v9.0.0`, draft: true }]);
  rel.push({ tag_name: 'content-v5.0.0' }, { tag_name: 'dailyred-v7.0.0-rc1' });
  preview.games.forEach((g, i) => assert.equal(pickRelease(rel, g.content.tagPrefix).release.tag_name, `${g.id}-v0.${i}.12`, g.id));
});
console.log(`\n${ok} pruebas ok`);
