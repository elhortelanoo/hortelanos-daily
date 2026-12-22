#!/usr/bin/env node
// Catálogo v2 (bloque 6.3): activable juego a juego. Vale con ningún juego activado, con uno o con los dos. Run: node scripts/test-catalog-v2.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalogText, PREVIEW_PATH, ROOMS_REPO, toCatalogV2, V2_GAMES } from './gen-catalog-v2.mjs';
import { pickRelease } from './publish-pack.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const real = JSON.parse(readFileSync(join(ROOT, 'catalog', 'catalog.json'), 'utf8'));
const preview = JSON.parse(readFileSync(PREVIEW_PATH, 'utf8'));
let ok = 0;
const test = (name, fn) => { fn(); ok += 1; console.log(`  ok  ${name}`); };

// Dónde está cada pack mientras su juego no se activa.
const ORIGINAL = Object.fromEntries(['dailygold', 'dailyred', 'dailysteven', 'dailycintia'].map((id) => [id, {
  repo: id === 'dailycintia' ? 'elhortelanoo/dailycintia-content' : `elhortelanoo/${id}`, asset: `${id}-content.zip`, tagPrefix: 'content-v',
}]));
const inRooms = (id) => ({ repo: ROOMS_REPO, asset: `${id}-content.zip`, tagPrefix: `${id}-v` });
const activated = (catalog) => catalog.games.filter((g) => g.content.repo === ROOMS_REPO).map((g) => g.id);

/** Un catálogo válido, sea cual sea la combinación de juegos activados. */
function checkCatalog(catalog) {
  const on = activated(catalog);
  assert.equal(catalog.schemaVersion, on.length ? 2 : 1, `schemaVersion con ${on.join(', ') || 'ningún juego activado'}`);
  assert.deepEqual(catalog.games.map((g) => g.id), Object.keys(ORIGINAL));
  for (const id of on) assert.ok(V2_GAMES.includes(id), `${id} no puede estar en rooms`);
  for (const g of catalog.games) assert.deepEqual({ ...g.content }, on.includes(g.id) ? inRooms(g.id) : ORIGINAL[g.id], g.id);
  assert.equal(JSON.stringify(catalog).split(ROOMS_REPO).length - 1, on.length, 'nada más apunta a rooms');
}

// El catálogo real sin ninguna activación, para probar las cuatro combinaciones.
const base = JSON.parse(JSON.stringify(real));
base.schemaVersion = 1;
for (const g of base.games) g.content = { ...ORIGINAL[g.id] };
const COMBOS = [[], ['dailycintia'], ['dailysteven'], ['dailysteven', 'dailycintia']];

test(`el catalogo real es valido (activados: ${activated(real).join(', ') || 'ninguno'})`, () => checkCatalog(real));
test('las cuatro combinaciones de activacion dan un catalogo valido y la misma vista previa', () => {
  for (const ids of COMBOS) {
    const catalog = ids.length ? toCatalogV2(base, ids) : base;
    checkCatalog(catalog);
    assert.deepEqual(activated(catalog), ids);
    assert.equal(catalogText(toCatalogV2(catalog)), catalogText(toCatalogV2(base)), ids.join(',') || 'ninguno');
  }
});
test('la vista previa v2 es la que sale del catalogo real (no se desincroniza)', () => {
  assert.equal(readFileSync(PREVIEW_PATH, 'utf8').replace(/\r\n/g, '\n'), catalogText(toCatalogV2(real)));
});
test('v2: schemaVersion 2; solo dailysteven y dailycintia van a hortelanos-rooms', () => {
  assert.equal(ROOMS_REPO, 'elhortelanoo/hortelanos-rooms');
  assert.deepEqual(V2_GAMES, ['dailysteven', 'dailycintia']);
  checkCatalog(preview);
  assert.deepEqual(activated(preview), V2_GAMES);
});
test('v2: dailyred y dailygold siguen en sus repos con content-v', () => {
  for (const catalog of [real, preview]) {
    for (const id of ['dailyred', 'dailygold']) assert.deepEqual(catalog.games.find((g) => g.id === id).content, ORIGINAL[id], id);
  }
});
test('v2: se activa juego a juego y las activaciones se suman', () => {
  const one = toCatalogV2(base, ['dailycintia']);
  assert.deepEqual(activated(one), ['dailycintia']);
  const both = toCatalogV2(one, ['dailysteven']);
  assert.deepEqual(activated(both), ['dailysteven', 'dailycintia']);
  assert.equal(catalogText(both), catalogText(toCatalogV2(base)));
});
test('v2: dailyred, dailygold o un juego desconocido no se pueden activar', () => {
  for (const id of ['dailyred', 'dailygold', 'dailyx']) assert.throws(() => toCatalogV2(real, [id]), /no se puede activar/, id);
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
test('v2: con las releases mezcladas de todas las rooms, cada juego activado elige la suya', () => {
  const rel = V2_GAMES.flatMap((id, i) => [{ tag_name: `${id}-v0.${i}.3` }, { tag_name: `${id}-v0.${i}.12` }, { tag_name: `${id}-v9.0.0`, draft: true }]);
  rel.push({ tag_name: 'content-v5.0.0' }, { tag_name: 'dailycintia-v7.0.0-rc1' });
  V2_GAMES.forEach((id, i) => assert.equal(pickRelease(rel, preview.games.find((g) => g.id === id).content.tagPrefix).release.tag_name, `${id}-v0.${i}.12`, id));
});
console.log(`\n${ok} pruebas ok`);
