#!/usr/bin/env node
/**
 * Admin helper: loads the team of each day into `official_teams` (GET /pokedex) from the golden
 * bank of a clone of hortelanos-rooms. Only the date and the species of each Pokémon are read. The
 * teams are never stored in this repo: the .sql goes to a temporary folder and is deleted.
 * Only missing or different rows are written, so running it again writes nothing.
 *
 * LOCAL BY DEFAULT (the D1 of `wrangler dev --local`). Production needs `--remote` and asks you to
 * type `equipos` first; without a terminal, pass `--confirm equipos` instead.
 *
 *   npm run admin:equipos -- --banco <clone of hortelanos-rooms> [--ref origin/main]
 *   npm run admin:equipos -- --comprobar   (reads only: past days against what winners sent)
 *
 * The database needs migration 0012. Production needs `wrangler login` (or CLOUDFLARE_API_TOKEN).
 * Runs from services/ranking-api.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { addUtcDays, madridDate } from '../src/http.js';
import { ALLOWED_GAMES, SPECIES_MAX } from '../src/seed.js';

const DB_NAME = 'hortelanos-daily-ranking';
const CONFIRM = 'equipos';
const BATCH = 100;
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const wranglerBin = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

/** Game → file of its year of teams inside hortelanos-rooms. */
const BANK_FILES = {
  dailyred: 'rooms/red/tests/golden/red-daily.json',
  dailygold: 'rooms/gold/tests/golden/gold-daily.json',
  dailysteven: 'rooms/steven/_legacy/tests/golden/steven-daily.json',
  dailycintia: 'rooms/cintia/_legacy/tests/golden/cintia-daily.json',
};

function fail(message) {
  console.error(message);
  process.exit(1);
}

const USAGE = `Uso: npm run admin:equipos -- --banco <clon de hortelanos-rooms> [--ref origin/main] [--local | --remote [--confirm ${CONFIRM}]] [--persist-to <carpeta>]
     npm run admin:equipos -- --comprobar [--local | --remote [--confirm ${CONFIRM}]] [--persist-to <carpeta>]`;
let remote = false;
let local = false;
let check = false;
let confirm;
let persistTo;
let bank;
let ref = 'origin/main';
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--remote') remote = true;
  else if (args[i] === '--local') local = true;
  else if (args[i] === '--comprobar') check = true;
  else if (args[i] === '--confirm') confirm = args[i += 1] ?? '';
  else if (args[i] === '--persist-to') persistTo = args[i += 1];
  else if (args[i] === '--banco') bank = args[i += 1];
  else if (args[i] === '--ref') ref = args[i += 1];
  else fail(`No conozco ${args[i]}.\n${USAGE}`);
}
if (remote && local) fail('Usa --local o --remote, no los dos.');
if (persistTo && remote) fail('--persist-to es solo para --local.');
if (!check && !bank) fail(USAGE);
if (!ref || ref.startsWith('-')) fail(USAGE);

/** `[{ game_id, play_date, species }]` of the four banks; stops at the first thing out of place. */
function readBank() {
  const rows = [];
  for (const game of ALLOWED_GAMES) {
    const file = BANK_FILES[game];
    let data;
    try {
      data = JSON.parse(execFileSync('git', ['-C', resolve(bank), 'show', `${ref}:${file}`], {
        encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
      }));
    } catch (err) {
      fail(`No puedo leer ${ref}:${file} en ${bank}.\n${err.stderr || err.message}`);
    }
    if (!Array.isArray(data?.fechas) || !data.fechas.length) fail(`${file}: no trae fechas.`);
    let previous = null;
    for (const day of data.fechas) {
      const date = day?.fecha;
      if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(`${file}: fecha no válida.`);
      if (previous && date !== addUtcDays(previous, 1)) fail(`${file}: ${date} no sigue a ${previous} (hueco, repetida o desordenada).`);
      previous = date;
      // The species is the first field of each Pokémon; nothing else is read.
      const ids = Array.isArray(day.equipo) ? day.equipo.map((p) => (Array.isArray(p) ? p[0] : null)) : [];
      if (ids.length !== 6 || !ids.every((n) => Number.isInteger(n) && n >= 1 && n <= SPECIES_MAX[game])) {
        fail(`${file}: el equipo del ${date} no son 6 especies válidas.`);
      }
      rows.push({ game_id: game, play_date: date, species: JSON.stringify(ids.sort((a, b) => a - b)) });
    }
  }
  return rows;
}

const place = remote ? 'PRODUCCIÓN' : 'la base local';

/** Runs `wrangler d1 execute` and returns the rows of its last statement. */
function d1(extra) {
  const argv = [wranglerBin, 'd1', 'execute', DB_NAME, remote ? '--remote' : '--local', '--json', ...extra];
  if (persistTo) argv.push('--persist-to', resolve(persistTo));
  try {
    const out = execFileSync(process.execPath, argv, {
      cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const from = out.search(/^\[/m);
    return from < 0 ? [] : JSON.parse(out.slice(from)).at(-1)?.results || [];
  } catch (err) {
    fail(`Falló en ${place}. ¿Está aplicada la migración 0012 (npm run db:migrate:local)? Lo que dice wrangler:\n${err.stderr || ''}${err.stdout || err.message}`);
  }
}
const read = (sql) => d1(['--command', sql]);

if (remote) {
  const warning = `Vas a ${check ? 'leer' : 'cargar los equipos en'} PRODUCCIÓN (D1 ${DB_NAME}).`;
  if (confirm !== undefined) {
    if (confirm !== CONFIRM) fail(`${warning}\n--confirm tiene que ser ${CONFIRM}: no se ha hecho nada.`);
  } else if (!process.stdin.isTTY) {
    fail(`${warning}\nSin terminal no puedo preguntar: repite con --confirm ${CONFIRM}. No se ha hecho nada.`);
  } else {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const typed = await rl.question(`${warning}\nEscribe ${CONFIRM} para confirmar: `);
    rl.close();
    if (typed.trim() !== CONFIRM) fail('No coincide: no se ha hecho nada en producción.');
  }
}

const bankRows = check ? [] : readBank();
if (!existsSync(wranglerBin)) fail('No encuentro wrangler: ejecuta `npm ci` en services/ranking-api.');
const key = (r) => `${r.game_id} ${r.play_date}`;

if (check) {
  // Only days already over in Spain: no team of today or later is even asked for.
  const past = `play_date < '${madridDate()}'`;
  const official = new Map(read(`SELECT game_id, play_date, species FROM official_teams WHERE ${past}`).map((r) => [key(r), r.species]));
  const sent = new Map(read(
    `SELECT game_id, play_date, species FROM (
       SELECT game_id, play_date, species, ROW_NUMBER() OVER (PARTITION BY game_id, play_date ORDER BY reports DESC, species ASC) AS rn
       FROM day_teams WHERE ${past}
     ) WHERE rn = 1 ORDER BY game_id, play_date`,
  ).map((r) => [key(r), r.species]));
  const loaded = [...sent.keys()].filter((k) => official.has(k));
  const different = loaded.filter((k) => official.get(k) !== sent.get(k));
  console.log(`Comprobado en ${place}: cuadran ${loaded.length - different.length} de ${loaded.length} días pasados.`);
  console.log(`No cuadran: ${different.length ? `\n  ${different.join('\n  ')}` : 'ninguno.'}`);
  if (sent.size > loaded.length) console.log(`Con victorias pero sin equipo cargado: ${sent.size - loaded.length}.`);
} else {
  const stored = new Map(read('SELECT game_id, play_date, species FROM official_teams').map((r) => [key(r), r.species]));
  const pending = bankRows.filter((r) => stored.get(key(r)) !== r.species);
  if (pending.length) {
    // Every value was checked above (game from a fixed list, date and integers), so inlining is safe.
    const statements = [];
    for (let i = 0; i < pending.length; i += BATCH) {
      const values = pending.slice(i, i + BATCH).map((r) => `('${r.game_id}', '${r.play_date}', '${r.species}')`);
      statements.push(`INSERT INTO official_teams (game_id, play_date, species) VALUES ${values.join(',\n')}
ON CONFLICT (game_id, play_date) DO UPDATE SET species = excluded.species WHERE species != excluded.species;`);
    }
    const temp = mkdtempSync(join(tmpdir(), 'admin-equipos-'));
    try {
      const file = join(temp, 'equipos.sql');
      writeFileSync(file, `${statements.join('\n')}\n`);
      // `fail` inside d1 would skip this `finally`, so the folder is also removed on exit.
      process.once('exit', () => rmSync(temp, { recursive: true, force: true }));
      d1(['--file', file, '--yes']);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }
  console.log(`${place}: ${bankRows.length} días en el banco, ${pending.length} filas escritas.`);
}
