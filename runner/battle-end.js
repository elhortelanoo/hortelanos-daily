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
import { packTurnOffset } from './pack-v2.js';

const PARTY_SIZE = 6;
const LEVEL = 0x54;
const HP = 0x56;
const MAX_HP = 0x58;
const TURN_CAP = 0xff;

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

/** Lee el final del combate del emulador en marcha (save state en memoria; no toca la partida). */
export async function readBattleEndFromEmulator(emu, layout, team) {
  if (!emu || !layout) return null;
  const { state } = await emu.saveState();
  const mem = unwrapSaveState(new Uint8Array(await state.arrayBuffer()));
  return readBattleEndFromMemory(mem, layout, team);
}
