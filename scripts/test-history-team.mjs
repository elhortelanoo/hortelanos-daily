#!/usr/bin/env node
/**
 * Unit tests for runner/history-team.js (equipo del historial leído de la RAM),
 * con memoria simulada para las dos estructuras y los cuatro dailies.
 * La comprobación con partidas reales está en docs/PLAN-HISTORIAL.md (sección 4).
 * Run: node scripts/test-history-team.mjs
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const { teamReaderFor, toHistoryTeam, readTeamFromMemory, readTeamFromEmulator } = await import('../runner/history-team.js');
const { boxMonIdentity } = await import('../runner/mon-identity.js');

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

const { MIXED_GAMES, newPack, oldPack } = await import('./lib-mixed-roms.mjs');
const gamesDir = new URL('../games/', import.meta.url);
const manifests = Object.fromEntries(readdirSync(gamesDir, { withFileTypes: true }).filter((d) => d.name !== 'mundodecampeones')
  .filter((d) => d.isDirectory())
  .map((d) => [d.name, JSON.parse(readFileSync(new URL(`${d.name}/game.manifest.json`, gamesDir), 'utf8'))]));

// Los packs de Steven y Cintia del repo están en «awaiting-content-pack»; los publicados
// declaran el formato de archivo así (comprobado en los packs instalados 0.1.11 y 0.1.3).
const withPack = (m) => ({ ...m, archive: { format: 'steven-expansion-v1', symbols: 'archive/symbols.json' } });

// Memoria simulada: { read(addr, len) } sobre trozos sueltos.
function fakeMemory(regions) {
  return {
    read(addr, len) {
      for (const [base, bytes] of regions) {
        if (addr >= base && addr + len <= base + bytes.length) return bytes.subarray(addr - base, addr - base + len);
      }
      throw new Error(`fuera de la memoria simulada: ${addr.toString(16)}`);
    },
  };
}

// --- struct Pokemon (100 bytes), igual en pokefirered y en expansion: cifrado de verdad
// (XOR con otId ^ personality, orden de subestructuras por personality % 24, suma de control).
const ORDERS = [
  'GAEM', 'GAME', 'GEAM', 'GEMA', 'GMAE', 'GMEA', 'AGEM', 'AGME', 'AEGM', 'AEMG', 'AMGE', 'AMEG',
  'EGAM', 'EGMA', 'EAGM', 'EAMG', 'EMGA', 'EMAG', 'MGAE', 'MGEA', 'MAGE', 'MAEG', 'MEGA', 'MEAG',
];
function encodeMon({ species, item = 0, moves = [], level = 100, personality, otId }) {
  const plain = { G: new Uint8Array(12), A: new Uint8Array(12), E: new Uint8Array(12), M: new Uint8Array(12) };
  const gv = new DataView(plain.G.buffer);
  gv.setUint16(0, species, true);
  gv.setUint16(2, item, true);
  const av = new DataView(plain.A.buffer);
  moves.forEach((id, i) => av.setUint16(i * 2, typeof id === 'object' ? id.id : id, true));
  const b = new Uint8Array(100);
  const v = new DataView(b.buffer);
  v.setUint32(0, personality, true);
  v.setUint32(4, otId, true);
  const secure = new Uint8Array(48);
  [...ORDERS[personality % 24]].forEach((letter, i) => secure.set(plain[letter], i * 12));
  const sv = new DataView(secure.buffer);
  let sum = 0;
  for (let i = 0; i < 48; i += 2) sum = (sum + sv.getUint16(i, true)) & 0xffff;
  v.setUint16(28, sum, true);
  const key = (personality ^ otId) >>> 0;
  for (let i = 0; i < 48; i += 4) v.setUint32(32 + i, (sv.getUint32(i, true) ^ key) >>> 0, true);
  b[84] = level;
  return b;
}
function partyBytes(mons) {
  const party = new Uint8Array(600);
  mons.forEach((m, i) => party.set(m instanceof Uint8Array ? m : encodeMon(m), i * 100));
  return party;
}

// --- pokefirered
const GEN3 = { gPlayerParty: 0x02024284, gPlayerPartyCount: 0x02024029 };
function gen3Memory(mons, count = mons.length) {
  const party = partyBytes(mons);
  return fakeMemory([[GEN3.gPlayerParty, party], [GEN3.gPlayerPartyCount, Uint8Array.of(count)]]);
}
const gen3Team = [
  { species: 376, item: 187, moves: [13, 290, 216, 258], personality: 0x9A3F_0C17, otId: 0x1234_ABCD }, // Absol, Kings Rock…
  { species: 305, item: 0, moves: [98, 104, 218, 263], personality: 0x0000_0005, otId: 0x1234_ABCD }, // sin objeto
  { species: 324, item: 179, moves: [90, 57, 92, 216], personality: 0xFFFF_FFFF, otId: 0x1234_ABCD },
  { species: 125, item: 219, moves: [43, 104, 129, 231], personality: 0x7000_0016, otId: 0x1234_ABCD },
  { species: 317, item: 133, moves: [263, 289, 20, 70], personality: 0x0BAD_F00D, otId: 0x1234_ABCD },
  { species: 289, item: 199, moves: [45, 231, 237, 216], personality: 0x5555_5555, otId: 0x1234_ABCD },
];

// --- pokeemerald-expansion: bloque gDailyMaxArchive (semilla + 6 × 216 bytes).
const CHARMAP = Object.fromEntries('ABCDEFGHIJKLMNOPQRSTUVWXYZ '.split('').map((c, i) => [i + 1, c]));
const encode = (text) => [...text].map((c) => Number(Object.keys(CHARMAP).find((k) => CHARMAP[k] === c)));
const STEVEN = {
  gPlayerParty: 0x02024284, gPlayerPartyCount: 0x02024029, gDailyMaxArchive: 0x0203C000, charmap: CHARMAP, romSha256: 'f'.repeat(64),
};
// gPlayerParty en otro orden que el bloque de archivo, a propósito: se empareja por especie.
const PARTY_ORDER = [3, 0, 5, 1, 4, 2];
function stevenMemory(seed, mons, { count = 6, archiveSeed = seed, party = PARTY_ORDER.map((i) => mons[i]) } = {}) {
  const bytes = new Uint8Array(4 + 6 * 216);
  const v = new DataView(bytes.buffer);
  v.setUint32(0, archiveSeed, true);
  mons.forEach((m, slot) => {
    const base = 4 + slot * 216;
    v.setUint16(base, m.species, true);
    v.setUint16(base + 4, m.item ?? 0, true);
    (m.moves ?? []).forEach((mv, i) => v.setUint16(base + 6 + i * 2, mv.id, true));
    bytes[base + 27] = m.level ?? 100;
    bytes[base + 28] = m.shiny ? 1 : 0;
    const texts = [m.name, 'HABILIDAD', m.itemName ?? '', ...(m.moves ?? []).map((mv) => mv.name)];
    texts.forEach((t, i) => {
      const start = base + 45 + i * 24;
      bytes.fill(255, start, start + 24);
      bytes.set(encode(t), start);
    });
  });
  const regions = [[STEVEN.gDailyMaxArchive, bytes], [STEVEN.gPlayerPartyCount, Uint8Array.of(count)]];
  if (party) regions.push([STEVEN.gPlayerParty, partyBytes(party)]);
  return fakeMemory(regions);
}
const stevenTeam = [
  { species: 213, name: 'SHUCKLE', item: 234, itemName: 'RESTOS', moves: [{ id: 360, name: 'GIRO BOLA' }, { id: 186, name: 'SEDUCCION' }], personality: 0xC0DE_0001, otId: 0x0BEE_F00D },
  { species: 471, name: 'GLACEON', item: 0, shiny: true, moves: [{ id: 63, name: 'HIPERRAYO' }], personality: 0x0000_0017, otId: 0x0BEE_F00D },
  { species: 101, name: 'ELECTRODE', item: 200, itemName: 'PANUELO SEDA', moves: [{ id: 113, name: 'PANTALLA LUZ' }], personality: 0x8765_4321, otId: 0x0BEE_F00D },
  { species: 71, name: 'VICTREEBEL', item: 201, itemName: 'BAYA', moves: [{ id: 447, name: 'HIERBA LAZO' }], personality: 0x0000_0000, otId: 0x0BEE_F00D },
  { species: 38, name: 'NINETALES', item: 287, itemName: 'GAFAS ELECCION', moves: [{ id: 290, name: 'DANO SECRETO' }], personality: 0x2222_000B, otId: 0x0BEE_F00D },
  { species: 254, name: 'SCEPTILE', item: 202, itemName: 'CINTA FUERTE', moves: [{ id: 337, name: 'GARRA DRAGON' }], personality: 0xFFFF_FFF0, otId: 0x0BEE_F00D },
];

// --- Selección del lector en los cuatro juegos

await test('Daily Red y Daily Gold: los packs v1 usan el lector de pokefirered; los del motor nuevo, el de expansion', () => {
  for (const game of MIXED_GAMES) {
    assert.equal(teamReaderFor(oldPack(game).manifest), 'gen3-party');
    assert.equal(teamReaderFor(newPack(game).manifest), 'steven-archive');
    assert.equal(teamReaderFor(manifests[game]), manifests[game].engine?.family === 'hol-expansion' ? 'steven-archive' : 'gen3-party', 'el pack de games/');
  }
});

await test('Daily Steven y Daily Cintia usan el bloque de archivo de expansion', () => {
  assert.equal(teamReaderFor(withPack(manifests.dailysteven)), 'steven-archive');
  assert.equal(teamReaderFor(withPack(manifests.dailycintia)), 'steven-archive');
});

await test('sin pack publicado (sin formato de archivo) no hay lector', () => {
  // El repo de esta rama ya trae los packs; se simula el marcador sin `archive`.
  const sinArchivo = (m) => { const { archive, ...resto } = m; return resto; };
  assert.equal(teamReaderFor(sinArchivo(manifests.dailysteven)), null);
  assert.equal(teamReaderFor(sinArchivo(manifests.dailycintia)), null);
});

await test('un daily nuevo con un formato conocido entra sin código; uno desconocido, no', () => {
  assert.equal(teamReaderFor({ id: 'dailynuevo', protocolId: 'dailymax-conf-v1+status-v1', archive: { format: 'steven-expansion-v1' } }), 'steven-archive');
  assert.equal(teamReaderFor({ id: 'dailyotro', protocolId: 'otro-v1', archive: { format: 'otro' } }), null);
  assert.equal(teamReaderFor({ id: 'dailyred2', protocolId: 'dailyred-conf-v2+status-v1', archive: { format: 'otro' } }), null);
  assert.equal(teamReaderFor(null), null);
});

// --- pokefirered (Red, Gold)

for (const game of ['dailyred', 'dailygold']) {
  await test(`[${game}] lee especie, nivel, objeto y movimientos`, () => {
    const team = readTeamFromMemory(gen3Memory(gen3Team), { reader: teamReaderFor(oldPack(game).manifest), symbols: GEN3, seed: 1 });
    assert.equal(team.length, 6);
    // Esquema v2: solo ids (los nombres se calculan al mostrar).
    assert.deepEqual(team[0], {
      id: 376, level: 100, item: 187, moves: [13, 290, 216, 258],
      personality: gen3Team[0].personality, otId: gen3Team[0].otId,
      shiny: null, // Rojo Fuego no tiene campo: se deriva de personality y otId
    });
    assert.equal(team[1].item, false); // sin objeto, sabido
  });

  await test(`[${game}] guarda personalidad e id de entrenador de cada Pokémon`, () => {
    const team = readTeamFromMemory(gen3Memory(gen3Team), { reader: 'gen3-party', symbols: GEN3, seed: 1 });
    assert.deepEqual(team.map((m) => m.personality), gen3Team.map((m) => m.personality));
    assert.deepEqual(team.map((m) => m.otId), gen3Team.map((m) => m.otId));
  });

  await test(`[${game}] suma de control mala en un hueco: ese Pokémon sin personalidad, el resto intacto`, () => {
    const bad = encodeMon(gen3Team[2]);
    bad[28] ^= 1;
    const team = readTeamFromMemory(gen3Memory([...gen3Team.slice(0, 2), bad, ...gen3Team.slice(3)]), { reader: 'gen3-party', symbols: GEN3, seed: 1 });
    assert.equal(team[2].personality, null);
    assert.equal(team[2].otId, null);
    assert.equal(team[2].id, 324); // la especie se sigue guardando, como antes
    assert.equal(team[0].personality, gen3Team[0].personality);
    assert.equal(team[5].otId, gen3Team[5].otId);
  });

  await test(`[${game}] equipo aún sin generar (menos de 6) → null`, () => {
    assert.equal(readTeamFromMemory(gen3Memory(gen3Team.slice(0, 3), 3), { reader: 'gen3-party', symbols: GEN3, seed: 1 }), null);
    assert.equal(readTeamFromMemory(gen3Memory([], 0), { reader: 'gen3-party', symbols: GEN3, seed: 1 }), null);
  });
}

// --- pokeemerald-expansion (Steven, Cintia)

for (const game of ['dailysteven', 'dailycintia']) {
  const seed = 0xC0FFEE;
  const opts = { reader: teamReaderFor(withPack(manifests[game])), symbols: STEVEN, seed };

  await test(`[${game}] lee especie, nivel, objeto y movimientos (solo ids)`, () => {
    const team = readTeamFromMemory(stevenMemory(seed, stevenTeam), opts);
    assert.equal(team.length, 6);
    assert.deepEqual(team.map((m) => m.id), stevenTeam.map((m) => m.species));
    assert.equal(team[0].level, 100);
    assert.equal(team[0].item, 234);
    assert.deepEqual(team[0].moves, [360, 186]);
    assert.equal(team[1].item, false);
    for (const mon of team) assert.deepEqual(Object.keys(mon).sort(), ['id', 'item', 'level', 'moves', 'otId', 'personality', 'shiny']);
    assert.deepEqual(team.map((m) => m.shiny), stevenTeam.map((m) => Boolean(m.shiny)));
  });

  await test(`[${game}] personalidad e id de entrenador de gPlayerParty, emparejados por especie`, () => {
    const team = readTeamFromMemory(stevenMemory(seed, stevenTeam), opts);
    assert.deepEqual(team.map((m) => m.id), stevenTeam.map((m) => m.species)); // orden del archivo
    assert.deepEqual(team.map((m) => m.personality), stevenTeam.map((m) => m.personality));
    assert.deepEqual(team.map((m) => m.otId), stevenTeam.map((m) => m.otId));
  });

  await test(`[${game}] sin gPlayerParty fiable: el equipo se guarda con personalidad e id en null`, () => {
    const noSymbol = readTeamFromMemory(stevenMemory(seed, stevenTeam), { ...opts, symbols: { ...STEVEN, gPlayerParty: undefined } });
    assert.ok(noSymbol.every((m) => m.personality === null && m.otId === null));
    assert.equal(noSymbol[0].id, 213);
    const unreadable = readTeamFromMemory(stevenMemory(seed, stevenTeam, { party: null }), opts);
    assert.ok(unreadable.every((m) => m.personality === null && m.otId === null));
    // Otra especie en la RAM que en el archivo, o la misma especie dos veces: no se adivina.
    const other = stevenMemory(seed, stevenTeam, { party: [{ ...stevenTeam[0], species: 999 }, ...stevenTeam.slice(1)] });
    assert.equal(readTeamFromMemory(other, opts)[0].personality, null);
    const twice = stevenMemory(seed, stevenTeam, { party: [stevenTeam[1], ...stevenTeam.slice(1)] });
    const t2 = readTeamFromMemory(twice, opts);
    assert.equal(t2[0].personality, null);
    assert.equal(t2[1].personality, null);
    assert.equal(t2[2].personality, stevenTeam[2].personality);
  });

  await test(`[${game}] bloque de otra semilla o equipo incompleto → null`, () => {
    assert.equal(readTeamFromMemory(stevenMemory(seed, stevenTeam, { archiveSeed: seed + 1 }), opts), null);
    assert.equal(readTeamFromMemory(stevenMemory(seed, stevenTeam, { count: 4 }), opts), null);
  });
}

// --- Bytes reales de gPlayerParty[0], volcados del emulador el 2026-12-12 (partidas reales).
const hex = (h) => Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16));
const REAL = {
  // Daily Gold 0.1.17 (pokefirered): AZUMARILL, el juego muestra ♂, Naturaleza INGENUA, IDNo 42211.
  gold: { bytes: hex('a6f161ebe3a4e1aabbd4cfc7bbccc3c6c6ff0202c2c9cccebfff0000416f000045aae463faba3d78455580c1b9557c414553804145558041fd55514145608c41451380412d55a641725567414a5a994e0000000064ff940194018600ff0091008400ae00'),
    species: 184, personality: 3949064614, otId: 2866914531 },
  // Daily Cintia 0.1.3 (pokeemerald-expansion): SHUCKLE, el juego muestra ♂, naturaleza del bloque de archivo 7.
  cintia: { bytes: hex('93dd9e6a00005306cdc2cfbdc5c6bfff0c7d0202c2c9cccebfff000005a60000fbdc706d58ddca6d96c9c7789322a96eca22635993ddcdcc95dd316c9321cd6c93ddcd6c46ed156d87f1dd6c939b0c6c0000000064ffb000b00033006602270033002a02'),
    species: 213, personality: 1788796307, otId: 106102784 },
};
const NATURE_COUNT = 25;

await test('boxMonIdentity con bytes reales de Daily Gold y Daily Cintia', () => {
  for (const [name, v] of Object.entries(REAL)) {
    assert.deepEqual(boxMonIdentity(v.bytes), { species: v.species, personality: v.personality, otId: v.otId }, name);
  }
  // Lo que se comprobó en pantalla, derivado de los números guardados:
  assert.equal(REAL.gold.otId & 0xffff, 42211);                       // IDNo visible
  assert.equal(REAL.gold.personality % NATURE_COUNT, 14);             // Ingenua
  assert.ok((REAL.gold.personality & 0xff) >= 127);                   // ♂ (50 %)
  assert.equal(REAL.cintia.personality % NATURE_COUNT, 7);            // naturaleza 7 en el bloque de archivo
  assert.ok((REAL.cintia.personality & 0xff) >= 127);                 // ♂ (50 %)
});

// --- Conversión y casos límite

await test('boxMonIdentity: vacío, corto o con la suma de control mala → null', () => {
  assert.equal(boxMonIdentity(new Uint8Array(100)), null);
  assert.equal(boxMonIdentity(new Uint8Array(40)), null);
  assert.equal(boxMonIdentity(null), null);
  const ok = encodeMon({ species: 6, personality: 0x12345678, otId: 0x9ABCDEF0 });
  assert.deepEqual(boxMonIdentity(ok), { species: 6, personality: 0x12345678, otId: 0x9ABCDEF0 });
  for (const offset of [28, 32, 60, 79]) {
    const bad = ok.slice();
    bad[offset] ^= 0x40;
    assert.equal(boxMonIdentity(bad), null, `byte ${offset}`);
  }
  // Los 24 órdenes de subestructuras.
  for (let p = 0; p < 24; p++) {
    assert.equal(boxMonIdentity(encodeMon({ species: 400 + p, personality: p, otId: 7 })).species, 400 + p);
  }
});

await test('toHistoryTeam no inventa: nivel u objeto ilegibles quedan en null', () => {
  const [mon] = toHistoryTeam([{ species: 6, name: 'Charizard', level: 0, heldItemId: undefined, moves: undefined }]);
  assert.equal(mon.level, null);
  assert.equal(mon.item, null);
  assert.equal(mon.moves, null);
  assert.equal(toHistoryTeam([]), null);
  assert.equal(toHistoryTeam(null), null);
});

await test('toHistoryTeam no guarda nombres ni iconos aunque el lector los dé', () => {
  const [mon] = toHistoryTeam([{ species: 386, name: 'DEOXYS', archiveIconId: 'a1', level: 100, heldItemId: 0, heldItem: '—', moves: [{ id: 1, name: 'DESTRUCTOR' }] }]);
  assert.deepEqual(mon, { id: 386, level: 100, item: false, moves: [1], personality: null, otId: null, shiny: null });
});

await test('lector desconocido → null', () => {
  assert.equal(readTeamFromMemory(gen3Memory(gen3Team), { reader: 'otro', symbols: GEN3, seed: 1 }), null);
});

await test('readTeamFromEmulator sin emulador o sin símbolos → null', async () => {
  assert.equal(await readTeamFromEmulator(null, { reader: 'gen3-party', symbols: GEN3, seed: 1 }), null);
  assert.equal(await readTeamFromEmulator({}, { reader: 'gen3-party', symbols: null, seed: 1 }), null);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
