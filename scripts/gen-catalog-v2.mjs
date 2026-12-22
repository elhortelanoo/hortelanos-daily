#!/usr/bin/env node
// Catálogo v2 (schemaVersion 2): el mismo catalog/catalog.json, activable juego a juego. Los juegos
// de V2_GAMES pasan a elhortelanoo/hortelanos-rooms (público), etiqueta `<id>-v<versión>` y asset
// `<id>-content.zip`. El resto (dailyred, dailygold) siguen en sus repos con `content-v`.
//
//   node scripts/gen-catalog-v2.mjs                     escribe catalog/catalog-v2.preview.json
//   node scripts/gen-catalog-v2.mjs --check             falla si la vista previa no es la que sale de catalog.json
//   node scripts/gen-catalog-v2.mjs --stdout            imprime la vista previa
//   node scripts/gen-catalog-v2.mjs --activate <juego>  cambia SOLO ese juego en catalog/catalog.json
//                                                       (varios, separados por comas)
//
// La vista previa NO está activa: ni el lanzador de escritorio ni la web la leen, los dos leen
// catalog/catalog.json (el escritorio, el que lleva empaquetado; ver docs/CONTENT_RELEASES.md).
// Un juego se activa solo cuando hortelanos-rooms tiene una release publicada (ni borrador ni
// pre-release) de ese juego.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOMS_REPO = 'elhortelanoo/hortelanos-rooms';

/** Los únicos juegos que pueden pasar a hortelanos-rooms. */
export const V2_GAMES = ['dailysteven', 'dailycintia'];

/**
 * Catálogo (v1, o v2 con algún juego ya activado) -> catálogo v2 con `games` en rooms. No toca el
 * original ni los juegos que no se piden, así que activar de uno en uno se va sumando.
 */
export function toCatalogV2(catalog, games = V2_GAMES) {
  const out = JSON.parse(JSON.stringify(catalog));
  out.schemaVersion = 2;
  for (const id of games) {
    if (!V2_GAMES.includes(id)) throw new Error(`${id} no se puede activar en el catálogo v2. Solo: ${V2_GAMES.join(', ')}.`);
    const game = out.games.find((g) => g.id === id);
    if (!game?.content) throw new Error(`El catálogo no tiene content para ${id}.`);
    game.content = { ...game.content, repo: ROOMS_REPO, tagPrefix: `${id}-v`, asset: `${id}-content.zip` };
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
  const catalogPath = join(ROOT, 'catalog', 'catalog.json');
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
  const activate = process.argv.indexOf('--activate');
  if (activate >= 0) {
    const games = String(process.argv[activate + 1] ?? '').split(',').filter(Boolean);
    if (!games.length) { console.error(`Uso: --activate <juego>. Juegos: ${V2_GAMES.join(', ')}.`); process.exit(1); }
    const next = toCatalogV2(catalog, games);
    writeFileSync(catalogPath, catalogText(next));
    writeFileSync(PREVIEW_PATH, catalogText(toCatalogV2(next)));
    console.log(`Activado en catalog/catalog.json: ${games.join(', ')}.`);
  } else {
    const text = catalogText(toCatalogV2(catalog));
    if (process.argv.includes('--stdout')) process.stdout.write(text);
    else if (process.argv.includes('--check')) {
      const have = readFileSync(PREVIEW_PATH, 'utf8').replace(/\r\n/g, '\n');
      if (have !== text) { console.error('catalog/catalog-v2.preview.json no es el que sale de catalog.json: node scripts/gen-catalog-v2.mjs'); process.exit(1); }
      console.log('catalog-v2.preview.json al día.');
    } else { writeFileSync(PREVIEW_PATH, text); console.log(`Escrito ${PREVIEW_PATH}`); }
  }
}
