// Marcador e intentos de punta a punta: el Worker de verdad en `wrangler dev --local` (workerd y D1 local, en
// una carpeta temporal) y la web en DOS navegadores, cada uno con su perfil. Se mira a la vez la interfaz, el
// ranking y los contadores de /marcador, y al final que battle_counters cuadra con un recuento de attempts.
//
// Nada sale de este PC: las peticiones a *.workers.dev se reenvían al wrangler local y todo lo demás se
// aborta; además ese dominio no se resuelve. El emulador y la lectura del estado del combate se sustituyen
// AQUÍ, como en scripts/test-intentos-browser.mjs.
//
//   (cd services/ranking-api && npm ci) ; npm i --no-save puppeteer-core ; npm run test:marcador-e2e
// CHROME_PATH=<chrome> · E2E_SOLO=<texto> corre solo los casos que lo lleven. Tarda unos tres minutos.
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { expectedSeed } from '../services/ranking-api/src/seed.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '').replaceAll('\\', '/');
const API = `${ROOT}/services/ranking-api`;
const WRANGLER = `${API}/node_modules/wrangler/bin/wrangler.js`;
const DB_NAME = 'hortelanos-daily-ranking';
const CHROME = process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((c) => existsSync(c));
if (!CHROME) { console.error('No encuentro Chrome: define CHROME_PATH.'); process.exit(2); }
if (!existsSync(WRANGLER)) { console.error('Falta wrangler: `npm ci` en services/ranking-api.'); process.exit(2); }

const PORT = Number(process.env.E2E_PORT || 8941); // web; los Workers, en los dos siguientes
const BASE = `http://localhost:${PORT}`;
const ONLY = process.env.E2E_SOLO || '';
const TMP = mkdtempSync(join(tmpdir(), 'marcador-e2e-')).replaceAll('\\', '/');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const GAMES = ['dailygold', 'dailyred', 'dailysteven', 'dailycintia'];
const PHASE = { EXPLORING: 0, BATTLE: 1, FINISHED: 3 };
const pad = (n) => String(n).padStart(2, '0');
const NOW = new Date();
const TODAY = `${NOW.getFullYear()}-${pad(NOW.getMonth() + 1)}-${pad(NOW.getDate())}`;

// --- Workers locales --------------------------------------------------------------------------------

const env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: `${TMP}/logs` };
delete env.CLOUDFLARE_API_TOKEN;
delete env.CLOUDFLARE_ACCOUNT_ID;
const children = [];

/** `dir`: carpeta con wrangler.toml, src/ y migrations/. Devuelve cómo hablar con él y con su D1. */
async function startWorker(name, dir, port) {
  const persist = `${TMP}/${name}`;
  execFileSync(process.execPath, [WRANGLER, 'd1', 'migrations', 'apply', DB_NAME, '--local', '--persist-to', persist, '--config', `${dir}/wrangler.toml`], { cwd: API, env, stdio: 'pipe' });
  // El Worker de verdad; lo único añadido es poder tirar la caché de /marcador (60 s) entre casos.
  const fresh = existsSync(`${dir}/src/marcador.js`);
  const entry = `${TMP}/${name}-entry.js`;
  writeFileSync(entry, `import worker from '${dir}/src/index.js';
${fresh ? `import { clearMarcadorCache } from '${dir}/src/marcador.js';` : ''}
export default { fetch(request, env, ctx) {
  ${fresh ? "if (request.headers.get('x-e2e-fresh')) clearMarcadorCache();" : ''}
  return worker.fetch(request, env, ctx);
} };
`);
  const child = spawn(process.execPath, [WRANGLER, 'dev', entry, '--config', `${dir}/wrangler.toml`, '--local', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', String(port + 100), '--persist-to', persist], { cwd: API, env, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { output = (output + d).slice(-4000); });
  const origin = `http://127.0.0.1:${port}`;
  let ips = 0;
  const call = async (path, { method = 'GET', body, headers = {} } = {}) => {
    ips += 1;
    const response = await fetch(origin + path, {
      method,
      body,
      // Una IP por petición: el límite por IP no es lo que se prueba.
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': `10.${(ips >> 16) & 255}.${(ips >> 8) & 255}.${ips & 255}`, ...headers },
    });
    return { status: response.status, text: await response.text() };
  };
  const get = async (path) => {
    const r = await call(path, { headers: { 'x-e2e-fresh': '1' } });
    return { status: r.status, text: r.text, data: JSON.parse(r.text) };
  };
  const end = Date.now() + 60_000;
  for (;;) {
    try { if ((await call('/health')).status === 200) break; } catch { /* aún no */ }
    if (Date.now() > end || child.exitCode !== null) throw new Error(`wrangler (${name}) no arranca:\n${output}`);
    await wait(300);
  }
  const d1 = `${persist}/v3/d1/miniflare-D1DatabaseObject`;
  const file = readdirSync(d1).find((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite');
  const sql = (text) => {
    const db = new DatabaseSync(`${d1}/${file}`);
    try {
      db.exec('PRAGMA busy_timeout = 5000');
      return /^\s*SELECT/i.test(text) ? db.prepare(text).all().map((r) => ({ ...r })) : db.exec(text);
    } finally {
      db.close();
    }
  };
  return { name, persist, call, get, sql };
}

/** El Worker de OLD_WORKER, sacado con git show a una carpeta temporal. */
// El servidor de la 3.4.0 (fijo: `web` cambia al publicar): el que habrá si la web sale antes que el Worker.
const OLD_WORKER = '8daeaf0';
function oldWorkerSources() {
  const dir = `${TMP}/antiguo`;
  const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const files = git('ls-tree', '-r', '--name-only', OLD_WORKER, 'services/ranking-api/src', 'services/ranking-api/migrations', 'services/ranking-api/wrangler.toml').split('\n').filter(Boolean);
  for (const file of files) {
    const to = join(dir, file.replace('services/ranking-api/', ''));
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, git('show', `${OLD_WORKER}:${file}`));
  }
  return dir;
}

// --- Navegadores ------------------------------------------------------------------------------------

const FAKE_EMULATOR = `export const Nostalgist = { async launch({ element }) {
  element.width = 240; element.height = 160;
  const ctx = element.getContext('2d');
  const paint = () => ['#3a7d44', '#9bd17a', '#e8f0c0', '#4a90d9'].forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect(0, i * 40, 240, 40); });
  paint();
  const timer = setInterval(paint, 50);
  return {
    exit: () => { clearInterval(timer); element.remove(); }, pause() {}, resume() {}, pressDown() {}, pressUp() {}, sendCommand() {},
    getStatus: () => 'running', getEmscriptenModule: () => ({}),
    saveState: async () => { throw new Error('sin memoria'); },
  };
} };`;
const PROTOCOL = 'dailymax-conf-v1+status-v1.js';
const FAKE_PROTOCOL = readFileSync(`${ROOT}/runner/protocols/${PROTOCOL}`, 'utf8')
  .replace('export function createGameLink(', 'function realGameLink(')
  + '\nexport function createGameLink() { return () => window.__combate ?? null; }\n';

let server; // Worker nuevo
let legacy; // Worker de la rama web
let browsers = [];
let ok = 0;
let failed = 0;
let skipped = 0;
let open = [];

/**
 * Un «sitio»: perfil limpio en el navegador 0 (A) o 1 (B).
 * `net`: 'ok' | 'sin-red' | 'error503' (solo /attempt). `lose`: rutas cuya próxima respuesta se pierde.
 */
async function site(which = 0, { handle = '', lang = 'es', touch = false, worker = server } = {}) {
  const ctx = await browsers[which].createBrowserContext();
  const s = { ctx, worker, net: 'ok', lose: new Set(), twice: false, log: [], errors: [], handle };
  open.push(s);

  async function intercept(page) {
    await page.setBypassServiceWorker(true);
    await page.setRequestInterception(true);
    page.on('request', async (req) => {
      try {
        const url = new URL(req.url());
        const js = (body) => req.respond({ status: 200, contentType: 'text/javascript; charset=utf-8', body });
        if (url.hostname.endsWith('.workers.dev')) {
          const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
          if (s.net === 'sin-red') return await req.abort();
          if (req.method() === 'OPTIONS') return await req.respond({ status: 204, headers: cors });
          if (url.pathname.startsWith('/avatar/')) return await req.respond({ status: 404, headers: cors });
          if (s.net === 'error503' && url.pathname === '/attempt') {
            s.log.push({ path: url.pathname, status: 503 });
            return await req.respond({ status: 503, contentType: 'application/json', headers: cors, body: '{"error":"db_unavailable"}' });
          }
          const body = req.method() === 'POST' ? req.postData() ?? (await req.fetchPostData()) : undefined;
          const send = () => s.worker.call(url.pathname + url.search, { method: req.method(), body });
          const post = req.method() === 'POST';
          const [first, second] = s.twice && post ? await Promise.all([send(), send()]) : [await send()];
          const entry = { path: url.pathname, body: body ? JSON.parse(body) : null, status: first.status, data: JSON.parse(first.text), second: second && JSON.parse(second.text) };
          s.log.push(entry);
          if (s.lose.delete(url.pathname)) { entry.lost = true; return await req.abort(); }
          return await req.respond({ status: first.status, contentType: 'application/json', headers: cors, body: first.text });
        }
        if (url.pathname.endsWith('/runner/vendor/nostalgist.js')) return await js(FAKE_EMULATOR);
        if (decodeURIComponent(url.pathname).endsWith(`/runner/protocols/${PROTOCOL}`)) return await js(FAKE_PROTOCOL);
        if (/^http/.test(url.protocol) && url.origin !== BASE) return await req.abort();
        return await req.continue();
      } catch (err) {
        if (!/closed|detached|Target|Session/i.test(err.message)) s.errors.push(`interceptor: ${err.message}`);
      }
    });
  }

  s.page = async (path) => {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => s.errors.push(e.message));
    await page.setViewport(touch ? { width: 390, height: 844, isMobile: true, hasTouch: true } : { width: 1366, height: 800 });
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await intercept(page);
    await page.evaluateOnNewDocument((l, me) => {
      sessionStorage.setItem('hortelano:skip-boot', '1');
      if (localStorage.getItem('test:ready')) return;
      localStorage.setItem('test:ready', '1');
      localStorage.setItem('hortelano:lang', l);
      localStorage.setItem('hortelano:install-notice', '1');
      localStorage.setItem('hortelano:order-tip', 'never');
      if (me) localStorage.setItem('hortelano:player:instagram', me);
    }, lang, handle);
    await page.goto(`${BASE}${path}`, { waitUntil: 'load' });
    return page;
  };
  s.game = async (game = 'dailygold', query = '') => {
    const page = await s.page(`/runner/?game=${game}${query}`);
    await ready(page);
    return page;
  };
  s.sent = (path) => s.log.filter((c) => c.path === path && !c.body?.check);
  return s;
}

// --- Pasos ------------------------------------------------------------------------------------------

const ready = async (page) => {
  await page.waitForFunction(() => window.hortelano && document.getElementById('game-title').textContent !== '…', { timeout: 20000 });
  await page.evaluate(() => document.fonts.ready);
};
const inState = (page, name) => page.waitForFunction((n) => document.querySelector('.app').dataset.state === n, { timeout: 20000 }, name);
const combate = (page, phase, result = 0, mode = 0) => page.evaluate((v) => { window.__combate = v; }, { phase, result, mode });
const textOf = (page, sel) => page.$eval(sel, (n) => n.textContent.replace(/\s+/g, ' ').trim()).catch(() => '');
const click = (page, sel) => page.$eval(sel, (e) => e.click());
const isOpen = (page, id) => page.$eval(`#${id}`, (d) => d.open).catch(() => false);
const attemptsOf = (page) => page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('hortelano:attempts') ?? '{}').entries ?? {}));
const mine = (page) => page.evaluate(() => localStorage.getItem('hortelano:player:instagram'));

async function until(check, label, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await check()) return;
    if (Date.now() > end) throw new Error(`no llegó: ${label}`);
    await wait(100);
  }
}

/** «Jugar» y llegar al combate. `opened`: esperar a que el servidor lo tenga. */
async function fight(s, page, { opened = true, mode = 0 } = {}) {
  await click(page, '#play');
  await wait(200);
  if (await isOpen(page, 'handle-dialog')) await click(page, '#handle-without');
  await inState(page, 'playing');
  await combate(page, PHASE.BATTLE, 0, mode);
  if (opened) await until(() => s.sent('/attempt').some((c) => c.status < 300), '/attempt aceptado');
  else await wait(700);
}

async function finish(page, result, mode = 0) {
  await combate(page, PHASE.FINISHED, result, mode);
  await inState(page, 'title');
}
const won = (page, mode) => finish(page, 1, mode);
const lost = (page, mode) => finish(page, 2, mode);
const settled = (page) => until(async () => (await attemptsOf(page)).every((e) => e.done), 'todo enviado', 45000);

/** El intento abierto cumple ya los 30 s que pide el servidor. */
const age = (s) => s.worker.sql('UPDATE attempts SET opened_at = opened_at - 40000 WHERE result IS NULL');

const board = async (worker = server) => (await worker.get(`/marcador?date=${TODAY}`)).data;
const ranked = async (game, worker = server) => (await worker.get(`/ranking?game=${game}&date=${TODAY}`)).data.entries.map((e) => e.instagram);
const counts = (b, game) => [b.games[game].fights, b.games[game].rivals, b.games[game].players];
const plus = (before, game, rivals, players) => [before.games[game].fights + rivals + players, before.games[game].rivals + rivals, before.games[game].players + players];

/** Los contadores suben justo eso y el menú de ese sitio enseña los mismos números. */
async function scoreboard(s, before, game, rivals, players) {
  const after = await board(s.worker);
  assert.deepEqual(counts(after, game), plus(before, game, rivals, players), `marcador de ${game}`);
  for (const other of GAMES.filter((g) => g !== game)) assert.deepEqual(counts(after, other), counts(before, other), `marcador de ${other}`);
  const menu = await s.page('/shell/');
  await menu.evaluate(() => sessionStorage.clear());
  await menu.reload({ waitUntil: 'load' });
  await menu.waitForSelector('#marcador-strip:not([hidden])', { timeout: 20000 });
  const strip = await textOf(menu, '#marcador-strip-text');
  assert.ok(strip.includes(String(after.today.rivals)) && strip.includes(String(after.today.players)), `tira del menú: «${strip}» frente a ${after.today.rivals}-${after.today.players}`);
  await menu.close();
  return after;
}

async function test(name, fn) {
  if (ONLY && !name.includes(ONLY)) { skipped += 1; return; }
  open = [];
  const started = Date.now();
  try {
    await fn();
    assert.deepEqual(open.flatMap((s) => s.errors), [], 'errores en la página');
    ok += 1;
    console.log(`  ok  ${name} (${Math.round((Date.now() - started) / 1000)} s)`);
  } catch (err) {
    failed += 1;
    console.error(`  FALLO ${name}\n`, err.message, open.flatMap((s) => s.errors));
    for (const [i, s] of open.entries()) {
      console.error(`    sitio ${i}: ${s.log.filter((c) => !['/health', '/marcador'].includes(c.path)).map((c) => `${c.path}${c.body?.check ? '?check' : ''} ${c.status}${c.data?.error ? ` ${c.data.error}` : ''}`).join(' · ')}`);
    }
  } finally {
    await Promise.all(open.map((s) => s.ctx.close().catch(() => {})));
  }
}

/** @ puesto desde el menú, como lo pone una persona. */
async function joinFromMenu(page, handle) {
  await click(page, '#ig-cta-open');
  await page.waitForSelector('#ig-onboard-modal[open]');
  if (await page.$eval('#ig-onboard-yes', (e) => Boolean(e.offsetParent))) await click(page, '#ig-onboard-yes');
  await page.$eval('#ig-onboard-input', (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, handle);
  await click(page, '#ig-onboard-save');
  await until(async () => (await mine(page)) === handle, 'el @ guardado');
}

async function transfer(from, to) {
  const view = (page, name) => page.waitForSelector(`#transfer-modal[open] [data-transfer-view="${name}"]:not([hidden])`);
  const old = await from.page('/shell/');
  await old.waitForSelector('#ig-card:not([hidden])');
  await click(old, '#transfer-start-open');
  await view(old, 'warn');
  await click(old, '#transfer-create');
  await view(old, 'code');
  const code = await textOf(old, '#transfer-code');
  const fresh = await to.page('/shell/');
  await fresh.waitForSelector('#transfer-claim-open');
  await click(fresh, '#transfer-claim-open');
  await view(fresh, 'enter');
  await fresh.type('#transfer-input', code);
  await click(fresh, '#transfer-claim');
  await view(fresh, 'done');
  await old.close();
  await fresh.close();
}

// --- Casos ------------------------------------------------------------------------------------------

async function cases() {
  await test('ganar, y antes de 30 s: too_soon y luego entra', async () => {
    const before = await board();
    const s = await site(0, { handle: 'e2e.gana' });
    const page = await s.game();
    await fight(s, page);
    assert.equal((await board()).games.dailygold.fighting, before.games.dailygold.fighting + 1, 'peleando ahora');
    await won(page);
    await until(() => s.sent('/win').length === 1, '/win');
    assert.equal(s.sent('/win')[0].data.error, 'too_soon');
    assert.ok(!(await ranked('dailygold')).includes('e2e.gana'));
    console.log('      …esperando los 30 s de verdad');
    await until(() => s.sent('/win').some((c) => c.status === 201), 'la victoria entra', 45000);
    await settled(page);
    assert.ok((await ranked('dailygold')).includes('e2e.gana'));
    await scoreboard(s, before, 'dailygold', 0, 1);
  });

  await test('perder', async () => {
    const before = await board();
    const s = await site(0, { handle: 'e2e.pierde' });
    const page = await s.game();
    await fight(s, page);
    await lost(page);
    await settled(page);
    assert.equal(s.sent('/win').length, 0);
    assert.ok(!(await ranked('dailygold')).includes('e2e.pierde'));
    await scoreboard(s, before, 'dailygold', 1, 0);
  });

  await test('abandonar con «Salir»', async () => {
    const before = await board();
    const s = await site(0, { handle: 'e2e.sale', touch: true });
    const page = await s.game();
    await fight(s, page);
    await click(page, '#back-game');
    await page.waitForSelector('#exit-dialog[open]');
    await Promise.all([page.waitForNavigation(), click(page, '#exit-leave')]);
    await settled(page);
    const after = await scoreboard(s, before, 'dailygold', 1, 0);
    assert.equal(after.games.dailygold.lefts, before.games.dailygold.lefts + 1);
  });

  await test('recargar a mitad', async () => {
    const before = await board();
    const s = await site(0, { handle: 'e2e.recarga' });
    const page = await s.game();
    await fight(s, page);
    await page.evaluate(() => { // como si hubiera pasado el margen del latido (30 s)
      const data = JSON.parse(localStorage.getItem('hortelano:attempts'));
      for (const e of Object.values(data.entries)) e.seen -= 60_000;
      localStorage.setItem('hortelano:attempts', JSON.stringify(data));
    });
    await page.reload({ waitUntil: 'load' });
    await ready(page);
    await until(() => s.sent('/attempt/finish').length === 1, 'finish');
    await settled(page);
    const after = await scoreboard(s, before, 'dailygold', 1, 0);
    assert.equal(after.games.dailygold.lefts, before.games.dailygold.lefts + 1);
  });

  await test('sin conexión a mitad y vuelve: la victoria llega', async () => {
    const before = await board();
    const s = await site(0, { handle: 'e2e.tunel' });
    const page = await s.game();
    await fight(s, page);
    age(s);
    s.net = 'sin-red';
    await won(page);
    await until(async () => (await textOf(page, '#rank-note')).includes('guardada'), 'aviso de pendiente');
    s.net = 'ok';
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await until(async () => (await textOf(page, '#rank-note')).includes('ya está en el ranking'), 'aviso de publicada', 30000);
    assert.ok((await ranked('dailygold')).includes('e2e.tunel'));
    await scoreboard(s, before, 'dailygold', 0, 1);
  });

  await test('sin conexión todo el combate: no cuenta y se avisa', async () => {
    const before = await board();
    const s = await site(0, { handle: 'e2e.avion' });
    const page = await s.game();
    await wait(500);
    s.net = 'sin-red';
    await fight(s, page, { opened: false });
    await won(page);
    s.net = 'ok';
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await until(async () => (await textOf(page, '#rank-note')).includes('no contará'), 'el aviso', 45000);
    assert.ok(!(await ranked('dailygold')).includes('e2e.avion'));
    await scoreboard(s, before, 'dailygold', 0, 0);
  });

  await test('503 en /attempt durante toda la pelea: la victoria sí entra', async () => {
    const before = await board();
    const s = await site(0, { handle: 'e2e.caida' });
    const page = await s.game();
    s.net = 'error503';
    await fight(s, page, { opened: false });
    await won(page);
    await until(async () => (await ranked('dailygold')).includes('e2e.caida'), 'en el ranking', 45000);
    await settled(page);
    assert.ok(s.sent('/attempt').every((c) => c.status === 503), 'el servidor nunca tuvo el intento');
    assert.equal(s.sent('/win').at(-1).body.attempt_id, undefined);
    // Sin intento entra en el ranking, como la de un launcher antiguo, y no en el marcador.
    await scoreboard(s, before, 'dailygold', 0, 0);
  });

  await test('la respuesta de /attempt se pierde: se repite y cuenta una vez', async () => {
    const before = await board();
    const s = await site(0, { handle: 'e2e.eco' });
    const page = await s.game();
    // Primero la pregunta previa de la portada (check), para que no sea ella la que se pierda.
    await until(() => s.log.some((c) => c.path === '/attempt' && c.body.check), 'el check de la portada');
    s.lose.add('/attempt');
    await fight(s, page, { opened: false });
    await until(() => s.sent('/attempt').some((c) => c.data.already === true), 'el reintento', 30000);
    assert.equal(s.sent('/attempt')[0].lost, true);
    await lost(page);
    await settled(page);
    await scoreboard(s, before, 'dailygold', 1, 0);
  });

  await test('doble envío de todo (ganar): una victoria y un combate', async () => {
    const before = await board();
    const s = await site(0, { handle: 'e2e.doble' });
    const page = await s.game();
    s.twice = true;
    await fight(s, page);
    age(s);
    await won(page);
    await settled(page);
    const [win] = s.sent('/win');
    assert.deepEqual([win.status, win.second.ok], [win.status, true], JSON.stringify(win.second));
    assert.equal((await ranked('dailygold')).filter((h) => h === 'e2e.doble').length, 1);
    await scoreboard(s, before, 'dailygold', 0, 1);
  });

  await test('doble envío de todo (perder): un combate', async () => {
    const before = await board();
    const s = await site(0, { handle: 'e2e.doble2' });
    const page = await s.game('dailyred');
    s.twice = true;
    await fight(s, page);
    await lost(page);
    await settled(page);
    await scoreboard(s, before, 'dailyred', 1, 0);
  });

  await test('el @ después de pelear: se guarda, pero esa victoria no entra en el ranking', async () => {
    const before = await board();
    const s = await site(0);
    const page = await s.game();
    await fight(s, page);
    await won(page);
    await settled(page);
    const menu = await s.page('/shell/');
    await menu.waitForSelector('#ig-cta-open', { visible: true });
    await joinFromMenu(menu, 'e2e.tarde');
    await wait(1500);
    assert.ok(!(await ranked('dailygold')).includes('e2e.tarde'));
    await scoreboard(s, before, 'dailygold', 0, 1);
  });

  await test('pasar el @ con código tras pelear y repetir en el otro navegador: already_played', async () => {
    const a = await site(0, { handle: 'e2e.pasa' });
    const page = await a.game();
    await fight(a, page);
    await lost(page);
    await settled(page);
    await page.close();
    const b = await site(1);
    await transfer(a, b);
    const before = await board();
    const again = await b.game();
    await until(() => b.log.some((c) => c.path === '/attempt' && c.data.error === 'already_played'), 'el check dice ya jugado');
    await click(again, '#play');
    await until(() => isOpen(again, 'played-dialog'), 'el aviso');
    await click(again, '#played-fight');
    await inState(again, 'playing');
    await combate(again, PHASE.BATTLE);
    await wait(1500);
    await won(again);
    await wait(3000);
    assert.equal(b.sent('/win').length, 0);
    assert.ok(!(await ranked('dailygold')).includes('e2e.pasa'));
    await scoreboard(b, before, 'dailygold', 0, 0);
  });

  await test('cambiar de @ tras pelear: handle_locked_today, visible en el menú', async () => {
    const s = await site(0, { handle: 'e2e.fijo' });
    const page = await s.game();
    await fight(s, page);
    await lost(page);
    await settled(page);
    const menu = await s.page('/shell/');
    await menu.waitForSelector('#ig-card:not([hidden])');
    await click(menu, '#ig-edit');
    await menu.waitForSelector('#ig-edit-modal[open]');
    await menu.$eval('#ig-edit-input', (e) => { e.value = 'e2e.otro'; e.dispatchEvent(new Event('input', { bubbles: true })); });
    await click(menu, '#ig-edit-confirm');
    await until(() => s.log.some((c) => c.path === '/identity' && c.data.error === 'handle_locked_today'), '409 del servidor');
    await wait(500);
    const shown = await menu.evaluate(() => [...document.querySelectorAll('#ig-edit-status, #ig-status')].filter((n) => n.getClientRects().length).map((n) => n.textContent).join(' | '));
    assert.match(shown, /hasta mañana|ya has peleado|has peleado/i, `lo que se ve: «${shown}»`);
    assert.equal(await mine(menu), 'e2e.fijo');
  });

  await test('pasar el @ con código sin haber peleado y luego ganar en el otro', async () => {
    const before = await board();
    const a = await site(0);
    const menu = await a.page('/shell/');
    await menu.waitForSelector('#ig-cta-open', { visible: true });
    await joinFromMenu(menu, 'e2e.viaja');
    await menu.close();
    const b = await site(1);
    await transfer(a, b);
    const page = await b.game('dailyred');
    await fight(b, page);
    age(b);
    await won(page);
    await settled(page);
    assert.ok((await ranked('dailyred')).includes('e2e.viaja'));
    await scoreboard(b, before, 'dailyred', 0, 1);
  });

  await test('victoria de un launcher antiguo (/win sin attempt_id ni intento): ranking sí, marcador no', async () => {
    const before = await board();
    const reply = await server.call('/win', {
      method: 'POST',
      body: JSON.stringify({ game_id: 'dailycintia', play_date: TODAY, seed: expectedSeed('dailycintia', TODAY), instagram: 'e2e.viejo', device_id: 'e2e-launcher-viejo', turns: 22 }),
    });
    assert.equal(reply.status, 201, reply.text);
    assert.ok((await ranked('dailycintia')).includes('e2e.viejo'));
    const s = await site(0);
    await scoreboard(s, before, 'dailycintia', 0, 0);
  });

  await test('servidor de la 3.4.0: la web nueva publica la victoria igual y la Pokédex de todos no rompe nada', async () => {
    const s = await site(0, { handle: 'e2e.antiguo', worker: legacy });
    const page = await s.game();
    await fight(s, page);
    await won(page);
    await settled(page);
    assert.equal(s.sent('/attempt').at(-1).status, 201);
    assert.ok(s.sent('/win')[0].body.attempt_id);
    assert.ok((await ranked('dailygold', legacy)).includes('e2e.antiguo'));
    const menu = await s.page('/shell/');
    await wait(2500);
    assert.equal(await menu.$eval('#marcador-strip', (e) => e.hidden), false, 'el marcador sigue');
    assert.equal((await legacy.call('/pokedex?game=dailygold')).status, 404);
  });

  await test('Modo Chill: cuenta en Chill y no en el daily ni en el ranking', async () => {
    const before = await board();
    const s = await site(0, { handle: 'e2e.chill' });
    const page = await s.game();
    await click(page, '.mode-option[data-mode="lloron"]');
    await fight(s, page, { mode: 1 });
    await won(page, 1);
    await settled(page);
    assert.equal(s.sent('/win').length, 0);
    assert.ok(!(await ranked('dailygold')).includes('e2e.chill'));
    const after = await scoreboard(s, before, 'dailygold', 0, 0);
    assert.equal(after.chill.games.dailygold.players, before.chill.games.dailygold.players + 1);
  });

  await test('práctica (?seed=): no envía nada', async () => {
    const before = await board();
    const s = await site(0, { handle: 'e2e.practica' });
    const page = await s.game('dailygold', '&seed=12345');
    await click(page, '#play');
    await inState(page, 'playing');
    await combate(page, PHASE.BATTLE);
    await wait(1000);
    await combate(page, PHASE.FINISHED, 1);
    await wait(3000);
    assert.deepEqual(s.log.filter((c) => ['/attempt', '/attempt/finish', '/win', '/identity'].includes(c.path) && !c.body?.check), []);
    assert.deepEqual(await attemptsOf(page), []);
    await scoreboard(s, before, 'dailygold', 0, 0);
  });

  await test('Horte: oculto para los demás, publicado con el script y su versus en el otro navegador', async () => {
    const game = 'dailysteven';
    const b = await site(1, { handle: 'e2e.rival' });
    const other = await b.game(game);
    await fight(b, other);
    await lost(other);
    await settled(other);
    const before = await board();

    const a = await site(0, { handle: 'elhortelanoo' });
    const page = await a.game(game);
    await fight(a, page);
    age(a);
    await won(page);
    await settled(page);
    assert.equal(a.sent('/win')[0].status, 201, JSON.stringify(a.sent('/win')[0].data));
    assert.equal(a.sent('/win')[0].data.rank, null, 'ni él ve su puesto');

    const today = [`/ranking?game=${game}&date=${TODAY}`, `/ranking/all?game=${game}`, '/ranking/all', '/stats/today', `/stats/pokemon?game=${game}`, `/marcador?date=${TODAY}`];
    for (const path of today) assert.ok(!(await server.get(path)).text.includes('elhortelanoo'), path);
    const player = await server.get('/player/elhortelanoo');
    assert.ok(!player.text.includes(TODAY) || !player.data.history?.length, `/player: ${player.text.slice(0, 300)}`);
    assert.deepEqual(counts(await board(), game), counts(before, game), 'su combate aún no suma');
    const hidden = (await server.get(`/horte?game=${game}&date=${TODAY}`)).data;
    assert.deepEqual([hidden.published, hidden.result, hidden.turns], [false, undefined, undefined]);

    const covered = await b.game(game);
    await covered.evaluate(() => sessionStorage.clear());
    await covered.reload({ waitUntil: 'load' });
    await ready(covered);
    await until(async () => (await textOf(covered, '#versus-dialog-box')).length > 0, 'la nota');
    assert.equal(await covered.$$eval('#versus-dialog-box table', (t) => t.length), 0);

    execFileSync(process.execPath, ['scripts/admin-publicar-horte.mjs', game, '--local', '--persist-to', server.persist], { cwd: API, env, stdio: 'pipe' });
    await until(async () => (await server.get(`/horte?game=${game}&date=${TODAY}`)).data.published, 'publicado');
    assert.ok((await ranked(game)).includes('elhortelanoo'));
    assert.deepEqual(counts(await board(), game), plus(before, game, 0, 1), 'su combate suma una vez');
    await covered.evaluate(() => sessionStorage.clear());
    await covered.reload({ waitUntil: 'load' });
    await ready(covered);
    await until(async () => (await covered.$$eval('#versus-dialog-box table', (t) => t.length)) === 1, 'el versus');
    assert.match(await textOf(covered, '#versus-dialog-box'), /Horte/);
    const menu = await b.page('/shell/');
    await menu.waitForSelector('#marcador-strip:not([hidden])');
    await click(menu, '#marcador-strip');
    await until(async () => (await menu.$$eval('#marcador-versus table', (t) => t.length)) === 1, 'el versus en el menú');
  });

  // Al final: cada combate contado está una vez en los contadores.
  await test('las sumas de battle_counters cuadran con attempts y horte_days', async () => {
    await board();
    const actual = server.sql('SELECT game_id, play_date, mode, started, wins, losses, lefts FROM battle_counters WHERE started > 0 ORDER BY 1, 2, 3');
    const rows = server.sql(`SELECT game_id, play_date, mode, result FROM attempts WHERE counted = 1
      UNION ALL SELECT game_id, play_date, 'daily', result FROM horte_days WHERE settled_token IS NOT NULL AND settled_token != 'legacy'`);
    const expected = new Map();
    for (const r of rows) {
      for (const day of [r.play_date, 'all']) {
        const key = `${r.game_id}|${day}|${r.mode}`;
        const c = expected.get(key) ?? { game_id: r.game_id, play_date: day, mode: r.mode, started: 0, wins: 0, losses: 0, lefts: 0 };
        c.started += 1;
        if (r.result) c[{ won: 'wins', lost: 'losses', left: 'lefts' }[r.result]] += 1;
        expected.set(key, c);
      }
    }
    const key = (c) => `${c.game_id}|${c.play_date}|${c.mode}`;
    assert.deepEqual(actual, [...expected.values()].sort((x, y) => (key(x) < key(y) ? -1 : 1)));
    assert.ok(rows.length >= 10 || ONLY, `solo ${rows.length} combates`);
    console.log(`      ${rows.length} combates, ${actual.length} filas de contadores`);
  });
}

// --- Arranque y cierre ------------------------------------------------------------------------------

function cleanup() {
  for (const child of children) {
    if (child.exitCode !== null) continue;
    try {
      // En Windows matar el padre no mata a workerd.
      if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else child.kill('SIGTERM');
    } catch { /* ya no está */ }
  }
}
process.once('SIGINT', () => { cleanup(); process.exit(130); });

try {
  const web = spawn(process.execPath, ['scripts/serve.mjs', String(PORT)], { cwd: ROOT, stdio: 'ignore' });
  children.push(web);
  server = await startWorker('nuevo', API, PORT + 1);
  legacy = await startWorker('antiguo', oldWorkerSources(), PORT + 2);
  browsers = await Promise.all([0, 1].map((i) => puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    userDataDir: `${TMP}/perfil-${i}`,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--host-resolver-rules=MAP *.workers.dev 127.0.0.1:1'],
  })));
  await cases();
} catch (err) {
  failed += 1;
  console.error(err);
} finally {
  await Promise.all(browsers.map((b) => b.close().catch(() => {})));
  cleanup();
  await wait(1000);
  try { rmSync(TMP, { recursive: true, force: true }); } catch { console.warn(`No se pudo borrar ${TMP}`); }
}
console.log(`\n${ok} bien, ${failed} mal${skipped ? `, ${skipped} sin correr` : ''}`);
process.exit(failed ? 1 : 0);
