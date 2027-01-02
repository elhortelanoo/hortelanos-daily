// El combate a medias de «Mundo de Campeones»: estado más diario de pulsaciones, como en los dailies
// (runner/fight-saver.js, docs/COMBATE-A-MEDIAS.md). Aquí va lo propio de esta ROM: las direcciones que trae el
// pack, la lectura de la RAM y cómo se comprueba lo guardado.

import { unwrapSaveState } from '../runner/archive-party.js';
import { createFightSaver, gunzip } from '../runner/fight-saver.js';
import { u32At } from '../runner/live-memory.js';
import { sha256Hex } from '../runner/resume-roms.js';
import { createSavedFights, idbBackend } from '../shared/saved-fight.js';
import { BLOCK_SIZE, WHERE, parseBlock } from './protocol.js';

export const SYMBOLS_FORMAT = 'mundo-v1';
export const ADDRESS_NAMES = Object.freeze(['mundo', 'frame', 'heldKeys', 'inBattle', 'mainFunc', 'choose', 'chosen', 'turn', 'rng', 'battleMons', 'outcome']);
export const FIGHT_KEY = 'mundo';
export const DIARY_PREFIX = 'hortelano:mundo:diario:';
export const FIGHT_DB = 'hortelano-mundo-combate';
/** A + B + Start + Select: el reinicio del juego. */
export const RESET_KEYS = 0xf;

const EWRAM = 0x02000000;
const IWRAM = 0x03000000;
const EWRAM_SIZE = 0x40000;
const IWRAM_SIZE = 0x8000;

/** Las direcciones del pack, o null si faltan o no son de esta ROM. */
export function parseSymbols(json, romSha = null) {
  if (json?.format !== SYMBOLS_FORMAT || !json.addresses || typeof json.romSha256 !== 'string') return null;
  if (romSha && json.romSha256.toLowerCase() !== romSha) return null;
  if (!ADDRESS_NAMES.every((name) => Number.isInteger(json.addresses[name]) && json.addresses[name] > 0)) return null;
  return { romSha: json.romSha256.toLowerCase(), addresses: json.addresses };
}

export async function loadSymbols(manifest, base, fetchFn = globalThis.fetch, { tries = 1, romSha = null, pause = 1000 } = {}) {
  if (typeof manifest?.symbols !== 'string') return null;
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      const res = await fetchFn(new URL(manifest.symbols, base));
      const symbols = res.ok ? parseSymbols(await res.json(), romSha) : null;
      if (symbols) return symbols;
    } catch { /* sin red o a medias: otra vez */ }
    if (attempt < tries) await new Promise((done) => { setTimeout(done, pause * attempt); });
  }
  return null;
}

/** La RAM viva, sobre la misma copia que localizó el lector del bloque (mundo/live.js). */
export function createMundoLive(reader, emu, { addresses }) {
  const heap = () => emu.getEmscriptenModule().HEAPU8;
  function at(addr, len) {
    if (reader.base >= 0 && addr >= EWRAM && addr + len <= EWRAM + EWRAM_SIZE) return reader.base + (addr - EWRAM);
    if (reader.base >= 0 && addr >= IWRAM && addr + len <= IWRAM + IWRAM_SIZE) return reader.base + EWRAM_SIZE + (addr - IWRAM);
    throw new Error(`fuera de la RAM: ${addr.toString(16)}`); // i18n-ok: interno
  }
  const u8 = (addr) => heap()[at(addr, 1)];
  const u16 = (addr) => { const h = heap(); const i = at(addr, 2); return h[i] | (h[i + 1] << 8); };
  const u32 = (addr) => u32At(heap(), at(addr, 4));
  return {
    u8,
    u32,
    /** ¿Las direcciones del pack dicen lo mismo que se ve? El bloque tiene que estar donde ellas dicen. */
    matches: () => reader.offset === addresses.mundo - EWRAM,
    frame: () => u32(addresses.frame),
    keys: () => u16(addresses.heldKeys) & 0x3ff,
    mainFunc: () => u32(addresses.mainFunc),
    inBattle: () => (u8(addresses.inBattle) & 2) !== 0,
    rng: () => u32(addresses.rng),
    outcome: () => u8(addresses.outcome),
    status: () => ({ result: 0 }),
  };
}

/** Lo que dice un save state de sí mismo, o null si no trae el bloque. */
export function readFightState(bytes, { addresses }) {
  const mem = unwrapSaveState(bytes);
  const block = parseBlock(mem.read(addresses.mundo, BLOCK_SIZE));
  if (!block) return null;
  return { block, frame: u32At(mem.read(addresses.frame, 4)), turn: mem.read(addresses.turn, 1)[0] + 1 };
}

/**
 * Lo propio de este juego para el guardado (dailyGame de runner/fight-saver.js). A diferencia de los dailies se
 * sigue guardando y repitiendo cuando el combate ya ha acabado: hasta que se escribe el siguiente punto de
 * guardado, cerrar tiene que poder volver ahí.
 */
export function mundoGame({ symbols, block, run, fight }) {
  const ours = (b) => Boolean(b) && b.game === run.game && b.where !== WHERE.MENU;
  const canSave = (b) => ours(b) && !b.result && b.where !== WHERE.END;
  return {
    inspect(bytes) {
      const info = readFightState(bytes, symbols);
      return { ok: Boolean(info) && canSave(info.block), frame: info?.frame, turn: info?.turn };
    },
    canSave: () => canSave(block()),
    isLoaded: () => ours(block()),
    result: () => 0,
    extra: () => ({ run: run.id, fight, game: run.game }),
  };
}

export function createFightStore({ storage, backend } = {}) {
  let idb = null;
  try { idb = globalThis.indexedDB ?? null; } catch { /* bloqueado */ }
  return createSavedFights({
    backend: backend === undefined ? idbBackend(idb, { name: FIGHT_DB, durability: 'strict' }) : backend,
    journalPrefix: DIARY_PREFIX,
    ...(storage ? { storage } : {}),
  });
}

/**
 * Un saver de un solo combate. `stop()` antes de crear el del siguiente.
 * @param {() => boolean} alive  false: ya no se guarda más de este combate
 */
export function createMundoSaver({
  emu, live, symbols, fights, block, run, fight, data, alive = () => true,
}) {
  return createFightSaver({
    emu,
    live,
    rom: symbols.addresses,
    saved: fights,
    key: FIGHT_KEY,
    game: mundoGame({ symbols, block, run, fight }),
    meta: () => (alive() ? { ...data, attemptId: `${run.id}:${fight}` } : null),
  });
}

/**
 * Cómo está el combate guardado de esa partida: { status: 'ok'|'corrupt'|'none'|'unknown', run, fight, found }.
 */
export async function inspectFight(fights, record, symbols) {
  const found = await fights.load(FIGHT_KEY);
  if (found === undefined) return { status: 'unknown' };
  const saved = found?.record;
  if (!saved || saved.run !== record.run) return { status: 'none' };
  const out = { run: saved.run, fight: saved.fight, found };
  const bad = { ...out, status: 'corrupt' };
  // El pack no ha dado las direcciones (sin red, por ejemplo): no es que esté roto, se reintenta.
  if (!symbols) return { ...out, status: 'unknown' };
  if (saved.romSha !== symbols.romSha || saved.romSha !== record.romSha || saved.lang !== record.lang) return bad;
  if (!found.journal || !(saved.state instanceof Uint8Array) || !Number.isInteger(saved.frame)) return bad;
  try {
    if ((await sha256Hex(saved.state)) !== saved.sha) return bad;
    const info = readFightState(await gunzip(saved.state), symbols);
    if (!info || info.frame !== saved.frame || info.block.game !== record.game) return bad;
  } catch {
    return bad;
  }
  return { ...out, status: 'ok' };
}
