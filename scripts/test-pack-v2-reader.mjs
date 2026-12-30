#!/usr/bin/env node
// Lector v2 del lanzador (bloque 6.2): cada consumidor de la tabla 3.3 lee primero los campos v2 del
// pack y, si no los hay, las tablas legadas.
//
// - Con packs v2: los casos de prueba de tests/fixtures/pack-v2/ (los cuatro packs actuales vistos
//   como v2) y un pack inventado con una ROM que NINGUNA tabla conoce. Si el lector sigue leyendo
//   sus turnos, su rival, sus nombres y sus sprites, es que ya no depende de las tablas por SHA.
// - Sin packs v2: los manifiestos v1 congelados de tests/fixtures/pack-v1/ se comportan como siempre.
// - Los packs reales de games/ pueden ser v1 o v2: se comprueba cada uno según su versión.
// Lo que se ve de un historial antiguo lo fija test-history-legacy.mjs.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => { store.clear(); },
};

const P = await import('../runner/pack-v2.js');
const { loadPackV2, pngSize } = await import('../runner/pack-loader.js');
const NC = await import('../runner/names-cache.js');
const BE = await import('../runner/battle-end.js');
const RV = await import('../runner/rival-variant.js');
const NE = await import('../runner/names-es.js');
const FS = await import('../runner/front-sprites.js');
const SAS = await import('../runner/steven-archive-sprites.js');
const { teamView } = await import('../runner/history-view.js');
const { rivalStampView } = await import('../runner/rival-stamp.js');
const { trainerPicFor } = await import('../runner/trainer-pics.js');
const { hofRoomFor } = await import('../runner/hof-backgrounds.js');
const { romCoverage, coverageWarnings } = await import('../runner/rom-coverage.js');
const { teamReaderFor } = await import('../runner/history-team.js');
const { BATTLE_RESULTS_BY_ROM } = await import('../runner/legacy/battle-results.js');
const { RIVAL_VARIANTS_BY_ROM } = await import('../runner/legacy/rival-variants.js');
const H = await import('../runner/history.js');
const { createHistoryRecorder } = await import('../runner/history-recorder.js');
const { loadHistory } = await import('../runner/history-store.js');
const daily = await import('../runner/daily.js');

// SIN_CASOS_V2=1: la suite sin los casos de prueba de tests/fixtures/pack-v2/ (los cuatro packs
// actuales vistos como v2). Se omiten los tests que los leen; el resto (pack inventado, tablas
// legadas, historial) sigue corriendo.
const SIN_CASOS_V2 = Boolean(process.env.SIN_CASOS_V2);
let passed = 0;
let failed = 0;
let skipped = 0;
async function testFx(name, fn) {
  if (SIN_CASOS_V2) { skipped += 1; console.log(`  --  ${name} (sin casos v2)`); return; }
  await test(name, fn);
}
async function test(name, fn) {
  P.forgetPacks();
  NC.forgetNames();
  store.clear();
  try { await fn(); passed += 1; console.log(`  ok  ${name}`); } catch (err) {
    failed += 1;
    console.error(`  FAIL ${name}`);
    console.error(err);
  }
}

const root = new URL('../', import.meta.url);
const readJson = (path) => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
const GAMES = ['dailyred', 'dailygold', 'dailysteven', 'dailycintia'];
const fixture = (id) => ({
  manifest: readJson(`tests/fixtures/pack-v2/${id}/game.manifest.json`),
  symbols: readJson(`tests/fixtures/pack-v2/${id}/archive/symbols.json`),
});
const v1 = (id) => readJson(`tests/fixtures/pack-v1/${id}/game.manifest.json`);
const v1Symbols = (id) => readJson(`tests/fixtures/pack-v1/${id}/archive/symbols.json`);
const real = (id) => readJson(`games/${id}/game.manifest.json`);
const realSymbols = (id) => readJson(`games/${id}/archive/symbols.json`);

// Un pack v2 inventado: expansión, ROM desconocida para todas las tablas legadas, dos variantes
// (una oculta en la tarjeta), turnos en el offset 21 y sprites de la expansión.
const NEW_ROM = 'ab'.repeat(32);
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const NAMES = { species: { 6: 'CHARIZARD-V2', 25: 'PIKACHU-V2' }, moves: { 1: 'PLACAJE-V2' }, items: { 4: 'BALL-V2' } };
const NAMES_BYTES = new TextEncoder().encode(JSON.stringify(NAMES));
const NAMES_HASH = sha(NAMES_BYTES);
const NEW = {
  manifest: {
    manifestVersion: 2,
    id: 'dailynuevo',
    name: 'Daily Nuevo',
    contentVersion: '0.1.0',
    modes: ['daily'],
    protocolId: 'dailymax-conf-v1+status-v1',
    client: { statsKey: 'hortelano:dailynuevo:stats', seedPrefix: 'dailynuevo:', bossLabel: 'NUEVO', titleAsset: 'assets/title.png', mutedKey: 'hortelano:dailynuevo:muted' },
    archive: { format: 'steven-expansion-v1', symbols: 'archive/symbols.json', names: 'archive/names-es.json', spriteSet: 'expansion-8fb02c6', speciesMax: 1572 },
    engine: { family: 'hol-expansion', gen: 4, base: '8fb02c6f' },
    battle: { turnCountOffset: 21, opponentParties: [1, 3] },
    rival: {
      variants: [
        { id: 'uno', label: 'Equipo uno', stamp: { species: 6 }, species: [6, 9, 3] },
        { id: 'dos', label: 'Equipo dos', stamp: { species: 25 }, hideOnCard: true, species: [25, 26], achievement: { id: 'dos', title: 'DOS', desc: 'Has ganado el equipo dos.' } },
      ],
    },
    ui: { bossImage: 'assets/boss.png', hofRoom: 'assets/hof.png', accent: '#102030' },
    compat: { minLauncherVersion: '3.2.0', runnerAdapters: ['dailymax-conf-v1+status-v1'] },
  },
  symbols: { romSha256: NEW_ROM, format: 'steven-expansion-v1', gPlayerParty: 0x03005000, gPlayerPartyCount: 0x03004ff0, gBattleResults: 0x03006000, gDailyMaxArchive: 0x03007000 },
};
const day = (extra = {}) => ({
  result: 'won', end: 'battle', at: 1, content: '0.1.0', rom: NEW_ROM, teamSource: 'rom',
  team: [6, 25].map((id) => ({ id, level: 100, item: 4, moves: [1], personality: 1, otId: 2, shiny: false })),
  ...extra,
});

// ---------------------------------------------------------------------------- manifiesto

await testFx('isPackV2: solo con manifestVersion >= 2; los v1 no', () => {
  for (const id of GAMES) {
    assert.equal(P.isPackV2(fixture(id).manifest), true, id);
    assert.equal(P.isPackV2(v1(id)), false, id);
  }
  assert.equal(P.isPackV2(null), false);
  assert.equal(P.isPackV2({ manifestVersion: '2' }), false);
});

await testFx('EXPANSION_GAMES por familia: v2 por engine.family, v1 por la lista legada', () => {
  assert.deepEqual(GAMES.map((id) => P.isExpansionPack(fixture(id).manifest)), [false, false, true, true]);
  assert.deepEqual(GAMES.map((id) => P.isExpansionPack(v1(id))), [false, false, true, true]);
  assert.equal(P.isExpansionPack(NEW.manifest), true, 'un juego nuevo no necesita entrar en ninguna lista');
  assert.equal(P.isExpansionPack({ ...v1('dailysteven'), id: 'dailynuevo' }), false, 'un v1 desconocido no es de la expansión');
  assert.equal(P.isExpansionPack(null), false);
});

await testFx('lectores del manifiesto v2: familia, offset, huecos, variantes y sprites; vacío con v1', () => {
  const { manifest } = fixture('dailycintia');
  assert.equal(P.packEngineFamily(manifest), 'hol-expansion');
  assert.equal(P.packTurnOffset(manifest), 21);
  assert.deepEqual(P.packOpponentParties(manifest), [1, 3]);
  assert.equal(P.packRivalVariants(manifest).length, 3);
  assert.equal(P.packSpriteSet(manifest), 'expansion-8fb02c6');
  const old = v1('dailycintia');
  assert.equal(P.packEngineFamily(old), null);
  assert.equal(P.packTurnOffset(old), null);
  assert.equal(P.packOpponentParties(old), null);
  assert.equal(P.packRivalVariants(old), null);
  assert.equal(P.packSpriteSet(old), null);
  assert.equal(P.packRef(old), null, 'un pack v1 no deja referencia en el historial');
  // Valores raros del manifiesto: se ignoran, no rompen.
  const odd = { manifestVersion: 2, battle: { turnCountOffset: -1, opponentParties: [1, 99] }, rival: { variants: [] }, engine: { family: 'otra' } };
  assert.equal(P.packTurnOffset(odd), null);
  assert.equal(P.packOpponentParties(odd), null);
  assert.equal(P.packRivalVariants(odd), null);
  assert.equal(P.packEngineFamily(odd), null);
});

await test('games/: cada pack real se lee según su versión (v1 o v2)', () => {
  for (const id of GAMES) {
    const manifest = real(id);
    const isV2 = manifest.manifestVersion !== undefined;
    assert.equal(P.isPackV2(manifest), isV2, id);
    assert.equal(P.isExpansionPack(manifest), isV2 ? manifest.engine.family === 'hol-expansion' : ['dailysteven', 'dailycintia'].includes(id), `${id}: familia`);
    assert.equal(P.packEngineFamily(manifest), isV2 ? manifest.engine.family : null, id);
    assert.equal(P.packTurnOffset(manifest), isV2 ? manifest.battle.turnCountOffset : null, id);
    assert.deepEqual(P.packOpponentParties(manifest), (isV2 && manifest.battle.opponentParties) || null, id);
    assert.equal(P.packRivalVariants(manifest)?.length ?? null, (isV2 && manifest.rival?.variants.length) || null, id);
    assert.equal(P.packSpriteSet(manifest), isV2 ? manifest.archive.spriteSet : null, id);
    if (!isV2) assert.equal(P.packRef(manifest), null, `${id}: un pack v1 no deja referencia en el historial`);
    else {
      assert.ok(Object.hasOwn(FS.SPRITE_SETS, manifest.archive.spriteSet), `${id}: conjunto de sprites conocido`);
      assert.ok(NC.isNamesTable(readJson(`games/${id}/${manifest.archive.names}`)), `${id}: tabla de nombres`);
    }
  }
});

// ---------------------------------------------------------------------------- turnos

await testFx('turnos: gBattleResults y el offset salen del pack, igual que la tabla legada', () => {
  for (const id of GAMES) {
    const { manifest, symbols } = fixture(id);
    const reader = teamReaderFor(manifest);
    const viaPack = BE.battleEndLayout(reader, symbols, manifest);
    const viaTable = BE.battleEndLayout(reader, { ...symbols, gBattleResults: undefined }, null);
    assert.equal(viaPack.turnOffset, manifest.battle.turnCountOffset, id);
    assert.deepEqual(viaPack, viaTable, `${id}: lo mismo que daba la tabla por SHA`);
  }
});

await test('turnos: un pack v2 con una ROM que ninguna tabla conoce se lee; sin v2, no', () => {
  assert.equal(NEW_ROM in BATTLE_RESULTS_BY_ROM, false);
  const layout = BE.battleEndLayout('steven-archive', NEW.symbols, NEW.manifest);
  assert.deepEqual(layout, { party: 0x03005000, battleResults: 0x03006000, turnOffset: 21 });
  const sinGBattleResults = { ...NEW.symbols, gBattleResults: undefined };
  assert.equal(BE.battleEndLayout('steven-archive', sinGBattleResults, NEW.manifest).battleResults, null, 'sin símbolo ni tabla, no se inventa');
  // Un offset del pack manda sobre el de la familia.
  const raro = { ...NEW.manifest, battle: { ...NEW.manifest.battle, turnCountOffset: 30 } };
  assert.equal(BE.battleEndLayout('steven-archive', NEW.symbols, raro).turnOffset, 30);
});

await test('turnos: se leen de la memoria con el offset del pack', () => {
  const layout = BE.battleEndLayout('steven-archive', NEW.symbols, { ...NEW.manifest, battle: { ...NEW.manifest.battle, turnCountOffset: 9 } });
  const mem = { read: (addr, len) => {
    const bytes = new Uint8Array(len);
    if (addr === layout.battleResults) bytes[9] = 4; // contador 4 → 5 turnos
    return bytes;
  } };
  assert.deepEqual(BE.readBattleEndFromMemory(mem, layout, null), { turns: 5, hp: null });
});

// ---------------------------------------------------------------------------- rival

await testFx('rival: huecos y variantes del pack, igual que las tablas legadas', () => {
  for (const id of ['dailysteven', 'dailycintia']) {
    const { manifest, symbols } = fixture(id);
    const viaPack = RV.rivalLayout('steven-archive', symbols, manifest);
    const viaTable = RV.rivalLayout('steven-archive', symbols, null);
    assert.ok(viaPack, id);
    assert.deepEqual(viaPack.parties, viaTable.parties, `${id}: huecos`);
    const pick = (list) => list.map((v) => [v.id, [...v.species].sort((a, b) => a - b)]);
    assert.deepEqual(pick(viaPack.variants), pick(viaTable.variants).filter(([vid]) => viaPack.variants.some((v) => v.id === vid)), `${id}: variantes públicas`);
  }
  assert.equal(RV.rivalLayout('gen3-party', fixture('dailyred').symbols, fixture('dailyred').manifest), null, 'Red no tiene variantes');
});

await test('rival: un pack v2 con ROM desconocida lee su rival sin tabla', () => {
  assert.equal(NEW_ROM in RIVAL_VARIANTS_BY_ROM, false);
  assert.equal(RV.rivalLayout('steven-archive', NEW.symbols, null), null, 'sin el manifiesto, la ROM no se conoce');
  const layout = RV.rivalLayout('steven-archive', NEW.symbols, NEW.manifest);
  assert.deepEqual(layout.parties, [0x03005000 + 600, 0x03005000 + 1800]);
  assert.equal(RV.matchVariant([6, 9, 3], layout.variants), 'uno');
  assert.equal(RV.matchVariant([25, 26], layout.variants), 'dos');
  assert.equal(RV.matchVariant([6, 9], layout.variants), null, 'nunca por subconjuntos');
  // Variantes mal formadas del pack: se ignoran todas y se vuelve a las tablas (aquí, ninguna).
  const roto = { ...NEW.manifest, rival: { variants: [{ id: 'X!', species: [1, 2] }] } };
  assert.equal(RV.rivalLayout('steven-archive', NEW.symbols, roto), null);
});

await testFx('rival: supportsRivalVariants y la cobertura de ROM con un manifiesto v2', () => {
  assert.equal(RV.supportsRivalVariants('steven-archive', NEW.manifest), true);
  assert.equal(RV.supportsRivalVariants('gen3-party', fixture('dailyred').manifest), false);
  const c = romCoverage('steven-archive', NEW.symbols, NEW.manifest);
  assert.deepEqual(c, { rom: NEW_ROM, turns: true, rivalSupported: true, rival: true });
  // Un v2 sin variantes no tiene nada que avisar.
  const sin = { ...NEW.manifest, rival: undefined };
  const c2 = romCoverage('steven-archive', NEW.symbols, sin);
  assert.deepEqual([c2.rivalSupported, c2.rival, c2.turns], [false, false, true]);
  // Sin manifiesto v2 (pack v1 desconocido): como siempre, avisa.
  const c3 = romCoverage('steven-archive', NEW.symbols, null);
  assert.deepEqual([c3.turns, c3.rivalSupported, c3.rival], [true, true, false]);
});

await test('cobertura desde el historial: un día con `pack` (v2) no avisa de ROM desconocida', () => {
  const dias = { '2026-12-20': day({ final: { turns: null, hp: [{ hp: 1, max: 2 }, null] } }) };
  const h = (extra) => ({ name: 'Daily Nuevo', history: { v: 2, game: 'dailynuevo', days: { '2026-12-20': { ...dias['2026-12-20'], ...extra } }, pending: null } });
  assert.equal(coverageWarnings([h({})]).length, 1, 'sin referencia v2 ni tabla, avisa (como antes)');
  assert.equal(coverageWarnings([h({ pack: { game: 'dailynuevo', contentVersion: '0.1.0', spriteSet: null, namesHash: null } })]).length, 0);
  P.registerPack({ manifest: NEW.manifest, symbols: NEW.symbols });
  assert.equal(coverageWarnings([h({})]).length, 0, 'con el pack v2 cargado tampoco');
});

await test('variantInfo/visibleVariantIds: del pack v2 cargado; las ocultas no cuentan', () => {
  assert.equal(RV.variantInfo(NEW_ROM, 'uno', null, 'dailynuevo'), null, 'sin registrar, no se sabe');
  P.registerPack({ manifest: NEW.manifest, symbols: NEW.symbols, baseUrl: 'https://x.test/games/dailynuevo/' });
  assert.equal(RV.variantInfo(NEW_ROM, 'uno').label, 'Equipo uno');
  assert.equal(RV.variantInfo(NEW_ROM, 'dos').achievement.id, 'dos');
  assert.deepEqual(RV.visibleVariantIds(NEW_ROM), ['uno']);
  // Una ROM antigua del mismo juego (sin registrar) usa las variantes del pack actual.
  const OLD_ROM = 'cd'.repeat(32);
  assert.equal(RV.variantInfo(OLD_ROM, 'uno'), null, 'por ROM sola no');
  assert.equal(RV.variantInfo(OLD_ROM, 'uno', null, 'dailynuevo').id, 'uno', 'por juego, sí (paso 3)');
  assert.deepEqual(RV.visibleVariantIds(OLD_ROM, 'dailynuevo'), ['uno']);
  // Las tablas legadas siguen mandando para su ROM.
  const CINTIA = Object.keys(RIVAL_VARIANTS_BY_ROM)[0];
  assert.equal(RV.variantInfo(CINTIA, RIVAL_VARIANTS_BY_ROM[CINTIA][0].id, null, 'dailynuevo').id, RIVAL_VARIANTS_BY_ROM[CINTIA][0].id);
});

await test('sello: con species, trainers e image del pack; sin imagen, nunca medio sello', () => {
  const manifest = { ...NEW.manifest, rival: { variants: [
    { id: 'uno', label: 'Uno', stamp: { species: 6 }, species: [6, 9] },
    { id: 'img', label: 'Imagen', stamp: { image: 'assets/stamp.png' }, species: [25, 26] },
    { id: 'mala', label: 'Mala', stamp: { image: '../fuera.png' }, species: [1, 2] },
  ] } };
  P.registerPack({ manifest, symbols: NEW.symbols, baseUrl: 'https://x.test/games/dailynuevo/' });
  const d = (v) => day({ rival: { v } });
  assert.equal(rivalStampView(d('uno'), manifest).parts[0].kind, 'species');
  const img = rivalStampView(d('img'), manifest);
  assert.deepEqual(img.parts, [{ kind: 'image', path: 'https://x.test/games/dailynuevo/assets/stamp.png' }]);
  assert.equal(rivalStampView(d('mala'), manifest), null, 'una ruta que se sale del pack no dibuja nada');
});

// ---------------------------------------------------------------------------- nombres y sprites

await test('nombres: la tabla del pack v2 (por ROM y por hash); lo legado sigue igual', () => {
  assert.equal(NE.namesTableFor({ reader: 'steven-archive', romSha256: NEW_ROM }), null, 'sin pack, ROM desconocida: null como antes');
  P.registerPack({ manifest: NEW.manifest, symbols: NEW.symbols, names: NAMES, namesHash: NAMES_HASH });
  const t = NE.namesTableFor({ reader: 'steven-archive', romSha256: NEW_ROM });
  assert.equal(NE.speciesNameEs(t, 6), 'CHARIZARD-V2');
  // Un día antiguo del mismo juego con otra ROM: los nombres del pack actual (paso 3).
  const t2 = NE.namesTableFor({ reader: 'steven-archive', game: 'dailynuevo', romSha256: 'cd'.repeat(32) });
  assert.equal(NE.speciesNameEs(t2, 25), 'PIKACHU-V2');
  // Una ROM legada no se toca aunque haya un pack v2 cargado.
  const legacyRom = Object.keys(RIVAL_VARIANTS_BY_ROM)[0];
  const t3 = NE.namesTableFor({ reader: 'steven-archive', game: 'dailynuevo', romSha256: legacyRom });
  assert.notEqual(t3, t);
  assert.equal(NE.speciesNameEs(t3, 6) === 'CHARIZARD-V2', false);
  assert.equal(NE.namesTableFor({ reader: 'gen3-party' }), NE.namesTableFor({ reader: 'gen3-party', game: 'dailynuevo' }), 'Red/Gold v1: la tabla de Rojo Fuego');
});

await test('nombres: un día con pack.namesHash usa la tabla de esa versión aunque el pack se haya actualizado', () => {
  NC.rememberNames(NAMES_HASH, NAMES);
  const nuevaVersion = { ...NAMES, species: { ...NAMES.species, 6: 'CHARIZARD-V3' } };
  const nuevoHash = sha(new TextEncoder().encode(JSON.stringify(nuevaVersion)));
  P.registerPack({ manifest: { ...NEW.manifest, contentVersion: '0.2.0' }, symbols: { ...NEW.symbols, romSha256: 'ef'.repeat(32) }, names: nuevaVersion, namesHash: nuevoHash });
  const viejo = NE.namesTableFor({ reader: 'steven-archive', game: 'dailynuevo', romSha256: NEW_ROM, pack: { game: 'dailynuevo', contentVersion: '0.1.0', spriteSet: null, namesHash: NAMES_HASH } });
  assert.equal(NE.speciesNameEs(viejo, 6), 'CHARIZARD-V2');
  const actual = NE.namesTableFor({ reader: 'steven-archive', game: 'dailynuevo', romSha256: 'ef'.repeat(32) });
  assert.equal(NE.speciesNameEs(actual, 6), 'CHARIZARD-V3');
});

await test('teamView: nombres y sprite del pack v2 en un día guardado con su referencia', () => {
  P.registerPack({ manifest: NEW.manifest, symbols: NEW.symbols, names: NAMES, namesHash: NAMES_HASH });
  const ref = P.packRef(NEW.manifest, NAMES_HASH);
  const view = teamView(day({ pack: ref }), NEW.manifest);
  assert.equal(view[0].species, 'CHARIZARD-V2');
  assert.equal(view[0].item, 'BALL-V2');
  assert.deepEqual(view[0].moves, ['PLACAJE-V2']);
  assert.equal(view[0].sprite, 'sprites/front/expansion-8fb02c6/6.png');
  // Un conjunto de sprites que el lanzador no conoce: sin sprite (y no se usa otro por error).
  const raro = teamView(day({ pack: { ...ref, spriteSet: 'expansion-ffffff0' } }), NEW.manifest);
  assert.equal(raro[0].sprite, null);
});

await test('sprites: el conjunto lo elige el pack; sin él, la familia del lector (v1)', () => {
  assert.equal(FS.frontSpritePath('steven-archive', 6), 'sprites/front/expansion-8fb02c6/6.png');
  assert.equal(FS.frontSpritePath('steven-archive', 6, 'expansion-8fb02c6'), FS.frontSpritePath('steven-archive', 6));
  assert.equal(FS.frontSpritePath('gen3-party', 6, 'pokefirered-037335f'), FS.frontSpritePath('gen3-party', 6));
  assert.equal(FS.frontSpritePath('steven-archive', 6, 'no-existe'), null);
  assert.equal(FS.frontSpritePath('steven-archive', 494, 'expansion-8fb02c6'), null, 'el máximo del conjunto');
  assert.equal(FS.spriteSetFor('desconocido'), null);
  assert.deepEqual(Object.keys(FS.SPRITE_SETS).sort(), ['expansion-8fb02c6', 'pokefirered-037335f']);
});

await test('sprites del archivo: una ROM v2 con spriteSet de la expansión se reconoce sin tabla', () => {
  assert.equal(SAS.stevenArchiveFrontPath(6, NEW_ROM), null, 'sin registrar, ROM desconocida');
  assert.equal(SAS.stevenArchiveIconId(6, NEW_ROM), null);
  P.registerPack({ manifest: NEW.manifest, symbols: NEW.symbols });
  assert.equal(SAS.stevenArchiveFrontPath(6, NEW_ROM), 'sprites/front/expansion-8fb02c6/6.png');
  assert.ok(SAS.stevenArchiveIconId(6, NEW_ROM) > 0);
  P.forgetPacks();
  P.registerPack({ manifest: { ...NEW.manifest, archive: { ...NEW.manifest.archive, spriteSet: 'otro-conjunto' } }, symbols: NEW.symbols });
  assert.equal(SAS.stevenArchiveFrontPath(6, NEW_ROM), null, 'conjunto desconocido: nada');
  assert.equal(SAS.stevenArchiveIconId(6, NEW_ROM), null);
});

// ---------------------------------------------------------------------------- imágenes del pack

await test('ui del pack: imagen del jefe y sala; sin pack v2, las de siempre', () => {
  assert.equal(trainerPicFor('dailynuevo'), null);
  assert.equal(hofRoomFor('dailynuevo'), null);
  const antes = [trainerPicFor('dailyred'), hofRoomFor('dailyred')];
  P.registerPack({
    manifest: NEW.manifest,
    symbols: NEW.symbols,
    ui: { bossImage: 'https://x.test/games/dailynuevo/assets/boss.png', hofRoom: { path: 'https://x.test/games/dailynuevo/assets/hof.png', width: 240, height: 160 } },
  });
  assert.equal(trainerPicFor('dailynuevo'), 'https://x.test/games/dailynuevo/assets/boss.png');
  assert.deepEqual(hofRoomFor('dailynuevo'), { key: 'dailynuevo', path: 'https://x.test/games/dailynuevo/assets/hof.png', width: 240, height: 160 });
  assert.deepEqual([trainerPicFor('dailyred'), hofRoomFor('dailyred')], antes, 'los de v1 no cambian');
});

await test('packAssetUrl: solo rutas limpias dentro de la carpeta del pack', () => {
  P.registerPack({ manifest: NEW.manifest, symbols: NEW.symbols, baseUrl: 'https://x.test/games/dailynuevo/' });
  assert.equal(P.packAssetUrl('dailynuevo', 'assets/a.png'), 'https://x.test/games/dailynuevo/assets/a.png');
  for (const mala of ['../a.png', 'assets/../../a.png', '/a.png', 'https://otro.test/a.png', 'assets\\a.png', '', 'assets//a.png', './a.png', null]) {
    assert.equal(P.packAssetUrl('dailynuevo', mala), null, String(mala));
  }
  assert.equal(P.packAssetUrl('otro', 'assets/a.png'), null, 'pack no cargado');
});

// ---------------------------------------------------------------------------- historial

await test('historial: el día guarda la referencia del pack v2; con un pack v1 no se añade nada', () => {
  const ref = P.packRef(NEW.manifest, NAMES_HASH);
  assert.deepEqual(ref, { game: 'dailynuevo', contentVersion: '0.1.0', spriteSet: 'expansion-8fb02c6', namesHash: NAMES_HASH });
  let h = H.emptyHistory('dailynuevo');
  h = H.setPending(h, '2026-12-20', { at: 5, content: '0.1.0', mode: 'daily', pack: ref }).history;
  assert.deepEqual(H.pendingOf(h).pack, ref);
  h = H.completePendingTeam(h, '2026-12-20', day().team, 'rom', NEW_ROM, 'daily', ref).history;
  h = H.recordDay(h, '2026-12-20', { result: 'won', end: 'battle', at: 5, content: '0.1.0' }).history;
  assert.deepEqual(h.days['2026-12-20'].pack, ref);
  assert.deepEqual(H.normalizeHistory(JSON.parse(JSON.stringify(h)), 'dailynuevo').days['2026-12-20'].pack, ref, 'sobrevive a guardar y leer');

  // Pack v1: ninguna clave `pack`, ni en el día ni en el pendiente.
  let old = H.emptyHistory('dailyred');
  old = H.setPending(old, '2026-12-20', { at: 5, content: '0.2.3', mode: 'daily', pack: null }).history;
  assert.equal('pack' in H.pendingOf(old), false);
  old = H.recordDay(old, '2026-12-20', { result: 'lost', end: 'battle', at: 5, content: '0.2.3', pack: null }).history;
  assert.equal('pack' in old.days['2026-12-20'], false);
});

await test('historial: referencias de pack inválidas se descartan; un día nunca se pierde por ellas', () => {
  for (const mala of [{}, { game: 'X', contentVersion: '1' }, { game: 'a', contentVersion: '' }, 'texto', 7, { game: 'a', contentVersion: '1', namesHash: 'zz' }]) {
    const d = H.normalizeDay({ ...day(), pack: mala });
    assert.ok(d, 'el día sigue');
    if (mala && mala.game === 'a' && mala.contentVersion === '1') assert.equal(d.pack.namesHash, null);
    else assert.equal('pack' in d, false);
  }
});

await test('historial: la unión de dos copias conserva la referencia del equipo que se completa', () => {
  const ref = P.packRef(NEW.manifest, NAMES_HASH);
  const sinEquipo = { v: 2, game: 'dailynuevo', pending: null, days: { '2026-12-20': { mode: 'daily', result: 'won', end: 'battle', at: 5, content: '0.1.0', rom: null, team: null, teamSource: null } } };
  const conEquipo = H.normalizeHistory({ v: 2, game: 'dailynuevo', pending: null, days: { '2026-12-20': { ...day({ at: 6, pack: ref }) } } }, 'dailynuevo');
  const merged = H.mergeHistory(H.normalizeHistory(sinEquipo, 'dailynuevo'), conEquipo);
  assert.deepEqual(merged.days['2026-12-20'].pack, ref);
  assert.ok(merged.days['2026-12-20'].team);
});

await test('recorder: guarda la referencia del pack v2 en el pendiente, el día y sin tocar los v1', async () => {
  const ref = P.packRef(NEW.manifest, NAMES_HASH);
  const DATE = '2026-12-12';
  const TEAM = [1, 2, 3, 4, 5, 6].map((id, i) => ({ id, level: 100, item: false, moves: [10 + i], personality: 1000 + i, otId: 7, shiny: false }));
  const quiet = console.warn;
  console.warn = () => {}; // avisos de cobertura de ROM de los símbolos simulados
  try {
  for (const [manifest, getPackRef, esperada] of [[NEW.manifest, () => ref, ref], [v1('dailyred'), () => null, undefined], [v1('dailyred'), undefined, undefined]]) {
    store.clear();
    const recorder = createHistoryRecorder({
      manifest,
      getEmulator: () => ({}),
      seedFor: (date) => daily.dailySeed(date),
      loadSymbols: async () => ({ romSha256: NEW_ROM }),
      getPackRef,
      retries: 1,
      retryMs: 1,
      readTeam: async () => TEAM,
    });
    daily.configureDaily({ statsKey: manifest.client.statsKey, seedPrefix: manifest.client.seedPrefix, onBattleStarted: recorder.onBattleStarted, onRecorded: recorder.onRecorded });
    const loaded = daily.loadStats();
    await recorder.ready(loaded);
    const stats = daily.settleAbandonedGame(loaded);
    daily.markBattleStarted(stats, DATE);
    await recorder.idle();
    assert.deepEqual(loadHistory().pending.pack, esperada);
    daily.recordResult(stats, DATE, true);
    await recorder.idle();
    const saved = loadHistory().days[DATE];
    assert.deepEqual(saved.pack, esperada);
    assert.equal('pack' in saved, esperada !== undefined, 'solo con packs v2 hay clave');
  }
  } finally { console.warn = quiet; }
});

// ---------------------------------------------------------------------------- caché de nombres

await test('names-cache: guarda por hash, sobrevive a la memoria y no guarda basura', () => {
  assert.equal(NC.rememberNames('no-es-un-hash', NAMES), false);
  assert.equal(NC.rememberNames(NAMES_HASH, { species: {} }), false, 'tabla incompleta');
  assert.equal(NC.knownNames(NAMES_HASH), null);
  assert.equal(NC.rememberNames(NAMES_HASH, NAMES), true);
  NC.forgetNames(); // otra sesión: solo localStorage
  assert.deepEqual(NC.knownNames(NAMES_HASH), NAMES);
  store.set(`hortelano:names:${NAMES_HASH}`, '{roto');
  NC.forgetNames();
  assert.equal(NC.knownNames(NAMES_HASH), null, 'JSON dañado: se ignora');
});

await test('names-cache: como mucho 12 tablas; las más antiguas se borran', () => {
  const hashes = Array.from({ length: 14 }, (_, i) => sha(new TextEncoder().encode(`tabla-${i}`)));
  for (const h of hashes) NC.rememberNames(h, NAMES);
  NC.forgetNames();
  assert.equal(NC.knownNames(hashes[0]), null);
  assert.equal(NC.knownNames(hashes[1]), null);
  assert.deepEqual(NC.knownNames(hashes[13]), NAMES);
  assert.equal([...store.keys()].filter((k) => /^hortelano:names:[a-f0-9]{64}$/.test(k)).length, 12);
});

await test('names-cache: prefetch trae la tabla que falta solo si sus bytes dan el hash', async () => {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(String(url));
    const ok = String(url).endsWith(`${NAMES_HASH}.json`);
    const body = String(url).includes('bad') ? new TextEncoder().encode('{"species":{},"moves":{},"items":{}}') : NAMES_BYTES;
    return { ok, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) };
  };
  const loaded = await NC.prefetchNames([NAMES_HASH, NAMES_HASH, 'no-hash'], { baseUrl: 'https://x.test/games/dailynuevo/', fetchFn });
  assert.deepEqual(loaded, [NAMES_HASH]);
  assert.deepEqual(calls, [`https://x.test/games/dailynuevo/names/${NAMES_HASH}.json`]);
  assert.deepEqual(NC.knownNames(NAMES_HASH), NAMES);
  // Ya conocida: no vuelve a pedirla.
  await NC.prefetchNames([NAMES_HASH], { baseUrl: 'https://x.test/games/dailynuevo/', fetchFn });
  assert.equal(calls.length, 1);
  // Bytes que no dan el hash pedido: rechazada, y sin red no lanza.
  const otro = sha(new TextEncoder().encode('otro'));
  const bad = async () => ({ ok: true, arrayBuffer: async () => NAMES_BYTES.buffer.slice(0) });
  assert.deepEqual(await NC.prefetchNames([otro], { baseUrl: 'https://x.test/', fetchFn: bad }), []);
  assert.deepEqual(await NC.prefetchNames([otro], { baseUrl: 'https://x.test/', fetchFn: async () => { throw new Error('sin red'); } }), []);
});

// ---------------------------------------------------------------------------- cargador

await test('pack-loader: carga símbolos, nombres e imágenes de un pack v2 y lo registra', async () => {
  const png = new Uint8Array(33);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  new DataView(png.buffer).setUint32(16, 240);
  new DataView(png.buffer).setUint32(20, 160);
  const files = {
    'archive/symbols.json': new TextEncoder().encode(JSON.stringify(NEW.symbols)),
    'archive/names-es.json': NAMES_BYTES,
    'assets/hof.png': png,
  };
  const fetchFn = async (url) => {
    const rel = String(url).replace('https://x.test/games/dailynuevo/', '');
    const bytes = files[rel];
    return { ok: Boolean(bytes), status: bytes ? 200 : 404, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
  };
  const entry = await loadPackV2({ manifest: NEW.manifest, packBase: 'https://x.test/games/dailynuevo', fetchFn });
  assert.equal(entry.rom, NEW_ROM);
  assert.equal(entry.namesHash, NAMES_HASH);
  assert.deepEqual(entry.ref, { game: 'dailynuevo', contentVersion: '0.1.0', spriteSet: 'expansion-8fb02c6', namesHash: NAMES_HASH });
  assert.deepEqual(entry.ui.hofRoom, { path: 'https://x.test/games/dailynuevo/assets/hof.png', width: 240, height: 160 });
  assert.equal(entry.ui.bossImage, 'https://x.test/games/dailynuevo/assets/boss.png');
  assert.equal(P.packForRom(NEW_ROM), entry);
  assert.deepEqual(NC.knownNames(NAMES_HASH), NAMES, 'queda en la caché de nombres');
  assert.deepEqual(pngSize(png), { width: 240, height: 160 });
  assert.equal(pngSize(new Uint8Array(40)), null);
});

await test('pack-loader: cada pieza falla por separado y sin lanzar; con un pack v1 no hace nada', async () => {
  const quiet = console.warn;
  console.warn = () => {};
  try {
    const nada = async () => ({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) });
    const entry = await loadPackV2({ manifest: NEW.manifest, packBase: 'https://x.test/games/dailynuevo/', fetchFn: nada });
    assert.equal(entry.rom, null);
    assert.equal(entry.names, null);
    assert.equal(entry.ui.hofRoom, undefined, 'sin sala, fondo liso');
    assert.equal(entry.ref.namesHash, null);
    const sinFetch = async () => { throw new Error('no debería pedir nada'); };
    assert.equal(await loadPackV2({ manifest: v1('dailygold'), packBase: 'https://x.test/', fetchFn: sinFetch }), null);
  } finally { console.warn = quiet; }
});

// ---------------------------------------------------------------------------- ROM en otros idiomas

const EN_ROM = 'cd'.repeat(32);
const TWO = { ...NEW.manifest, rom: { path: 'rom/nuevo.gba.gz', configMagic: 'M' }, locales: { en: { rom: 'rom/nuevo-en.gba.gz', symbols: 'archive/symbols-en.json' } } };

await test('someWithoutLocale: el aviso del menú, solo si algún daily no trae ROM inglesa', () => {
  const { locales, ...ONE } = TWO;
  assert.ok(locales.en);
  assert.equal(P.someWithoutLocale([{ manifest: TWO }, { manifest: TWO }], 'en'), false);
  assert.equal(P.someWithoutLocale([{ manifest: TWO }, { manifest: ONE }], 'en'), true);
  assert.equal(P.someWithoutLocale([{ manifest: TWO }, { manifest: null }], 'en'), false, 'un pack sin leer no cuenta');
  assert.equal(P.someWithoutLocale([], 'en'), false);
});

await test('localizedManifest: cambia solo la ROM y los símbolos, y solo si el pack trae ese idioma', () => {
  const before = structuredClone(TWO);
  const en = P.localizedManifest(TWO, 'en');
  assert.deepEqual(en, { ...TWO, rom: { ...TWO.rom, path: 'rom/nuevo-en.gba.gz' }, archive: { ...TWO.archive, symbols: 'archive/symbols-en.json' } });
  assert.deepEqual(TWO, before, 'el manifiesto del pack no se toca');
  assert.equal(P.packHasLocale(TWO, 'en'), true);
  for (const [manifest, language] of [[TWO, 'es'], [TWO, 'toString'], [NEW.manifest, 'en'], [v1('dailygold'), 'en'],
    [{ ...TWO, manifestVersion: undefined }, 'en'], [{ ...TWO, locales: { en: { rom: 'rom/x.gz' } } }, 'en']]) {
    assert.equal(P.localizedManifest(manifest, language), manifest, 'el mismo objeto');
    assert.equal(P.packHasLocale(manifest, language), false);
  }
});

await test('pack-loader: las ROM de los dos idiomas son el mismo pack, y un día de cualquiera se ve igual', async () => {
  const symbolsEn = { ...NEW.symbols, romSha256: EN_ROM };
  const loader = (files) => async (url) => {
    const body = files[new URL(url).pathname.split('/dailynuevo/')[1]];
    const bytes = body instanceof Uint8Array ? body : new TextEncoder().encode(JSON.stringify(body ?? null));
    return { ok: body !== undefined, status: body === undefined ? 404 : 200, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
  };
  const files = { 'archive/symbols.json': NEW.symbols, 'archive/symbols-en.json': symbolsEn, 'archive/names-es.json': NAMES_BYTES };
  const manifest = { ...TWO, ui: undefined };
  const entry = await loadPackV2({ manifest, packBase: 'https://x.test/games/dailynuevo', fetchFn: loader(files) });
  assert.equal(entry.rom, NEW_ROM);
  assert.equal(P.packForRom(NEW_ROM), entry);
  assert.equal(P.packForRom(EN_ROM), entry);
  assert.equal(RV.variantInfo(EN_ROM, 'uno')?.label, 'Equipo uno');
  for (const pack of [entry.ref, undefined]) {
    const [es, en] = [NEW_ROM, EN_ROM].map((rom) => teamView(day({ rom, pack }), manifest));
    assert.deepEqual(en, es);
    assert.ok(en.every((mon) => mon.sprite));
  }
  // Si faltan los símbolos ingleses, el pack español se carga igual.
  P.forgetPacks();
  const quiet = console.warn;
  console.warn = () => {};
  try {
    const { 'archive/symbols-en.json': _, ...onlyEs } = files;
    const spanish = await loadPackV2({ manifest, packBase: 'https://x.test/games/dailynuevo', fetchFn: loader(onlyEs) });
    assert.equal(P.packForRom(NEW_ROM), spanish);
    assert.equal(P.packForRom(EN_ROM), null);
  } finally { console.warn = quiet; }
});

// ---------------------------------------------------------------------------- los packs v1 siguen igual

await test('games/: sin registrar ningún pack, los turnos salen del manifiesto y los símbolos reales', () => {
  for (const id of GAMES) {
    const manifest = real(id);
    const reader = teamReaderFor(manifest) ?? 'steven-archive';
    const sym = realSymbols(id);
    assert.equal(P.packForGame(id), null);
    const layout = BE.battleEndLayout(reader, sym, manifest);
    assert.equal(layout?.turnOffset, manifest.battle?.turnCountOffset ?? (reader === 'gen3-party' ? 0x13 : 0x15), id);
    const expected = manifest.manifestVersion === undefined ? BATTLE_RESULTS_BY_ROM[sym.romSha256] ?? sym.gBattleResults ?? null : sym.gBattleResults;
    assert.equal(layout?.battleResults, expected, id);
  }
});

await test('sin packs v2 cargados el lector da lo mismo que antes para los cuatro juegos', () => {
  for (const id of GAMES) {
    const manifest = v1(id);
    const reader = teamReaderFor(manifest) ?? 'steven-archive';
    const sym = v1Symbols(id);
    assert.equal(P.packForGame(id), null);
    const layout = BE.battleEndLayout(reader, sym, manifest);
    assert.equal(layout?.turnOffset, reader === 'gen3-party' ? 0x13 : 0x15, id);
    assert.equal(layout?.battleResults, BATTLE_RESULTS_BY_ROM[sym.romSha256] ?? sym.gBattleResults ?? null, id);
  }
});

console.log(`\n${passed} pruebas bien${skipped ? `, ${skipped} omitidas (SIN_CASOS_V2)` : ''}${failed ? `, ${failed} fallan` : ''}.`);
process.exit(failed ? 1 : 0);
