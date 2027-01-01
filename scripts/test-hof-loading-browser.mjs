// Hall of Fame con carga lenta en Chrome (sin pantalla): pulsar vistas y pestañas mientras carga no
// lanza errores, se pinta la última selección, y una apertura vieja no pisa a la nueva.
// Para que la carga dure lo que el test quiera, Cintia se sirve como pack v2 (tests/fixtures/pack-v2)
// y su tabla de nombres se retiene: vale con games/ en v1 o en v2.
// Necesita puppeteer-core y Chrome:  npm i --no-save puppeteer-core ; CHROME_PATH=<chrome> npm run test:hof-browser
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const CHROME = process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((c) => existsSync(c));
if (!CHROME) { console.error('No encuentro Chrome: define CHROME_PATH.'); process.exit(2); }
const PORT = Number(process.env.HOF_TEST_PORT || 8793);
const BASE = `http://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (path) => readFileSync(`${ROOT}/${path}`, 'utf8');

// Un historial de Red con una victoria, para poder abrir su detalle.
const history = JSON.parse(read('tests/fixtures/history-real/dailyred.json'));
const [date, day] = Object.entries(history.days).find(([, d]) => d.team);
history.days[date] = { ...day, result: 'won', end: 'battle' };

const FAKE = {
  '/games/dailycintia/game.manifest.json': read('tests/fixtures/pack-v2/dailycintia/game.manifest.json'),
  '/games/dailycintia/archive/symbols.json': read('tests/fixtures/pack-v2/dailycintia/archive/symbols.json'),
};
const NAMES = '/games/dailycintia/archive/names-es.json';

const server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url)), String(PORT)], { stdio: 'ignore' });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
let ok = 0;
let failed = 0;

async function openShell() {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const errors = [];
  const held = []; // peticiones de la tabla de nombres, una por apertura, sin contestar
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewport({ width: 1100, height: 900 });
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const { pathname } = new URL(req.url());
    if (pathname === NAMES) held.push(req);
    else if (FAKE[pathname]) req.respond({ contentType: 'application/json', body: FAKE[pathname] });
    else req.continue();
  });
  await page.goto(`${BASE}/shell/`, { waitUntil: 'domcontentloaded' });
  await page.evaluate((h) => localStorage.setItem('hortelano:dailyred:history', h), JSON.stringify(history));
  await page.reload({ waitUntil: 'networkidle2' });
  return { ctx, page, errors, held };
}

const click = (page, selector, text) => page.evaluate((s, t) => {
  const el = [...document.querySelectorAll(s)].find((e) => !t || e.firstChild.data === t); // sin el recuento
  if (!el) throw new Error(`no está ${s} ${t ?? ''}`);
  el.click();
}, selector, text ?? null);
const view = (page, v) => click(page, `.hof-view[data-view="${v}"]`);
const tab = (page, name) => click(page, '.hof-tab', name);
const screen = (page) => page.evaluate(() => ({
  title: document.querySelector('#hof-title').textContent,
  tab: document.querySelector('.hof-tab[aria-selected="true"]')?.firstChild.data ?? null,
  view: document.querySelector('.hof-view[aria-selected="true"]')?.dataset.view ?? null,
  body: document.querySelector('.hof-body').innerText,
  detail: Boolean(document.querySelector('.fama-card[open]')), // la tarjeta de la foto
}));
async function until(what, fn) {
  for (let i = 0; i < 100; i += 1) { if (await fn()) return; await wait(100); }
  throw new Error(`sin respuesta: ${what}`);
}
/** Abre el Hall of Fame y espera a que su carga quede retenida. */
async function openHof({ page, held }, v = 'hof') {
  const before = held.length;
  await click(page, `[data-hof-view="${v}"]`);
  await until('la carga retenida', () => held.length > before);
}
const release = (req) => req.respond({ contentType: 'application/json', body: JSON.stringify({ species: {}, moves: {}, items: {} }) });
const loaded = (page) => until('el fin de la carga', async () => !(await screen(page)).body.includes('Cargando'));

async function test(name, fn) {
  const t = await openShell();
  try {
    await fn(t);
    assert.deepEqual(t.errors, [], 'errores en la página');
    ok += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FALLO ${name}\n`, err.message, t.errors);
  } finally {
    await t.ctx.close();
  }
}

try {
  await wait(1200);
  await test('vista y pestaña durante la carga: se pinta lo último', async (t) => {
    await openHof(t);
    await view(t.page, 'hof');
    await tab(t.page, 'Red');
    await view(t.page, 'dex');
    const during = await screen(t.page);
    assert.match(during.body, /Cargando/);
    assert.deepEqual([during.view, during.tab], ['dex', 'Red']);
    release(t.held[0]);
    await loaded(t.page);
    const after = await screen(t.page);
    assert.deepEqual([after.title, after.view, after.tab], ['Tu Pokédex', 'dex', 'Red']);
    assert.match(after.body, /\d+ de \d+ cromos/);
  });
  await test('dos pestañas seguidas durante la carga: se pinta la segunda', async (t) => {
    await openHof(t);
    await tab(t.page, 'Gold');
    await tab(t.page, 'Red');
    assert.match((await screen(t.page)).body, /Cargando/);
    release(t.held[0]);
    await loaded(t.page);
    assert.equal((await screen(t.page)).tab, 'Red');
    assert.equal(await t.page.$$eval('.fama-thumb', (e) => e.length), 1, 'la victoria de Red');
  });
  await test('cerrar y volver a abrir: la carga vieja no pisa a la nueva', async (t) => {
    await openHof(t);
    await tab(t.page, 'Gold');
    await click(t.page, '#hof-close');
    await openHof(t);
    assert.match((await screen(t.page)).body, /Cargando/);
    await tab(t.page, 'Red');
    release(t.held[1]);
    await loaded(t.page);
    await click(t.page, '.fama-make');
    assert.equal((await screen(t.page)).detail, true);
    release(t.held[0]); // la primera apertura termina la última
    await wait(1000);
    const after = await screen(t.page);
    assert.deepEqual([after.tab, after.detail], ['Red', true], 'el detalle abierto sigue abierto');
  });
  await test('cerrar durante la carga y abrir después', async (t) => {
    await openHof(t);
    await view(t.page, 'ach');
    await click(t.page, '#hof-close');
    release(t.held[0]);
    await wait(1000);
    await openHof(t, 'ach');
    release(t.held[1]);
    await loaded(t.page);
    assert.deepEqual([(await screen(t.page)).title, (await screen(t.page)).view], ['Tu vitrina', 'ach']);
  });
} finally {
  await browser.close();
  server.kill();
}
console.log(`\n${ok} ok, ${failed} fallos`);
process.exit(failed ? 1 : 0);
