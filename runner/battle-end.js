// Final del combate, leído de la RAM al registrar el resultado.
// - Victorias: turnos y PS de cada Pokémon (history.js, campo `final`), que salen en la tarjeta
//   (share-card.js). Ver docs/PLAN-HISTORIAL.md, sección 12.
// - Victorias y derrotas en combate: turnos, vivos propios y rivales tumbados (campo `fight`).
//   Los tumbados son gBattleResults.opponentFaintCounter (byte 1); si los equipos rivales siguen en
//   gParties, se contrasta con sus PS. Solo en los juegos de RIVALS_BY_GAME, comprobados con combates
//   reales (scripts/verify-battle-end.mjs); en los demás quedan en null.
//
// - PS: gPlayerParty (símbolo de todos los packs). En el struct Pokemon de 100 bytes, sin cifrar:
//   nivel en 0x54, PS en 0x56 y PS máximos en 0x58 (igual en pokefirered y en la expansión).
//   Durante el combate el juego cambia el orden de gPlayerParty, así que cada PS se empareja
//   con el Pokémon del equipo guardado por su personalidad y su especie, nunca por el hueco.
// - Turnos: gBattleResults.battleTurnCounter. Sube al terminar cada turno completo, pero no en el
//   turno en que acaba el combate, así que los turnos jugados son contador + 1. Tope 255.
//   Un pack v2 trae su dirección en symbols.gBattleResults y el desplazamiento en
//   battle.turnCountOffset. Los packs v1 no: su dirección sale de la tabla por ROM de
//   runner/legacy/battle-results.js (comprobada con combates reales).
//
// Comprobación cruzada: gBattleResults.playerFaintCounter (byte 0) cuenta los Pokémon del
// jugador debilitados. Si no coincide con los PS a 0 leídos, la lectura no es fiable y no se
// guarda nada. Nunca se rellena: lo que no se puede leer queda en null.

import { unwrapSaveState } from './archive-party.js';
import { MON_BYTES, partyIdentities } from './mon-identity.js';
import { BATTLE_RESULTS_BY_ROM, TURN_OFFSET_BY_READER } from './legacy/battle-results.js';
import { isPackV2, packOpponentParties, packTurnOffset } from './pack-v2.js';

const PARTY_SIZE = 6;
const LEVEL = 0x54;
const HP = 0x56;
const MAX_HP = 0x58;
const TURN_CAP = 0xff;
const PARTY_BYTES = PARTY_SIZE * MON_BYTES;

/**
 * Juegos en los que el contador de rivales está comprobado con combates reales, con los Pokémon
 * que suman sus rivales (`total`; null si no es fijo). Un juego que no esté aquí no da `rivals`.
 */
export const RIVALS_BY_GAME = Object.freeze({
  dailygold: Object.freeze({ total: 6 }),
  dailyred: Object.freeze({ total: 6 }),
  dailysteven: Object.freeze({ total: 6 }), // combate doble: dos rivales con 3 cada uno
  dailycintia: Object.freeze({ total: 6 }),
});

/** Pokémon que suman los rivales de ese juego, para «4 de 6»; null si no es fijo o no se sabe. */
export function rivalTotal(gameId) {
  return Object.hasOwn(RIVALS_BY_GAME, gameId) ? RIVALS_BY_GAME[gameId].total : null;
}

/**
 * Dónde están los equipos rivales ({ parties, total }), o null si en este juego no se lee el
 * contador de tumbados (pack v1, juego sin comprobar o sin gPlayerParty).
 */
export function rivalsLayout(symbols, manifest) {
  if (!isPackV2(manifest) || !Object.hasOwn(RIVALS_BY_GAME, manifest.id)) return null;
  if (!Number.isInteger(symbols?.gPlayerParty)) return null;
  const slots = packOpponentParties(manifest);
  if (!slots) return null;
  return { parties: slots.map((i) => symbols.gPlayerParty + i * PARTY_BYTES), total: rivalTotal(manifest.id) };
}

/**
 * Dónde leer el final del combate, o null si no se sabe para esta ROM.
 * `reader` es el de history-team.js (familia de la ROM). Con el manifiesto de un pack v2, el
 * desplazamiento de turnos sale de `battle.turnCountOffset`; si no, de la familia.
 */
export function battleEndLayout(reader, symbols, manifest = null) {
  const turnOffset = packTurnOffset(manifest) ?? TURN_OFFSET_BY_READER[reader];
  if (turnOffset === undefined || !Number.isInteger(symbols?.gPlayerParty)) return null;
  const fromSymbols = Number.isInteger(symbols.gBattleResults) ? symbols.gBattleResults : null;
  const battleResults = fromSymbols ?? BATTLE_RESULTS_BY_ROM[symbols.romSha256] ?? null;
  return { party: symbols.gPlayerParty, battleResults, turnOffset };
}

function u16(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

/**
 * PS finales del equipo guardado, en su orden: [{ hp, max }] o null por Pokémon que no se pudo
 * emparejar. null entero si no se pudo emparejar ninguno.
 */
export function finalHpFor(team, partyBytes) {
  if (!Array.isArray(team) || team.length === 0) return null;
  const ids = partyIdentities(partyBytes, PARTY_SIZE);
  const slots = ids.map((id, i) => (id ? {
    ...id,
    level: partyBytes[i * MON_BYTES + LEVEL],
    hp: u16(partyBytes, i * MON_BYTES + HP),
    max: u16(partyBytes, i * MON_BYTES + MAX_HP),
  } : null));
  const hp = team.map((mon) => {
    if (!Number.isInteger(mon?.personality)) return null;
    const matches = slots.filter((s) => s && s.personality === mon.personality && s.species === mon.id);
    if (matches.length !== 1) return null;
    const s = matches[0];
    if (s.max === 0 || s.hp > s.max || (mon.level != null && s.level !== mon.level)) return null;
    return { hp: s.hp, max: s.max };
  });
  return hp.some(Boolean) ? hp : null;
}

/**
 * Lectura del final del combate de una memoria ya volcada.
 * Devuelve { turns, hp } (cada uno puede ser null) o null si no hay nada fiable.
 */
export function readBattleEndFromMemory(mem, layout, team) {
  if (!layout) return null;
  let hp = null;
  try {
    hp = finalHpFor(team, mem.read(layout.party, PARTY_SIZE * MON_BYTES));
  } catch { hp = null; }
  let turns = null;
  let faintCounter = null;
  if (Number.isInteger(layout.battleResults)) {
    try {
      const br = mem.read(layout.battleResults, layout.turnOffset + 1);
      faintCounter = br[0];
      const counter = br[layout.turnOffset];
      turns = counter < TURN_CAP ? counter + 1 : null;
    } catch { turns = null; faintCounter = null; }
  }
  // Comprobación cruzada (solo si el equipo entero está emparejado y hay contador).
  if (hp && faintCounter !== null && hp.every(Boolean)) {
    const fainted = hp.filter((m) => m.hp === 0).length;
    if (fainted !== faintCounter) return null;
  }
  if (turns === null && hp === null) return null;
  return { turns, hp };
}

/** Los Pokémon legibles de un equipo en la RAM: [{ personality, species, hp, max }]. */
export function readParty(partyBytes) {
  return partyIdentities(partyBytes, PARTY_SIZE).map((id, i) => (id ? {
    ...id,
    hp: u16(partyBytes, i * MON_BYTES + HP),
    max: u16(partyBytes, i * MON_BYTES + MAX_HP),
  } : null)).filter((m) => m && m.max > 0 && m.hp <= m.max);
}

// Rivales tumbados según gParties. En los combates dobles el primer hueco lleva durante el combate a
// los Pokémon de los dos rivales y el otro se queda como una copia vieja: cada Pokémon cuenta una vez,
// con los PS más bajos de sus copias.
function readRivalParties(mem, parties) {
  const mons = new Map();
  for (const address of parties) {
    for (const m of readParty(mem.read(address, PARTY_BYTES))) {
      const key = `${m.personality}:${m.species}`;
      if (!mons.has(key) || m.hp < mons.get(key).hp) mons.set(key, m);
    }
  }
  return { size: mons.size, fainted: [...mons.values()].filter((m) => m.hp === 0).length };
}

// Contador de tumbados. Al acabar, el juego borra los equipos rivales (visto en combates reales), así
// que casi siempre queda solo el contador, que durante el combate coincide con los rivales a 0 PS.
// Si aún están enteros, tienen que decir lo mismo.
function rivalsDown(mem, rivals, counter) {
  if (!rivals || rivals.total === null || counter > rivals.total) return null;
  try {
    const { size, fainted } = readRivalParties(mem, rivals.parties);
    if (size === rivals.total ? fainted !== counter : fainted > counter) return null;
  } catch { /* sin equipos rivales que mirar: queda el contador */ }
  return counter;
}

/**
 * Resumen del combate recién terminado, ganado o perdido: { turns, alive, rivals }, cada uno
 * entero o null; null entero si no hay nada fiable. `alive`: Pokémon propios en pie.
 * `layout` es el de battleEndLayout y `rivalParties` el de rivalsLayout (null: sin `rivals`).
 * - Si los PS propios no cuadran con playerFaintCounter, no se da nada.
 * - Una derrota deja a todos los propios a 0 PS. Si no (la partida acabó de otra manera), ni los
 *   turnos ni los vivos son de fiar.
 * - Una victoria tumba a todos los rivales y deja a alguien en pie; lo que lo contradiga es null.
 */
export function readFightFromMemory(mem, layout, { won, rivalParties = null }) {
  if (!layout || !Number.isInteger(layout.battleResults)) return null;
  let br;
  try {
    br = mem.read(layout.battleResults, layout.turnOffset + 1);
  } catch {
    return null;
  }
  const [playerFaints, opponentFaints] = br;
  let turns = br[layout.turnOffset] < TURN_CAP ? br[layout.turnOffset] + 1 : null;
  let alive = null;
  try {
    const own = readParty(mem.read(layout.party, PARTY_BYTES));
    if (own.length === PARTY_SIZE) {
      alive = own.filter((m) => m.hp > 0).length;
      if (PARTY_SIZE - alive !== playerFaints) return null;
    }
  } catch { alive = null; }
  if (!won && alive !== 0) {
    if (alive !== null) turns = null;
    alive = null;
  }
  if (won && alive === 0) alive = null;
  let rivals = rivalsDown(mem, rivalParties, opponentFaints);
  if (won && rivals !== null && rivalParties.total !== null && rivals !== rivalParties.total) rivals = null;
  return turns === null && alive === null && rivals === null ? null : { turns, alive, rivals };
}

/** Lee el final del combate del emulador en marcha (save state en memoria; no toca la partida). */
export async function readBattleEndFromEmulator(emu, layout, team) {
  if (!emu || !layout) return null;
  const { state } = await emu.saveState();
  const mem = unwrapSaveState(new Uint8Array(await state.arrayBuffer()));
  return readBattleEndFromMemory(mem, layout, team);
}
