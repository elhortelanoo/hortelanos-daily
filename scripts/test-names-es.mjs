#!/usr/bin/env node
/**
 * Tests de runner/names-es.js y runner/names-es-data.js: nombres en español de España
 * calculados desde los ids guardados, en los cuatro dailies.
 * La comparación con el texto real de cada ROM está en scripts/verify-names-es.py
 * (necesita las ROM; no va en npm test). Ver docs/names-es.md.
 * Run: node scripts/test-names-es.mjs
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { MIXED_GAMES, oldPack } from './lib-mixed-roms.mjs';

const { namesTableFor, speciesNameEs, moveNameEs, itemNameEs, monNamesEs } = await import('../runner/names-es.js');
const { GEN3_NAMES_ES, EXPANSION_NAMES_ES } = await import('../runner/legacy/names-es-data.js');
const { teamReaderFor } = await import('../runner/history-team.js');
const { SPECIES_NAMES, MOVE_NAMES } = await import('../runner/archive-data.js');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL ${name}`);
    console.error(err);
  }
}

const gamesDir = new URL('../games/', import.meta.url);
const repoManifests = Object.fromEntries(readdirSync(gamesDir, { withFileTypes: true }).filter((d) => d.name !== 'mundodecampeones')
  .filter((d) => d.isDirectory())
  .map((d) => [d.name, JSON.parse(readFileSync(new URL(`${d.name}/game.manifest.json`, gamesDir), 'utf8'))]));
// Red y Gold, con su pack v1: aquí se prueba la tabla legada de Rojo Fuego (la de los packs v2 se prueba en
// test-pack-v2-reader.mjs, y las dos juntas en test-mixed-history.mjs).
const manifests = { ...repoManifests, ...Object.fromEntries(MIXED_GAMES.map((id) => [id, oldPack(id).manifest])) };
// Packs publicados de Steven y Cintia (los del repo están en «awaiting-content-pack»).
const PUBLISHED = {
  dailysteven: { content: '0.1.11', romSha256: 'e17e37919fbd9b613b49e024ab4cac2aa62ac44ab2b6ca8bf3473c447d939ab5' },
  dailycintia: { content: '0.1.3', romSha256: '131961127d0a9963d831b9dd1fd6eb26056fecd7365548d2d8798d1a9799b929' },
};
const withPack = (m) => ({ ...m, contentVersion: PUBLISHED[m.id].content, archive: { format: 'steven-expansion-v1', symbols: 'archive/symbols.json' } });
const ctxFor = (manifest) => ({ reader: teamReaderFor(manifest), game: manifest.id, content: manifest.contentVersion });

const ALL = Object.keys(manifests).sort();
const tableOf = (game) => namesTableFor(ctxFor(PUBLISHED[game] ? withPack(manifests[game]) : manifests[game]));

await test('games/* contiene los cuatro dailies', () => {
  assert.deepEqual(ALL, ['dailycintia', 'dailygold', 'dailyred', 'dailysteven']);
});

// --- Selección de tabla

for (const game of ALL) {
  await test(`[${game}] hay tabla de nombres para su pack publicado`, () => {
    const table = tableOf(game);
    assert.ok(table, 'sin tabla');
    for (const kind of ['species', 'moves', 'items']) assert.ok(Object.keys(table[kind]).length > 100, kind);
  });
}

await test('Red y Gold comparten la tabla de Rojo Fuego (mismos ids); Steven y Cintia, cada uno la de su ROM', () => {
  assert.equal(tableOf('dailyred'), GEN3_NAMES_ES);
  assert.equal(tableOf('dailygold'), GEN3_NAMES_ES);
  assert.equal(tableOf('dailysteven').romSha256, PUBLISHED.dailysteven.romSha256);
  assert.equal(tableOf('dailycintia').romSha256, PUBLISHED.dailycintia.romSha256);
  assert.equal(namesTableFor({ reader: 'steven-archive', romSha256: PUBLISHED.dailycintia.romSha256 }).game, 'dailycintia');
});

await test('sin tabla para esa ROM o lector desconocido → null (se usará el nombre guardado)', () => {
  assert.equal(namesTableFor({ reader: 'steven-archive', game: 'dailycintia', content: '9.9.9' }), null);
  assert.equal(namesTableFor({ reader: 'steven-archive', romSha256: 'f'.repeat(64) }), null);
  assert.equal(namesTableFor({ reader: 'steven-archive' }), null);
  assert.equal(namesTableFor({ reader: 'otro' }), null);
  assert.equal(namesTableFor(), null);
  // Un manifest de Steven sin pack (sin `archive`): sin lector, sin tabla. El repo de esta rama ya trae el pack.
  const { archive, ...sinPack } = manifests.dailysteven;
  assert.equal(namesTableFor(ctxFor(sinPack)), null);
});

await test('un daily nuevo de Rojo Fuego entra sin código', () => {
  const nuevo = { id: 'dailynuevo', protocolId: 'dailyred-conf-v2+status-v1', contentVersion: '0.0.1' };
  assert.equal(namesTableFor(ctxFor(nuevo)), GEN3_NAMES_ES);
});

// --- Contenido de las tablas

await test('todas las tablas: texto de juego en mayúsculas, sin huecos ni marcadores', () => {
  for (const table of [GEN3_NAMES_ES, ...EXPANSION_NAMES_ES]) {
    for (const kind of ['species', 'moves', 'items']) {
      for (const [id, name] of Object.entries(table[kind])) {
        assert.ok(Number(id) > 0, `${kind} ${id}`);
        assert.equal(typeof name, 'string');
        assert.ok(name.trim() === name && name, `${kind} ${id} «${name}»`);
        assert.ok(!/[a-z{}]/.test(name.replace(/é/g, '')), `${kind} ${id} «${name}» no es texto del juego en español`);
        assert.ok(!/^[?()\-$]+$/.test(name), `${kind} ${id} «${name}» es un marcador`);
      }
    }
  }
});

await test('Red y Gold: todas las especies jugables y todos los movimientos de Rojo Fuego tienen nombre', () => {
  for (let id = 1; id < SPECIES_NAMES.length; id++) {
    const hole = id >= 252 && id <= 276; // huecos de Rojo Fuego (OLD_UNOWN)
    assert.equal(Boolean(speciesNameEs(GEN3_NAMES_ES, id)), !hole, `especie ${id}`);
  }
  for (let id = 1; id < MOVE_NAMES.length; id++) assert.ok(moveNameEs(GEN3_NAMES_ES, id), `movimiento ${id}`);
});

await test('Red y Gold: lo que muestran las ROM en partidas reales (12/12/2026)', () => {
  // Fichas de Daily Red 0.2.2 y pantalla de combate de Daily Steven.
  assert.equal(itemNameEs(GEN3_NAMES_ES, 187), 'ROCA DEL REY');
  assert.equal(itemNameEs(GEN3_NAMES_ES, 179), 'POLVO BRILLO');
  assert.equal(itemNameEs(GEN3_NAMES_ES, 219), 'CAMP. CONCHA');
  assert.equal(itemNameEs(GEN3_NAMES_ES, 199), 'REV.METÁLICO');
  assert.equal(itemNameEs(GEN3_NAMES_ES, 200), 'RESTOS');
  assert.equal(speciesNameEs(GEN3_NAMES_ES, 376), 'ABSOL'); // id interno de Rojo Fuego
  assert.deepEqual([263, 16, 119, 18].map((id) => moveNameEs(GEN3_NAMES_ES, id)), ['IMAGEN', 'TORNADO', 'MOV. ESPEJO', 'REMOLINO']);
});

await test('Red y Gold: no queda ningún movimiento ni objeto con el nombre inglés salvo los oficiales iguales', () => {
  const english = (c) => c.replace(/_/g, ' ');
  const sameMoves = Object.entries(GEN3_NAMES_ES.moves).filter(([id, n]) => n === english(MOVE_NAMES[id])).map(([, n]) => n);
  // En España se llaman igual que en inglés.
  assert.deepEqual(sameMoves.sort(), ['AMNESIA', 'SURF', 'TRANSFORM']);
});

await test('Steven y Cintia: los nombres que da el bloque de archivo en partidas reales salen igual de la tabla', () => {
  const c = tableOf('dailycintia');
  assert.equal(speciesNameEs(c, 213), 'SHUCKLE');
  assert.equal(speciesNameEs(c, 471), 'GLACEON');
  assert.equal(itemNameEs(c, 472), 'RESTOS');
  assert.equal(itemNameEs(c, 425), 'PAÑUELO SEDA');
  assert.deepEqual([360, 445, 203, 263, 63, 39, 91, 33].map((id) => moveNameEs(c, id)),
    ['GIRO BOLA', 'SEDUCCIÓN', 'AGUANTE', 'IMAGEN', 'HIPERRAYO', 'LÁTIGO', 'EXCAVAR', 'PLACAJE']);
  const s = tableOf('dailysteven');
  assert.equal(speciesNameEs(s, 17), 'PIDGEOTTO');
  assert.equal(speciesNameEs(s, 386), 'DEOXYS');
  assert.equal(itemNameEs(s, 460), 'HIER. BLANCA');
  assert.deepEqual([263, 16, 119, 18].map((id) => moveNameEs(s, id)), ['IMAGEN', 'TORNADO', 'MOV. ESPEJO', 'REMOLINO']);
});

// Objetos que puede dar el generador de equipos de Cintia (team.c), con sus ids de la expansión 8fb02c6.
const CINTIA_ITEMS = [431, 440, 459, 426, 515, 442, 444, 443, 576, 439, 477, 469, 481, 437, 465, 472, 567, 479, 522,
  428, 464, 441, 429, 475, 427, 430, 570, 432, 462, 492, 569, 471, 434, 473, 425, 436, 523, 433, 438, 435, 460, 474, 476];
// Objetos que puede dar el generador de Steven (unaisdev/dailysteven content-v0.1.11,
// overlay/src/dailymaximo_team.c: sBattleItems + sTypeBoostItems), con sus ids de la expansión 8fb02c6.
const STEVEN_ITEMS = [431, 440, 459, 426, 515, 442, 439, 469, 437, 465, 472, 567, 522, 428, 464, 441, 429,
  427, 430, 570, 432, 462, 569, 471, 434, 473, 425, 436, 523, 433, 438, 435, 460];

await test('Cintia: todos los objetos que puede dar su generador tienen nombre en español', () => {
  const c = tableOf('dailycintia');
  assert.deepEqual(CINTIA_ITEMS.filter((id) => !itemNameEs(c, id)), []);
});

await test('Steven: los 33 objetos que puede dar su generador tienen nombre en español', () => {
  const s = tableOf('dailysteven');
  assert.equal(STEVEN_ITEMS.length, 33);
  assert.deepEqual(STEVEN_ITEMS.filter((id) => !itemNameEs(s, id)), []);
});

await test('cruce entre familias: movimientos 1–354 iguales por id en Rojo Fuego, Steven y Cintia', () => {
  for (const b of EXPANSION_NAMES_ES) {
    for (let id = 1; id <= 354; id++) assert.equal(b.moves[id], GEN3_NAMES_ES.moves[id], `${b.game} movimiento ${id}`);
  }
});

await test('cruce entre familias: especies 1–251 iguales salvo el apóstrofo de FARFETCH\'D', () => {
  for (const b of EXPANSION_NAMES_ES) {
    for (let id = 1; id <= 251; id++) {
      if (id === 83) continue;
      assert.equal(b.species[id], GEN3_NAMES_ES.species[id], `${b.game} especie ${id}`);
    }
    assert.equal(b.species[83], 'FARFETCH’D');
    assert.equal(GEN3_NAMES_ES.species[83], "FARFETCH'D");
  }
});

// --- monNamesEs (esquema v2: ids; legacy solo en días migrados de v1)

await test('monNamesEs traduce por id; un día de Red migrado de v1 con nombres en inglés sale en español', () => {
  const mon = { id: 376, item: 187, moves: [263, 16], legacy: { name: 'Absol', icon: 376, item: 'Kings Rock', moves: ['Facade', 'Gust'] } };
  assert.deepEqual(monNamesEs(mon, tableOf('dailyred')), { species: 'ABSOL', item: 'ROCA DEL REY', moves: ['IMAGEN', 'TORNADO'] });
});

await test('monNamesEs: sin objeto, objeto desconocido, movimientos sin leer', () => {
  const t = tableOf('dailygold');
  assert.equal(monNamesEs({ id: 6, item: false, moves: null }, t).item, false);
  assert.equal(monNamesEs({ id: 6, item: null, moves: null }, t).item, null);
  assert.equal(monNamesEs({ id: 6, item: false, moves: null }, t).moves, null);
});

await test('monNamesEs: nunca un hueco — español, lo que guardó v1, inglés de la ROM o el número', () => {
  const t = tableOf('dailycintia');
  assert.equal(itemNameEs(t, 234), null); // «Prism Scale» no está traducido en la ROM
  assert.equal(monNamesEs({ id: 1, item: 234, moves: null, legacy: { name: null, icon: null, item: 'ESCAMA', moves: null } }, t).item, 'ESCAMA');
  assert.equal(monNamesEs({ id: 1, item: 234, moves: null }, t).item, 'Prism Scale'); // inglés, como en el juego
  assert.deepEqual(monNamesEs({ id: 9999, item: 9999, moves: [9999] }, t), { species: '#9999', item: '#9999', moves: ['#9999'] });
  // Rojo Fuego: un objeto sin nombre en ninguna lengua (hueco ITEM_034) sale con su número.
  assert.equal(monNamesEs({ id: 1, item: 52, moves: null }, tableOf('dailyred')).item, '#52');
  // Ningún objeto posible queda en blanco en ninguna tabla.
  for (const table of [GEN3_NAMES_ES, ...EXPANSION_NAMES_ES]) {
    for (let id = 1; id <= 900; id++) {
      const name = monNamesEs({ id: 1, item: id, moves: null }, table).item;
      assert.ok(typeof name === 'string' && name.trim(), `objeto ${id}`);
    }
  }
  // Sin tabla (pack sin tabla): todo sale de legacy.
  const old = { id: 213, item: 472, moves: [360], legacy: { name: 'SHUCKLE', icon: 'a91', item: 'RESTOS', moves: ['GIRO BOLA'] } };
  assert.deepEqual(monNamesEs(old, null), { species: 'SHUCKLE', item: 'RESTOS', moves: ['GIRO BOLA'] });
  assert.equal(monNamesEs(null, t), null);
});

// --- teamView: nombre e imagen calculados al mostrar, en los cuatro juegos

const { teamView } = await import('../runner/history-view.js');
const { frontSpritePath } = await import('../runner/front-sprites.js');
const DAYS = {
  dailyred: { content: '0.2.2', rom: '73ab3291d55e52bd5e55ae07d1dfcc921b530969a6ed375355ca3e63053e07ba',
    mon: { id: 376, level: 100, item: 187, moves: [263, 16], personality: 2712766932, otId: 596157371 },
    want: { species: 'ABSOL', item: 'ROCA DEL REY', moves: ['IMAGEN', 'TORNADO'] } },
  dailygold: { content: '0.1.17', rom: '1b9ae55a8ce15982beb009ff384601a8c69d1bf62cd218b8799e57b445a60543',
    mon: { id: 184, level: 100, item: 200, moves: [33], personality: 3949064614, otId: 2866914531 },
    want: { species: 'AZUMARILL', item: 'RESTOS', moves: ['PLACAJE'] } },
  dailysteven: { content: '0.1.11', rom: PUBLISHED.dailysteven.romSha256,
    mon: { id: 17, level: 100, item: 460, moves: [263, 16, 119, 18], personality: 2364169961, otId: 1845362688 },
    want: { species: 'PIDGEOTTO', item: 'HIER. BLANCA', moves: ['IMAGEN', 'TORNADO', 'MOV. ESPEJO', 'REMOLINO'] } },
  dailycintia: { content: '0.1.3', rom: PUBLISHED.dailycintia.romSha256,
    mon: { id: 213, level: 100, item: 472, moves: [360, 445], personality: 1788796307, otId: 106102784 },
    want: { species: 'SHUCKLE', item: 'RESTOS', moves: ['GIRO BOLA', 'SEDUCCIÓN'] } },
};

for (const game of ALL) {
  await test(`[${game}] teamView: nombres en español y sprite desde los ids guardados`, () => {
    const d = DAYS[game];
    const manifest = PUBLISHED[game] ? withPack(manifests[game]) : manifests[game];
    const day = { result: 'won', content: d.content, rom: d.rom, team: [d.mon] };
    const [view] = teamView(day, manifest);
    assert.deepEqual({ species: view.species, item: view.item, moves: view.moves }, d.want);
    assert.equal(view.sprite, frontSpritePath(teamReaderFor(manifest), d.mon.id));
    assert.ok(view.sprite);
    assert.equal(view.level, 100);
    assert.equal(view.personality, d.mon.personality);
    assert.equal(view.otId, d.mon.otId);
    // Día migrado sin rom: se resuelve por juego y versión del pack.
    const [legacyDay] = teamView({ ...day, rom: null }, manifest);
    assert.equal(legacyDay.species, d.want.species);
    assert.equal(teamView({ result: 'lost', team: null }, manifest), null);
  });
}

await test('teamView: una ROM desconocida no usa la tabla de otra; tira de legacy', () => {
  const manifest = withPack(manifests.dailycintia);
  const day = { result: 'won', content: '0.1.3', rom: 'f'.repeat(64),
    team: [{ id: 213, level: 100, item: 472, moves: [360], legacy: { name: 'SHUCKLE', icon: null, item: 'RESTOS', moves: ['GIRO BOLA'] } }] };
  const [view] = teamView(day, manifest);
  assert.equal(view.species, 'SHUCKLE');
  const [bare] = teamView({ ...day, team: [{ id: 213, level: 100, item: 472, moves: [360] }] }, manifest);
  assert.equal(bare.species, '#213'); // sin tabla ni legacy: el número, no un hueco
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
