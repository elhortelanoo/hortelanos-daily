#!/usr/bin/env node
// Las tablas legadas por SHA (runner/legacy/) están CONGELADAS.
//
// Un pack v2 trae todo lo suyo en su manifiesto (docs/PACK-V2.md), así que ninguna ROM, juego,
// sala ni imagen nuevos se añade a estas tablas. Las filas que hay se quedan: los packs v1 y los
// días ya guardados de los historiales las necesitan.
//
// Este test fija el contenido de cada exportación con un hash (de su JSON canónico, así que no
// depende de espacios ni de saltos de línea) y falla si:
//   - cambia, se añade o se quita una fila de una tabla;
//   - aparece un archivo o una exportación nueva en runner/legacy/;
//   - aparece un SHA-256 de ROM escrito a mano en cualquier otro archivo de runner/.
//
// Si de verdad hay que tocar una tabla (un error en una fila ya publicada), se hace en una PR
// aparte, a propósito, y se regeneran los hashes con
//   node scripts/test-legacy-frozen.mjs --print
// pegando la salida en PINNED.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

const legacyDir = new URL('../runner/legacy/', import.meta.url);
const runnerDir = new URL('../runner/', import.meta.url);

const PINNED = {
  'battle-results.js': {
    BATTLE_RESULTS_BY_ROM: '3d3f7af1191db137e5fe9be5136fd3e4980440961b1ce12d63b5280618b9c670',
    TURN_OFFSET_BY_READER: 'f3162e32742867739eb43029f08982b3f397cdc05396bc4e0de1d4f73d621109',
  },
  'games.js': {
    LEGACY_EXPANSION_GAMES: '39888998767064b2225ba734f80a6bfb3abc12fd4eebc71c9fbe0905d6780ef0',
    MIN_TEAM_BASE_STAT_TOTAL: 'baad8a4e059d372b82a9c1acc654d76775951d5c79ead245f1900f8b976e0321',
    ROOM_BY_GAME: 'ccaa4e37f28483eb66169dd5b0f1fabc01a5ddb615e946a776c96e9f160a9b83',
    STAMP_PICS: '215b109c9adec0f6266b37821eac3d6251cf3c728a06d108a6f8539d2b968b8b',
    TRAINER_PICS: '3184c51ae96b4731110122b6926f5ab0b2e30e2a0072fc2ba684df75eb88e00d',
  },
  'names-es-data.js': {
    EXPANSION_NAMES_ES: 'ae9a6548455a69e2cd26a01b8e7c80b686c4ac185909718e23ccedaab4bb1b69',
    GEN3_NAMES_ES: 'c5113a24cd0626d9a5053988fb0d4d679f81069d707a6f6263949bbf58f02d4f',
  },
  'names-same-text.js': {
    SAME_TEXT_AS: '9fca2008d292a58821efebb9ac41f39309a9dfaa0f559ee5495a121bdea45418',
  },
  'rival-variants.js': {
    OPPONENT_PARTIES_BY_READER: 'cf91e1079e76029c2dc94aa7ed42600f9771fed943c63d9df64a132cdcdfe6c1',
    RIVAL_VARIANTS_BY_ROM: 'e19ac1a1a5d260e298e8a63aec4866de14c0d73fba37f6b5d4ee57692853add9',
  },
  'sprite-roms.js': {
    SPRITE_SET_BY_READER: '2982b3caa2fa5cecb883b2199189caeb720270abc3ab33b482cfde4c2a63cde1',
    STEVEN_SPRITE_ROM_SHA256: '165c57cd16c1ea9e8e51a9b124dd1ec378c0dcdfeab1b5edf937c9dd733e0eb7',
  },
};

// JSON canónico: claves ordenadas, conjuntos como listas ordenadas.
const canon = (v) => {
  if (v instanceof Set) return { __set: [...v].sort() };
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]));
  assert.notEqual(typeof v, 'function', 'una tabla legada no puede exportar funciones');
  return v;
};
const hash = (v) => createHash('sha256').update(JSON.stringify(canon(v))).digest('hex');

const files = readdirSync(legacyDir).filter((f) => f.endsWith('.js')).sort();
const actual = {};
for (const file of files) {
  const mod = await import(new URL(file, legacyDir).href);
  actual[file] = Object.fromEntries(Object.keys(mod).sort().map((name) => [name, hash(mod[name])]));
}

if (process.argv.includes('--print')) {
  console.log(JSON.stringify(actual, null, 2));
  process.exit(0);
}

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed += 1; console.log(`ok - ${name}`); } catch (err) {
    failed += 1;
    console.error(`FAIL - ${name}`);
    console.error(err);
  }
}

test('runner/legacy/ tiene los mismos archivos y exportaciones que cuando se congeló', () => {
  assert.deepEqual(files, Object.keys(PINNED).sort(), 'archivos de runner/legacy/ (no se añaden: un pack v2 trae lo suyo)');
  for (const file of files) {
    assert.deepEqual(Object.keys(actual[file]), Object.keys(PINNED[file]).sort(), `exportaciones de ${file}`);
  }
});

for (const file of Object.keys(PINNED)) {
  for (const name of Object.keys(PINNED[file])) {
    test(`${file}: ${name} no ha cambiado`, () => {
      assert.equal(
        actual[file]?.[name],
        PINNED[file][name],
        `${name} está congelada (docs/PACK-V2.md, «Tablas legadas»): un pack v2 no se añade aquí, trae sus datos en el manifiesto`,
      );
    });
  }
}

test('ningún SHA-256 de ROM escrito a mano fuera de runner/legacy/', () => {
  const offenders = readdirSync(runnerDir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.js'))
    .filter((e) => /[a-f0-9]{64}/.test(readFileSync(new URL(e.name, runnerDir), 'utf8')))
    .map((e) => e.name);
  assert.deepEqual(offenders, [], 'las tablas por SHA viven en runner/legacy/, congeladas');
});

console.log(`\n${passed} pruebas bien${failed ? `, ${failed} fallan` : ''}.`);
process.exit(failed ? 1 : 0);
