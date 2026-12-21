// ¿Conoce el launcher la ROM instalada? Los turnos (battle-end.js) y la variante del rival
// (rival-variant.js) dependen de tablas por SHA-256 de la ROM (runner/legacy/) o, en un pack v2,
// de su propio manifiesto y símbolos. Con una ROM que no está en ellas
// el día se guarda igual, pero sin turnos (los PS finales sí) o sin variante del rival, y los
// logros que dependen de esos datos no pueden salir. Aquí se avisa en lugar de callarlo:
// - en consola, al cargar los símbolos del juego (romCoverage + warnRomCoverage);
// - en la pantalla del Hall of Fame, Pokédex y logros, desde el historial (coverageWarnings).
// Solo lectura: no guarda nada ni cambia lo que se lee.

import { battleEndLayout } from './battle-end.js';
import { BATTLE_RESULTS_BY_ROM } from './legacy/battle-results.js';
import { daysOf } from './history.js';
import { RIVAL_VARIANTS_BY_ROM } from './legacy/rival-variants.js';
import { declaresRivalVariants, rivalLayout, supportsRivalVariants } from './rival-variant.js';
import { isPackV2, packForRom } from './pack-v2.js';

/** Cómo se actualiza: en la web se recarga la página; en la app de escritorio, el launcher. */
export const WEB_UPDATE_HINT = 'Recarga la página para actualizar.';
export const DESKTOP_UPDATE_HINT = 'Actualiza el launcher cuando puedas.';

/**
 * Qué sabe leer el launcher de esta ROM.
 * `turns`: hay dirección de gBattleResults (tabla o símbolos del pack).
 * `rivalSupported`: la familia de la ROM sabe leer el equipo rival (hoy, la expansión).
 * `rival`: hay tabla de variantes para esta ROM (tabla o símbolos del pack).
 * Con el manifiesto de un pack v2, lo que declara manda: un pack sin `rival.variants` no tiene
 * variantes y no hay nada que avisar.
 */
export function romCoverage(reader, symbols, manifest = null) {
  const rom = typeof symbols?.romSha256 === 'string' ? symbols.romSha256 : null;
  const layout = battleEndLayout(reader, symbols, manifest);
  return {
    rom,
    turns: Number.isInteger(layout?.battleResults),
    rivalSupported: isPackV2(manifest) ? declaresRivalVariants(manifest) : supportsRivalVariants(reader),
    rival: rivalLayout(reader, symbols, manifest) !== null,
  };
}

/** Aviso en consola, una vez por carga de símbolos. Nunca lanza. */
export function warnRomCoverage(reader, symbols, gameName = '', log = console.warn, manifest = null) {
  try {
    if (!symbols) return;
    const c = romCoverage(reader, symbols, manifest);
    const who = gameName ? `${gameName}: ` : '';
    const sha = c.rom ? c.rom.slice(0, 12) : 'sin hash';
    if (!c.turns) {
      log(`Historial: ${who}ROM ${sha} sin dirección de gBattleResults (battle-end.js): las victorias se guardarán sin turnos.`);
    }
    if (c.rivalSupported && !c.rival) {
      log(`Historial: ${who}ROM ${sha} sin tabla de variantes del rival (rival-variant.js): si este daily tiene variantes, los días se guardarán sin ella.`);
    }
  } catch { /* solo es un aviso */ }
}

function latestRom(days) {
  const dates = Object.keys(days).sort();
  for (let i = dates.length - 1; i >= 0; i--) {
    const rom = days[dates[i]]?.rom;
    if (typeof rom === 'string' && rom) return rom;
  }
  return null;
}

/**
 * Avisos visibles desde el historial, mirando la ROM del día más reciente que la guarda:
 * - turnos: esa ROM no está en BATTLE_RESULTS_BY_ROM y ninguna victoria con ella tiene turnos
 *   (si el pack declara gBattleResults en sus símbolos, sí los tendrá y no se avisa);
 * - rival: el daily ha guardado alguna vez variante del rival (luego las tiene), esa ROM no está
 *   en RIVAL_VARIANTS_BY_ROM y ningún día con ella tiene variante.
 * @param {Array<{ name: string, history?: object }>} games
 * @param {{ web?: boolean }} [opts]  `web`: es la web (no la app de escritorio): el aviso dice cómo actualizar en la web
 * @returns {string[]}
 */
export function coverageWarnings(games, { web = false } = {}) {
  const noTurns = [];
  const noRival = [];
  for (const g of games) {
    const days = daysOf(g.history); // solo el daily
    const rom = latestRom(days);
    if (!rom) continue;
    const withRom = Object.values(days).filter((d) => d?.rom === rom);
    // Un pack v2 trae sus propias direcciones y variantes: su ROM (cargada o guardada en el día con su
    // referencia `pack`) no necesita estar en las tablas legadas.
    const v2 = Boolean(packForRom(rom)) || withRom.some((d) => d.pack);
    if (!v2 && !(rom in BATTLE_RESULTS_BY_ROM) && withRom.some((d) => d.final)
      && !withRom.some((d) => Number.isInteger(d.final?.turns))) {
      noTurns.push(g.name);
    }
    const hasVariants = Object.values(days).some((d) => d?.rival?.v);
    if (hasVariants && !v2 && !(rom in RIVAL_VARIANTS_BY_ROM) && !withRom.some((d) => d.rival?.v)) {
      noRival.push(g.name);
    }
  }
  const update = web ? WEB_UPDATE_HINT : DESKTOP_UPDATE_HINT;
  const out = [];
  if (noTurns.length) {
    out.push(`${noTurns.join(', ')}: el launcher no conoce la versión instalada del juego y guarda las victorias sin el número de turnos (los PS finales sí). ${update}`);
  }
  if (noRival.length) {
    out.push(`${noRival.join(', ')}: el launcher no conoce la versión instalada del juego y guarda los días sin el sello del rival, así que no cuentan para lo que depende de él. ${update}`);
  }
  return out;
}
