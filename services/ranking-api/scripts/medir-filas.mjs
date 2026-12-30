#!/usr/bin/env node
/**
 * Rows D1 reads and writes per fight (what Workers Free counts: 100k written, 5M read a day).
 * Runs the real Worker over a throwaway in-memory D1 (wrangler's local platform) and adds
 * up `meta.rows_read` / `meta.rows_written` of every statement. Never touches any account.
 *
 *   node scripts/medir-filas.mjs
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy } from 'wrangler';
import { cleanupAttempts } from '../src/attempts.js';
import worker from '../src/index.js';
import { clearMarcadorCache } from '../src/marcador.js';
import { expectedSeed } from '../src/seed.js';

const RealDate = Date;
let now = RealDate.parse('2027-02-10T12:00:00Z');
globalThis.Date = class extends RealDate {
  constructor(...args) { if (args.length) super(...args); else super(now); }
  static now() { return now; }
};
const DAY = '2027-02-10';

const platform = await getPlatformProxy({
  configPath: fileURLToPath(new URL('../wrangler.toml', import.meta.url)),
  persist: false,
  remoteBindings: false,
});
const d1 = platform.env.DB;
const migrations = new URL('../migrations/', import.meta.url);
for (const file of readdirSync(migrations).filter((f) => f.endsWith('.sql')).sort()) {
  const sql = readFileSync(new URL(file, migrations), 'utf8').replace(/--.*$/gm, '');
  for (const statement of sql.split(';').map((s) => s.trim()).filter(Boolean)) await d1.prepare(statement).run();
}

let tally = { read: 0, written: 0 };
const count = (result) => {
  tally.read += result.meta.rows_read;
  tally.written += result.meta.rows_written;
  return result;
};
// Same binding, but every result is counted (`first` goes through `all`, which reports `meta`).
const wrap = (statement) => ({
  statement,
  bind: (...args) => wrap(statement.bind(...args)),
  all: async () => count(await statement.all()),
  run: async () => count(await statement.run()),
  first: async () => count(await statement.all()).results[0] ?? null,
});
const DB = {
  prepare: (sql) => wrap(d1.prepare(sql)),
  batch: async (list) => (await d1.batch(list.map((s) => s.statement))).map(count),
};

let ip = 0;
async function send(path, body) {
  ip += 1;
  const response = await worker.fetch(new Request(`https://medir.test${path}`, {
    method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify(body) : undefined,
    headers: { 'cf-connecting-ip': `10.0.${(ip >> 8) & 255}.${ip & 255}` },
  }), { DB });
  if (response.status >= 400) throw new Error(`${path} → ${response.status} ${await response.text()}`);
  return response.json();
}

const rows = [];
async function measure(label, fn) {
  tally = { read: 0, written: 0 };
  await fn();
  rows.push({ caso: label, leídas: tally.read, escritas: tally.written });
  return tally;
}

const fight = (who, extra = {}) => ({
  game_id: 'dailygold',
  play_date: DAY,
  seed: expectedSeed('dailygold', DAY),
  mode: 'daily',
  device_id: `device-${who}`,
  attempt_id: `attempt-${who}`,
  ...extra,
});
const open = (who, extra) => send('/attempt', fight(who, extra));
const end = (who, extra) => send('/attempt/finish', fight(who, { result: 'lost', turns: 20, rivals_down: 3, alive_count: 0, ...extra }));
const winBody = (who, instagram) => ({
  ...fight(who), instagram, turns: 33, alive_count: 4, rivals_down: 6, team: [1, 2, 3, 4, 5, 6],
});

// A day already under way, so counter and quota rows exist.
await open('warm'); await end('warm');
await open('warm-w', { instagram: 'warm.w' });
now += 60_000;
await send('/win', winBody('warm-w', 'warm.w'));

await measure('anónimo perdido: /attempt', () => open('a'));
await measure('anónimo perdido: /attempt/finish', () => end('a'));
await measure('con @ nuevo perdido: /attempt', () => open('b', { instagram: 'beto' }));
await measure('con @ nuevo perdido: /attempt/finish', () => end('b'));
await measure('con @ ya registrado perdido: /attempt', () => open('b', { instagram: 'beto', game_id: 'dailyred', seed: expectedSeed('dailyred', DAY) }));
await measure('con @ ganado: /attempt', () => open('c', { instagram: 'carla' }));
now += 60_000;
await measure('con @ ganado: /win', () => send('/win', winBody('c', 'carla')));
await measure('comparación: /win sin intento (launcher antiguo)', () => send('/win', { ...winBody('old', 'dani'), attempt_id: undefined }));

// The cleanup: 60 old fights of each kind.
const old = async (prefix, handle) => {
  for (let i = 0; i < 60; i += 1) {
    await d1.prepare(
      `INSERT INTO attempts (game_id, play_date, mode, device_id, attempt_id, instagram, opened_at, result, open_token)
       VALUES ('dailygold', '2027-01-01', 'daily', ?1, 'x', ?2, 0, 'lost', 't')`,
    ).bind(`${prefix}-${i}`, handle ? `${prefix}${i}` : null).run();
  }
};
await old('old-anon', false);
await measure('borrado de 60 intentos anónimos', () => cleanupAttempts(DB));
await old('oldig', true);
await measure('borrado de 60 intentos con @', () => cleanupAttempts(DB));

// 300 open fights in the last 2 hours.
for (let i = 0; i < 300; i += 1) await open(`open-${i}`);
clearMarcadorCache();
await measure('GET /marcador con 300 abiertos (sin caché)', () => send(`/marcador?date=${DAY}`));
await measure('GET /marcador en caché', () => send(`/marcador?date=${DAY}`));
await measure('anónimo perdido con 300 abiertos: /attempt/finish', () => end('open-0'));
await measure('GET /ranking (nada oculto)', () => send(`/ranking?game=dailygold&date=${DAY}`));

// Horte: his fight, then publishing it and counting who did better.
await open('h', { instagram: 'elhortelanoo' });
await measure('Horte: /attempt/finish', () => end('h'));
await d1.prepare(`UPDATE horte_days SET published_at = 'x'`).run();
await measure('GET /horte: liquidar y calcular better (~310 intentos)', () => send(`/horte?game=dailygold&date=${DAY}`));
await measure('GET /horte: better ya guardado', () => send(`/horte?game=dailygold&date=${DAY}`));

// A year of the Pokédex: 365 days × 4 dailies with their daily and chill counters and their team.
await d1.prepare(`DELETE FROM battle_counters`).run();
for (const game of ['dailygold', 'dailysteven', 'dailyred', 'dailycintia']) {
  const days = `WITH RECURSIVE d(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM d WHERE n < 364)`;
  for (const mode of ['daily', 'lloron']) {
    await d1.prepare(`${days} INSERT INTO battle_counters (game_id, play_date, mode, started, wins)
      SELECT '${game}', date('2026-12-30', '+' || n || ' days'), '${mode}', 50, 5 FROM d`).run();
  }
  await d1.prepare(`${days} INSERT INTO official_teams (game_id, play_date, species)
    SELECT '${game}', date('2026-12-30', '+' || n || ' days'), json_array(n + 1, n + 2, n + 3, n + 4, n + 5, n + 6) FROM d`).run();
}
now = RealDate.parse('2027-12-30T12:00:00Z');
await measure('GET /pokedex con 365 días (sin caché)', () => send('/pokedex?game=dailygold'));
await measure('GET /pokedex en caché', () => send('/pokedex?game=dailygold'));

console.table(rows);
await platform.dispose();
