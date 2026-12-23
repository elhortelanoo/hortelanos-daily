#!/usr/bin/env node
/**
 * Copy the ranking D1 from one Cloudflare account to another (docs/TRASPASO-CLOUDFLARE.md).
 *
 *   npm run traspaso:export                      # OLD account: bookmark + full dump to ~/hortelanos-backups/
 *   npm run traspaso:export -- --via-json        # same, without `d1 export` (when its R2 download fails)
 *   npm run traspaso:import -- <file.sql>        # NEW account: import into the EMPTY D1 and check counts
 *   npm run traspaso:counts                      # rows per table (compare both accounts)
 *
 * Every command takes --local (and --persist-to <dir>) to rehearse against a local D1.
 * Needs `wrangler login` with the right account. Runs from services/ranking-api.
 *
 * The dump holds every device_id (each works as the password of an identity): it is written
 * outside the repo, and must only travel by a private channel.
 * Wrangler is started with this same node binary (no npx), so it also works on Windows.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DB_NAME = 'hortelanos-daily-ranking';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(root, '..', '..');
const wranglerBin = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

const argv = process.argv.slice(2);
const command = argv[0];
const flag = (name) => argv.includes(name);
const option = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const local = flag('--local');
const persistTo = option('--persist-to');
const target = local ? ['--local', ...(persistTo ? ['--persist-to', persistTo] : [])] : ['--remote'];
const where = local ? `local${persistTo ? ` (${persistTo})` : ''}` : 'remota';

function wrangler(args, { capture = false } = {}) {
  if (!existsSync(wranglerBin)) throw new Error('No encuentro wrangler: ejecuta `npm ci` en services/ranking-api.');
  const result = spawnSync(process.execPath, [wranglerBin, ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = capture ? `\n${result.stderr || ''}${result.stdout || ''}` : '';
    throw new Error(`wrangler ${args.slice(0, 3).join(' ')} falló${detail}`);
  }
  return result.stdout;
}

function query(sql) {
  const out = wrangler(['d1', 'execute', DB_NAME, ...target, '--json', '--command', sql], { capture: true });
  // wrangler may print a banner before the JSON.
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
}

/** Tables with data of ours (no Cloudflare/SQLite internals). d1_migrations is included on purpose. */
function userTables() {
  return query(
    "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY rowid",
  );
}

function counts() {
  const result = {};
  for (const { name } of userTables()) {
    result[name] = query(`SELECT COUNT(*) AS n FROM "${name}"`)[0].n;
  }
  return result;
}

function printCounts(label, values) {
  console.log(`\n${label}`);
  for (const [table, n] of Object.entries(values)) console.log(`  ${table.padEnd(22)} ${n}`);
}

function sqlValue(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (typeof value === 'boolean') return value ? '1' : '0';
  return `'${String(value).replace(/'/g, "''")}'`;
}

/** A dump like `wrangler d1 export`, built with plain SELECTs (no R2 download). */
function dumpViaJson() {
  const lines = ['PRAGMA defer_foreign_keys=TRUE;'];
  const tables = userTables();
  for (const { sql } of tables) lines.push(`${sql};`);
  for (const { name } of tables) {
    for (const row of query(`SELECT * FROM "${name}"`)) {
      const cols = Object.keys(row).map((c) => `"${c}"`).join(',');
      const vals = Object.values(row).map(sqlValue).join(',');
      lines.push(`INSERT INTO "${name}" (${cols}) VALUES(${vals});`);
    }
  }
  const extras = query(
    "SELECT sql FROM sqlite_master WHERE type IN ('index', 'trigger', 'view') AND sql IS NOT NULL AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY rowid",
  );
  for (const { sql } of extras) lines.push(`${sql};`);
  return `${lines.join('\n')}\n`;
}

function insideRepo(file) {
  const rel = relative(repoRoot, resolve(file));
  return rel === '' || !rel.startsWith('..');
}

function doExport() {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const out = resolve(option('--out') || join(homedir(), 'hortelanos-backups', `traspaso-${stamp}.sql`));
  if (insideRepo(out)) {
    console.error(`No guardo el export dentro del repo (${out}): lleva device_id. Usa --out fuera del repo.`);
    process.exit(1);
  }
  mkdirSync(dirname(out), { recursive: true });

  if (!local) {
    console.log('Punto de restauración (Time Travel), anótalo:');
    wrangler(['d1', 'time-travel', 'info', DB_NAME]);
  }

  if (persistTo && !flag('--via-json')) {
    console.error('`wrangler d1 export` no admite --persist-to: añade --via-json.');
    process.exit(1);
  }
  const before = counts();
  if (flag('--via-json')) {
    writeFileSync(out, dumpViaJson(), { mode: 0o600 });
  } else {
    try {
      wrangler(['d1', 'export', DB_NAME, ...target, '--output', out]);
    } catch (error) {
      console.error(`\n${error.message}\n\n\`d1 export\` falló. Repite con --via-json (mismo resultado sin descargar de R2).`);
      process.exit(1);
    }
  }
  const after = counts();
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    console.warn('\nAviso: los recuentos cambiaron durante el export (entró tráfico). Repítelo o anota la hora.');
  }
  writeFileSync(`${out}.counts.json`, `${JSON.stringify({ exported_at: new Date().toISOString(), counts: after }, null, 2)}\n`);
  printCounts(`Base ${where} exportada:`, after);
  console.log(`\nExport: ${out}\nRecuentos: ${out}.counts.json\nPásalos por un canal privado: el .sql lleva los device_id.`);
}

function doImport() {
  const file = argv.slice(1).find((a) => !a.startsWith('--') && a !== persistTo);
  if (!file || !existsSync(file)) {
    console.error('Uso: npm run traspaso:import -- <export.sql> [--local [--persist-to <dir>]]');
    process.exit(1);
  }
  const existing = userTables().map((t) => t.name);
  if (existing.length) {
    console.error(`La base ${where} no está vacía (${existing.join(', ')}). Importa solo en una D1 recién creada, sin migraciones.`);
    process.exit(1);
  }
  wrangler(['d1', 'execute', DB_NAME, ...target, '--yes', '--file', resolve(file)]);
  wrangler(['d1', 'migrations', 'list', DB_NAME, ...target]);

  const now = counts();
  printCounts(`Base ${where} tras importar:`, now);
  const sidecar = `${file}.counts.json`;
  if (existsSync(sidecar)) {
    const expected = JSON.parse(readFileSync(sidecar, 'utf8')).counts;
    const diff = Object.keys({ ...expected, ...now }).filter((t) => expected[t] !== now[t]);
    if (diff.length) {
      console.error(`\nNo coinciden con el export: ${diff.map((t) => `${t} ${expected[t]}→${now[t]}`).join(', ')}`);
      process.exit(1);
    }
    console.log('\nRecuentos idénticos a los del export.');
  } else {
    console.log(`\n(Sin ${sidecar}: compara los recuentos a mano.)`);
  }
}

try {
  if (command === 'export') doExport();
  else if (command === 'import') doImport();
  else if (command === 'counts') printCounts(`Base ${where}:`, counts());
  else {
    console.error('Comandos: export [--via-json] [--out <file>] | import <file.sql> | counts   [--local [--persist-to <dir>]]');
    process.exit(1);
  }
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
