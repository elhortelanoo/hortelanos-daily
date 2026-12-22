#!/usr/bin/env node
// ¿Conoce el launcher la ROM del último pack publicado de cada juego?
// Los turnos (runner/battle-end.js) y la variante del rival (runner/rival-variant.js) salen de
// tablas por SHA-256 de la ROM. Con una ROM nueva que no está en ellas, los días se guardan sin
// turnos / sin variante y no se pueden recuperar. Este script lo detecta ANTES de que se pierdan.
//
// Uso:
//   node scripts/check-rom-coverage.mjs                       último pack publicado de cada juego
//   node scripts/check-rom-coverage.mjs --zip pack.zip [--zip otro.zip]   zips locales (antes de publicar)
// Variable opcional: GITHUB_TOKEN (sube el límite de peticiones de la API de GitHub).
// Código de salida: 0 todo bien; 1 si alguna ROM no está cubierta o no se pudo comprobar.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { romCoverage } from '../runner/rom-coverage.js';
import { teamReaderFor } from '../runner/history-team.js';
import { pickRelease } from './publish-pack.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = 'docs/CONTENT_RELEASES.md';

/**
 * Decisión pura (sin red ni disco): dado el manifest y los símbolos de un pack, qué falta.
 * Estados: 'ok' | 'falta' (ROM no cubierta) | 'no-comprobable' (faltan datos para decidir).
 * `rival` solo se exige si la familia de la ROM sabe leer al rival ('steven-archive'): hoy esa
 * familia es la de Daily Steven y Daily Cintia, y los dos tienen variantes. Un juego nuevo de esa
 * familia SIN variantes tendría que declararlo aquí (o no usar ese lector).
 */
export function evaluatePack(manifest, symbols, { name } = {}) {
  const game = name ?? manifest?.name ?? manifest?.id ?? '(sin nombre)';
  const version = manifest?.contentVersion ?? '?';
  const base = { game, version, sha: null, missing: [], status: 'ok', detail: '' };
  const reader = teamReaderFor(manifest);
  if (!reader) return { ...base, status: 'no-comprobable', detail: 'el launcher no sabe leer el equipo de este pack (protocolo/archive no reconocido)' };
  if (!symbols || typeof symbols !== 'object') return { ...base, status: 'no-comprobable', detail: 'el pack no trae archive/symbols.json' };
  if (typeof symbols.romSha256 !== 'string' || !symbols.romSha256) {
    return { ...base, status: 'no-comprobable', detail: 'archive/symbols.json no trae romSha256: no se puede saber qué ROM es' };
  }
  const c = romCoverage(reader, symbols, manifest);
  const missing = [];
  if (!c.turns) missing.push('turnos');
  if (c.rivalSupported && !c.rival) missing.push('variante del rival');
  return { ...base, sha: c.rom, missing, status: missing.length ? 'falta' : 'ok' };
}

/** Texto en castellano de un resultado. */
export function describeResult(r) {
  const sha = r.sha ? r.sha.slice(0, 12) : 'sin hash';
  const head = `${r.game} (pack ${r.version}, ROM ${sha})`;
  if (r.status === 'ok') return `OK  ${head}: el launcher conoce esta ROM.`;
  if (r.status === 'no-comprobable') return `NO SE PUDO COMPROBAR  ${head}: ${r.detail}`;
  const lines = [`FALTA  ${head}: el launcher no conoce esta ROM y guardaría los días sin ${r.missing.join(' ni ')}.`];
  if (r.missing.includes('turnos')) {
    lines.push('   Turnos: añade la ROM a BATTLE_RESULTS_BY_ROM en runner/legacy/battle-results.js (tabla congelada: solo packs v1), o que el pack declare gBattleResults en archive/symbols.json.');
  }
  if (r.missing.includes('variante del rival')) {
    lines.push('   Variante del rival: añade la ROM a RIVAL_VARIANTS_BY_ROM en runner/legacy/rival-variants.js (tabla congelada: solo packs v1), o que el pack declare rivalVariants en archive/symbols.json.');
  }
  lines.push(`   Pasos detallados en ${DOCS}.`);
  return lines.join('\n');
}

// ---- Lectura de zips (con el `unzip` del sistema) ----

function unzipList(zip) {
  return execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n').filter(Boolean);
}
function unzipRead(zip, entry) {
  return execFileSync('unzip', ['-p', zip, entry], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

/** Saca manifest y símbolos de un zip de pack. Lanza si no es un pack legible. */
export function readPackZip(zip) {
  const entries = unzipList(zip);
  const manifestEntry = entries.filter((e) => e === 'game.manifest.json' || e.endsWith('/game.manifest.json'))
    .sort((a, b) => a.length - b.length)[0];
  if (!manifestEntry) throw new Error('el zip no contiene game.manifest.json');
  const dir = manifestEntry.slice(0, manifestEntry.length - 'game.manifest.json'.length);
  const manifest = JSON.parse(unzipRead(zip, manifestEntry));
  // Igual que findArchiveSymbols (runner/app.js): lo que diga el manifest; si no, para los juegos
  // que no son de la familia de la expansión, runner/archive/<id>/symbols.json del launcher.
  let symbols = null;
  const declared = manifest?.archive?.symbols;
  if (declared) {
    const entry = path.posix.normalize(dir + declared);
    if (entries.includes(entry)) symbols = JSON.parse(unzipRead(zip, entry));
  }
  if (!symbols && teamReaderFor(manifest) !== 'steven-archive') {
    const local = path.join(ROOT, 'runner', 'archive', String(manifest.id), 'symbols.json');
    if (existsSync(local)) symbols = JSON.parse(readFileSync(local, 'utf8'));
  }
  return { manifest, symbols };
}

// ---- Red ----

class CheckError extends Error {}

async function api(url, accept) {
  const headers = { 'User-Agent': 'hortelanos-daily-check-roms', Accept: accept };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  let res;
  try { res = await fetch(url, { headers, redirect: 'follow' }); } catch (e) { throw new CheckError(`sin conexión con GitHub (${e.cause?.code ?? e.message})`); }
  if (res.status === 403 || res.status === 429) {
    throw new CheckError(`GitHub rechazó la petición (HTTP ${res.status}); puede ser el límite de peticiones sin GITHUB_TOKEN`);
  }
  if (!res.ok) throw new CheckError(`GitHub respondió HTTP ${res.status} para ${url}`);
  return res;
}

/** La release que publicaría publish-pack (pickRelease: la versión más alta, sin borradores ni pre-releases), con el asset pedido. */
export async function latestRelease({ repo, asset, tagPrefix }) {
  const res = await api(`https://api.github.com/repos/${repo}/releases?per_page=100`, 'application/vnd.github+json');
  const releases = await res.json();
  const rel = pickRelease(releases, tagPrefix)?.release;
  if (!rel) throw new CheckError(`no hay ninguna release publicada con tag «${tagPrefix}…» en ${repo}`);
  const a = (rel.assets ?? []).find((x) => x.name === asset);
  if (!a) throw new CheckError(`la release ${rel.tag_name} de ${repo} no tiene el archivo ${asset}`);
  return { tag: rel.tag_name, url: a.url };
}

async function downloadAsset(url, dest) {
  const res = await api(url, 'application/octet-stream');
  writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
}

// ---- Principal ----

function parseArgs(argv) {
  const zips = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--zip') {
      if (!argv[i + 1]) throw new CheckError('--zip necesita la ruta de un zip');
      zips.push(argv[++i]);
    } else throw new CheckError(`opción desconocida: ${argv[i]}`);
  }
  return { zips };
}

async function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); return 1; }
  const results = [];
  const tmp = mkdtempSync(path.join(tmpdir(), 'check-roms-'));
  try {
    if (args.zips.length) {
      for (const zip of args.zips) {
        try {
          const { manifest, symbols } = readPackZip(zip);
          results.push(evaluatePack(manifest, symbols));
        } catch (e) {
          results.push({ game: path.basename(zip), version: '?', sha: null, missing: [], status: 'no-comprobable', detail: e.message });
        }
      }
    } else {
      const catalog = JSON.parse(readFileSync(path.join(ROOT, 'catalog', 'catalog.json'), 'utf8'));
      for (const g of catalog.games.filter((x) => x.content)) {
        try {
          const rel = await latestRelease(g.content);
          const zip = path.join(tmp, `${g.id}.zip`);
          await downloadAsset(rel.url, zip);
          const { manifest, symbols } = readPackZip(zip);
          results.push(evaluatePack(manifest, symbols, { name: g.name }));
        } catch (e) {
          results.push({ game: g.name, version: '?', sha: null, missing: [], status: 'no-comprobable', detail: e.message });
        }
      }
    }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  for (const r of results) console.log(describeResult(r));
  const falta = results.filter((r) => r.status === 'falta').length;
  const noComp = results.filter((r) => r.status === 'no-comprobable').length;
  console.log('');
  if (!falta && !noComp) console.log('Todo bien: el launcher conoce la ROM de todos los packs comprobados.');
  else {
    if (falta) console.log(`${falta} juego(s) con ROM no cubierta por el launcher.`);
    if (noComp) console.log(`${noComp} juego(s) que no se pudieron comprobar (red, descarga o datos del pack): no es lo mismo que ROM no cubierta.`);
  }
  return falta || noComp ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await main();
}
