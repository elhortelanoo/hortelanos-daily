#!/usr/bin/env node
// Sello de la variante del rival (fase B): qué se dibuja para cada variante, con las imágenes
// reales; que no pise el cartel «DÍA N», el entrenador, el @, la racha ni la firma; que los días
// sin dato (y Red y Gold) salgan sin sello; y la miniatura del Hall of Fame.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

const S = await import('../runner/rival-stamp.js');
const V = await import('../runner/rival-variant.js');
const { RIVAL_VARIANTS_BY_ROM } = await import('../runner/legacy/rival-variants.js');
const C = await import('../runner/share-card.js');
const { hallOfFame } = await import('../runner/hall-of-fame.js');
const { HISTORY_VERSION } = await import('../runner/history.js');
const { teamReaderFor } = await import('../runner/history-team.js');
const { textWidth } = await import('../runner/pixel-font.js');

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

const runner = new URL('../runner/', import.meta.url);
const CINTIA = '131961127d0a9963d831b9dd1fd6eb26056fecd7365548d2d8798d1a9799b929';
const STEVEN = 'e17e37919fbd9b613b49e024ab4cac2aa62ac44ab2b6ca8bf3473c447d939ab5';
const RED = '73ab3291d55e52bd5e55ae07d1dfcc921b530969a6ed375355ca3e63053e07ba';

// Decodificador mínimo de PNG (8 bits, RGBA o indexado), solo para probar con las imágenes reales.
function readPng(path) {
  const buf = readFileSync(new URL(path, runner));
  let w = 0, h = 0, type = 0, plte = null, trns = null;
  const idat = [];
  for (let at = 8; at < buf.length;) {
    const len = buf.readUInt32BE(at);
    const kind = buf.toString('latin1', at + 4, at + 8);
    const body = buf.subarray(at + 8, at + 8 + len);
    if (kind === 'IHDR') { w = body.readUInt32BE(0); h = body.readUInt32BE(4); type = body[9]; assert.equal(body[8], 8, `${path}: solo 8 bits`); }
    if (kind === 'PLTE') plte = body;
    if (kind === 'tRNS') trns = body;
    if (kind === 'IDAT') idat.push(body);
    at += 12 + len;
  }
  const bpp = type === 6 ? 4 : 1;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * bpp;
  const px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y += 1) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x += 1) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= bpp ? px[y * stride + x - bpp] : 0;
      const b = y ? px[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y ? px[(y - 1) * stride + x - bpp] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      px[y * stride + x] = (v + [0, a, b, (a + b) >> 1, paeth][f]) & 255;
    }
  }
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    if (type === 6) data.set(px.subarray(i * 4, i * 4 + 4), i * 4);
    else {
      const k = px[i];
      data.set([plte[k * 3], plte[k * 3 + 1], plte[k * 3 + 2], k < (trns?.length ?? 0) ? trns[k] : 255], i * 4);
    }
  }
  return { width: w, height: h, data };
}

const gamesDir = new URL('../games/', import.meta.url);
const manifests = Object.fromEntries(readdirSync(gamesDir, { withFileTypes: true }).filter((d) => d.name !== 'mundodecampeones').filter((d) => d.isDirectory())
  .map((d) => JSON.parse(readFileSync(new URL(`${d.name}/game.manifest.json`, gamesDir), 'utf8'))).map((m) => [m.id, m]));
// Cintia y Steven traen su lector en el archivo del pack, que no va en el repo.
const withArchive = (m) => (teamReaderFor(m) ? m : { ...m, archive: { format: 'steven-expansion-v1', symbols: 'archive/symbols.json' } });
const steven = withArchive(manifests.dailysteven);
const cintia = withArchive(manifests.dailycintia);

const CASES = [
  ['dp', cintia, CINTIA, 1], ['pt', cintia, CINTIA, 1], ['new', cintia, CINTIA, 1],
  ['aura', steven, STEVEN, 2], ['blasco', steven, STEVEN, 2],
];
const dayWith = (rom, v, extra = {}) => ({ result: 'won', at: 1, rom, rival: v ? { v } : undefined, ...extra });

await test('cada variante de Cintia y Steven tiene su sello, con sus imágenes y todas existen', () => {
  for (const [v, manifest, rom, n] of CASES) {
    const view = S.rivalStampView(dayWith(rom, v), manifest);
    assert.ok(view, v);
    assert.equal(view.id, v);
    assert.equal(view.parts.length, n, `${v}: nº de imágenes`);
    for (const p of view.parts) assert.ok(readFileSync(new URL(p.path, runner)).length > 100, `${v}: falta ${p.path}`);
  }
  const paths = (v, m, rom) => S.rivalStampView(dayWith(rom, v), m).parts.map((p) => p.path);
  assert.deepEqual(paths('dp', cintia, CINTIA), ['sprites/front/expansion-8fb02c6/423.png'], 'Gastrodon');
  assert.deepEqual(paths('pt', cintia, CINTIA), ['sprites/front/expansion-8fb02c6/468.png'], 'Togekiss');
  assert.deepEqual(paths('new', cintia, CINTIA), ['sprites/front/expansion-8fb02c6/474.png'], 'Porygon-Z');
  assert.deepEqual(paths('aura', steven, STEVEN), ['sprites/trainers/dailysteven.png', 'sprites/trainers/dailysteven-aura.png']);
  assert.deepEqual(paths('blasco', steven, STEVEN), ['sprites/trainers/dailysteven.png', 'sprites/trainers/dailysteven-blasco.png']);
});

await test('sin dato, sin sello: día sin rival, id desconocido, ROM sin tabla (Red/Gold), sin ROM', () => {
  assert.equal(S.rivalStampView(dayWith(CINTIA, null), cintia), null, 'día sin rival (guardado antes de la fase A)');
  assert.equal(S.rivalStampView(dayWith(CINTIA, 'xx'), cintia), null, 'id que la ROM no conoce');
  assert.equal(S.rivalStampView(dayWith(CINTIA, 'aura'), cintia), null, 'id de otro juego');
  assert.equal(S.rivalStampView(dayWith(RED, 'dp'), manifests.dailyred), null, 'Red no tiene variantes');
  assert.equal(S.rivalStampView(dayWith(RED, 'aura'), manifests.dailygold), null, 'Gold tampoco');
  assert.equal(S.rivalStampView(dayWith(null, 'dp'), cintia), null, 'sin ROM no se entiende el id');
  assert.equal(S.rivalStampView(null, cintia), null);
  for (const rom of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    assert.equal(S.rivalStampView(dayWith(rom, 'dp'), cintia), null, `ROM «${rom}» no debe tirar el Hall of Fame`);
  }
  assert.equal(S.rivalStampView({ rival: { v: 'dp' }, rom: CINTIA }, { id: 'otro' }), null, 'sin lector de sprites no hay sello de Pokémon');
});

await test('nunca medio sello: si falta una imagen de un entrenador, no hay sello', () => {
  const real = RIVAL_VARIANTS_BY_ROM[STEVEN][0];
  const saved = real.stamp;
  real.stamp = { trainers: ['steven', 'nadie'] };
  try { assert.equal(S.rivalStampView(dayWith(STEVEN, 'aura'), steven), null); } finally { real.stamp = saved; }
});

await test('halve: bloque de 2×2 por su color más repetido, contorno oscuro manda, bloque casi vacío se pierde', () => {
  const px = (rows) => {
    const h = rows.length, w = rows[0].length, data = new Uint8ClampedArray(w * h * 4);
    rows.forEach((r, y) => [...r].forEach((c, x) => {
      const col = { R: [200, 0, 0], B: [0, 0, 200], K: [8, 8, 8], '.': null }[c];
      if (col) data.set([...col, 255], (y * w + x) * 4);
    }));
    return { width: w, height: h, data };
  };
  const at = (im, x, y) => [...im.data.subarray((y * im.width + x) * 4, (y * im.width + x) * 4 + 4)];
  // bloque (0,0): 3 rojos y 1 azul → rojo; bloque (1,0): 1 oscuro + 3 rojos → oscuro; bloque (0,1): 1 solo → nada
  const im = S.halve(px(['RRRR', 'RBKR', 'R...', '....']));
  assert.deepEqual([im.width, im.height], [2, 2], 'se recorta a los píxeles opacos');
  assert.equal(at(im, 0, 1)[3], 0, 'bloque con un solo píxel opaco: transparente');
  assert.deepEqual(at(im, 0, 0), [200, 0, 0, 255]);
  assert.deepEqual(at(im, 1, 0), [8, 8, 8, 255], 'el contorno oscuro no se pierde');
  const lone = S.halve(px(['R...', '....']));
  assert.equal(lone.width, 1);
  assert.equal(lone.data[3], 0, 'un solo píxel opaco en el bloque: transparente');
  assert.equal(S.halve(px(['..', '..'])).width, 0, 'sin píxeles opacos');
});

await test('las cinco placas con las imágenes reales: caben, tienen figura y esquinas recortadas', () => {
  for (const [v, manifest, rom] of CASES) {
    const view = S.rivalStampView(dayWith(rom, v), manifest);
    const plate = S.sealPixels(view.parts.map((p) => readPng(p.path)));
    assert.ok(plate, `${v}: la placa no cabe o falta una figura`);
    assert.equal(plate.width, S.SEAL_SIZE);
    const px = (x, y) => [...plate.data.subarray((y * plate.width + x) * 4, (y * plate.width + x) * 4 + 4)];
    assert.equal(px(0, 0)[3], 0, `${v}: esquina recortada`);
    assert.deepEqual(px(S.SEAL_SIZE >> 1, 0).slice(0, 3), [0x10, 0x18, 0x20], `${v}: borde de tinta`);
    // píxeles que no son ni tinta, ni filete, ni papel: la figura
    let figure = 0;
    for (let i = 0; i < plate.data.length; i += 4) {
      const c = [...plate.data.subarray(i, i + 3)].join();
      if (plate.data[i + 3] && !['16,24,32', '120,136,184', '248,248,240'].includes(c)) figure += 1;
    }
    assert.ok(figure > 120, `${v}: solo ${figure} píxeles de figura`);
  }
  assert.equal(S.sealPixels([{ width: 4, height: 4, data: new Uint8ClampedArray(64) }]), null, 'imagen vacía: sin placa');
  assert.equal(S.sealPixels([readPng('sprites/trainers/dailysteven.png'), readPng('sprites/trainers/dailysteven-aura.png'), readPng('sprites/trainers/dailysteven-blasco.png')]), null, 'si no caben, nada (no se recorta)');
});

await test('el sello no pisa nada: ni «DÍA N» (hasta 9999), ni el entrenador, ni la cabecera, ni el pie, ni la firma', () => {
  const L = C.cardLayout();
  const seal = L.rivalSeal;
  for (const n of [1, 9, 10, 99, 100, 999, 1000, 9999]) {
    const b = C.bannerRect(`DÍA ${n}`);
    assert.ok(C.rivalSealFits(`DÍA ${n}`), `DÍA ${n}`);
    assert.ok(seal.left > b.right, `DÍA ${n}: el sello (x ${seal.left}) pisa el cartel (hasta x ${b.right})`);
  }
  assert.ok(seal.left > C.bannerRect('VICTORIA').right, 'cartel «VICTORIA»');
  assert.ok(!C.rivalSealFits('DÍA 12345'), 'con 5 cifras el cartel llegaría al sello: no se dibuja');
  const headTop = 12 + ((9 - 2) * 3 + 6 + 16) + 6 - 4; // cabecera (panel con título y entrenador)
  assert.ok(seal.bottom <= headTop, `el sello (hasta y ${seal.bottom}) baja a la cabecera (y ${headTop})`);
  assert.ok(seal.left > 14 + 64, 'a la derecha del entrenador (x 14–78)');
  assert.ok(seal.right <= C.CARD_W && seal.top >= 0, 'dentro de la tarjeta');
  assert.ok(seal.bottom < L.winY, 'sobre la ventana del equipo');
  assert.ok(seal.bottom < L.stampTop && seal.bottom < L.seriesY - 9, 'lejos del sello del logo, el @, la racha y la firma');
});

await test('cardModel: con el dato lleva el sello; sin él (Red, Gold, día viejo) no', () => {
  const team = [{ species: 'X', level: 100, sprite: null }];
  const entry = (rival, extra = {}) => ({ date: '2026-12-13', dayNumber: 3, streak: 3, team, rival, ...extra });
  const view = S.rivalStampView(dayWith(CINTIA, 'pt'), cintia);
  const model = C.cardModel(entry(view), { game: { id: 'dailycintia', name: 'Daily Cintia', boss: 'CINTIA' } });
  assert.equal(model.rivalStamp.view, view);
  assert.equal(model.rivalStamp.cx, C.RIVAL_SEAL.cx);
  assert.equal(model.partner, null, 'CINTIA va sola en la cabecera');
  for (const none of [null, undefined]) {
    assert.equal(C.cardModel(entry(none), { game: { id: 'dailyred', name: 'Daily Red', boss: 'RED' } }).rivalStamp, null);
  }
  const big = C.cardModel(entry(view, { dayNumber: 12345 }), { game: { id: 'dailycintia', name: 'x', boss: 'x' } });
  assert.equal(big.rivalStamp, null, 'si pisara el cartel, no se dibuja');
  assert.equal(big.banner, 'DÍA 12345', 'y el cartel sigue entero');
  const first = C.cardModel(entry(view, { dayNumber: null }), { game: { id: 'dailycintia', name: 'x', boss: 'x' } });
  assert.ok(first.rivalStamp, 'con «VICTORIA» en vez de «DÍA N» también cabe');
});

const STEVEN_GAME = { id: 'dailysteven', name: 'Daily Steven', boss: 'STEVEN' };
const stevenCard = (v, extra = {}) => C.cardModel(
  { date: '2026-12-13', dayNumber: 3, streak: 3, team: [{ species: 'X', level: 100, sprite: null }], rival: S.rivalStampView(dayWith(STEVEN, v), steven), ...extra },
  { game: STEVEN_GAME },
);

await test('STEVEN: la tarjeta lleva al compañero del día como sprite, y no el sello', () => {
  for (const v of ['aura', 'blasco']) {
    for (const extra of [{}, { mode: 'lloron' }, { dayNumber: null }, { dayNumber: 12345 }]) {
      const m = stevenCard(v, extra);
      assert.equal(m.partner, `sprites/trainers/dailysteven-${v}.png`);
      assert.equal(m.trainer, 'sprites/trainers/dailysteven.png');
      assert.equal(m.rivalStamp, null);
    }
  }
});

await test('STEVEN sin compañero registrado (o desconocido): solo STEVEN, sin inventar', () => {
  for (const v of [null, 'xx', 'dp']) {
    const m = stevenCard(v);
    assert.deepEqual([m.partner, m.rivalStamp, m.trainer], [null, null, 'sprites/trainers/dailysteven.png'], String(v));
  }
  const view = S.rivalStampView(dayWith(STEVEN, 'aura'), steven);
  assert.equal(C.partnerPicFor({ ...view, onCard: false }, 'dailysteven'), null, 'variante que no se enseña en la tarjeta');
  assert.equal(C.partnerPicFor({ ...view, parts: view.parts.slice(0, 1) }, 'dailysteven'), null, 'solo el jefe');
  assert.equal(C.partnerPicFor(undefined, 'dailysteven'), null);
});

await test('STEVEN con compañero: mismo margen y mismos pies que STEVEN, y el título entre los dos sin tocarlos', () => {
  const boss = S.opaqueBox(readPng('sprites/trainers/dailysteven.png'));
  for (const v of ['aura', 'blasco']) {
    const m = stevenCard(v);
    const box = S.opaqueBox(readPng(m.partner));
    const L = C.pairLayout(boss, box);
    assert.equal(C.CARD_W - (L.partnerX + box.x + box.w), 14 + boss.x, `${v}: mismo margen`);
    assert.equal(L.partnerDy + box.y + box.h, boss.y + boss.h, `${v}: pies en la misma línea`);
    const lines = C.headerLines(m, true, L.text);
    assert.deepEqual([lines.title.text, lines.title.scale], ['DAILY STEVEN', 2], `${v}: título entero y grande`);
    assert.equal(lines.versus.text, 'VICTORIA CONTRA STEVEN');
    for (const line of [lines.title, lines.versus, lines.date]) {
      const w = textWidth(line.text) * line.scale;
      assert.ok(lines.cx - w / 2 > 14 + boss.x + boss.w, `${v}: «${line.text}» no toca a STEVEN`);
      assert.ok(lines.cx + w / 2 < L.partnerX + box.x, `${v}: «${line.text}» no toca al compañero`);
    }
    // Un nombre más largo encoge el título, no las figuras.
    const long = C.headerLines({ ...m, title: 'DAILY STEVEN ESPECIAL' }, true, L.text);
    assert.deepEqual([long.title.text, long.title.scale], ['DAILY STEVEN ESPECIAL', 1]);
  }
});

await test('el cartel sube solo si sus letras caen encima del entrenador, y la cabeza no las pisa', () => {
  for (const text of ['DÍA 1', 'DÍA 27', 'DÍA 9999', 'DAY 9999', 'VICTORIA', 'VICTORY']) assert.equal(C.bannerLift(text), 0, text);
  const headBottom = C.cardLayout().winY - 4; // borde inferior del panel de la cabecera, donde pisan
  for (const text of ['MODO CHILL', 'CHILL MODE']) {
    const lift = C.bannerLift(text);
    assert.ok(lift > 0 && C.bannerRect(text).top - lift >= 0, `${text}: sube sin salirse`);
    for (const id of ['dailyred', 'dailygold', 'dailysteven', 'dailycintia']) {
      const box = S.opaqueBox(readPng(`sprites/trainers/${id}.png`));
      const lettersBottom = C.bannerRect(text).bottom - 7 - lift; // con su sombra y su contorno
      assert.ok(headBottom - 64 + box.y > lettersBottom, `${text}: ${id} no pisa las letras`);
    }
  }
});

await test('variante reservada `ev`: sello de Arceus solo en el Hall of Fame; las demás siguen saliendo en la tarjeta', () => {
  const ev = S.rivalStampView(dayWith(CINTIA, 'ev'), cintia);
  assert.ok(ev, 'ev tiene sello');
  assert.deepEqual(ev.parts.map((p) => p.path), ['sprites/front/expansion-8fb02c6/493.png'], 'Arceus, sacado de la ROM como los demás');
  assert.equal(ev.onCard, false);
  for (const [v, manifest, rom] of CASES) assert.equal(S.rivalStampView(dayWith(rom, v), manifest).onCard, true, `${v} sí va en la tarjeta`);
  const plate = S.sealPixels(ev.parts.map((p) => readPng(p.path)));
  assert.ok(plate, 'Arceus cabe en la placa, del mismo tamaño que los demás');
  assert.equal(plate.width, S.SEAL_SIZE);
  const team = [{ species: 'X', level: 100, sprite: null }];
  const game = { id: 'dailycintia', name: 'Daily Cintia', boss: 'CINTIA' };
  const entry = (rival) => ({ date: '2026-12-13', dayNumber: 4, streak: 4, team, rival });
  assert.equal(C.cardModel(entry(ev), { game }).rivalStamp, null, 'el día del evento la tarjeta no lleva sello');
  assert.ok(C.cardModel(entry(S.rivalStampView(dayWith(CINTIA, 'pt'), cintia)), { game }).rivalStamp, 'un equipo normal sí');
});

await test('Hall of Fame: el día reservado sale con su sello; un día viejo sin la variante, sin sello', () => {
  const d = (date, rival) => [date, { result: 'won', end: 'battle', at: Date.parse(`${date}T10:00:00Z`), content: null, rom: CINTIA, team: [{ id: 376, level: 100, item: false, moves: [1], personality: 1, otId: 1, shiny: null }], teamSource: 'rom', dayNumber: 1, ...(rival ? { rival: { v: rival } } : {}) }];
  const history = { v: HISTORY_VERSION, game: 'dailycintia', pending: null, days: Object.fromEntries([d('2026-06-09', null), d('2026-12-13', 'ev')]) };
  const hof = hallOfFame(history, cintia);
  assert.deepEqual(hof.entries.map((e) => [e.date, e.rival?.id ?? null]), [['2026-12-13', 'ev'], ['2026-06-09', null]], 'lo guardado sin variante no se inventa');
});

await test('el nombre del rival reservado no aparece en nada de lo que se empaqueta ni en el repo público (todas las coincidencias, cualquier texto)', () => {
  const bad = /volus|dailymax_special/i;
  const skip = /\/(node_modules|target|vendor|games|\.git|dailygold-es-reference|dailyred-es-verify|gen)\/|package-lock|names-es-data/;
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const f = new URL(e.name + (e.isDirectory() ? '/' : ''), dir);
    return skip.test(f.pathname) ? [] : e.isDirectory() ? walk(f) : [f];
  });
  const roots = ['../runner/', '../shell/', '../docs/', '../shared/', '../catalog/'].map((r) => new URL(r, import.meta.url));
  const files = [...roots.flatMap(walk), new URL('../README.md', import.meta.url)]
    .filter((f) => /\.(m?js|json|md|html|css|txt|yml|yaml|toml)$/.test(f.pathname));
  assert.ok(files.length > 50, 'el recorrido encuentra los archivos');
  for (const f of files) {
    const hit = readFileSync(f, 'utf8').split('\n').findIndex((l) => bad.test(l));
    if (hit >= 0) assert.fail(`${f.pathname}:${hit + 1}`);
  }
});

await test('una variante sin `onCard: true` (dato incompleto) nunca sale en la tarjeta', () => {
  const team = [{ species: 'X', level: 100, sprite: null }];
  const game = { id: 'dailycintia', name: 'Daily Cintia', boss: 'CINTIA' };
  const view = S.rivalStampView(dayWith(CINTIA, 'pt'), cintia);
  const { onCard, ...partial } = view;
  assert.equal(C.cardModel({ date: '2026-12-13', dayNumber: 4, team, rival: partial }, { game }).rivalStamp, null);
});

await test('Hall of Fame: cada victoria lleva su sello si tiene el dato; las demás, null', () => {
  const day = (date, rival, rom = STEVEN) => [date, { result: 'won', end: 'battle', at: Date.parse(`${date}T10:00:00Z`), content: null, rom, team: [{ id: 376, level: 100, item: false, moves: [1], personality: 1, otId: 1, shiny: null }], teamSource: 'rom', dayNumber: 1, ...(rival ? { rival: { v: rival } } : {}) }];
  const history = { v: HISTORY_VERSION, game: 'dailysteven', pending: null, days: Object.fromEntries([
    day('2026-12-08', 'blasco'), day('2026-12-11', null), day('2026-12-13', 'aura'), day('2026-12-12', 'dp'),
  ]) };
  history.days['2026-12-12'].result = 'lost'; // una derrota no sale ni con dato
  const hof = hallOfFame(history, steven);
  assert.deepEqual(hof.entries.map((e) => [e.date, e.rival?.id ?? null]), [['2026-12-13', 'aura'], ['2026-12-11', null], ['2026-12-08', 'blasco']]);
  assert.equal(hof.entries[0].rival.label, 'Con AURA');
  const red = hallOfFame({ v: HISTORY_VERSION, game: 'dailyred', pending: null, days: Object.fromEntries([day('2026-12-08', 'dp', RED)]) }, manifests.dailyred);
  assert.equal(red.entries[0].rival, null, 'Red no tiene variantes');
});

await test('la tarjeta dibuja el sello del rival sin tumbarse si falla y el Hall of Fame pone la miniatura en la lista', () => {
  const card = readFileSync(new URL('../runner/share-card.js', import.meta.url), 'utf8');
  assert.match(card, /if \(!plate\) return;/, 'sin todas las imágenes no se dibuja a medias');
  assert.match(card, /try \{ await drawRivalSeal\([^)]*\); \} catch/, 'un fallo del sello no tumba la tarjeta');
  // el cartel dibujado y el que mide bannerRect usan las mismas constantes
  assert.match(card, /const scale = BANNER_SCALE;/);
  assert.match(card, /const w = tw \+ BANNER_PAD;/);
  const ui = ['fama', 'common'].map((f) => readFileSync(new URL(`../shell/progress/${f}.js`, import.meta.url), 'utf8')).join('\n');
  assert.match(ui, /if \(entry\.rival\) head\.append\(sealThumb\(entry\.rival\)\)/);
  assert.match(ui, /if \(!canvas\) \{ wrap\.remove\(\)/, 'miniatura sin imágenes: se quita');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
