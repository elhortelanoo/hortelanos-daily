#!/usr/bin/env node
/**
 * Historiales mixtos de Daily Red y Daily Gold: días de la ROM antigua (Rojo Fuego, sin `pack`) y
 * de la nueva (expansión, con `pack`), en daily y llorón. El mismo id es otro Pokémon en cada ROM.
 * Run: node scripts/test-mixed-history.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { expansionNames, MIXED_GAMES, NAMES_HASH, newPack, oldPack } from './lib-mixed-roms.mjs';

const store = new Map();
globalThis.localStorage = {
  get length() { return store.size; },
  key: (i) => [...store.keys()][i] ?? null,
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => { store.clear(); },
};

const H = await import('../runner/history.js');
const P = await import('../runner/pack-v2.js');
const { teamReaderFor, teamReaderForDay, legacyReaderFor } = await import('../runner/history-team.js');
const { teamView } = await import('../runner/history-view.js');
const { dexFor } = await import('../runner/daily-dex.js');
const { hallOfFame } = await import('../runner/hall-of-fame.js');
const { cardModel } = await import('../runner/share-card.js');
const { achievementsFor, buildContext, evaluateAll } = await import('../runner/achievements.js');
const { speciesKey } = await import('../runner/species-id.js');
const { createAttempts } = await import('../shared/attempts.js');
const { createFightTracker } = await import('../runner/ranking-fight.js');
const O = await import('../runner/archive-origin.js');
const { GEN3_NAMES_ES } = await import('../runner/legacy/names-es-data.js');
const { SPECIES_NAMES } = await import('../runner/archive-data.js');

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const NEW_NAMES = expansionNames();
let passed = 0;
let failed = 0;
async function test(name, fn) {
  store.clear();
  P.forgetPacks();
  try { await fn(); passed += 1; console.log(`  ok  ${name}`); } catch (err) { failed += 1; console.error(`  FAIL ${name}`); console.error(err); }
}

// Treecko, Pikachu y dos ids que existen en las dos ROM con Pokémon distintos.
const OLD_IDS = [277, 25, 280, 283, 394, 6];
const OLD_SHOWN = ['TREECKO', 'PIKACHU', 'TORCHIC', 'MUDKIP', 'GARDEVOIR', 'CHARIZARD'];
const NEW_IDS = [252, 25, 277, 280, 283, 9];
const NEW_SHOWN = ['TREECKO', 'PIKACHU', 'SWELLOW', 'RALTS', 'SURSKIT', 'BLASTOISE'];
const mons = (ids) => ids.map((id, i) => ({ id, level: 100, item: false, moves: [33], personality: 1000 + i, otId: 7, shiny: false }));

const oldDay = (id, extra = {}) => ({
  mode: 'daily', result: 'won', end: 'battle', at: 1000, content: oldPack(id).manifest.contentVersion,
  rom: oldPack(id).symbols.romSha256, team: mons(OLD_IDS), teamSource: 'rom', final: { turns: 20, hp: mons(OLD_IDS).map(() => ({ hp: 50, max: 300 })) }, ...extra,
});
const newDay = (id, extra = {}) => ({
  ...oldDay(id), at: 2000, content: newPack(id).manifest.contentVersion, rom: newPack(id).symbols.romSha256,
  pack: P.packRef(newPack(id).manifest, NAMES_HASH), team: mons(NEW_IDS), ...extra,
});
const history = (id, days) => H.normalizeHistory({ v: H.HISTORY_VERSION, game: id, pending: null, days }, id);
const mixed = (id) => history(id, {
  '2026-12-20': oldDay(id),
  '2026-12-20#lloron': oldDay(id, { mode: 'lloron', rom: null }),
  '2026-12-21': oldDay(id, { rom: null, content: null, result: 'lost', end: 'battle', final: undefined }),
  '2026-12-30': newDay(id),
  '2026-12-30#lloron': newDay(id, { mode: 'lloron' }),
});
const install = (pack) => { if (P.isPackV2(pack.manifest)) P.registerPack({ ...pack, names: NEW_NAMES, namesHash: NAMES_HASH }); return pack.manifest; };
const names = (team) => team.map((m) => m.species);
const isOldKey = (key) => key < '2026-12-25';

await test('las dos numeraciones: cada especie de Rojo Fuego va a la suya de la expansión, sin repetir', () => {
  const keys = new Set();
  for (let id = 1; id < SPECIES_NAMES.length; id += 1) {
    const name = GEN3_NAMES_ES.species[id];
    if (id > 251 && id < 277) continue; // huecos (UNOWN antiguos): nunca salen en un equipo
    if (id > 411) continue;
    const key = speciesKey('gen3-party', id);
    assert.equal(NEW_NAMES.species[key].replaceAll('’', "'"), name, `${id} → ${key}`); // FARFETCH'D: otro apóstrofo
    keys.add(key);
  }
  assert.equal(keys.size, 386);
  assert.equal(speciesKey('gen3-party', 277), 252);
  for (const id of [1, 251, 252, 277, 386, 1200]) assert.equal(speciesKey('steven-archive', id), id);
});

await test('lector del pack instalado y lector de cada día son dos cosas distintas', () => {
  for (const id of MIXED_GAMES) {
    assert.equal(teamReaderFor(oldPack(id).manifest), 'gen3-party');
    assert.equal(teamReaderFor(newPack(id).manifest), 'steven-archive');
    assert.equal(legacyReaderFor(id), 'gen3-party');
    for (const pack of [oldPack(id), newPack(id)]) {
      const manifest = install(pack);
      assert.equal(teamReaderForDay(oldDay(id), manifest), 'gen3-party');
      assert.equal(teamReaderForDay(oldDay(id, { rom: null, content: null }), manifest), 'gen3-party', 'sin `pack` ni ROM: antigua');
      assert.equal(teamReaderForDay(newDay(id), manifest), 'steven-archive');
      assert.equal(teamReaderForDay(newDay(id, { rom: null }), manifest), 'steven-archive', 'basta la referencia');
    }
    P.forgetPacks();
  }
  for (const id of ['dailysteven', 'dailycintia']) assert.equal(teamReaderForDay({ rom: null }, oldPack(id).manifest), 'steven-archive');
});

for (const id of MIXED_GAMES) {
  for (const [label, pack] of [['con el pack nuevo', newPack(id)], ['con el pack antiguo aún instalado', oldPack(id)]]) {
    await test(`[${id}] ${label}: cada día enseña los Pokémon, sprites y tarjeta de su ROM (daily y llorón)`, () => {
      const manifest = install(pack);
      // Con el pack antiguo instalado no hay tabla nueva cargada: la pone la caché de nombres.
      if (!P.isPackV2(manifest)) P.registerPack({ ...newPack(id), names: NEW_NAMES, namesHash: NAMES_HASH });
      const h = mixed(id);
      const before = JSON.stringify(h);
      for (const [key, d] of Object.entries(h.days)) {
        const view = teamView(d, manifest);
        const old = isOldKey(key);
        assert.deepEqual(names(view), old ? OLD_SHOWN : NEW_SHOWN, key);
        assert.ok(view.every((m) => m.sprite.includes(old ? '/pokefirered-037335f/' : '/expansion-8fb02c6/')), key);
      }
      const won = hallOfFame(h, manifest, null).entries;
      assert.equal(won.filter((e) => e.date === '2026-12-20').length >= 1, true);
      for (const e of won) {
        assert.deepEqual(names(e.team), isOldKey(e.date) ? OLD_SHOWN : NEW_SHOWN, e.date);
        const card = JSON.stringify(cardModel(e, { game: { id, name: manifest.name, boss: manifest.client.bossLabel }, instagram: null }));
        assert.ok(card.includes(isOldKey(e.date) ? 'front/pokefirered-037335f' : 'front/expansion-8fb02c6'), 'tarjeta');
        assert.ok(!card.includes(isOldKey(e.date) ? 'front/expansion-8fb02c6' : 'front/pokefirered-037335f'), 'tarjeta sin mezclar');
      }
      assert.equal(JSON.stringify(h), before, 'el historial guardado no se toca');
    });
  }

  await test(`[${id}] Pokédex: Treecko cuenta una vez, con las dos ROM sumadas y sin el llorón`, () => {
    const manifest = install(newPack(id));
    const dex = dexFor(mixed(id), manifest);
    const by = new Map(dex.entries.map((e) => [e.id, e]));
    assert.equal(by.size, dex.entries.length, 'ningún número repetido');
    assert.equal(new Set(dex.entries.map((e) => e.name)).size, dex.entries.length, 'ningún Pokémon repetido');
    const treecko = by.get(252);
    assert.deepEqual([treecko.name, treecko.days, treecko.wins, treecko.first], ['TREECKO', 3, 2, '2026-12-20']);
    assert.ok(treecko.sprite.endsWith('expansion-8fb02c6/252.png'));
    // 277 es Swellow (nuevo), no el Treecko antiguo; Mudkip (283 antiguo) no es Surskit (283 nuevo).
    assert.deepEqual([by.get(277).name, by.get(277).days], ['SWELLOW', 1]);
    assert.deepEqual([by.get(258).name, by.get(258).days, by.get(283).name, by.get(283).days], ['MUDKIP', 2, 'SURSKIT', 1]);
    assert.ok(by.get(258).sprite.endsWith('pokefirered-037335f/283.png'), 'su sprite sigue siendo el de su ROM');
    for (const e of dex.entries) assert.equal(NEW_NAMES.species[e.id], e.name, `Nº ${e.id}`);
  });

  await test(`[${id}] logros de Pokédex y compañero fiel: suman el mismo Pokémon aunque cambie su id`, () => {
    const manifest = install(newPack(id));
    const games = [{ id, name: manifest.name, boss: manifest.client.bossLabel, manifest }];
    const one = (n) => mons([n]);
    const h = history(id, {
      '2026-12-20': oldDay(id, { team: one(277), final: undefined }),
      '2026-12-30': newDay(id, { team: one(252), final: undefined }),
      '2026-12-31': newDay(id, { team: one(277), final: undefined }),
      '2027-01-01': newDay(id, { team: one(252), final: undefined }),
      '2027-01-01#lloron': newDay(id, { mode: 'lloron', team: one(9), final: undefined }),
    });
    const list = evaluateAll(buildContext(games, { [id]: h }, { today: '2027-01-02' }));
    const at = (key) => list.find((e) => e.key === key);
    assert.equal(at(`dex:${id}:25`).progress, 2, 'Treecko y Swellow; el del llorón no cuenta');
    assert.deepEqual([at(`loyal:${id}:3`).done, at(`loyal:${id}:3`).date], [true, '2027-01-01']);
    assert.ok(achievementsFor(games, { [id]: h }));
  });

  await test(`[${id}] un combate a medias de la ROM antigua se cierra como antiguo tras actualizar`, () => {
    const manifest = install(newPack(id));
    const ref = P.packRef(manifest, NAMES_HASH);
    for (const mode of ['daily', 'lloron']) {
      const start = H.setPending(H.emptyHistory(id), '2026-12-28', {
        at: 1, content: oldPack(id).manifest.contentVersion, rom: oldPack(id).symbols.romSha256, team: mons(OLD_IDS), teamSource: 'rom', mode,
      }).history;
      const abandoned = H.dayOf(H.abandonPending(start, mode).history, '2026-12-28', mode);
      const late = H.dayOf(H.recordDay(start, '2026-12-28', { mode, result: 'lost', end: 'battle', at: 9, content: ref.contentVersion, rom: newPack(id).symbols.romSha256, pack: ref }).history, '2026-12-28', mode);
      for (const d of [abandoned, late]) {
        assert.equal('pack' in d, false, mode);
        assert.deepEqual(names(teamView(d, manifest)), OLD_SHOWN);
      }
      // Sin equipo guardado: el que se lea ahora es de la ROM nueva y no se le pone.
      const empty = H.setPending(H.emptyHistory(id), '2026-12-28', { at: 1, content: oldPack(id).manifest.contentVersion, mode }).history;
      assert.equal(H.completePendingTeam(empty, '2026-12-28', mons(NEW_IDS), 'rom', newPack(id).symbols.romSha256, mode, ref).changed, false);
      const closed = H.abandonPending(empty, mode).history;
      assert.equal(H.completeTeam(closed, '2026-12-28', mons(NEW_IDS), 'rom', newPack(id).symbols.romSha256, mode, ref).changed, false);
    }
  });

  await test(`[${id}] unir dos copias (otro PC, importar): nunca un equipo de una ROM en un día de la otra`, () => {
    const manifest = install(newPack(id));
    const noTeam = (d, extra = {}) => { const { final, ...rest } = d; return { ...rest, team: null, teamSource: null, ...extra }; };
    const date = '2026-12-29';
    const cases = [
      [noTeam(oldDay(id), { at: 1 }), newDay(id, { at: 2 })],
      [noTeam(newDay(id), { at: 1 }), oldDay(id, { at: 2 })],
      [noTeam(oldDay(id), { at: 1, content: null }), newDay(id, { at: 2 })],
    ];
    for (const [a, b] of cases) {
      for (const [x, y] of [[a, b], [b, a]]) {
        assert.equal(H.mergeHistory(history(id, { [date]: x }), history(id, { [date]: y })).days[date].team, null);
      }
    }
    // Un día migrado de las estadísticas no sabe nada de su ROM: se completa con el equipo Y su referencia.
    const migrated = noTeam(oldDay(id), { at: null, content: null, rom: null });
    const done = H.mergeHistory(history(id, { [date]: migrated }), history(id, { [date]: newDay(id) })).days[date];
    assert.deepEqual(names(teamView(done, manifest)), NEW_SHOWN);
    // Las dos copias enteras, en los dos órdenes: salen los mismos días.
    const h = mixed(id);
    assert.deepEqual(H.mergeHistory(h, h).days, h.days);
  });

  await test(`[${id}] archivo de días pasados: con la ROM nueva no se genera el equipo de un día antiguo`, () => {
    const now = newPack(id).manifest;
    const h = mixed(id);
    const q = (date, extra = {}) => O.isFromPreviousRom(date, { history: h, manifest: now, since: '2026-12-29', ...extra });
    assert.equal(q('2026-12-20'), true, 'jugado con la antigua');
    assert.equal(q('2026-12-30'), false, 'jugado con la nueva');
    assert.deepEqual([q('2026-12-01'), q('2026-12-28'), q('2026-12-29'), q('2027-01-05')], [true, true, false, false], 'sin jugar: por la fecha del cambio');
    // Quien siguió con la 3.2.0 después del cambio jugó ese día con la antigua.
    const late = history(id, { '2027-01-03': oldDay(id) });
    assert.equal(q('2027-01-03', { history: late }), true);
    // Sin fecha del cambio: desde el primer día que jugó con la nueva; sin ninguno, todo es antiguo.
    assert.deepEqual([q('2026-12-29', { since: null }), q('2026-12-31', { since: null })], [true, false]);
    assert.equal(q('2027-01-05', { since: null, history: null }), true);
    // Con el pack antiguo instalado el archivo funciona como siempre, salvo un día importado de la nueva.
    assert.equal(q('2026-12-01', { manifest: oldPack(id).manifest }), false);
    assert.equal(q('2026-12-30', { manifest: oldPack(id).manifest }), true);
    for (const saved of [true, false]) {
      const text = O.previousRomText('2026-12-20', now.name, saved);
      assert.match(text, /versión anterior de Daily (Red|Gold), que ya no está disponible/);
    }
  });

  await test(`[${id}] caché del archivo: una clave por ROM; las de antes se quitan y el historial no`, () => {
    const oldKey = O.archiveCacheKey(oldPack(id).manifest, oldPack(id).symbols);
    const newKey = O.archiveCacheKey(newPack(id).manifest, newPack(id).symbols);
    assert.notEqual(oldKey, newKey);
    assert.ok(newKey.endsWith(newPack(id).symbols.romSha256));
    assert.notEqual(O.archiveCacheKey(oldPack(id).manifest, {}), O.archiveCacheKey(newPack(id).manifest, {}), 'sin SHA, por versión');
    const keep = { [`hortelano:${id}:history`]: '{}', 'hortelano:dailysteven:archive-party-v2': '1', [newKey]: '2' };
    for (const [k, v] of Object.entries({ ...keep, [`hortelano:${id}:archive-party-v2`]: '3', [oldKey]: '4' })) localStorage.setItem(k, v);
    O.dropOldArchiveCaches(id, newKey);
    assert.deepEqual(Object.fromEntries(store), keep);
  });
}

await test('Steven y Cintia: ninguna fecha cuenta como de otra ROM', () => {
  for (const id of ['dailysteven', 'dailycintia']) {
    for (const h of [null, H.emptyHistory(id)]) assert.equal(O.isFromPreviousRom('2026-12-01', { history: h, manifest: oldPack(id).manifest }), false);
  }
});

await test('prácticas, llorón, simulaciones y equipos pasados no envían ninguna victoria a /win', async () => {
  const date = '2026-12-30';
  const fight = async (mode, run) => {
    store.clear();
    store.set('hortelano:player:instagram', 'me.player');
    const sent = [];
    const reply = (path) => async () => { sent.push(path); return { ok: true, data: {} }; };
    const attempts = createAttempts({
      storage: globalThis.localStorage,
      api: { postAttempt: reply('/attempt'), postFinish: reply('/attempt/finish'), submitWin: reply('/win') },
      configured: async () => true,
      now: () => Date.parse(`${date}T12:00:00Z`),
      locks: null,
      events: null,
    });
    const tracker = createFightTracker({ attempts, gameId: 'dailygold', seedFor: () => 7, recorder: () => null });
    let recorded = 0;
    tracker.started(date, mode, run);
    await new Promise((resolve) => setTimeout(resolve, 20)); // el /attempt sale durante la pelea
    await tracker.ended(date, mode, 'won', () => { recorded += 1; }, run);
    await attempts.flush();
    attempts.dispose();
    assert.equal(recorded, 1, 'el día se apunta igual');
    return sent;
  };
  assert.deepEqual(await fight('daily', { practice: false, simulating: false }), ['/attempt', '/win'], 'el daily sí');
  assert.deepEqual(await fight('lloron', {}), ['/attempt', '/attempt/finish'], 'llorón: solo marcador');
  // Los equipos pasados se juegan como práctica (con su semilla).
  for (const run of [{ practice: true }, { simulating: true }]) {
    for (const mode of ['daily', 'lloron']) assert.deepEqual(await fight(mode, run), []);
  }
  // La pantalla de juego dice siempre qué clase de partida es, y no envía victorias por su cuenta.
  const app = read('runner/app.js');
  for (const call of ['started', 'ended']) {
    const all = app.match(new RegExp(`\\branking\\.${call}\\([^;]*;`, 'g'));
    assert.ok(all.length && all.every((line) => line.includes('rankingRun()')), call);
  }
  assert.ok(app.includes('({ practice: Boolean(practiceSeed), simulating })'));
  for (const f of ['app', 'ranking-run', 'ranking-fight', 'ranking-screen', 'ranking-cover']) assert.ok(!/\bsubmitWin\b/.test(read(`runner/${f}.js`)), f);
});

await test('la caché antigua (sin ROM) ya no se usa y ningún día se lee con el lector del pack instalado', () => {
  assert.ok(!read('runner/app.js').includes('archive-party-v2'));
  for (const f of ['history-view', 'daily-dex', 'rival-stamp', 'achievements', 'hall-of-fame', 'share-card']) {
    assert.ok(!/teamReaderFor\(/.test(read(`runner/${f}.js`)), f);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
