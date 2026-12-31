#!/usr/bin/env node
// Sprites frontales: un archivo por especie jugable, con el formato esperado, y la función
// que los resuelve cubre los lectores de equipo de los cuatro dailies.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const { frontSpritePath, frontSpriteUrl, FRONT_SPRITE_SETS } = await import('../runner/front-sprites.js');
const { teamReaderFor } = await import('../runner/history-team.js');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
  } catch (err) {
    failed += 1;
    console.error(`  FAIL ${name}`);
    console.error(err);
  }
}

const runner = new URL('../runner/', import.meta.url);

// PNG 64×64 indexado (tipo de color 3) con transparencia (tRNS) y la paleta antes que los datos.
function checkPng(file) {
  const buf = readFileSync(file);
  assert.equal(buf.toString('latin1', 1, 4), 'PNG', `${file}: no es PNG`);
  assert.equal(buf.readUInt32BE(16), 64, `${file}: ancho`);
  assert.equal(buf.readUInt32BE(20), 64, `${file}: alto`);
  assert.equal(buf[25], 3, `${file}: no es indexado`);
  const chunks = [];
  for (let at = 8; at < buf.length;) {
    const len = buf.readUInt32BE(at);
    chunks.push(buf.toString('latin1', at + 4, at + 8));
    at += 12 + len;
  }
  assert.ok(chunks.includes('PLTE') && chunks.includes('tRNS'), `${file}: sin paleta o sin transparencia`);
  assert.ok(chunks.indexOf('PLTE') < chunks.indexOf('IDAT'), `${file}: paleta después de los datos`);
  // Índice 0 transparente: primer byte de tRNS a 0.
  const trns = buf.indexOf('tRNS');
  assert.equal(buf[trns + 4], 0, `${file}: el índice 0 no es transparente`);
}

for (const [reader, { dir, max }] of Object.entries(FRONT_SPRITE_SETS)) {
  const folder = new URL(`sprites/front/${dir}/`, runner);

  await test(`[${reader}] hay sprite justo para cada especie jugable (1–${max}, sin Unown ni huecos)`, () => {
    const files = new Set(readdirSync(folder).filter((f) => f.endsWith('.png')));
    for (let id = 1; id <= max; id++) {
      const path = frontSpritePath(reader, id);
      if (path) assert.ok(files.has(`${id}.png`), `falta ${dir}/${id}.png`);
      else assert.ok(!files.has(`${id}.png`), `sobra ${dir}/${id}.png`);
      if (path) files.delete(`${id}.png`);
    }
    assert.deepEqual([...files], [], 'archivos que la función nunca devuelve');
  });

  await test(`[${reader}] cada sprite es un PNG 64×64 indexado con transparencia`, () => {
    for (const f of readdirSync(folder).filter((name) => name.endsWith('.png'))) checkPng(new URL(f, folder));
  });

  await test(`[${reader}] SOURCE.json dice de qué commit salen`, () => {
    const source = JSON.parse(readFileSync(new URL('SOURCE.json', folder), 'utf8'));
    assert.match(source.commit, /^[0-9a-f]{40}$/);
    assert.ok(dir.endsWith(source.commit.slice(0, 7)), 'la carpeta lleva el commit');
    assert.ok(source.rules.some((r) => /normal/.test(r)), 'paleta normal documentada');
  });
}

await test('Unown, ids fuera de rango y lectores desconocidos no tienen sprite', () => {
  for (const reader of Object.keys(FRONT_SPRITE_SETS)) {
    for (const id of [0, -1, 201, 1.5, '25', null, undefined, 10_000]) assert.equal(frontSpritePath(reader, id), null, `${reader} ${id}`);
  }
  assert.equal(frontSpritePath('gen3-party', 252), null);
  assert.equal(frontSpritePath('gen3-party', 276), null);
  assert.equal(frontSpritePath('gen3-party', 412), null);
  assert.equal(frontSpritePath('steven-archive', 494), null);
  assert.equal(frontSpritePath(null, 25), null);
  assert.equal(frontSpritePath('otro', 25), null);
});

await test('casos comprobados contra capturas del juego tienen sprite', () => {
  // Red/Gold (ID interno de Rojo Fuego): PIKACHU 25, GYARADOS 130, CLAYDOL 319, WHISCASH 324, DEOXYS 410.
  for (const id of [25, 130, 319, 324, 410, 385]) assert.ok(frontSpritePath('gen3-party', id), id);
  // Steven/Cintia (ID de la expansión): NINETALES 38, LAPRAS 131, SKARMORY 227, BLAZIKEN 257,
  // DEOXYS 386, SPIRITOMB 442, GARCHOMP 445, ARCEUS 493.
  for (const id of [38, 131, 227, 257, 386, 442, 445, 493]) assert.ok(frontSpritePath('steven-archive', id), id);
});

await test('frontSpriteUrl resuelve contra runner/ y devuelve null si no hay sprite', () => {
  const url = frontSpriteUrl('steven-archive', 445);
  assert.ok(url.endsWith('/runner/sprites/front/expansion-8fb02c6/445.png'), url);
  assert.ok(existsSync(new URL(url)));
  assert.equal(frontSpriteUrl('steven-archive', 201), null);
  assert.equal(frontSpriteUrl('gen3-party', 25, 'https://x.test/app/'), 'https://x.test/app/sprites/front/pokefirered-037335f/25.png');
});

await test('los cuatro dailies tienen juego de sprites para su lector de equipo', () => {
  const gamesDir = new URL('../games/', import.meta.url);
  const games = readdirSync(gamesDir, { withFileTypes: true }).filter((d) => d.name !== 'mundodecampeones').filter((d) => d.isDirectory());
  assert.ok(games.length >= 4);
  for (const g of games) {
    const manifest = JSON.parse(readFileSync(new URL(`${g.name}/game.manifest.json`, gamesDir), 'utf8'));
    // Steven/Cintia del repo esperan su content pack; instalado, trae el formato del archivo.
    const expansion = manifest.protocolId.startsWith('dailymax-');
    const installed = expansion
      ? { ...manifest, archive: { ...(manifest.archive ?? {}), format: 'steven-expansion-v1' } }
      : manifest;
    const reader = teamReaderFor(installed);
    assert.equal(reader, expansion ? 'steven-archive' : 'gen3-party', g.name);
    assert.ok(FRONT_SPRITE_SETS[reader], `${g.name}: sin sprites para ${reader}`);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
