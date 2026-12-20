// Turnos y PS finales de un combate ganado, leídos de la RAM al registrar el resultado.
// Se guardan en el día de la victoria (history.js, campo `final`) y aún no se usan en la
// interfaz. Ver docs/PLAN-HISTORIAL.md, sección 12.
//
// - PS: gPlayerParty (símbolo de todos los packs). En el struct Pokemon de 100 bytes, sin cifrar:
//   nivel en 0x54, PS en 0x56 y PS máximos en 0x58 (igual en pokefirered y en la expansión).
//   Durante el combate el juego cambia el orden de gPlayerParty, así que cada PS se empareja
//   con el Pokémon del equipo guardado por su personalidad y su especie, nunca por el hueco.
// - Turnos: gBattleResults.battleTurnCounter. Sube al terminar cada turno completo, pero no en el
//   turno en que acaba el combate, así que los turnos jugados son contador + 1. Tope 255.
//   gBattleResults no está en los símbolos de los packs actuales: su dirección sale de la tabla
//   por ROM de abajo (comprobada con combates reales) o, en un pack futuro, de su symbols.json.
//
// Comprobación cruzada: gBattleResults.playerFaintCounter (byte 0) cuenta los Pokémon del
// jugador debilitados. Si no coincide con los PS a 0 leídos, la lectura no es fiable y no se
// guarda nada. Nunca se rellena: lo que no se puede leer queda en null.

import { unwrapSaveState } from './archive-party.js';
import { MON_BYTES, partyIdentities } from './mon-identity.js';

const PARTY_SIZE = 6;
const LEVEL = 0x54;
const HP = 0x56;
const MAX_HP = 0x58;
const TURN_CAP = 0xff;

// Desplazamiento de battleTurnCounter dentro de gBattleResults por familia de ROM:
// pokefirered (nombre de 11 bytes) y pokeemerald-expansion (nombre de 13 bytes).
const TURN_OFFSET = { 'gen3-party': 0x13, 'steven-archive': 0x15 };

// gBattleResults por SHA-256 de la ROM (el de archive/symbols.json). Localizado en cada ROM
// viendo subir el contador turno a turno en combates reales (docs/PLAN-HISTORIAL.md, sección 12).
// Otra compilación lo mueve: con un pack nuevo hay que volver a localizarlo (CONTENT_RELEASES).
export const BATTLE_RESULTS_BY_ROM = {
  // Daily Red 0.2.2
  '73ab3291d55e52bd5e55ae07d1dfcc921b530969a6ed375355ca3e63053e07ba': 0x0300531c,
  // Daily Gold 0.1.17
  '1b9ae55a8ce15982beb009ff384601a8c69d1bf62cd218b8799e57b445a60543': 0x03005500,
  // Daily Steven 0.1.11
  'e17e37919fbd9b613b49e024ab4cac2aa62ac44ab2b6ca8bf3473c447d939ab5': 0x0300252c,
  // Daily Cintia 0.1.3
  '131961127d0a9963d831b9dd1fd6eb26056fecd7365548d2d8798d1a9799b929': 0x0300252c,
  // Daily Red 0.2.3
  'c44854a1c38196046119507b2391171d7f68bbcd0d7246d9559c15ba992158ed': 0x03005500,
  // Daily Gold 0.1.18
  'e77976f5cbaa98e6798f168d35b0c9869da6d860ab17a0f009a5c7b74bf58fa8': 0x03005500,
  // Daily Steven 0.1.12
  'd408efbfa90fd68a34fdfec50340f053c80b4b6b028e59baecb3e7149b6dfde8': 0x0300252c,
  // Daily Cintia 0.1.4
  '27cc28a775eefd7ead2a8d6b0611f461051aeb00edb4df9d40536e16b4ba78c3': 0x0300252c,
  // Daily Cintia 0.1.5
  '44b081f8bdb86f3c519b0c2a2950d60ea5ae3c25e54d88a686c98d68fd0f4a6b': 0x0300252c,
  // Daily Steven 0.1.13 (modo llorón)
  'd61fae98567480abcd073e15cb863817ff07986b413513359c50aed6376bb3a4': 0x0300252c,
  // Daily Cintia 0.1.6 (modo llorón)
  '52ad79a2f9a482fe0c0973b53a2e5ee361bff06b8c7bbf8dd066443372b45791': 0x0300252c,
};

/**
 * Dónde leer el final del combate, o null si no se sabe para esta ROM.
 * `reader` es el de history-team.js (familia de la ROM).
 */
export function battleEndLayout(reader, symbols) {
  const turnOffset = TURN_OFFSET[reader];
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

/** Lee el final del combate del emulador en marcha (save state en memoria; no toca la partida). */
export async function readBattleEndFromEmulator(emu, layout, team) {
  if (!emu || !layout) return null;
  const { state } = await emu.saveState();
  const mem = unwrapSaveState(new Uint8Array(await state.arrayBuffer()));
  return readBattleEndFromMemory(mem, layout, team);
}
