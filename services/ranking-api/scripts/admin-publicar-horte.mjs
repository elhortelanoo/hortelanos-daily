#!/usr/bin/env node
/**
 * Admin helper: makes TODAY's Horte fight of one daily (today in Spain) visible now, instead of
 * waiting for midnight. It only sets `horte_days.published_at`; the Worker adds the fight to the
 * scoreboard the next time it is asked for it.
 *
 * LOCAL BY DEFAULT (the D1 of `wrangler dev --local`). Production needs `--remote` and asks you to
 * type the game id first; without a terminal, pass `--confirm <juego>` instead.
 *
 *   npm run admin:publicar-horte -- dailygold --local
 *   npm run admin:publicar-horte -- dailygold --remote
 *
 * Production needs `wrangler login` (or CLOUDFLARE_API_TOKEN). Runs from services/ranking-api.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { madridDate } from '../src/http.js';
import { ALLOWED_GAMES } from '../src/seed.js';

const DB_NAME = 'hortelanos-daily-ranking';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const wranglerBin = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
// Tests set this: the command is printed, never run.
const dryRun = process.env.HORTELANOS_ADMIN_DRY_RUN === '1';

function fail(message) {
  console.error(message);
  process.exit(1);
}

const USAGE = `Uso: npm run admin:publicar-horte -- <juego> [--local | --remote [--confirm juego]] [--persist-to <carpeta>]
Juegos: ${ALLOWED_GAMES.join(', ')}`;
let remote = false;
let local = false;
let confirm;
let persistTo;
const names = [];
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--remote') remote = true;
  else if (args[i] === '--local') local = true;
  else if (args[i] === '--confirm') confirm = args[i += 1] ?? '';
  else if (args[i] === '--persist-to') persistTo = args[i += 1];
  else if (args[i].startsWith('--')) fail(`No conozco ${args[i]}.\n${USAGE}`);
  else names.push(args[i]);
}
if (remote && local) fail('Usa --local o --remote, no los dos.');
if (persistTo && remote) fail('--persist-to es solo para --local.');
const game = names[0];
if (names.length !== 1 || !ALLOWED_GAMES.includes(game)) fail(USAGE);
const today = madridDate();

if (remote) {
  const warning = `Vas a publicar en PRODUCCIÓN (D1 ${DB_NAME}) el combate de Horte de ${game} del ${today}.\n`
    + 'Todo el mundo verá su resultado. No se puede deshacer desde aquí.';
  if (confirm !== undefined) {
    if (confirm !== game) fail(`${warning}\n--confirm no coincide con el juego: no se ha hecho nada.`);
  } else if (!process.stdin.isTTY) {
    fail(`${warning}\nSin terminal no puedo preguntar: repite con --confirm ${game}. No se ha hecho nada.`);
  } else {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const typed = await rl.question(`${warning}\nEscribe el juego para confirmar: `);
    rl.close();
    if (typed.trim() !== game) fail('No coincide: no se ha hecho nada en producción.');
  }
}

// `game` comes from ALLOWED_GAMES and the dates are made here, so interpolating is safe.
const where = `game_id = '${game}' AND play_date = '${today}'`;
const sql = [
  `UPDATE horte_days SET published_at = COALESCE(published_at, '${new Date().toISOString()}') WHERE ${where}`,
  `SELECT COUNT(*) AS found, MAX(result) AS result FROM horte_days WHERE ${where}`,
].join('; ');

const argv = [wranglerBin, 'd1', 'execute', DB_NAME, remote ? '--remote' : '--local', '--json', '--command', sql];
if (persistTo) argv.push('--persist-to', resolve(persistTo));
if (dryRun) {
  console.log(`DRY_RUN ${JSON.stringify({ argv: [process.execPath, ...argv] })}`);
  process.exit(0);
}
if (!existsSync(wranglerBin)) fail('No encuentro wrangler: ejecuta `npm ci` en services/ranking-api.');

const place = remote ? 'PRODUCCIÓN' : 'la base local';
let row;
try {
  const out = execFileSync(process.execPath, argv, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  row = JSON.parse(out.slice(out.indexOf('['))).at(-1)?.results?.[0];
} catch (err) {
  fail(`No se pudo publicar en ${place}. Lo que dice wrangler:\n${err.stderr || ''}${err.stdout || err.message}`);
}
if (!row?.found) fail(`Horte no ha empezado ${game} el ${today} en ${place}: no se ha cambiado nada.`);

console.log(`Publicado en ${place}: ${game}, ${today}.${row.result ? '' : ' Todavía no hay resultado (combate sin acabar).'}
El ranking lo enseña en menos de un minuto.`);
