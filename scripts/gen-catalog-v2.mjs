#!/usr/bin/env node
// Catálogo v2 (schemaVersion 2): el mismo catalog/catalog.json, con los packs en
// elhortelanoo/hortelanos-rooms (público), etiqueta `<id>-v<versión>` y asset `<id>-content.zip`.
//
//   node scripts/gen-catalog-v2.mjs            escribe catalog/catalog-v2.preview.json
//   node scripts/gen-catalog-v2.mjs --check    falla si la vista previa no es la que sale de catalog.json
//   node scripts/gen-catalog-v2.mjs --stdout   lo imprime
//
// ESTA VISTA PREVIA NO ESTÁ ACTIVA. Ni el lanzador de escritorio ni la web la leen: los dos leen
// catalog/catalog.json (el escritorio, el que lleva empaquetado; ver docs/CONTENT_RELEASES.md).
// Se activa copiándola sobre catalog/catalog.json, y solo cuando hortelanos-rooms existe y tiene
// la primera release de cada pack. Hasta entonces los packs siguen viniendo de los repos actuales.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOMS_REPO = 'elhortelanoo/hortelanos-rooms';

/** Catálogo v1 (objeto) -> catálogo v2 (objeto nuevo; no toca el original). */
export function toCatalogV2(catalog) {
  const out = JSON.parse(JSON.stringify(catalog));
  out.schemaVersion = 2;
  for (const game of out.games) {
    if (!game.content) continue;
    game.content = { ...game.content, repo: ROOMS_REPO, tagPrefix: `${game.id}-v`, asset: `${game.id}-content.zip` };
  }
  return out;
}

/** Mismo formato de texto que catalog.json (2 espacios, \n final, escapes \uXXXX para no ASCII). */
export function catalogText(catalog) {
  return `${JSON.stringify(catalog, null, 2).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`;
}

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const PREVIEW_PATH = join(ROOT, 'catalog', 'catalog-v2.preview.json');

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const catalog = JSON.parse(readFileSync(join(ROOT, 'catalog', 'catalog.json'), 'utf8'));
  const text = catalogText(toCatalogV2(catalog));
  if (process.argv.includes('--stdout')) process.stdout.write(text);
  else if (process.argv.includes('--check')) {
    const have = readFileSync(PREVIEW_PATH, 'utf8').replace(/\r\n/g, '\n');
    if (have !== text) { console.error('catalog/catalog-v2.preview.json no es el que sale de catalog.json: node scripts/gen-catalog-v2.mjs'); process.exit(1); }
    console.log('catalog-v2.preview.json al día.');
  } else { writeFileSync(PREVIEW_PATH, text); console.log(`Escrito ${PREVIEW_PATH}`); }
}
