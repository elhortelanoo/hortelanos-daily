#!/usr/bin/env node
/**
 * Comprueba que runner/team-preview.js (equipo calculado desde la semilla) da las mismas
 * especies que la ROM del pack, leídas del emulador con el mismo código del archivo.
 * Necesita Google Chrome; no forma parte de `npm test`. Repetir tras cada content pack nuevo.
 *
 *   node scripts/verify-team-preview.mjs [juego ...] [--days N]
 *   (por defecto: dailygold dailyred, 10 fechas)
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const daysFlag = args.indexOf('--days');
const dayCount = daysFlag >= 0 ? Number(args.splice(daysFlag, 2)[1]) : 10;
const games = args.length ? args : ['dailygold', 'dailyred'];

const CHROME = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((p) => p && existsSync(p));
if (!CHROME) throw new Error('No encuentro Chrome. Define CHROME_PATH.');

// Fechas repartidas: las últimas semanas y algunas sueltas más antiguas.
function sampleDates(n) {
  const out = [];
  const base = new Date();
  for (let i = 1; out.length < n; i += Math.max(1, Math.round(40 / n))) {
    const d = new Date(base);
    d.setDate(d.getDate() - i);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

const root = fileURLToPath(new URL('..', import.meta.url));
const port = 8790 + Math.floor(Math.random() * 100);
const debugPort = 9290 + Math.floor(Math.random() * 100);
const profile = mkdtempSync(join(tmpdir(), 'hortelano-verify-'));

const server = spawn(process.execPath, [join(root, 'scripts/serve.mjs'), String(port)], { stdio: 'ignore' });
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`,
  '--autoplay-policy=no-user-gesture-required', '--no-first-run', 'about:blank',
], { stdio: 'ignore' });

function cleanup() {
  try { chrome.kill(); } catch { /* */ }
  try { server.kill(); } catch { /* */ }
  setTimeout(() => { try { rmSync(profile, { recursive: true, force: true }); } catch { /* */ } }, 500);
}
process.on('exit', cleanup);

async function retry(fn, tries = 50) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (err) {
      if (i >= tries) throw err;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}

const targets = await retry(async () => (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json());
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
let nextId = 1;
const pending = new Map();
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
};
const send = (method, params = {}) => new Promise((ok) => {
  const id = nextId++;
  pending.set(id, ok);
  ws.send(JSON.stringify({ id, method, params }));
});

async function evaluate(expression) {
  const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (res.result?.exceptionDetails) {
    throw new Error(res.result.exceptionDetails.exception?.description || res.result.exceptionDetails.text);
  }
  return res.result.result.value;
}

await retry(() => fetch(`http://127.0.0.1:${port}/runner/licenses.txt`).then((r) => { if (!r.ok) throw new Error(); }));
await send('Page.navigate', { url: `http://127.0.0.1:${port}/runner/licenses.txt` });
await new Promise((r) => setTimeout(r, 1000));

// Mismo montaje que initArchive() en runner/app.js.
const pageCode = (game, dates) => `(async () => {
  const { configureArchiveParty, loadArchiveParty } = await import('/runner/archive-party.js');
  const { getProtocolAdapter } = await import('/runner/protocols/index.js');
  const { loadGameFiles } = await import('/runner/game-files.js');
  const { previewTeamForSeed } = await import('/runner/team-preview.js');
  const { configureDaily, dailySeed } = await import('/runner/daily.js');
  const packBase = location.origin + '/games/${game}/';
  const manifest = await (await fetch(packBase + 'game.manifest.json')).json();
  configureDaily({ statsKey: 'verify:' + manifest.id, seedPrefix: manifest.client.seedPrefix });
  const protocol = getProtocolAdapter(manifest.protocolId);
  const symbols = manifest.archive?.symbols
    ? new URL(manifest.archive.symbols, packBase).href
    : new URL('/runner/archive/${game}/symbols.json', location.origin).href;
  configureArchiveParty({
    format: manifest.archive?.format,
    symbolsUrl: symbols,
    loadFiles: () => loadGameFiles(packBase, manifest.rom.path),
    injectConfig: (rom, opts) => protocol.injectConfig(rom, opts),
    createGameLink: (emu, seed) => protocol.createGameLink(emu, seed),
    romFileName: manifest.id + '.gba',
    cacheKey: 'verify:' + manifest.id + ':' + Date.now(),
  });
  const rows = [];
  for (const date of ${JSON.stringify(dates)}) {
    const seed = dailySeed(date);
    const preview = previewTeamForSeed(seed, '${game}').map((m) => m.id);
    try {
      const party = await loadArchiveParty(seed);
      rows.push({ date, seed, preview, rom: party.map((m) => m.species), names: party.map((m) => m.name) });
    } catch (err) {
      rows.push({ date, seed, preview, error: String(err?.message || err) });
    }
  }
  return { content: manifest.contentVersion, rows };
})()`;

let mismatches = 0;
let errors = 0;
const dates = sampleDates(dayCount);
for (const game of games) {
  const { content, rows } = await evaluate(pageCode(game, dates));
  console.log(`\n${game} (contenido ${content})`);
  for (const row of rows) {
    if (row.error) {
      errors++;
      console.log(`  ERROR ${row.date} seed=${row.seed}: ${row.error}`);
      continue;
    }
    const ok = row.preview.join(',') === row.rom.join(',');
    if (!ok) mismatches++;
    console.log(`  ${ok ? 'ok   ' : 'DISTINTO'} ${row.date} → ${row.names.join(', ')}`);
    if (!ok) console.log(`        semilla ${row.preview.join(',')} · ROM ${row.rom.join(',')}`);
  }
}

console.log(`\n${mismatches} distintos, ${errors} errores`);
ws.close();
cleanup();
process.exit(mismatches || errors ? 1 : 0);
