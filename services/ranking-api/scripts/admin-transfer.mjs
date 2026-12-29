#!/usr/bin/env node
/**
 * Admin helper: a 24-hour transfer code for ONE @, for a player who can no longer open the browser
 * where it was registered. It adds a row to `identity_transfers`; the player redeems it in
 * «Tengo un código» (POST /identity/transfer/claim), like any other code.
 *
 * LOCAL BY DEFAULT (the D1 of `wrangler dev --local`). Production needs `--remote` and asks you to
 * type the @ first; without a terminal, pass `--confirm <usuario>` instead.
 *
 *   npm run admin:transfer-code -- @usuario --local
 *   npm run admin:transfer-code -- @usuario --remote
 *
 * Only the SHA-256 of the code is sent to the database. The device id is never read nor printed.
 * Production needs `wrangler login` (or CLOUDFLARE_API_TOKEN). Runs from services/ranking-api.
 */
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const DB_NAME = 'hortelanos-daily-ranking';
const HANDLE_RE = /^[a-z0-9._]{1,30}$/; // same rule as the Worker
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // same code format as the Worker
const TTL_MS = 24 * 3_600_000;
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const wranglerBin = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
// Tests set this: the command is printed, never run.
const dryRun = process.env.HORTELANOS_ADMIN_DRY_RUN === '1';

function fail(message) {
  console.error(message);
  process.exit(1);
}

const USAGE = 'Uso: npm run admin:transfer-code -- @usuario [--local | --remote [--confirm usuario]] [--persist-to <carpeta>]';
const normalize = (raw) => String(raw || '').trim().replace(/^@/, '').toLowerCase();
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
const handle = normalize(names[0]);
if (names.length !== 1 || !HANDLE_RE.test(handle)) fail(USAGE);

if (remote) {
  const warning = `Vas a crear un código para llevarse @${handle} en PRODUCCIÓN (D1 ${DB_NAME}).\n`
    + 'Quien lo use se queda con ese @ y sus victorias. Comprueba que te ha escrito desde esa misma cuenta de Instagram.';
  if (confirm !== undefined) {
    if (normalize(confirm) !== handle) fail(`${warning}\n--confirm no coincide con el @: no se ha hecho nada.`);
  } else if (!process.stdin.isTTY) {
    fail(`${warning}\nSin terminal no puedo preguntar: repite con --confirm ${handle}. No se ha hecho nada.`);
  } else {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const typed = await rl.question(`${warning}\nEscribe el @ para confirmar: `);
    rl.close();
    if (normalize(typed) !== handle) fail('No coincide: no se ha hecho nada en producción.');
  }
}

const code = Array.from(randomBytes(10), (b) => CODE_ALPHABET[b & 31]).join('');
const hash = createHash('sha256').update(code).digest('hex');
const now = new Date();
const expires = new Date(now.getTime() + TTL_MS);
// `handle` is validated against HANDLE_RE and the rest is made here, so interpolating is safe.
const sql = [
  `INSERT INTO identity_transfers (code_hash, from_device, instagram, created_at, expires_at, status)
   SELECT '${hash}', device_id, instagram, '${now.toISOString()}', '${expires.toISOString()}', 'pending'
   FROM device_identities WHERE instagram = '${handle}'`,
  // Only one live code per @, as in /identity/transfer/start.
  `UPDATE identity_transfers SET status = 'expired'
   WHERE status = 'pending' AND code_hash != '${hash}'
     AND from_device = (SELECT from_device FROM identity_transfers WHERE code_hash = '${hash}')`,
  `SELECT COUNT(*) AS created FROM identity_transfers WHERE code_hash = '${hash}' AND status = 'pending'`,
].map((s) => s.replace(/\s+/g, ' ').trim()).join('; ');

const argv = [wranglerBin, 'd1', 'execute', DB_NAME, remote ? '--remote' : '--local', '--json', '--command', sql];
if (persistTo) argv.push('--persist-to', resolve(persistTo));
if (dryRun) {
  console.log(`DRY_RUN ${JSON.stringify({ argv: [process.execPath, ...argv], code })}`);
  process.exit(0);
}
if (!existsSync(wranglerBin)) fail('No encuentro wrangler: ejecuta `npm ci` en services/ranking-api.');

const where = remote ? 'PRODUCCIÓN' : 'la base local';
let created;
try {
  const out = execFileSync(process.execPath, argv, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  created = JSON.parse(out.slice(out.indexOf('['))).at(-1)?.results?.[0]?.created;
} catch (err) {
  fail(`No se pudo crear el código en ${where}. Lo que dice wrangler:\n${err.stderr || ''}${err.stdout || err.message}`);
}
if (created !== 1) fail(`@${handle} no está registrado en ${where}: no se ha creado ningún código.`);

console.log(`Código para @${handle} en ${where}: ${code.slice(0, 5)}-${code.slice(5)}
Caduca el ${expires.toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' })} (24 horas) y vale una sola vez. No se puede volver a ver.

Para pegar en el chat:
Este es tu código para recuperar tu @: ${code.slice(0, 5)}-${code.slice(5)}
Entra donde vayas a jugar siempre, sin poner ningún @. Ve a «Pasar tu progreso», pulsa «Tengo un código» y escríbelo. Vale 24 horas y una sola vez. No se lo pases a nadie.`);
