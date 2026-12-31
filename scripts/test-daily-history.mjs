#!/usr/bin/env node
/**
 * Unit tests for runner/history.js (historial por día), sobre los cuatro dailies.
 * Run: node scripts/test-daily-history.mjs
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const {
  HISTORY_VERSION,
  HistoryError,
  historyKeyFor,
  emptyHistory,
  normalizeHistory,
  normalizeTeam,
  addDay,
  completeTeam,
  mergeHistory,
  migrateFromStats,
  historySince,
  isValidDate,
  setPending,
  completePendingTeam,
  recordDay,
} = await import('../runner/history.js');
const { settleAbandonedGame } = await import('../runner/daily.js');
const { previewTeamForSeed } = await import('../runner/team-preview.js');
const { configureDaily, dailySeed } = await import('../runner/daily.js');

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

// Los cuatro dailies salen de games/*, así un juego nuevo entra en los tests solo.
const gamesDir = new URL('../games/', import.meta.url);
const manifests = readdirSync(gamesDir, { withFileTypes: true }).filter((d) => d.name !== 'mundodecampeones')
  .filter((d) => d.isDirectory())
  .map((d) => JSON.parse(readFileSync(new URL(`${d.name}/game.manifest.json`, gamesDir), 'utf8')));
const EXPECTED_GAMES = ['dailycintia', 'dailygold', 'dailyred', 'dailysteven'];

// Equipo de ejemplo con la forma que guardará cada vía.
function sampleTeam(manifest, date) {
  if (manifest.protocolId === 'dailyred-conf-v2+status-v1') {
    configureDaily({ statsKey: manifest.client.statsKey, seedPrefix: manifest.client.seedPrefix });
    // Datos parciales a propósito: nivel y "sin objeto" conocidos, movimientos no leídos.
    const team = previewTeamForSeed(dailySeed(date), manifest.id).map((m) => ({
      id: m.id, level: 100, item: false, moves: null, personality: null, otId: null, shiny: null,
    }));
    return { team, teamSource: 'preview' };
  }
  // Steven / Cintia: especies de pokeemerald-expansion (otra numeración). Esquema v2: solo ids.
  const mon = (id, item) => ({
    id, level: 100, item, moves: [89, 94], personality: 0xDEADBEEF - id, otId: 0x0000D41D, shiny: id === 376,
  });
  const team = [mon(376, 472), mon(227, false), mon(306, 442), mon(346, false), mon(348, 527), mon(344, false)];
  return { team, teamSource: 'rom' };
}

const day = (overrides = {}) => ({
  result: 'won', end: 'battle', at: 1_000, content: '0.1.0', team: null, teamSource: null, ...overrides,
});

await test('games/* contiene los cuatro dailies', () => {
  assert.deepEqual(manifests.map((m) => m.id).sort(), EXPECTED_GAMES);
});

await test('isValidDate rechaza fechas imposibles', () => {
  assert.equal(isValidDate('2026-12-12'), true);
  assert.equal(isValidDate('2026-02-30'), false);
  assert.equal(isValidDate('2026-1-01'), false);
  assert.equal(isValidDate(20261212), false);
});

await test('historyKeyFor: client.historyKey tiene prioridad', () => {
  assert.equal(
    historyKeyFor({ id: 'dailyx', client: { statsKey: 'hortelano:dailyx:stats', historyKey: 'h:x:hist' } }),
    'h:x:hist',
  );
});

await test('historyKeyFor: sin statsKey usa el id; clave inválida lanza', () => {
  assert.equal(historyKeyFor({ id: 'dailynuevo', client: {} }), 'hortelano:dailynuevo:history');
  assert.throws(() => historyKeyFor({ id: 'x', client: { historyKey: 'mal/clave' } }), HistoryError);
});

await test('normalizeTeam: rechaza equipos mal formados en vez de recortarlos', () => {
  assert.equal(normalizeTeam([]), null);
  assert.equal(normalizeTeam(new Array(7).fill({ id: 1 })), null);
  assert.equal(normalizeTeam([{ id: 1 }, { id: 0 }]), null);
  assert.deepEqual(normalizeTeam([{ id: 25 }]), [{
    id: 25, level: null, item: null, moves: null, personality: null, otId: null, shiny: null,
  }]);
  const [s1, s2, s3] = normalizeTeam([{ id: 1, shiny: true }, { id: 2, shiny: false }, { id: 3, shiny: 1 }]);
  assert.deepEqual([s1.shiny, s2.shiny, s3.shiny], [true, false, null]); // solo booleanos
});

await test('normalizeTeam: personalidad e id de entrenador solo si son u32 válidos (0 vale; no se inventan)', () => {
  const [ok] = normalizeTeam([{ id: 1, personality: 0, otId: 0xFFFFFFFF }]);
  assert.equal(ok.personality, 0);
  assert.equal(ok.otId, 0xFFFFFFFF);
  for (const bad of [-1, 0x100000000, 1.5, '123', NaN, null, undefined, {}]) {
    const [mon] = normalizeTeam([{ id: 1, personality: bad, otId: bad }]);
    assert.equal(mon.personality, null, `personality ${String(bad)}`);
    assert.equal(mon.otId, null, `otId ${String(bad)}`);
  }
});

await test('v1 → v2: ids fuera de los objetos, nombres e icono a legacy, nada se pierde', () => {
  const old = { v: 1, game: 'x', days: {
    '2026-12-01': { result: 'won', end: 'battle', at: 1, content: '0.2.1', teamSource: 'rom', team: [
      { id: 376, name: 'Absol', icon: 376, level: 100, item: { id: 187, name: 'Kings Rock' },
        moves: [{ id: 13, name: 'Razor Wind' }, { id: 290, name: '#290' }], personality: 5, otId: 7 },
      { id: 6, name: 'Charizard', icon: 6, level: 100, item: false, moves: null }, // antes de 6b
      { id: 9, name: '#9', icon: null, level: null, item: null, moves: null },      // sin nada que guardar
    ] },
  }, pending: { date: '2026-12-02', at: 3, content: null, teamSource: 'rom', team: [{ id: 1, name: 'Bulbasaur', icon: 1, item: { id: 200, name: 'Leftovers' }, moves: [{ id: 33, name: 'Tackle' }] }] } };
  const h = normalizeHistory(old, 'x');
  assert.equal(h.v, 2);
  const [absol, charizard, nine] = h.days['2026-12-01'].team;
  assert.deepEqual(absol, {
    id: 376, level: 100, item: 187, moves: [13, 290], personality: 5, otId: 7, shiny: null,
    legacy: { name: 'Absol', icon: 376, item: 'Kings Rock', moves: ['Razor Wind', null] }, // «#290» era un hueco
  });
  assert.deepEqual(charizard, {
    id: 6, level: 100, item: false, moves: null, personality: null, otId: null, shiny: null,
    legacy: { name: 'Charizard', icon: 6, item: null, moves: null },
  });
  assert.equal('legacy' in nine, false);
  assert.equal(h.days['2026-12-01'].rom, null); // no se sabía: no se inventa
  assert.deepEqual(h.pending.team[0], {
    id: 1, level: null, item: 200, moves: [33], personality: null, otId: null, shiny: null,
    legacy: { name: 'Bulbasaur', icon: 1, item: 'Leftovers', moves: ['Tackle'] },
  });
  // Releer lo ya migrado no cambia nada (v2 → v2).
  assert.deepEqual(normalizeHistory(JSON.parse(JSON.stringify(h)), 'x'), h);
});

await test('v2: legacy solo se conserva si trae algo; rom solo si es un SHA-256', () => {
  const [mon] = normalizeTeam([{ id: 1, legacy: { name: '#1', icon: null, item: null, moves: [null] } }]);
  assert.equal('legacy' in mon, false);
  const rom = 'a'.repeat(64);
  const h = normalizeHistory({ v: 2, game: 'x', days: {
    '2026-12-01': { result: 'won', rom },
    '2026-12-02': { result: 'won', rom: 'no-es-un-hash' },
  } }, 'x');
  assert.equal(h.days['2026-12-01'].rom, rom);
  assert.equal(h.days['2026-12-02'].rom, null);
});

await test('normalizeTeam: guarda lo que se pudo leer y deja en null lo demás, sin rellenar', () => {
  const [mon] = normalizeTeam([{
    id: 6, level: 100,
    item: 0,          // id 0 no es un objeto: no se sabe
    moves: [53, 0],   // un movimiento roto: no se guardan a medias
  }]);
  assert.equal(mon.level, 100);
  assert.equal(mon.item, null);
  assert.equal(mon.moves, null);
  const [other] = normalizeTeam([{ id: 6, level: 0, item: false, moves: new Array(5).fill(1) }]);
  assert.equal(other.level, null);
  assert.equal(other.item, false);
  assert.equal(other.moves, null);
  const [full] = normalizeTeam([{ id: 6, item: 168, moves: [53] }]);
  assert.equal(full.item, 168);
  assert.deepEqual(full.moves, [53]);
  // Un objeto o movimiento en formato v1 dentro de un historial v2 no se cuela.
  const [mixed] = normalizeTeam([{ id: 6, item: { id: 168, name: 'Restos' }, moves: [{ id: 53 }] }]);
  assert.equal(mixed.item, null);
  assert.equal(mixed.moves, null);
});

await test('rom viaja con el equipo: pendiente → día, lectura tardía y fusión', () => {
  const rom = 'b'.repeat(64);
  const team = [{ id: 1, level: 100, item: false, moves: [33] }];
  // Pendiente con equipo y rom → el día los hereda.
  let h = setPending(emptyHistory('x'), '2026-12-01', { at: 1, team, teamSource: 'rom', rom }).history;
  h = recordDay(h, '2026-12-01', { result: 'won', end: 'battle', at: 2 }).history;
  assert.equal(h.days['2026-12-01'].rom, rom);
  // Pendiente sin equipo, lectura tardía con rom.
  h = setPending(h, '2026-12-02', { at: 3 }).history;
  assert.equal(h.pending.rom, null);
  h = completePendingTeam(h, '2026-12-02', team, 'rom', rom).history;
  assert.equal(h.pending.rom, rom);
  // Día sin equipo completado después (respaldo).
  h = recordDay(h, '2026-12-03', { result: 'lost', end: 'left', at: 4 }).history;
  h = completeTeam(h, '2026-12-03', team, 'rom', rom).history;
  assert.equal(h.days['2026-12-03'].rom, rom);
  // Fusión: si se copia el equipo del otro intento, también su rom.
  const a = { v: 2, game: 'x', days: { '2026-12-05': day({ at: 1 }) } };
  const b = { v: 2, game: 'x', days: { '2026-12-05': day({ at: 9, team, teamSource: 'rom', rom }) } };
  assert.equal(mergeHistory(a, b).days['2026-12-05'].rom, rom);
});

await test('normalizeHistory: versión más nueva lanza (no se sobrescribe)', () => {
  assert.throws(
    () => normalizeHistory({ v: HISTORY_VERSION + 1, game: 'dailyred', days: {} }, 'dailyred'),
    (err) => err.code === 'newer-version',
  );
});

await test('normalizeHistory: basura o sin v = historial vacío', () => {
  for (const raw of [null, 'x', [], { days: { '2026-12-01': day() } }]) {
    assert.deepEqual(normalizeHistory(raw, 'dailyred'), emptyHistory('dailyred'));
  }
});

await test('mergeHistory: «at» desconocido pierde frente a uno conocido', () => {
  const a = { v: 2, game: 'dailyred', days: { '2026-12-01': day({ end: 'migrated', at: null, result: 'won' }) } };
  const b = { v: 2, game: 'dailyred', days: { '2026-12-01': day({ at: 9_999, result: 'lost' }) } };
  assert.equal(mergeHistory(a, b).days['2026-12-01'].result, 'lost');
  assert.equal(mergeHistory(b, a).days['2026-12-01'].result, 'lost');
});

await test('mergeHistory: conserva «DÍA N» y racha del otro intento si es el mismo combate', () => {
  for (const [first, second] of [['a', 'b'], ['b', 'a']]) {
    const copies = {
      a: { v: 2, game: 'dailyred', days: { '2026-12-01': day({ at: 1 }) } }, // sin dayNumber (gana: empezó antes)
      b: { v: 2, game: 'dailyred', days: { '2026-12-01': day({ at: 2, dayNumber: 1, streak: 1 }) } },
    };
    const merged = mergeHistory(copies[first], copies[second]).days['2026-12-01'];
    assert.deepEqual([merged.at, merged.dayNumber, merged.streak], [1, 1, 1], `${first}+${second}`);
  }
  // Si el ganador ya los tiene, mandan los suyos.
  const a = { v: 2, game: 'dailyred', days: { '2026-12-01': day({ at: 1, dayNumber: 4, streak: 2 }) } };
  const b = { v: 2, game: 'dailyred', days: { '2026-12-01': day({ at: 2, dayNumber: 9, streak: 9 }) } };
  assert.deepEqual([mergeHistory(a, b).days['2026-12-01'].dayNumber, mergeHistory(b, a).days['2026-12-01'].streak], [4, 2]);
  // Combate distinto (otro resultado): no se mezclan.
  const lost = { v: 2, game: 'dailyred', days: { '2026-12-01': day({ at: 2, result: 'lost', dayNumber: 1, streak: 1 }) } };
  const won = { v: 2, game: 'dailyred', days: { '2026-12-01': day({ at: 1 }) } };
  const m = mergeHistory(won, lost).days['2026-12-01'];
  assert.deepEqual([m.result, m.dayNumber ?? null], ['won', null]);
});

await test('mergeHistory: no completa con un equipo de otra versión de contenido', () => {
  const team = [{ id: 1 }];
  const a = { v: 2, game: 'dailyred', days: { '2026-12-01': day({ at: 1, content: '0.2.0' }) } };
  const b = { v: 2, game: 'dailyred', days: { '2026-12-01': day({ at: 2, content: '0.2.1', team, teamSource: 'preview' }) } };
  assert.equal(mergeHistory(a, b).days['2026-12-01'].team, null);
});

for (const manifest of manifests) {
  const game = manifest.id;
  const date = '2026-12-12';
  const { team, teamSource } = sampleTeam(manifest, date);

  await test(`[${game}] clave del historial derivada del manifest y válida para stats.rs`, () => {
    const key = historyKeyFor(manifest);
    assert.equal(key, `hortelano:${game}:history`);
    assert.match(key, /^[A-Za-z0-9:\-_.]{1,128}$/);
    assert.notEqual(key, manifest.client.statsKey);
  });

  await test(`[${game}] addDay guarda el día con equipo y vía`, () => {
    const { history, added } = addDay(emptyHistory(game), date, day({ content: manifest.contentVersion, team, teamSource }));
    assert.equal(added, true);
    assert.equal(history.days[date].team.length, 6);
    assert.equal(history.days[date].teamSource, teamSource);
    assert.equal(history.days[date].content, manifest.contentVersion);
  });

  await test(`[${game}] addDay es idempotente: un solo intento por día`, () => {
    let h = emptyHistory(game);
    h = addDay(h, date, day({ result: 'lost', end: 'left', at: 5 })).history;
    // watchGame vuelve a llamar cada 500 ms; un segundo resultado no cambia nada.
    for (let i = 0; i < 3; i++) {
      const again = addDay(h, date, day({ result: 'won', at: 6 + i }));
      assert.equal(again.added, false);
      assert.equal(again.history, h);
    }
    assert.equal(h.days[date].result, 'lost');
    assert.equal(h.days[date].end, 'left');
  });

  await test(`[${game}] addDay no modifica el historial de entrada`, () => {
    const h = emptyHistory(game);
    addDay(h, date, day());
    assert.deepEqual(h.days, {});
  });

  await test(`[${game}] completeTeam rellena un equipo que faltaba y no sustituye uno guardado`, () => {
    let h = addDay(emptyHistory(game), date, day({ end: 'abandoned' })).history;
    const filled = completeTeam(h, date, team, teamSource);
    assert.equal(filled.changed, true);
    assert.equal(filled.history.days[date].teamSource, teamSource);
    h = filled.history;
    const other = [{ id: 7 }];
    assert.equal(completeTeam(h, date, other, teamSource).changed, false);
    assert.equal(completeTeam(h, '2026-12-13', team, teamSource).changed, false);
    assert.equal(completeTeam(emptyHistory(game), date, team, 'inventado').changed, false);
  });

  await test(`[${game}] normalizeHistory: ida y vuelta por JSON`, () => {
    const h = addDay(emptyHistory(game), date, day({ team, teamSource })).history;
    assert.deepEqual(normalizeHistory(JSON.parse(JSON.stringify(h)), game), h);
  });

  await test(`[${game}] normalizeHistory descarta días inválidos y conserva los buenos`, () => {
    const raw = {
      v: 1,
      game,
      days: {
        [date]: day({ team, teamSource }),
        '2026-02-30': day(),
        'ayer': day(),
        '2026-12-10': { result: 'empate', at: 1 },
        '2026-12-09': day({ at: -1 }),
        '2026-12-07': day({ at: 'ayer' }),
        '2026-12-08': day({ end: 'raro', team: [{ id: 'x' }], teamSource: 'rom' }),
      },
    };
    const h = normalizeHistory(raw, game);
    // Hora mal formada: se conserva el día con at null (no se descarta ni se inventa).
    assert.deepEqual(Object.keys(h.days), ['2026-12-07', '2026-12-08', '2026-12-09', date]);
    assert.equal(h.days['2026-12-09'].at, null);
    assert.equal(h.days['2026-12-07'].at, null);
    assert.equal(h.days['2026-12-09'].result, 'won');
    assert.equal(h.days['2026-12-08'].end, null);
    assert.equal(h.days['2026-12-08'].team, null);
    assert.equal(h.days['2026-12-08'].teamSource, null);
  });

  await test(`[${game}] normalizeHistory rechaza el historial de otro juego`, () => {
    const otherGame = EXPECTED_GAMES.find((g) => g !== game);
    assert.throws(
      () => normalizeHistory({ v: 2, game: otherGame, days: {} }, game),
      (err) => err instanceof HistoryError && err.code === 'wrong-game',
    );
  });

  await test(`[${game}] mergeHistory: unión por fecha, ordenada`, () => {
    const a = addDay(emptyHistory(game), '2026-12-10', day({ at: 1 })).history;
    const b = addDay(emptyHistory(game), '2026-12-09', day({ at: 2, result: 'lost' })).history;
    const merged = mergeHistory(a, b);
    assert.deepEqual(Object.keys(merged.days), ['2026-12-09', '2026-12-10']);
    assert.equal(merged.game, game);
    assert.equal(merged.v, HISTORY_VERSION);
  });

  await test(`[${game}] mergeHistory: mismo día en dos PCs cuenta el primer intento`, () => {
    const first = addDay(emptyHistory(game), date, day({ result: 'lost', at: 100 })).history;
    const second = addDay(emptyHistory(game), date, day({ result: 'won', at: 200, team, teamSource })).history;
    for (const merged of [mergeHistory(first, second), mergeHistory(second, first)]) {
      assert.equal(merged.days[date].result, 'lost');
      assert.equal(merged.days[date].at, 100);
      // Resultado distinto: no se toma prestado el equipo del segundo intento.
      assert.equal(merged.days[date].team, null);
    }
  });

  await test(`[${game}] mergeHistory: mismo resultado completa el equipo que faltaba`, () => {
    const a = addDay(emptyHistory(game), date, day({ at: 100 })).history;
    const b = addDay(emptyHistory(game), date, day({ at: 200, team, teamSource })).history;
    const merged = mergeHistory(a, b);
    assert.equal(merged.days[date].at, 100);
    assert.deepEqual(merged.days[date].team, team);
    assert.equal(merged.days[date].teamSource, teamSource);
  });

  await test(`[${game}] mergeHistory es idempotente`, () => {
    const a = addDay(emptyHistory(game), date, day({ team, teamSource })).history;
    assert.deepEqual(mergeHistory(a, a), a);
    assert.deepEqual(mergeHistory(mergeHistory(a, emptyHistory(game)), a), a);
  });

  await test(`[${game}] mergeHistory rechaza juegos distintos`, () => {
    const otherGame = EXPECTED_GAMES.find((g) => g !== game);
    assert.throws(() => mergeHistory(emptyHistory(game), emptyHistory(otherGame)), HistoryError);
  });

  await test(`[${game}] migrateFromStats crea solo el último día, sin hora`, () => {
    const stats = { wins: 40, losses: 12, lastPlayed: '2026-12-11', lastResult: 'won', pending: null };
    const { history, added } = migrateFromStats(emptyHistory(game), stats, { content: manifest.contentVersion });
    assert.equal(added, true);
    assert.deepEqual(Object.keys(history.days), ['2026-12-11']);
    assert.equal(history.days['2026-12-11'].end, 'migrated');
    assert.equal(history.days['2026-12-11'].at, null);
    // Los contadores no se convierten en días inventados.
    assert.equal(Object.keys(history.days).length, 1);
  });

  await test(`[${game}] migrateFromStats no hace nada si ya hay historial o no se ha jugado`, () => {
    const h = addDay(emptyHistory(game), date, day()).history;
    assert.equal(migrateFromStats(h, { lastPlayed: '2026-12-11', lastResult: 'won' }).added, false);
    assert.equal(migrateFromStats(emptyHistory(game), { lastPlayed: null, lastResult: null }).added, false);
    assert.equal(migrateFromStats(emptyHistory(game), null).added, false);
  });

  await test(`[${game}] historySince da el primer día`, () => {
    let h = emptyHistory(game);
    assert.equal(historySince(h), null);
    h = addDay(h, '2026-12-12', day()).history;
    h = addDay(h, '2026-12-03', day()).history;
    assert.equal(historySince(h), '2026-12-03');
  });

  await test(`[${game}] setPending guarda el equipo leído al empezar el combate`, () => {
    const { history, changed } = setPending(emptyHistory(game), date, { at: 50, content: manifest.contentVersion, team, teamSource });
    assert.equal(changed, true);
    assert.equal(history.pending.date, date);
    assert.equal(history.pending.team.length, 6);
    assert.deepEqual(history.days, {});
  });

  await test(`[${game}] setPending es idempotente y solo completa el equipo que faltaba`, () => {
    let h = setPending(emptyHistory(game), date, { at: 50 }).history;
    assert.equal(h.pending.team, null);
    // markBattleStarted se repite cada tick: un segundo aviso sin equipo no cambia nada.
    assert.equal(setPending(h, date, { at: 60 }).changed, false);
    h = setPending(h, date, { at: 70, team, teamSource }).history;
    assert.equal(h.pending.at, 50);
    assert.deepEqual(h.pending.team, team);
    const other = [{ id: 7 }];
    assert.equal(setPending(h, date, { team: other, teamSource }).changed, false);
  });

  await test(`[${game}] completePendingTeam rellena la lectura que llega tarde`, () => {
    const h = setPending(emptyHistory(game), date, { at: 50 }).history;
    assert.equal(completePendingTeam(h, '2026-12-11', team, teamSource).changed, false);
    const filled = completePendingTeam(h, date, team, teamSource);
    assert.equal(filled.changed, true);
    assert.equal(filled.history.pending.teamSource, teamSource);
  });

  await test(`[${game}] setPending no se crea si la fecha ya tiene resultado o es anterior`, () => {
    const h = addDay(emptyHistory(game), date, day()).history;
    assert.equal(setPending(h, date, { team, teamSource }).changed, false);
    assert.equal(setPending(h, '2026-12-01', { team, teamSource }).changed, false);
    const p = setPending(emptyHistory(game), date, {}).history;
    assert.equal(setPending(p, '2026-12-11', {}).changed, false);
  });

  for (const end of ['battle', 'left', 'abandoned']) {
    await test(`[${game}] recordDay (${end}) usa el equipo del pendiente y lo borra`, () => {
      let h = setPending(emptyHistory(game), date, { at: 50, content: manifest.contentVersion, team, teamSource }).history;
      const res = recordDay(h, date, { result: 'lost', end, at: 90, content: 'otra', team: null, teamSource: null });
      assert.equal(res.added, true);
      h = res.history;
      assert.equal(h.pending, null);
      assert.deepEqual(h.days[date].team, team);
      assert.equal(h.days[date].teamSource, teamSource);
      assert.equal(h.days[date].content, manifest.contentVersion);
      assert.equal(h.days[date].end, end);
      assert.equal(h.days[date].at, 50); // hora de empezar el combate, no la del resultado
    });
  }

  await test(`[${game}] recordDay usa la lectura al final si el pendiente no tiene equipo`, () => {
    const h = setPending(emptyHistory(game), date, { at: 50 }).history;
    const { history } = recordDay(h, date, day({ at: 90, team, teamSource }));
    assert.deepEqual(history.days[date].team, team);
    assert.equal(history.pending, null);
  });

  await test(`[${game}] recordDay sin pendiente y repetido no cambia nada`, () => {
    let h = recordDay(emptyHistory(game), date, day({ at: 90 })).history;
    const again = recordDay(h, date, day({ result: 'lost', at: 91 }));
    assert.equal(again.added, false);
    assert.equal(again.changed, false);
    assert.equal(again.history, h);
  });

  await test(`[${game}] recordDay de otra fecha descarta un pendiente más antiguo`, () => {
    const h = setPending(emptyHistory(game), '2026-12-10', { team, teamSource }).history;
    const { history } = recordDay(h, date, day());
    assert.equal(history.pending, null);
    assert.equal(history.days['2026-12-10'], undefined);
  });

  await test(`[${game}] normalizeHistory conserva el pendiente válido y descarta el caducado`, () => {
    const h = setPending(emptyHistory(game), date, { at: 5, team, teamSource }).history;
    assert.deepEqual(normalizeHistory(JSON.parse(JSON.stringify(h)), game), h);
    const stale = { v: 2, game, days: { [date]: day() }, pending: { date: '2026-12-11', at: 1 } };
    assert.equal(normalizeHistory(stale, game).pending, null);
    assert.equal(normalizeHistory({ v: 2, game, days: {}, pending: { date: 'mal' } }, game).pending, null);
  });

  await test(`[${game}] mergeHistory: pendiente propio al importar, el más reciente entre disco y local`, () => {
    const ours = setPending(emptyHistory(game), '2026-12-11', { at: 1 }).history;
    const theirs = setPending(emptyHistory(game), date, { at: 2, team, teamSource }).history;
    assert.equal(mergeHistory(ours, theirs).pending.date, '2026-12-11');
    assert.equal(mergeHistory(ours, theirs, { pending: 'newest' }).pending.date, date);
    assert.equal(mergeHistory(theirs, ours, { pending: 'newest' }).pending.date, date);
    const noTeam = setPending(emptyHistory(game), date, { at: 3 }).history;
    assert.deepEqual(mergeHistory(noTeam, theirs, { pending: 'newest' }).pending.team, team);
  });

  await test(`[${game}] mergeHistory descarta un pendiente que el otro ya resolvió`, () => {
    const ours = setPending(emptyHistory(game), date, { at: 1, team, teamSource }).history;
    const theirs = addDay(emptyHistory(game), date, day({ at: 2 })).history;
    const merged = mergeHistory(ours, theirs, { pending: 'newest' });
    assert.equal(merged.pending, null);
    assert.equal(merged.days[date].result, 'won');
  });

  await test(`[${game}] dos PCs: gana quien EMPEZÓ antes aunque acabara después`, () => {
    // PC A empieza a las 10:00 y acaba a las 10:40; PC B empieza a las 10:10 y acaba a las 10:20.
    let a = setPending(emptyHistory(game), date, { at: 1000 }).history;
    a = recordDay(a, date, day({ result: 'lost', at: 1040 })).history;
    let b = setPending(emptyHistory(game), date, { at: 1010 }).history;
    b = recordDay(b, date, day({ result: 'won', at: 1020 })).history;
    for (const merged of [mergeHistory(a, b), mergeHistory(b, a)]) {
      assert.equal(merged.days[date].result, 'lost');
      assert.equal(merged.days[date].at, 1000);
    }
  });

  await test(`[${game}] partida abandonada registrada días después conserva la hora de empezar`, () => {
    let a = setPending(emptyHistory(game), '2026-12-10', { at: 1000 }).history;
    a = recordDay(a, '2026-12-10', day({ result: 'lost', end: 'abandoned', at: 999_999 })).history;
    const b = recordDay(emptyHistory(game), '2026-12-10', day({ result: 'won', at: 5000 })).history;
    assert.equal(a.days['2026-12-10'].at, 1000);
    assert.equal(mergeHistory(b, a).days['2026-12-10'].result, 'lost');
  });

  await test(`[${game}] fusión: al completar el equipo de un día sin versión, se copia la versión del equipo`, () => {
    // Gana el primer intento (at 1), que no sabe su versión ni tiene equipo; el otro sí.
    const first = recordDay(emptyHistory(game), date, day({ at: 1, content: null })).history;
    const other = recordDay(emptyHistory(game), date, day({ at: 5, content: '0.9.0', team, teamSource })).history;
    for (const merged of [mergeHistory(first, other), mergeHistory(other, first)]) {
      assert.equal(merged.days[date].at, 1);
      assert.deepEqual(merged.days[date].team, team);
      assert.equal(merged.days[date].content, '0.9.0');
    }
  });

  await test(`[${game}] pendiente con hora mal formada se conserva con at null`, () => {
    const h = normalizeHistory({ v: 2, game, days: {}, pending: { date, at: 'x', team, teamSource } }, game);
    assert.equal(h.pending.at, null);
    assert.deepEqual(h.pending.team, team);
  });
}

// ---- Modo de la room (daily | lloron): protocolo ----
{
  const { getProtocolAdapter } = await import('../runner/protocols/index.js');
  const fakeRom = (magic) => {
    const rom = new Uint8Array(128).fill(0xEE);
    rom.set(new TextEncoder().encode(magic), 16);
    return { rom, offset: 16 + magic.length };
  };
  for (const manifest of manifests) {
    const protocol = getProtocolAdapter(manifest.protocolId);
    const { rom, offset } = fakeRom(manifest.rom.configMagic);
    const modeByte = (opts) => protocol.injectConfig(rom, { seed: 77, ...opts })[offset + 9];

    await test(`[${manifest.id}] injectConfig: modo por defecto = daily (padding[0] = 0)`, () => {
      assert.equal(modeByte({}), 0);
      assert.equal(modeByte({ daily: true, wins: 3, battles: 4 }), 0);
    });

    await test(`[${manifest.id}] injectConfig: lloron = 1; valores desconocidos = daily`, () => {
      assert.equal(modeByte({ mode: 'lloron' }), 1);
      assert.equal(modeByte({ mode: 'daily' }), 0);
      for (const odd of ['otro', 2, null, undefined, '']) assert.equal(modeByte({ mode: odd }), 0, String(odd));
    });

    await test(`[${manifest.id}] injectConfig: el modo no cambia el resto de la configuración`, () => {
      const base = protocol.injectConfig(rom, { seed: 77, wins: 5, battles: 9, daily: true });
      const withMode = protocol.injectConfig(rom, { seed: 77, wins: 5, battles: 9, daily: true, mode: 'lloron' });
      const diff = [];
      for (let i = 0; i < base.length; i++) if (base[i] !== withMode[i]) diff.push(i);
      assert.deepEqual(diff, [offset + 9]);
      assert.equal(base[offset + 8], 1);
    });
  }
}

// ---- Modo de la room (daily | lloron): manifiesto ----
{
  const { modesFor } = await import('../runner/game-mode.js');

  await test('modesFor: cada juego, daily o daily+lloron segun lo que declare su pack', () => {
    for (const manifest of manifests) {
      const modes = modesFor(manifest);
      assert.ok(modes.join() === 'daily' || (manifest.modes && modes.join() === 'daily,lloron'), manifest.id + ': ' + modes);
      if (!manifest.modes) assert.deepEqual(modes, ['daily'], manifest.id);
    }
    assert.deepEqual(modesFor({}), ['daily']);
    assert.deepEqual(modesFor(null), ['daily']);
  });

  await test('modesFor: con "modes" devuelve los modos conocidos, daily primero y sin repetir', () => {
    assert.deepEqual(modesFor({ modes: ['daily', 'lloron'] }), ['daily', 'lloron']);
    assert.deepEqual(modesFor({ modes: ['lloron'] }), ['daily', 'lloron']);
    assert.deepEqual(modesFor({ modes: ['lloron', 'lloron', 'daily'] }), ['daily', 'lloron']);
    assert.deepEqual(modesFor({ modes: ['daily', 'otro'] }), ['daily']);
  });

  await test('modesFor: un campo mal formado se trata como si no estuviera', () => {
    for (const bad of ['lloron', 7, {}, null, []]) assert.deepEqual(modesFor({ modes: bad }), ['daily'], JSON.stringify(bad));
  });
}

// ---- Modo de la room (daily | lloron): historial ----
{
  const { dayKey, parseDayKey, daysOf, dailyOnly, abandonPending, pendingOf, completeRival } = await import('../runner/history.js');
  const { settleAbandonedGame } = await import('../runner/daily.js');
  const g = 'dailyred';
  const d1 = '2026-12-10';
  const mon = (id) => ({ id, level: 50, item: false, moves: null, personality: null, otId: null, shiny: null });
  const teamA = [mon(25), mon(6)];
  const teamB = [mon(129)];

  await test('modo: una entrada sin mode se lee como daily, y la normalizada lo lleva', () => {
    const raw = { v: 2, game: g, days: { [d1]: { result: 'won', end: 'battle', at: 5 } }, pending: null };
    const h = normalizeHistory(raw, g);
    assert.equal(h.days[d1].mode, 'daily');
    assert.deepEqual(Object.keys(daysOf(h)), [d1]);
    assert.deepEqual(daysOf(h, 'lloron'), {});
    const withPending = normalizeHistory({ v: 2, game: g, days: {}, pending: { date: '2026-12-11', at: 1 } }, g);
    assert.equal(withPending.pending.mode, 'daily');
  });

  await test('modo: la clave de days es la fecha para daily y fecha#lloron para lloron', () => {
    assert.equal(dayKey(d1), d1);
    assert.equal(dayKey(d1, 'daily'), d1);
    assert.equal(dayKey(d1, 'lloron'), `${d1}#lloron`);
    assert.equal(dayKey(d1, 'cualquiera'), d1);
    assert.deepEqual(parseDayKey(`${d1}#lloron`), { date: d1, mode: 'lloron' });
    assert.deepEqual(parseDayKey(d1), { date: d1, mode: 'daily' });
    for (const bad of [`${d1}#daily`, `${d1}#otro`, `${d1}#lloron#x`, '2026-02-30#lloron', 5, null]) {
      assert.equal(parseDayKey(bad), null, String(bad));
    }
  });

  await test('modo: dos entradas el mismo día con modos distintos no se pisan', () => {
    let h = recordDay(emptyHistory(g), d1, day({ result: 'won', at: 10, team: teamA, teamSource: 'rom' })).history;
    const r = recordDay(h, d1, day({ mode: 'lloron', result: 'lost', at: 20, team: teamB, teamSource: 'rom' }));
    assert.equal(r.added, true);
    h = r.history;
    assert.equal(h.days[d1].result, 'won');
    assert.equal(h.days[d1].mode, 'daily');
    assert.equal(h.days[`${d1}#lloron`].result, 'lost');
    assert.equal(h.days[`${d1}#lloron`].mode, 'lloron');
    assert.deepEqual(h.days[d1].team, teamA);
    // Una segunda entrada del mismo (fecha, modo) sí es la misma: no cambia nada.
    assert.equal(addDay(h, d1, day({ mode: 'lloron', result: 'won' })).added, false);
    assert.equal(addDay(h, d1, day({ result: 'lost' })).added, false);
    // Sobrevive a guardar y leer.
    const back = normalizeHistory(JSON.parse(JSON.stringify(h)), g);
    assert.deepEqual(back, h);
  });

  await test('modo: el modo de un día lo manda su clave al leer (no puede haber dos del mismo modo)', () => {
    const raw = { v: 2, game: g, days: {
      [d1]: { result: 'won', mode: 'lloron', at: 1 },
      [`${d1}#lloron`]: { result: 'lost', mode: 'daily', at: 2 },
      [`${d1}#otro`]: { result: 'lost', at: 3 },
    }, pending: null };
    const h = normalizeHistory(raw, g);
    assert.deepEqual(Object.keys(h.days).sort(), [d1, `${d1}#lloron`]);
    assert.equal(h.days[d1].mode, 'daily');
    assert.equal(h.days[`${d1}#lloron`].mode, 'lloron');
  });

  await test('modo: cada modo tiene su pendiente (daily en pending, lloron en pendings) y el resultado usa el suyo', () => {
    let h = setPending(emptyHistory(g), d1, { at: 1, team: teamB, teamSource: 'rom', mode: 'lloron' }).history;
    assert.equal(h.pending, null, 'el hueco de daily sigue libre');
    assert.equal(h.pendings.lloron.mode, 'lloron');
    assert.equal(pendingOf(h, 'lloron').date, d1);
    assert.equal(pendingOf(h, 'daily'), null);
    // Un resultado daily de esa fecha no se lleva el equipo del pendiente de lloron.
    const daily = recordDay(h, d1, day({ at: 9 })).history;
    assert.equal(daily.days[d1].team, null);
    assert.equal(daily.pendings.lloron.date, d1, 'el pendiente de lloron sigue');
    // El de lloron sí, y cierra solo el suyo.
    const lloron = recordDay(h, d1, day({ mode: 'lloron', at: 9 })).history;
    assert.deepEqual(lloron.days[`${d1}#lloron`].team, teamB);
    assert.equal(lloron.days[`${d1}#lloron`].at, 1);
    assert.equal(lloron.pendings, undefined);
  });

  await test('modo: daily y lloron pueden estar en curso a la vez sin pisarse', () => {
    let h = setPending(emptyHistory(g), d1, { at: 1, team: teamA, teamSource: 'rom' }).history;
    const r = setPending(h, d1, { at: 2, team: teamB, teamSource: 'rom', mode: 'lloron' });
    assert.equal(r.changed, true);
    h = r.history;
    assert.equal(h.pending.at, 1);
    assert.deepEqual(h.pending.team, teamA);
    assert.equal(h.pendings.lloron.at, 2);
    assert.deepEqual(h.pendings.lloron.team, teamB);
    // Completar el equipo o el rival de uno no toca el otro.
    const noTeam = setPending(emptyHistory(g), d1, { at: 1, mode: 'lloron' }).history;
    const both = setPending(noTeam, d1, { at: 2 }).history;
    const withTeam = completePendingTeam(both, d1, teamB, 'rom', null, 'lloron').history;
    assert.deepEqual(withTeam.pendings.lloron.team, teamB);
    assert.equal(withTeam.pending.team, null);
    assert.deepEqual(completeRival(withTeam, d1, { v: 'a' }, null, 'daily').history.pendings.lloron.rival ?? null, null);
    // Se guarda y se lee tal cual.
    assert.deepEqual(normalizeHistory(JSON.parse(JSON.stringify(h)), g), h);
  });

  await test('modo: un día cerrado en un modo no invalida el pendiente del otro', () => {
    const closedDaily = recordDay(emptyHistory(g), '2026-12-12', day({ at: 1 })).history;
    // lloron no tiene días: su pendiente anterior a ese día daily sigue siendo válido.
    const h = setPending(closedDaily, d1, { at: 5, mode: 'lloron' }).history;
    assert.equal(h.pendings.lloron.date, d1);
    assert.equal(normalizeHistory(JSON.parse(JSON.stringify(h)), g).pendings.lloron.date, d1);
    // Y al revés: un día de lloron no borra el pendiente de daily.
    const closedLloron = recordDay(emptyHistory(g), '2026-12-12', day({ mode: 'lloron', at: 1 })).history;
    assert.equal(setPending(closedLloron, d1, { at: 5 }).history.pending.date, d1);
  });

  await test('modo: un pending viejo sin mode es daily; uno con mode lloron (formato de desarrollo) pasa a pendings', () => {
    const old = normalizeHistory({ v: 2, game: g, days: {}, pending: { date: d1, at: 1 } }, g);
    assert.equal(old.pending.mode, 'daily');
    assert.equal(old.pendings, undefined);
    const dev = normalizeHistory({ v: 2, game: g, days: {}, pending: { date: d1, at: 1, mode: 'lloron' } }, g);
    assert.equal(dev.pending, null);
    assert.equal(dev.pendings.lloron.date, d1);
    const both = normalizeHistory({ v: 2, game: g, days: {}, pending: { date: d1, at: 1 }, pendings: { lloron: { date: d1, at: 2 }, otro: { date: d1, at: 3 } } }, g);
    assert.equal(both.pending.mode, 'daily');
    assert.equal(both.pendings.lloron.mode, 'lloron');
    assert.deepEqual(Object.keys(both.pendings), ['lloron']);
    assert.equal(emptyHistory(g).pendings, undefined, 'un historial vacío no cambia de forma');
  });

  await test('modo: un intento por modo y día: abandonar lloron lo gasta, y no libera otro de lloron', () => {
    let h = setPending(emptyHistory(g), d1, { at: 1, mode: 'lloron', team: teamB, teamSource: 'rom' }).history;
    h = abandonPending(h, 'lloron').history;
    assert.equal(h.days[`${d1}#lloron`].result, 'lost');
    assert.equal(h.days[`${d1}#lloron`].end, 'abandoned');
    assert.equal(h.pendings, undefined);
    // Un segundo intento de lloron ese día no cambia nada (el día ya existe) ...
    assert.equal(addDay(h, d1, day({ mode: 'lloron', result: 'won', at: 99 })).added, false);
    assert.equal(recordDay(h, d1, day({ mode: 'lloron', result: 'won', at: 99 })).added, false);
    // ... ni vuelve a crearse un pendiente de ese día.
    const again = setPending(h, d1, { at: 100, mode: 'lloron' });
    assert.equal(again.changed, false);
    assert.equal(again.history.pendings, undefined);
    // El daily de ese mismo día sigue libre.
    assert.equal(h.days[d1], undefined);
    assert.equal(setPending(h, d1, { at: 100 }).changed, true);
  });

  await test('modo: abandonar daily no toca el intento de lloron (ni el pendiente ni el día)', () => {
    let h = setPending(emptyHistory(g), d1, { at: 1, team: teamA, teamSource: 'rom' }).history;
    h = setPending(h, d1, { at: 2, mode: 'lloron', team: teamB, teamSource: 'rom' }).history;
    const closed = abandonPending(h, 'daily');
    assert.equal(closed.history.days[d1].end, 'abandoned');
    assert.equal(closed.history.pending, null);
    assert.equal(closed.history.pendings.lloron.at, 2, 'el pendiente de lloron sigue');
    assert.equal(closed.history.days[`${d1}#lloron`], undefined);
    // Y con un día de lloron ya jugado, abandonar daily no lo modifica.
    const played = recordDay(setPending(emptyHistory(g), d1, { at: 1 }).history, d1, day({ mode: 'lloron', result: 'won', at: 7 })).history;
    const after = abandonPending(played, 'daily').history;
    assert.equal(after.days[`${d1}#lloron`].result, 'won');
  });

  await test('modo: abandonar lloron no cierra el pendiente de daily (y al revés)', () => {
    const daily = setPending(emptyHistory(g), d1, { at: 1, team: teamA, teamSource: 'rom' }).history;
    const same = abandonPending(daily, 'lloron');
    assert.equal(same.changed, false);
    assert.equal(same.history, daily);
    assert.equal(same.history.pending.date, d1);

    const lloron = setPending(emptyHistory(g), d1, { at: 1, mode: 'lloron', team: teamB, teamSource: 'rom' }).history;
    const closedWrong = abandonPending(lloron, 'daily');
    assert.equal(closedWrong.history, lloron);
    assert.deepEqual(Object.keys(closedWrong.history.days), []);

    const closed = abandonPending(lloron, 'lloron');
    assert.equal(closed.added, true);
    assert.equal(closed.history.pending, null);
    assert.equal(closed.history.days[`${d1}#lloron`].end, 'abandoned');
    assert.equal(closed.history.days[`${d1}#lloron`].result, 'lost');
    assert.deepEqual(closed.history.days[`${d1}#lloron`].team, teamB);
    assert.equal(closed.history.days[d1], undefined, 'no crea nada en daily');
  });

  await test('modo: settleAbandonedGame de otro modo no toca las stats (que son del daily)', () => {
    const stats = { wins: 2, losses: 1, winStreak: 1, dayStreak: 2, lastPlayed: '2026-12-09', lastResult: 'won', pending: d1 };
    const before = JSON.stringify(stats);
    assert.equal(settleAbandonedGame(stats, 'lloron').pending, d1);
    assert.equal(JSON.stringify(stats), before);
  });

  await test('modo: la fusión entre dos PCs une daily y lloron por separado', () => {
    const pc1 = recordDay(emptyHistory(g), d1, day({ at: 100, team: teamA, teamSource: 'rom' })).history;
    const pc1b = recordDay(pc1, d1, day({ mode: 'lloron', result: 'lost', at: 300 })).history;
    const pc2 = recordDay(emptyHistory(g), d1, day({ result: 'lost', at: 50 })).history; // primer intento daily
    const pc2b = recordDay(pc2, d1, day({ mode: 'lloron', result: 'won', at: 400, team: teamB, teamSource: 'rom' })).history;
    for (const merged of [mergeHistory(pc1b, pc2b), mergeHistory(pc2b, pc1b)]) {
      assert.equal(merged.days[d1].result, 'lost', 'daily: manda el primer intento (at 50)');
      assert.equal(merged.days[d1].at, 50);
      assert.equal(merged.days[`${d1}#lloron`].result, 'lost', 'lloron: manda el primer intento (at 300)');
      assert.equal(merged.days[`${d1}#lloron`].at, 300);
      assert.deepEqual(Object.keys(merged.days).sort(), [d1, `${d1}#lloron`]);
      assert.equal(merged.days[`${d1}#lloron`].mode, 'lloron');
    }
  });

  await test('modo: la fusión de pendientes se hace por modo', () => {
    const a = setPending(setPending(emptyHistory(g), d1, { at: 1, mode: 'lloron' }).history, d1, { at: 1 }).history;
    const b = setPending(emptyHistory(g), '2026-12-11', { at: 2, mode: 'lloron' }).history;
    const m1 = mergeHistory(a, b, { pending: 'newest' });
    assert.equal(m1.pending.date, d1, 'daily: solo lo tiene a');
    assert.equal(m1.pendings.lloron.date, '2026-12-11', 'lloron: el más reciente');
    const m2 = mergeHistory(a, b);
    assert.equal(m2.pendings.lloron.date, d1, 'por defecto manda el primero');
    assert.equal(mergeHistory(b, a, { pending: 'newest' }).pending.date, d1);
  });

  await test('modo: migrateFromStats solo mira los días daily', () => {
    const onlyLloron = recordDay(emptyHistory(g), d1, day({ mode: 'lloron' })).history;
    const r = migrateFromStats(onlyLloron, { lastPlayed: '2026-12-09', lastResult: 'won' });
    assert.equal(r.added, true);
    assert.equal(r.history.days['2026-12-09'].mode, 'daily');
  });

  await test('modo: dailyOnly deja solo lo daily y no copia si no hace falta', () => {
    const h = recordDay(recordDay(emptyHistory(g), d1, day({ at: 1 })).history, d1, day({ mode: 'lloron', at: 2 })).history;
    const only = dailyOnly(h);
    assert.deepEqual(Object.keys(only.days), [d1]);
    const plain = recordDay(emptyHistory(g), d1, day({ at: 1 })).history;
    assert.equal(dailyOnly(plain), plain);
    const withLloronPending = setPending(plain, '2026-12-11', { at: 1, mode: 'lloron' }).history;
    assert.equal(dailyOnly(withLloronPending).pendings, undefined);
    assert.equal(dailyOnly(withLloronPending).pending, null);
  });
}

// ---- Modo de la room (daily | lloron): las estadísticas solo cuentan daily ----
{
  const { dexFor, streaksFor, withPendingDay } = await import('../runner/daily-dex.js');
  const { hallOfFame } = await import('../runner/hall-of-fame.js');
  const { achievementsFor } = await import('../runner/achievements.js');
  const { coverageWarnings } = await import('../runner/rom-coverage.js');
  const { mergeImportedHistory } = await import('../runner/progress-transfer.js');
  const { historySince } = await import('../runner/history.js');
  const manifest = manifests.find((m) => m.id === 'dailyred');
  const g = 'dailyred';
  const mon = (id) => ({ id, level: 50, item: false, moves: [33], personality: 1, otId: 2, shiny: false });
  const entry = (extra) => ({ end: 'battle', content: '0.1.0', teamSource: 'rom', ...extra });
  const dates = ['2026-12-01', '2026-12-02', '2026-12-03'];

  // daily: gana el 1 y el 2, pierde el 3. lloron: gana los tres días y juega otro día suelto (el 9).
  let daily = emptyHistory(g);
  dates.forEach((d, i) => {
    daily = recordDay(daily, d, entry({ result: i < 2 ? 'won' : 'lost', at: 1000 + i, team: [mon(25 + i)], dayNumber: i + 1 })).history;
  });
  let both = daily;
  for (const [i, d] of [...dates, '2026-12-09'].entries()) {
    both = recordDay(both, d, entry({ mode: 'lloron', result: 'won', at: 5000 + i, team: [mon(100 + i)], dayNumber: 50 + i, streak: 30 })).history;
  }
  const stats = { wins: 2, losses: 1, winStreak: 0, dayStreak: 3, lastPlayed: '2026-12-03', lastResult: 'lost', pending: null };

  await test('modo: streaksFor ignora lloron', () => {
    assert.deepEqual(streaksFor(both, '2026-12-04'), streaksFor(daily, '2026-12-04'));
  });

  await test('modo: la Pokédex (dexFor) ignora lloron', () => {
    const a = dexFor(both, manifest);
    const b = dexFor(daily, manifest);
    assert.deepEqual(a, b);
    assert.equal(a.daysWithTeam, 3);
    assert.equal(a.entries.some((e) => e.id >= 100), false);
  });

  await test('modo: el Hall of Fame ignora lloron', () => {
    const a = hallOfFame(both, manifest, stats);
    const b = hallOfFame(daily, manifest, stats);
    assert.deepEqual(a, b);
    assert.deepEqual(a.entries.map((e) => e.date).sort(), ['2026-12-01', '2026-12-02']);
  });

  await test('modo: los logros ignoran lloron', () => {
    const games = [{ id: g, name: manifest.name, boss: 'RED', manifest }];
    const today = '2026-12-10';
    assert.deepEqual(achievementsFor(games, { [g]: both }, { today }), achievementsFor(games, { [g]: daily }, { today }));
  });

  await test('modo: withPendingDay ignora un pendiente de lloron', () => {
    const withLloronPending = setPending(daily, '2026-12-04', { at: 1, mode: 'lloron' }).history;
    const s = { ...stats, pending: '2026-12-04' };
    const r = withPendingDay(withLloronPending, s);
    assert.equal(r.provisional, null);
    assert.equal(r.stats, s);
    const dailyPending = setPending(daily, '2026-12-04', { at: 1 }).history;
    assert.equal(withPendingDay(dailyPending, s).provisional, '2026-12-04');
  });

  await test('modo: historySince y los avisos de cobertura de ROM solo miran daily', () => {
    let onlyLloron = recordDay(emptyHistory(g), '2026-11-01', entry({ mode: 'lloron', result: 'won', at: 1 })).history;
    assert.equal(historySince(onlyLloron), null);
    onlyLloron = recordDay(onlyLloron, '2026-12-01', entry({ result: 'won', at: 2 })).history;
    assert.equal(historySince(onlyLloron), '2026-12-01');
    assert.deepEqual(coverageWarnings([{ name: 'Red', history: both }]), coverageWarnings([{ name: 'Red', history: daily }]));
  });

  await test('modo: abandonar lloron no registra nada en las stats ni avisa al historial (y al ranking no llega nada)', () => {
    // Stats, historial y ranking cuelgan de recordResult/onRecorded, que son del daily.
    const seen = [];
    configureDaily({ statsKey: 'test:modo:stats', seedPrefix: 'dailyred:', onRecorded: (e) => seen.push(e) });
    const base = { wins: 0, losses: 0, winStreak: 0, dayStreak: 0, lastPlayed: null, lastResult: null, pending: '2026-12-01' };
    const s = { ...base };
    settleAbandonedGame(s, 'lloron');
    assert.deepEqual(s, base);
    assert.deepEqual(seen, []);
    settleAbandonedGame(s, 'daily');
    assert.equal(s.losses, 1);
    assert.equal(seen.length, 1);
  });

  await test('modo: importar fusiona lloron por separado y sin tocar el informe de daily', () => {
    const local = daily;
    const incoming = recordDay(emptyHistory(g), '2026-12-02', entry({ mode: 'lloron', result: 'lost', at: 9 })).history;
    const plain = mergeImportedHistory(local, emptyHistory(g), '2026-12-10');
    const withExtra = mergeImportedHistory(local, incoming, '2026-12-10');
    assert.deepEqual(withExtra.report, plain.report);
    assert.deepEqual(Object.keys(withExtra.history.days), [...dates, '2026-12-02#lloron'].sort());
    assert.equal(withExtra.history.days['2026-12-02'].result, 'won', 'el daily del mismo día no cambia');
    // Un día de lloron posterior a hoy se ignora, como los de daily.
    const future = recordDay(emptyHistory(g), '2027-01-01', entry({ mode: 'lloron', result: 'won', at: 3 })).history;
    assert.deepEqual(Object.keys(mergeImportedHistory(local, future, '2026-12-10').history.days), dates);
  });
}

// ---- Modo de la room (daily | lloron): historiales viejos (sin mode) ----
{
  const { planGameImport, mergeImportedHistory } = await import('../runner/progress-transfer.js');
  const g = 'dailygold';
  const TODAY = '2026-12-10';
  const mon = (id) => ({ id, level: 50, item: false, moves: [33], personality: 1, otId: 2, shiny: false });
  // Archivos tal como los escribía el launcher anterior: ni días ni pendiente llevan mode.
  const oldDay = (result, at, id) => ({ result, end: 'battle', at, content: '0.1.0', rom: 'a'.repeat(64), team: [mon(id)], teamSource: 'rom' });
  const oldFile = {
    v: 2, game: g,
    days: { '2026-12-01': oldDay('won', 1000, 25), '2026-12-02': oldDay('lost', 2000, 26) },
    pending: { date: '2026-12-03', at: 3000, content: '0.1.0', rom: 'a'.repeat(64), team: [mon(27)], teamSource: 'rom' },
  };
  const withMode = JSON.parse(JSON.stringify(oldFile));
  for (const d of Object.values(withMode.days)) d.mode = 'daily';
  withMode.pending.mode = 'daily';
  const localRaw = { v: 2, game: g, days: { '2026-12-02': oldDay('won', 5000, 30), '2026-12-05': oldDay('won', 6000, 31) }, pending: null };

  await test('modo: importar un historial viejo (sin mode) da lo mismo que uno que ya lo lleva', () => {
    const run = (file) => planGameImport({
      gameId: g,
      local: { stats: null, history: normalizeHistory(localRaw, g), blocked: null },
      incoming: { stats: null, history: file },
      today: TODAY,
    });
    const a = run(oldFile);
    const b = run(withMode);
    assert.equal(a.ok, true);
    assert.deepEqual(a.history.after, b.history.after);
    assert.deepEqual(a.history.added, ['2026-12-01', '2026-12-03']);
    assert.deepEqual(a.history.conflicts.map((c) => [c.date, c.winner]), [['2026-12-02', 'file']]);
    assert.deepEqual(a.history.abandoned, [{ date: '2026-12-03', side: 'file' }]);
    assert.deepEqual(a.warnings, b.warnings);
    assert.deepEqual(Object.keys(a.history.after.days), ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-05']);
    for (const d of Object.values(a.history.after.days)) assert.equal(d.mode, 'daily');
  });

  await test('modo: un historial viejo normalizado y vuelto a guardar no cambia salvo por el mode', () => {
    const h = normalizeHistory(oldFile, g);
    const back = JSON.parse(JSON.stringify(h));
    assert.deepEqual(Object.keys(back.days), Object.keys(oldFile.days));
    for (const [date, d] of Object.entries(oldFile.days)) {
      const { mode, ...rest } = back.days[date];
      assert.equal(mode, 'daily');
      // Todo lo que traía el día viejo sigue igual (el normalizador solo añade campos vacíos).
      for (const key of Object.keys(d)) assert.deepEqual(rest[key], d[key], `${date}.${key}`);
    }
    assert.equal(back.pending.mode, 'daily');
    assert.equal(normalizeHistory(back, g).days['2026-12-01'].mode, 'daily');
    assert.deepEqual(normalizeHistory(back, g), h, 'estable al releerlo');
  });

  await test('modo: v1 sigue migrando a v2 (con mode daily) y mezclar con un v2 viejo funciona', () => {
    const v1 = { v: 1, game: g, days: { '2026-12-01': { result: 'won', end: 'battle', at: 1, content: '0.1.0', teamSource: 'rom', team: [{ id: 9, name: 'Blastoise', icon: 9, level: 50, item: false, moves: null }] } }, pending: null };
    const h = normalizeHistory(v1, g);
    assert.equal(h.v, 2);
    assert.equal(h.days['2026-12-01'].mode, 'daily');
    assert.equal(h.days['2026-12-01'].team[0].legacy.name, 'Blastoise');
    const merged = mergeImportedHistory(h, normalizeHistory(oldFile, g), TODAY);
    assert.equal(merged.history.days['2026-12-01'].at, 1, 'gana el primer intento');
    assert.deepEqual(Object.keys(merged.history.days), ['2026-12-01', '2026-12-02', '2026-12-03']);
  });
}

// ---- Un pending por modo: importar ----
{
  const { mergeImportedHistory } = await import('../runner/progress-transfer.js');
  const g = 'dailyred';
  await test('modo: importar conserva el pendiente de lloron de este PC y el de daily sigue su lógica', () => {
    const local = setPending(setPending(emptyHistory(g), '2026-12-10', { at: 1, mode: 'lloron' }).history, '2026-12-10', { at: 2 }).history;
    const { history, report } = mergeImportedHistory(local, emptyHistory(g), '2026-12-10');
    assert.equal(history.pendings.lloron.at, 1);
    assert.equal(history.pending.at, 2, 'el de hoy en este PC se queda');
    assert.deepEqual(report.abandoned, []);
    const plain = mergeImportedHistory(setPending(emptyHistory(g), '2026-12-10', { at: 2 }).history, emptyHistory(g), '2026-12-10');
    assert.equal(plain.history.pendings, undefined, 'sin lloron, la forma no cambia');
  });
}

// ---- Resumen del combate (campo `fight`) ----
{
  const { completeFight, normalizeFight } = await import('../runner/history.js');
  const old = await import('./fixtures/history-web-3.3.1.js');
  const g = 'dailyred';
  const FIGHT = { turns: 14, alive: 0, rivals: 4 };
  const team = Array.from({ length: 6 }, (_, i) => ({ id: i + 1, level: 100, item: false, moves: [1], personality: 100 + i, otId: 7, shiny: null }));
  const base = { result: 'lost', end: 'battle', at: 5, content: '0.1.0', rom: null, team, teamSource: 'rom' };
  const one = (entry, date = '2026-12-01') => addDay(emptyHistory(g), date, entry).history;
  const fightOf = (h) => h.days['2026-12-01'].fight;

  await test('resumen: cada dato se valida por separado y sin ninguno no se guarda', () => {
    assert.deepEqual(normalizeFight(FIGHT), FIGHT);
    assert.deepEqual(normalizeFight({ turns: 1, alive: 6, rivals: 12 }), { turns: 1, alive: 6, rivals: 12 });
    assert.deepEqual(normalizeFight({ turns: 0, alive: 7, rivals: 13 }), null);
    assert.deepEqual(normalizeFight({ turns: 256, alive: -1, rivals: 0 }), { turns: null, alive: null, rivals: 0 });
    assert.deepEqual(normalizeFight({ turns: '3', alive: 0.5 }), null);
    assert.equal(normalizeFight(null), null);
  });

  await test('resumen: en victorias y derrotas con end "battle", nunca en las demás', () => {
    assert.deepEqual(fightOf(one({ ...base, fight: FIGHT })), FIGHT);
    assert.deepEqual(fightOf(one({ ...base, result: 'won', fight: FIGHT })), FIGHT);
    for (const end of ['left', 'abandoned', 'migrated', null]) assert.equal('fight' in one({ ...base, end, fight: FIGHT }).days['2026-12-01'], false, String(end));
    assert.equal('fight' in one({ ...base, fight: { turns: null } }).days['2026-12-01'], false);
    const h = one({ ...base, fight: FIGHT });
    assert.deepEqual(normalizeHistory(JSON.parse(JSON.stringify(h)), g), h, 'estable al releerlo');
  });

  await test('resumen: completeFight no sustituye ni escribe en días que no acabaron en combate', () => {
    const h = one(base);
    const done = completeFight(h, '2026-12-01', FIGHT);
    assert.equal(done.changed, true);
    assert.deepEqual(fightOf(done.history), FIGHT);
    assert.equal(completeFight(done.history, '2026-12-01', { rivals: 1 }).changed, false);
    assert.equal(completeFight(one({ ...base, end: 'left' }), '2026-12-01', FIGHT).changed, false);
    assert.equal(completeFight(h, '2026-12-09', FIGHT).changed, false);
    assert.equal(completeFight(h, '2026-12-01', {}).changed, false);
  });

  await test('resumen: la fusión lo completa solo del mismo intento', () => {
    const here = one(base);
    const there = one({ ...base, fight: FIGHT });
    assert.deepEqual(fightOf(mergeHistory(here, there)), FIGHT);
    assert.deepEqual(fightOf(mergeHistory(there, here)), FIGHT);
    assert.equal(fightOf(mergeHistory(here, one({ ...base, at: 9, fight: FIGHT }))), undefined, 'otro intento');
    assert.deepEqual(fightOf(mergeHistory(one({ ...base, at: 1, fight: { rivals: 2 } }), there)), { turns: null, alive: null, rivals: 2 }, 'manda el primero');
    const noTeam = one({ ...base, at: 1, team: null, teamSource: null });
    assert.equal(fightOf(mergeHistory(noTeam, there)), undefined, 'se copia el equipo de otro intento, no su resumen');
  });

  await test('resumen: un launcher anterior lee el historial con `fight` sin perder nada de lo que conocía', () => {
    let h = one({ ...base, result: 'won', fight: { turns: 9, alive: 4, rivals: 6 }, final: { turns: 9, hp: team.map(() => ({ hp: 5, max: 9 })) }, dayNumber: 3, streak: 2 });
    h = addDay(h, '2026-12-02', { ...base, fight: FIGHT }).history;
    h = addDay(h, '2026-12-02', { ...base, mode: 'lloron', fight: FIGHT }).history;
    h = setPending(h, '2026-12-03', { at: 8, team, teamSource: 'rom' }).history;
    const saved = JSON.parse(JSON.stringify(h));
    const without = structuredClone(saved);
    for (const day of Object.values(without.days)) delete day.fight;
    const read = old.normalizeHistory(saved, g);
    assert.deepEqual(JSON.parse(JSON.stringify(read)), without);
    // Y sigue funcionando con él: fusiona, registra y cierra el pendiente.
    assert.equal(Object.keys(old.mergeHistory(read, read).days).length, 3);
    assert.equal(old.recordDay(read, '2026-12-03', { result: 'won', end: 'battle', at: 8 }).added, true);
  });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
