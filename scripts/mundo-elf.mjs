// Lo que las pruebas de Mundo leen de la memoria del juego y el lanzador no publica: direcciones sacadas del ELF de
// la ROM (MUNDO_ELF). Se para si ese ELF no es el de la ROM puesta en games/, en vez de leer donde no es.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const NAMES = [
  'gParties', 'gBattlerPartyIndexes', 'gBattleStruct', 'gChosenActionByBattler', 'gChosenMoveByBattler',
  'gObjectEvents', 'gMain', 'CB2_UpdatePartyMenu', 'Cmd_getswitchedmondata',
];

export function mundoElf(path = process.env.MUNDO_ELF) {
  if (!path) throw new Error('falta MUNDO_ELF: el rom.elf de la ROM castellana que está en games/mundodecampeones/');
  const elf = readFileSync(path);
  const rom = gunzipSync(readFileSync(new URL('../games/mundodecampeones/rom/mundodecampeones.gba.gz', import.meta.url)));
  const u16 = (at) => elf.readUInt16LE(at);
  const u32 = (at) => elf.readUInt32LE(at);

  // Lo que el ELF carga en el cartucho tiene que estar tal cual en la ROM (salvo la cabecera, que se retoca).
  let checked = 0;
  for (let i = 0; i < u16(44); i += 1) {
    const h = u32(28) + i * u16(42);
    const [type, offset, , at, size] = [0, 4, 8, 12, 16].map((k) => u32(h + k));
    if (type !== 1 || at < 0x08000000 || at >= 0x0a000000 || !size) continue;
    const skip = at === 0x08000000 ? 0xc0 : 0;
    if (!elf.subarray(offset + skip, offset + size).equals(rom.subarray(at - 0x08000000 + skip, at - 0x08000000 + size))) {
      throw new Error(`MUNDO_ELF no es el de la ROM del pack (difieren en 0x${at.toString(16)}): ${path}`);
    }
    checked += size;
  }
  if (checked < 1 << 20) throw new Error(`MUNDO_ELF sin código del cartucho que comparar: ${path}`);

  const sections = Array.from({ length: u16(48) }, (_, i) => u32(32) + i * u16(46));
  const found = {};
  const sizes = {};
  for (const s of sections.filter((at) => u32(at + 4) === 2)) {
    const strings = u32(sections[u32(s + 24)] + 16);
    for (let at = u32(s + 16); at < u32(s + 16) + u32(s + 20); at += u32(s + 36)) {
      const start = strings + u32(at);
      const name = elf.toString('latin1', start, elf.indexOf(0, start));
      if (NAMES.includes(name)) { found[name] = u32(at + 4); sizes[name] = u32(at + 8); }
    }
  }
  const missing = NAMES.filter((n) => found[n] === undefined);
  if (missing.length) throw new Error(`MUNDO_ELF sin ${missing.join(', ')}`);

  // gBattleStruct->monToSwitchIntoId está en el byte 330: las instrucciones `adds r3,#75; adds r3,#255` de quien lo lee.
  const code = (found.Cmd_getswitchedmondata & ~1) - 0x08000000;
  if (rom.subarray(code, code + sizes.Cmd_getswitchedmondata).indexOf(Buffer.from([0x4b, 0x33, 0xff, 0x33])) < 0) {
    throw new Error('el desplazamiento de monToSwitchIntoId en gBattleStruct ha cambiado');
  }
  return {
    parties: found.gParties,
    partyIndexes: found.gBattlerPartyIndexes,
    battleStruct: found.gBattleStruct,
    switchInto: 330,
    chosenAction: found.gChosenActionByBattler,
    chosenMove: found.gChosenMoveByBattler,
    objects: found.gObjectEvents,
    callback2: found.gMain + 4,
    partyMenu: found.CB2_UpdatePartyMenu,
  };
}
