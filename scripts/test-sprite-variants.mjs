#!/usr/bin/env node
// Variantes del sprite frontal (paso 10d): shiny, hembra, letra de Unown y manchas de Spinda,
// en los lectores de los cuatro dailies (los manifests salen de games/*).
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const {
  frontSpriteFor, shinyFromIds, unownLetter, isFemale, spindaIndices, spindaPixels,
} = await import('../runner/sprite-variant.js');
const { frontSpritePath, FRONT_SPRITE_SETS } = await import('../runner/front-sprites.js');
const { teamReaderFor } = await import('../runner/history-team.js');
const pfr = (await import('../runner/sprites/front/pokefirered-037335f/variants.js')).default;
const exp = (await import('../runner/sprites/front/expansion-8fb02c6/variants.js')).default;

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
const exists = (path) => existsSync(new URL(path, runner));

// Lectores de los cuatro dailies. Steven y Cintia están en awaiting-content-pack en el repo:
// se les añade el bloque de archivo como en los otros tests.
const games = readdirSync(new URL('../games/', import.meta.url), { withFileTypes: true }).filter((d) => d.name !== 'mundodecampeones')
  .filter((d) => d.isDirectory())
  .map((d) => JSON.parse(readFileSync(new URL(`../games/${d.name}/game.manifest.json`, import.meta.url), 'utf8')))
  .map((m) => (teamReaderFor(m) ? m : { ...m, archive: { format: 'steven-expansion-v1', symbols: 'archive/symbols.json' } }));
const readerOf = Object.fromEntries(games.map((m) => [m.id, teamReaderFor(m)]));
assert.ok(games.length >= 4 && games.every((m) => readerOf[m.id]), 'cada daily tiene lector');

// Un otId que hace shiny a una personalidad: (o alto ^ o bajo ^ p alto ^ p bajo) = valor.
const otFor = (p, value, low = 0x1234) => ((((p >>> 16) ^ (p & 0xFFFF) ^ low ^ value) << 16) | low) >>> 0;

await test('shiny desde personalidad e id (Rojo Fuego): < 8 es shiny, 8 no; sin datos, null', () => {
  const p = 0x9ABC1357;
  assert.equal(shinyFromIds(p, otFor(p, 0)), true);
  assert.equal(shinyFromIds(p, otFor(p, 7)), true);
  assert.equal(shinyFromIds(p, otFor(p, 8)), false);
  assert.equal(shinyFromIds(p, null), null);
  assert.equal(shinyFromIds(null, 5), null);
  // Pokémon reales de los combates del 12/12 (ABSOL de Red, AZUMARILL de Gold): no shiny.
  assert.equal(shinyFromIds(2712766932, 596157371), false);
  assert.equal(shinyFromIds(3949064614, 2866914531), false);
});

await test('letra de Unown como GetUnownLetterByPersonality', () => {
  assert.equal(unownLetter(0), 0);
  assert.equal(unownLetter(1), 1);
  assert.equal(unownLetter(0x03030303), 255 % 28);
  assert.equal(unownLetter(0x00000302), (3 << 2 | 2) % 28);
  assert.equal(unownLetter(null), null);
});

await test('sexo como GetGenderFromSpeciesAndPersonality: hembra si la proporción > byte bajo', () => {
  assert.equal(isFemale(127, 126), true); // GRUMPIG de Gold: byte 126, hembra
  assert.equal(isFemale(127, 127), false);
  assert.equal(isFemale(31, 0x1E), true);
  assert.equal(isFemale(0, 0), false);
  assert.equal(isFemale(254, 0xFF), true);
  assert.equal(isFemale(255, 0), false);
  assert.equal(isFemale(127, null), null);
  assert.equal(isFemale(254, null), true); // solo hembras: no hace falta la personalidad
});

for (const [reader, { dir, max }] of Object.entries(FRONT_SPRITE_SETS)) {
  const data = reader === 'gen3-party' ? pfr : exp;
  await test(`[${reader}] hay sprite shiny para cada especie con sprite normal, y 28 letras de Unown (normal y shiny)`, () => {
    for (let id = 1; id <= max; id += 1) {
      if (!frontSpritePath(reader, id)) continue;
      assert.ok(exists(`sprites/front/${dir}/shiny/${id}.png`), `shiny ${id}`);
    }
    assert.equal(data.unownLetters, 28);
    for (let l = 0; l < 28; l += 1) {
      assert.ok(exists(`sprites/front/${dir}/unown/${l}.png`), `unown ${l}`);
      assert.ok(exists(`sprites/front/${dir}/unown-shiny/${l}.png`), `unown-shiny ${l}`);
    }
  });
}

await test('hembras: solo en la expansión, con sprite normal y shiny para cada especie con proporción', () => {
  assert.deepEqual(pfr.genderRatio, {});
  const ids = Object.keys(exp.genderRatio);
  assert.equal(ids.length, 88);
  for (const id of ids) {
    assert.ok(exists(`sprites/front/expansion-8fb02c6/female/${id}.png`), id);
    assert.ok(exists(`sprites/front/expansion-8fb02c6/female-shiny/${id}.png`), id);
    assert.ok(exp.genderRatio[id] > 0 && exp.genderRatio[id] < 254, `${id}: ${exp.genderRatio[id]}`);
  }
  assert.equal(exp.genderRatio['445'], 127); // GARCHOMP 50 %
  assert.equal(exp.genderRatio['3'], 31);    // VENUSAUR 12,5 % (PERCENT_FEMALE trunca)
});

for (const game of games) {
  const reader = readerOf[game.id];
  const set = FRONT_SPRITE_SETS[reader];
  const base = `sprites/front/${set.dir}`;
  const gen3 = reader === 'gen3-party';
  const species = 6; // CHARIZARD: mismo id en las dos familias y sin sprite de hembra
  assert.equal(exp.genderRatio[String(species)], undefined);

  await test(`[${game.id}] shiny: ${gen3 ? 'personalidad e id' : 'campo shiny de la ROM'}; si no se sabe, paleta normal y anotado`, () => {
    const p = 0x9ABC1357;
    const shinyMon = gen3 ? { id: species, personality: p, otId: otFor(p, 3), shiny: null } : { id: species, personality: p, otId: 1, shiny: true };
    const normalMon = gen3 ? { id: species, personality: p, otId: otFor(p, 99), shiny: null } : { id: species, personality: p, otId: otFor(p, 3), shiny: false };
    const s = frontSpriteFor(reader, shinyMon);
    assert.equal(s.path, `${base}/shiny/${species}.png`);
    assert.equal(s.shiny, true);
    assert.deepEqual(s.unknown, []);
    // En la expansión el campo de la ROM manda aunque la fórmula diga shiny (shinyModifier).
    const n = frontSpriteFor(reader, normalMon);
    assert.equal(n.path, frontSpritePath(reader, species));
    assert.equal(n.shiny, false);
    const unknown = frontSpriteFor(reader, { id: species, personality: null, otId: null, shiny: null });
    assert.equal(unknown.path, frontSpritePath(reader, species));
    assert.deepEqual(unknown.unknown, ['shiny']);
    assert.ok(exists(s.path));
  });

  await test(`[${game.id}] Unown: letra desde la personalidad; sin ella, la A y anotado`, () => {
    const s = frontSpriteFor(reader, { id: 201, personality: 0x00000302, otId: 0xFFFF0000, shiny: false });
    assert.equal(s.letter, 14);
    assert.equal(s.path, `${base}/unown/14.png`);
    const none = frontSpriteFor(reader, { id: 201, personality: null, otId: null, shiny: null });
    assert.equal(none.path, `${base}/unown/0.png`);
    assert.ok(none.unknown.includes('letter'));
    assert.ok(exists(s.path));
  });

  await test(`[${game.id}] hembra: ${gen3 ? 'Rojo Fuego no tiene sprites de hembra' : 'GARCHOMP hembra con su sprite, macho con el normal'}`, () => {
    const id = gen3 ? 130 : 445;
    const female = frontSpriteFor(reader, { id, personality: 0x00000010, otId: 0, shiny: false });
    const male = frontSpriteFor(reader, { id, personality: 0x000000F0, otId: 0, shiny: false });
    if (gen3) {
      assert.equal(female.female, null);
      assert.equal(female.path, frontSpritePath(reader, id));
      return;
    }
    assert.equal(female.female, true);
    assert.equal(female.path, `${base}/female/445.png`);
    assert.equal(male.female, false);
    assert.equal(male.path, frontSpritePath(reader, 445));
    const shinyFemale = frontSpriteFor(reader, { id, personality: 0x10, otId: 0, shiny: true });
    assert.equal(shinyFemale.path, `${base}/female-shiny/445.png`);
    const unknown = frontSpriteFor(reader, { id, personality: null, otId: null, shiny: false });
    assert.equal(unknown.path, frontSpritePath(reader, 445));
    assert.ok(unknown.unknown.includes('female'));
  });

  await test(`[${game.id}] Spinda: manchas desde la personalidad (solo índices 1–3 → 5–7)`, () => {
    const data = gen3 ? pfr : exp;
    const id = data.spinda.id;
    const s = frontSpriteFor(reader, { id, personality: 0x12345678, otId: 0, shiny: false });
    assert.deepEqual(s.spinda, { personality: 0x12345678, shiny: false });
    assert.equal(s.path, frontSpritePath(reader, id));
    const plain = Uint8Array.from(data.spinda.pixels, (c) => parseInt(c, 16));
    const a = spindaIndices(reader, 0x12345678);
    const b = spindaIndices(reader, 0x87654321);
    let changedA = 0;
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== plain[i]) {
        changedA += 1;
        assert.ok(plain[i] >= 1 && plain[i] <= 3 && a[i] === plain[i] + 4, `píxel ${i}: ${plain[i]} → ${a[i]}`);
      }
    }
    assert.ok(changedA > 40, `pocas manchas: ${changedA}`);
    assert.notDeepEqual(a, b, 'otra personalidad, otras manchas');
    // Personalidad 0x88888888: nibbles 8 → cada mancha en su posición base.
    const centered = spindaIndices(reader, 0x88888888);
    const spot = data.spinda.spots[0];
    const firstBit = spot.rows.findIndex((r) => r);
    const col = [...Array(16).keys()].find((c) => (spot.rows[firstBit] >>> c) & 1);
    const i = (spot.y + firstBit) * 64 + spot.x + col;
    if (plain[i] >= 1 && plain[i] <= 3) assert.equal(centered[i], plain[i] + 4);
    // Nibble bajo = x, alto = y: mover solo la mancha del byte 2 (la de abajo, sobre el cuerpo) tres píxeles en un sentido
    // u otro desplaza en ese sentido los píxeles que pasan a ser mancha.
    const centroid = (p) => {
      const idx = spindaIndices(reader, p);
      const ref = spindaIndices(reader, 0x88888888);
      let n = 0; let sx = 0; let sy = 0;
      for (let k = 0; k < idx.length; k += 1) if (idx[k] !== ref[k] && idx[k] > plain[k]) { n += 1; sx += k % 64; sy += Math.floor(k / 64); }
      return { x: sx / n, y: sy / n, n };
    };
    const right = centroid(0x888B8888);
    const left = centroid(0x88858888);
    const down = centroid(0x88B88888);
    const up = centroid(0x88588888);
    assert.ok(right.n > 0 && left.n > 0 && down.n > 0 && up.n > 0, JSON.stringify({ right, left, down, up }));
    assert.ok(right.x > left.x, `x: ${right.x} vs ${left.x}`);
    assert.ok(down.y > up.y, `y: ${down.y} vs ${up.y}`);
    const rgba = spindaPixels(reader, 0x12345678, true);
    assert.equal(rgba.length, 64 * 64 * 4);
    const none = frontSpriteFor(reader, { id, personality: null, otId: null, shiny: null });
    assert.equal(none.spinda, null);
    assert.ok(none.unknown.includes('spots'));
  });
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
