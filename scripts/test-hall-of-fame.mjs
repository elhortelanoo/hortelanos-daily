#!/usr/bin/env node
// Hall of Fame y tarjeta (paso 10): solo victorias, la más reciente primero, primera victoria
// marcada, racha y «DÍA N», y lo que va en la tarjeta. Los cuatro dailies salen de games/*.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';

const { hallOfFame } = await import('../runner/hall-of-fame.js');
const { normalizeHistory } = await import('../runner/history.js');
const { cardModel, cardDate, cardFileName, CARD_W, CARD_H, CARD_SCALE, PAL, STAMP, SERIES_HANDLE, FOOT_W, FOOT_X, footPlateW, fitHandle, fitText, headerTextBox, headerLines, cardLayout, darkenColor, stampPixels, wearNoise } = await import('../runner/share-card.js');
const { hofRoomFor, HOF_ROOMS, ROOM_SCALE } = await import('../runner/hof-backgrounds.js');
const { trainerPicFor } = await import('../runner/trainer-pics.js');
const { existsSync } = await import('node:fs');
const { teamReaderFor, teamReaderForDay } = await import('../runner/history-team.js');
const { HISTORY_VERSION } = await import('../runner/history.js');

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

const games = readdirSync(new URL('../games/', import.meta.url), { withFileTypes: true }).filter((d) => d.name !== 'mundodecampeones')
  .filter((d) => d.isDirectory())
  .map((d) => JSON.parse(readFileSync(new URL(`../games/${d.name}/game.manifest.json`, import.meta.url), 'utf8')))
  .map((m) => (teamReaderFor(m) ? m : { ...m, archive: { format: 'steven-expansion-v1', symbols: 'archive/symbols.json' } }));

const mon = (id, extra = {}) => ({ id, level: 100, item: false, moves: [1, 2, 3, 4], personality: 0x88888888, otId: 0x12345678, shiny: null, ...extra });
const team = (ids = [6, 9, 3, 25, 130, 149]) => ids.map((id) => mon(id));
const at = (date) => Date.parse(`${date}T10:00:00Z`);
const day = (result, date, t = team(), extra = {}) => ({ result, end: 'battle', at: at(date), content: null, rom: null, team: t, teamSource: 'rom', ...extra });
const hist = (game, days) => ({ v: HISTORY_VERSION, game, days, pending: null });

for (const manifest of games) {
  const g = manifest.id;
  await test(`[${g}] solo victorias, la más reciente primero, y la primera marcada`, () => {
    const h = hist(g, {
      '2026-12-08': day('lost', '2026-12-08', team(), { dayNumber: 7, streak: 5 }),
      '2026-12-09': day('won', '2026-12-09', team(), { dayNumber: 8, streak: 6 }),
      '2026-12-10': day('lost', '2026-12-10', team(), { end: 'abandoned', dayNumber: 9, streak: 7 }),
      '2026-12-11': day('won', '2026-12-11', team(), { dayNumber: 10, streak: 8 }),
      '2026-12-12': day('won', '2026-12-12'), // guardado sin número ni racha
    });
    const stats = { wins: 7, losses: 4, winStreak: 2, dayStreak: 9, lastPlayed: '2026-12-12', lastResult: 'won', pending: null };
    const hof = hallOfFame(normalizeHistory(h, g), manifest, stats);
    assert.deepEqual(hof.entries.map((e) => e.date), ['2026-12-12', '2026-12-11', '2026-12-09']);
    // 7 victorias en los contadores y 3 en el historial, que no empieza en el primer combate:
    // no se sabe cuál fue la primera, así que no se marca ninguna.
    assert.deepEqual(hof.entries.map((e) => e.firstWin), [false, false, false]);
    assert.equal(hof.since, '2026-12-08');
    assert.equal(hof.countedWins, 7);
    assert.equal(hof.withoutTeam, 4, 'victorias de los contadores sin equipo registrado');
    // DÍA N y racha: los guardados en el día de la victoria; sin ellos, null (no se calculan).
    assert.deepEqual(hof.entries.map((e) => e.dayNumber), [null, 10, 8]);
    assert.deepEqual(hof.entries.map((e) => e.streak), [null, 8, 6]);
    // Equipo listo para mostrar, con sprite.
    const view = hof.entries[0].team;
    assert.equal(view.length, 6);
    assert.ok(view.every((m) => m.sprite && m.species && m.reader === teamReaderForDay({}, manifest)));
  });

  await test(`[${g}] tarjeta: juego, fecha, equipo 2×3, @ y racha; nunca una derrota`, () => {
    const h = hist(g, { '2026-12-11': day('lost', '2026-12-11'), '2026-12-12': day('won', '2026-12-12', team(), { dayNumber: 2, streak: 2 }) });
    const hof = hallOfFame(h, manifest, { wins: 1, losses: 1, dayStreak: 2, lastPlayed: '2026-12-12' });
    const model = cardModel(hof.entries[0], { game: { id: g, name: manifest.name, boss: manifest.client.bossLabel }, instagram: 'hortelano.fan' });
    assert.equal(model.title, manifest.name.toUpperCase());
    assert.equal(model.boss, manifest.client.bossLabel.toUpperCase());
    assert.equal(model.banner, 'DÍA 2');
    assert.equal(model.date, '12 DIC 2026');
    assert.equal(model.instagram, '@hortelano.fan');
    assert.equal(model.streak, 'RACHA DE DÍAS: 2');
    assert.equal(model.team.length, 6);
    assert.ok(model.team.every((m) => m.name && m.sprite && m.level === 'NV. 100'));
    assert.equal(model.filename, `hortelanos-daily-${g}-2026-12-12.png`);
    assert.equal(hof.entries.length, 1, 'la derrota no tiene tarjeta');
  });
}

await test('días sin equipo: salen en el Hall of Fame pero no tienen tarjeta; sin @ ni racha no se inventan', () => {
  const manifest = games[0];
  const h = hist(manifest.id, { '2026-12-12': day('won', '2026-12-12', null, { teamSource: null }) });
  const hof = hallOfFame(h, manifest, null);
  assert.equal(hof.entries.length, 1);
  assert.equal(hof.entries[0].team, null);
  assert.equal(hof.entries[0].dayNumber, null, 'sin stats no se sabe el número de combate');
  assert.equal(cardModel(hof.entries[0], { game: { id: manifest.id, name: manifest.name } }), null);
  const withTeam = hallOfFame(hist(manifest.id, { '2026-12-12': day('won', '2026-12-12') }), manifest, null);
  const model = cardModel(withTeam.entries[0], { game: { id: manifest.id, name: manifest.name } });
  assert.equal(model.banner, 'VICTORIA');
  assert.equal(model.instagram, null);
  assert.equal(model.streak, null, 'sin racha guardada no se inventa');
});

await test('historial vacío o sin victorias: lista vacía y todas las victorias de los contadores sin equipo', () => {
  const manifest = games[0];
  const hof = hallOfFame(hist(manifest.id, { '2026-12-12': day('lost', '2026-12-12') }), manifest, { wins: 3, losses: 1 });
  assert.deepEqual(hof.entries, []);
  assert.equal(hof.withoutTeam, 3);
});

await test('dayNumber y streak se guardan solo si son enteros positivos', () => {
  const n = normalizeHistory(hist('dailyred', {
    '2026-12-01': day('won', '2026-12-01', team(), { dayNumber: 3, streak: 2 }),
    '2026-12-02': day('won', '2026-12-02', team(), { dayNumber: 0, streak: -1 }),
    '2026-12-03': day('won', '2026-12-03', team(), { dayNumber: '4', streak: 1.5 }),
  }), 'dailyred');
  assert.equal(n.days['2026-12-01'].dayNumber, 3);
  assert.equal(n.days['2026-12-01'].streak, 2);
  for (const d of ['2026-12-02', '2026-12-03']) {
    assert.equal('dayNumber' in n.days[d], false, d);
    assert.equal('streak' in n.days[d], false, d);
  }
});

await test('formato: 1080×1920 (9:16) por escala entera, paleta de colores GBA (múltiplos de 8), fecha y archivo', () => {
  assert.equal(CARD_W * CARD_SCALE, 1080);
  assert.equal(CARD_H * CARD_SCALE, 1920);
  assert.ok(Number.isInteger(CARD_SCALE));
  for (const [name, hex] of Object.entries(PAL)) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    for (const c of [r, g, b]) assert.ok(c % 8 === 0 || c === 0xf8, `${name} ${hex}: no es un color de 5 bits`);
  }
  assert.ok(Object.keys(PAL).length <= 16, 'paleta corta');
  assert.equal(cardDate('2026-01-05'), '5 ENE 2026');
  assert.equal(cardFileName('dailyred', '2026-12-12'), 'hortelanos-daily-dailyred-2026-12-12.png');
});

const font = await import('../runner/pixel-font.js');
const namesData = await import('../runner/legacy/names-es-data.js');

await test('fuente de píxeles: glifos de 9 filas del mismo ancho, y todos los nombres de especie de los cuatro juegos se pueden escribir', () => {
  for (const ch of ' ABCDEFGHIJKLMNÑOPQRSTUVWXYZÁÉÍÓÚÜ0123456789.,:\'!?¡¿-/_()+@#♀♂▸') {
    assert.ok(font.hasGlyph(ch), `sin glifo: ${ch}`);
  }
  const species = [];
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    for (const [k, v] of Object.entries(o)) {
      if (k === 'species' && v && typeof v === 'object') species.push(...Object.values(v));
      else walk(v);
    }
  };
  walk(namesData);
  assert.ok(species.length > 800, `pocas especies: ${species.length}`);
  for (const name of species) for (const ch of name) assert.ok(font.hasGlyph(ch), `${name}: sin glifo para «${ch}»`);
  assert.deepEqual(font.glyphProblems(), []);
  assert.equal(font.textWidth('A'), 5);
  assert.equal(font.textWidth('AB'), 11); // 1 píxel entre letras
  assert.equal(font.textWidth('@elhortelanoo'), font.textWidth('@ELHORTELANOO'));
  // El nombre más largo cabe en su celda de la rejilla (121 px).
  const longest = Math.max(...species.map((n) => font.textWidth(n)));
  assert.ok(longest <= 116, `nombre demasiado ancho: ${longest}`);
});

// --- Ampliaciones del paso 10: sala de fondo, entrenador derrotado y sello.

/** Ancho, alto y tipo de color de un PNG (cabecera IHDR). */
function pngInfo(path) {
  const b = readFileSync(new URL(`../runner/${path}`, import.meta.url));
  assert.equal(b.subarray(1, 4).toString('ascii'), 'PNG', path);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), colorType: b[25], bytes: b };
}
const runnerFile = (path) => existsSync(new URL(`../runner/${path}`, import.meta.url));
const roomSource = JSON.parse(readFileSync(new URL('../runner/backgrounds/hall-of-fame/SOURCE.json', import.meta.url), 'utf8'));
const trainerSource = JSON.parse(readFileSync(new URL('../runner/sprites/trainers/SOURCE.json', import.meta.url), 'utf8'));

for (const manifest of games) {
  const g = manifest.id;
  await test(`[${g}] imagen del entrenador: extraída, 64×64 con transparencia y con su origen registrado`, () => {
    const pic = trainerPicFor(g);
    assert.ok(pic, 'cada daily del catálogo tiene la imagen de su jefe');
    assert.ok(runnerFile(pic), pic);
    const info = pngInfo(pic);
    assert.deepEqual([info.width, info.height], [64, 64]);
    assert.equal(info.colorType, 6, 'RGBA: el color 0 del juego va transparente');
    const src = trainerSource.files[`${g}.png`];
    assert.ok(src?.pic && src?.source && src?.rom, 'SOURCE.json: qué imagen, de dónde y cómo se comprobó con la ROM');
  });

  await test(`[${g}] sala de fondo: la de la ROM, o anotada como pendiente; nunca otra inventada`, () => {
    const room = hofRoomFor(g);
    if (room) {
      assert.ok(runnerFile(room.path), room.path);
      const info = pngInfo(room.path);
      assert.deepEqual([info.width, info.height], [room.width, room.height]);
      assert.ok(roomSource.files[room.path.split('/').pop()], 'SOURCE.json registra la sala');
    } else {
      assert.ok(roomSource.missing?.[g], 'sin sala: SOURCE.json dice qué falta');
    }
  });

  await test(`[${g}] la tarjeta lleva entrenador, sala (si la hay) y el logo original`, () => {
    const model = cardModel({ date: '2026-12-12', firstWin: true, streak: 3, dayNumber: 5, team: [{ species: 'X', level: 50, sprite: null }] }, { game: { id: g, name: g, boss: 'B' } });
    assert.equal(model.trainer, trainerPicFor(g));
    assert.deepEqual(model.room, hofRoomFor(g));
    assert.deepEqual(model.stamp, STAMP);
  });
}

await test('daily nuevo sin imágenes extraídas: sin entrenador ni sala (fondo liso)', () => {
  assert.equal(trainerPicFor('dailynuevo'), null);
  assert.equal(hofRoomFor('dailynuevo'), null);
});

await test('salas: Red → Rojo Fuego, Gold → Oro, Steven → Esmeralda, Cintia → Platino', () => {
  assert.equal(hofRoomFor('dailyred')?.key, 'firered');
  assert.equal(hofRoomFor('dailygold')?.key, 'gold');
  assert.equal(hofRoomFor('dailysteven')?.key, 'emerald');
  assert.equal(hofRoomFor('dailycintia')?.key, 'platinum');
  assert.deepEqual([HOF_ROOMS.platinum.width, HOF_ROOMS.platinum.height], [256, 192], 'pantalla de arriba de la DS a 1×');
  assert.ok(HOF_ROOMS.firered.path.includes('pokefirered'));
  assert.ok(HOF_ROOMS.gold.path.includes('pokegold'));
  assert.ok(HOF_ROOMS.emerald.path.includes('pokeemerald'));
});

await test('sala de Cintia: el Hall of Fame usa la captura; la imagen sin personajes es solo de la tarjeta del menú', () => {
  assert.equal(hofRoomFor('dailycintia').path, 'backgrounds/hall-of-fame/platino-captura.png');
  const card = pngInfo('backgrounds/hall-of-fame/platino-tarjeta.png');
  assert.deepEqual([card.width, card.height], [HOF_ROOMS.platinum.width, HOF_ROOMS.platinum.height]);
  assert.equal(createHash('sha256').update(card.bytes).digest('hex'), roomSource.files['platino-tarjeta.png'].sha256);
});

await test('salas: el mismo factor entero para todas, y a ese factor cubren el ancho de la tarjeta', () => {
  assert.ok(Number.isInteger(ROOM_SCALE) && ROOM_SCALE >= 1);
  for (const [key, room] of Object.entries(HOF_ROOMS)) {
    assert.ok(room.width * ROOM_SCALE >= CARD_W, `${key}: ${room.width}×${ROOM_SCALE} no cubre ${CARD_W}`);
  }
});

await test('oscurecido de la sala: colores de 5 bits y siempre más cerca del azul de la tarjeta', () => {
  for (const c of [[0, 0, 0], [248, 248, 248], [104, 168, 144], [255, 255, 255]]) {
    const d = darkenColor(c);
    for (const v of d) assert.equal(v % 8, 0, `${c} → ${d}`);
    const base = [0x20, 0x30, 0x50];
    const dist = (a) => a.reduce((sum, v, i) => sum + Math.abs(v - base[i]), 0);
    assert.ok(dist(d) <= dist(c), `${c} → ${d}`);
  }
});

await test('pegatina: es el logo del menú, con transparencia y resolución de sobra para no ampliarlo', () => {
  assert.ok(runnerFile(STAMP.path));
  const menu = /class="brand-logo" src="([^"]+)"/.exec(readFileSync(new URL('../shell/index.html', import.meta.url), 'utf8'))?.[1];
  assert.equal(STAMP.path, `../shell/${menu}`);
  const info = pngInfo(STAMP.path);
  assert.equal(info.colorType, 6, 'RGBA');
  assert.ok(info.height >= STAMP.height * CARD_SCALE * 2, `${info.height} px para ${STAMP.height * CARD_SCALE}`);
});

await test('pegatina: se pega al final, ya a 1080×1920, y el suavizado es solo suyo', () => {
  const src = readFileSync(new URL('../runner/share-card.js', import.meta.url), 'utf8');
  const draw = src.slice(src.indexOf('export async function renderShareCard'));
  assert.ok(draw.indexOf('drawSticker(octx') > draw.indexOf('octx.drawImage(low'), 'después de ampliar');
  assert.match(draw, /octx\.imageSmoothingEnabled = false/);
  assert.ok(!draw.includes('imageSmoothingEnabled = true'));
});

await test('sello del rival: sin giro ni desgaste es el mismo dibujo; el desgaste quita píxeles, es fijo por fecha y no añade colores', () => {
  const w = 20; const h = 20;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) { data.set(i % 3 ? [248, 208, 48, 255] : [16, 24, 32, 255], i * 4); }
  const src = { width: w, height: h, data };
  const count = (px) => { let n = 0; for (let i = 3; i < px.data.length; i += 4) if (px.data[i]) n += 1; return n; };
  const flat = stampPixels(src, 0, 1, 0);
  assert.equal(count(flat), w * h, 'sin giro ni desgaste no se pierde nada');
  const worn = stampPixels(src, 7, 20261212, 0.2);
  assert.ok(count(worn) < count(stampPixels(src, 7, 20261212, 0)), 'el desgaste quita píxeles');
  assert.deepEqual(worn.data, stampPixels(src, 7, 20261212, 0.2).data, 'mismo día, mismo desgaste');
  assert.notDeepEqual(worn.data, stampPixels(src, 7, 20261213, 0.2).data, 'otro día, otro desgaste');
  const colors = new Set();
  for (let i = 0; i < worn.data.length; i += 4) if (worn.data[i + 3]) colors.add(`${worn.data[i]},${worn.data[i + 1]},${worn.data[i + 2]}`);
  assert.deepEqual([...colors].sort(), ['16,24,32', '248,208,48'], 'solo colores del logo (vecino más próximo)');
  for (let i = 0; i < 100; i += 1) { const n = wearNoise(i, i * 3, 7); assert.ok(n >= 0 && n < 1); }
});

await test('firma fija @ELHORTELANOO junto al sello: siempre; el @ del jugador aparte y sin repetir', () => {
  const entry = { date: '2026-12-12', streak: 2, dayNumber: 3, team: [{ species: 'X', level: 5, sprite: null }] };
  const game = { id: 'dailyred', name: 'Daily Red', boss: 'Red' };
  assert.equal(SERIES_HANDLE, '@ELHORTELANOO');
  const other = cardModel(entry, { game, instagram: 'otra_persona' });
  assert.deepEqual([other.series, other.instagram], ['@ELHORTELANOO', '@otra_persona']);
  const none = cardModel(entry, { game, instagram: null });
  assert.deepEqual([none.series, none.instagram], ['@ELHORTELANOO', null], 'sin @: solo la firma');
  for (const same of ['elhortelanoo', 'ElHortelanoo', '@elhortelanoo']) {
    const m = cardModel(entry, { game, instagram: same });
    assert.deepEqual([m.series, m.instagram], ['@ELHORTELANOO', null], `«${same}» no se repite`);
  }
});

await test('el @ del jugador cabe a la izquierda del sello: grande si cabe, si no pequeño y recortado', async () => {
  const { textWidth } = await import('../runner/pixel-font.js');
  assert.equal(fitHandle('@ana', FOOT_W).scale, 2);
  const mid = fitHandle('@JUGADOR_PRUEBA', FOOT_W);
  assert.deepEqual([mid.text, mid.scale], ['@JUGADOR_PRUEBA', 1]);
  const longest = fitHandle(`@${'W'.repeat(30)}`, FOOT_W);
  assert.deepEqual([longest.text, longest.scale], [`@${'W'.repeat(30)}`, 1], 'el de 30 caracteres sale entero');
  const L = cardLayout(pngInfo(STAMP.path));
  for (const ch of 'abcdefghijklmnopqrstuvwxyz0123456789._') {
    const h = fitHandle(`@${ch.repeat(30)}`, FOOT_W);
    assert.equal(h.text.length, 31, `«${ch}» ×30 sin cortar`);
    const w = footPlateW(h);
    assert.ok(textWidth(h.text) * h.scale < w, 'dentro del panel');
    assert.ok(Math.round(FOOT_X - w / 2) >= 0 && FOOT_X + w / 2 + 1 <= L.stampLeft, 'el panel ni se sale ni llega al logo');
  }
  assert.equal(footPlateW(mid), FOOT_W + 12, 'con un @ normal el panel no cambia');
  assert.ok(L.stampTop > L.lastPlateBottom, `el sello (y ${L.stampTop}) no tapa el nombre del sexto Pokémon (hasta y ${L.lastPlateBottom})`);
  assert.ok(L.stampRight <= CARD_W, 'el logo cabe en la tarjeta');
  assert.ok(L.stampBottom <= L.seriesY + 2, `el logo (hasta y ${L.stampBottom}) no tapa la firma (sus letras empiezan 2 px bajo y ${L.seriesY})`);
  assert.ok(L.seriesY + 9 <= CARD_H, 'la firma cabe debajo');
  assert.ok(FOOT_X - FOOT_W / 2 - 6 >= 0, 'ni se sale por la izquierda');
});

for (const manifest of games) {
  const g = manifest.id;
  await test(`[${g}] «1.ª victoria» solo si de verdad fue la primera`, () => {
    // El historial empieza en el primer combate (dayNumber 1): la primera victoria es la de verdad.
    const fromStart = normalizeHistory(hist(g, {
      '2026-12-01': day('lost', '2026-12-01', team(), { dayNumber: 1, streak: 1 }),
      '2026-12-02': day('won', '2026-12-02', team(), { dayNumber: 2, streak: 2 }),
      '2026-12-03': day('won', '2026-12-03', team(), { dayNumber: 3, streak: 3 }),
    }), g);
    assert.deepEqual(hallOfFame(fromStart, manifest, { wins: 9 }).entries.map((e) => e.firstWin), [false, true]);
    // Sin dayNumber, pero los contadores tienen las mismas victorias que el historial.
    const same = normalizeHistory(hist(g, { '2026-12-05': day('won', '2026-12-05', team()), '2026-12-06': day('won', '2026-12-06', team()) }), g);
    assert.deepEqual(hallOfFame(same, manifest, { wins: 2 }).entries.map((e) => e.firstWin), [false, true]);
    // Jugador con 40 victorias antes del historial (día migrado desde las stats, sin equipo).
    const veteran = normalizeHistory(hist(g, { '2026-12-05': day('won', '2026-12-05') }), g);
    assert.deepEqual(hallOfFame(veteran, manifest, { wins: 40 }).entries.map((e) => e.firstWin), [false]);
    assert.deepEqual(hallOfFame(veteran, manifest, null).entries.map((e) => e.firstWin), [false], 'sin contadores no se sabe');
  });
}

await test('cabecera: el nombre del daily y el jefe se ajustan al hueco, con o sin entrenador, en cualquier daily', async () => {
  const { textWidth } = await import('../runner/pixel-font.js');
  for (const hasTrainer of [true, false]) {
    const box = headerTextBox(hasTrainer);
    assert.ok(box.cx - box.w / 2 >= 30 && box.cx + box.w / 2 <= CARD_W - 30, 'dentro del panel');
    if (hasTrainer) assert.ok(box.cx - box.w / 2 >= 78, 'no pisa al entrenador');
    const names = [...games.map((m) => m.name), 'Daily Emerald Battle Frontier Extended', 'X'.repeat(60)];
    const bosses = [...games.map((m) => m.client.bossLabel), 'Campeona de la Liga Pokémon de Teselia', 'W'.repeat(60)];
    for (const n of names) {
      for (const b of bosses) {
        // El mismo modelo que dibuja la tarjeta, para un daily inventado.
        const model = cardModel({ date: '2026-12-13', team: [{ species: 'X', level: 5, sprite: null }] }, { game: { id: 'dailynuevo', name: n, boss: b } });
        const h = headerLines(model, hasTrainer);
        for (const line of [h.title, h.versus, h.date]) {
          assert.ok(textWidth(line.text) * line.scale <= box.w, `«${line.text}» cabe (${hasTrainer ? 'con' : 'sin'} entrenador)`);
        }
      }
    }
  }
  // Los cuatro dailies de hoy caben enteros, sin recortar.
  for (const m of games) {
    const model = cardModel({ date: '2026-12-13', team: [{ species: 'X', level: 5, sprite: null }] }, { game: { id: m.id, name: m.name, boss: m.client.bossLabel } });
    const h = headerLines(model, true);
    assert.deepEqual([h.title.text, h.title.scale], [m.name.toUpperCase(), 2]);
    assert.equal(h.versus.text, `VICTORIA CONTRA ${m.client.bossLabel.toUpperCase()}`);
  }
  // El dibujo usa headerLines (no escribe el título a mano).
  const src = readFileSync(new URL('../runner/share-card.js', import.meta.url), 'utf8');
  const draw = src.slice(src.indexOf('export async function renderShareCard'));
  assert.ok(draw.includes('headerLines(model'), 'renderShareCard usa headerLines');
  assert.ok(!/text\(model\.title/.test(draw) && !/VICTORIA CONTRA \$\{model\.boss\}/.test(draw), 'sin título sin ajustar');
});

await test('la pantalla del Hall of Fame pasa los errores de lectura a los avisos', () => {
  const src = readFileSync(new URL('../shell/hall-of-fame-ui.js', import.meta.url), 'utf8');
  assert.match(src, /diskError: all\[g\.id\]\?\.diskError/);
  assert.match(src, /blocked: all\[g\.id\]\?\.blocked/);
  assert.match(src, /readWarnings\(/);
  const html = readFileSync(new URL('../shell/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="hof-warning"/);
});

// Turnos y Pokémon en pie de la tarjeta.
const { battleLine, footerLayout } = await import('../runner/share-card.js');
const { winFinal } = await import('../runner/hall-of-fame.js');
const { textWidth, fontText } = await import('../runner/pixel-font.js');
const full = (alive = 6, n = 6) => Array.from({ length: n }, (_, i) => ({ hp: i < alive ? 50 : 0, max: 300 }));

for (const manifest of games) {
  const g = manifest.id;
  await test(`[${g}] los turnos y los PS del día llegan a la tarjeta, también en modo llorón`, () => {
    const final = { turns: 12, hp: full(5) };
    const won = day('won', '2026-12-12', team(), { final });
    const h = normalizeHistory(hist(g, { '2026-12-11': day('won', '2026-12-11'), '2026-12-12': won, '2026-12-12#lloron': won }), g);
    const game = { id: g, name: g };
    for (const mode of ['daily', 'lloron']) {
      const [entry] = hallOfFame(h, manifest, null, { mode }).entries;
      assert.deepEqual(winFinal(h, entry.date, entry.mode), final, mode);
      assert.equal(cardModel(entry, { game, final: winFinal(h, entry.date, entry.mode) }).battle, '12 TURNOS · 5/6 EN PIE', mode);
    }
    const [, old] = hallOfFame(h, manifest, null).entries;
    assert.equal(winFinal(h, old.date, old.mode), null);
    assert.ok(!('battle' in cardModel(old, { game, final: null })), 'sin datos, el modelo es el de siempre');
  });
}

await test('línea de la tarjeta: solo con los dos datos; en pie, con los PS de todo el equipo', () => {
  const six = team();
  assert.equal(battleLine({ final: { turns: 12, hp: full() }, team: six }), '12 TURNOS · 6/6 EN PIE');
  assert.equal(battleLine({ final: { turns: 1, hp: full(2, 3) }, team: team([6, 9, 3]) }), '1 TURNO · 2/3 EN PIE');
  assert.equal(battleLine({ final: { turns: 12, hp: null }, team: six }), null);
  assert.equal(battleLine({ final: { turns: null, hp: full() }, team: six }), null);
  const gap = full(); gap[3] = null;
  assert.equal(battleLine({ final: { turns: 7, hp: gap }, team: six }), null);
  assert.equal(battleLine({ final: { turns: null, hp: gap }, team: six }), null);
  assert.equal(battleLine({ final: { turns: 7, hp: full(4, 4) }, team: six }), null, 'faltan Pokémon: no se cuenta');
  assert.equal(battleLine({ final: null, team: six }), null);
  assert.equal(battleLine({ team: six }), null);
  for (const f of ['runner/app.js', 'shell/hall-of-fame-ui.js']) {
    assert.match(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /final: winFinal\(/, f);
  }
});

await test('pie: sin datos queda como siempre; con ellos no pisa la ventana, la marca ni el sello', () => {
  const { winY, winH, stampLeft } = cardLayout();
  const windowBottom = winY + winH;
  for (const instagram of [null, '@alguien']) {
    for (const streak of [null, 'RACHA DE DÍAS: 365']) {
      const plain = footerLayout({ instagram, streak, battle: null });
      const content = (instagram ? 20 : 0) + (streak ? 9 : 0);
      assert.deepEqual(plain, { y: windowBottom + 10, plateTop: windowBottom + 6, plateH: content + 8, empty: !content });
      const f = footerLayout({ instagram, streak, battle: '255 TURNOS · 6/6 EN PIE' });
      assert.ok(f.plateTop >= windowBottom + 2, 'bajo la ventana');
      assert.ok(f.plateTop + f.plateH <= CARD_H - 15, 'encima de la marca');
      assert.ok(f.y + content + 9 <= f.plateTop + f.plateH, 'las líneas, dentro del panel');
    }
  }
  const widest = '255 TURNOS · 6/6 EN PIE';
  assert.ok(textWidth(widest) <= FOOT_W && FOOT_X + FOOT_W / 2 + 6 < stampLeft);
  assert.ok(!fontText(widest).includes('?'), 'todos los signos tienen glifo');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
