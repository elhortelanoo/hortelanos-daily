// Hall of Fame con carga lenta en Chrome (sin pantalla): pulsar vistas y pestañas mientras carga no
// lanza errores, se pinta la última selección, y una apertura vieja no pisa a la nueva. También con el
// catálogo lento, caído o vacío: hoy el menú no se ve hasta que llega, así que los botones se pulsan por código.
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

/** `catalog`: 'ok' | 'hold' (sin contestar) | 'fail' (503) | 'empty', solo en la última carga. */
async function openShell(catalog = 'ok') {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const errors = [];
  const api = { catalog: 'ok', asked: 0, held: [] };
  const held = []; // peticiones de la tabla de nombres, una por apertura, sin contestar
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewport({ width: 1100, height: 900 });
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const { pathname } = new URL(req.url());
    if (pathname === '/catalog/catalog.json' && api.catalog !== 'ok') {
      api.asked += 1;
      if (api.catalog === 'hold') api.held.push(req);
      else if (api.catalog === 'fail') req.respond({ status: 503, body: '' });
      else req.respond({ contentType: 'application/json', body: '{"games":[]}' });
    } else if (pathname === NAMES && !api.freeNames) held.push(req);
    else if (FAKE[pathname]) req.respond({ contentType: 'application/json', body: FAKE[pathname] });
    else req.continue();
  });
  await page.goto(`${BASE}/shell/`, { waitUntil: 'domcontentloaded' });
  await page.evaluate((h) => localStorage.setItem('hortelano:dailyred:history', h), JSON.stringify(history));
  api.catalog = catalog;
  api.freeNames = catalog !== 'ok';
  await page.reload({ waitUntil: 'networkidle2' });
  return { ctx, page, errors, held, api };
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

async function test(name, fn, catalog) {
  const t = await openShell(catalog);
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

  // ——— El catálogo del menú: lento, caído y vacío ———
  const seenKeys = (page) => page.evaluate(() => [localStorage.getItem('hortelano:album:vistos'), localStorage.getItem('hortelano:achievements:seen')]);
  const isOpen = (page) => page.$eval('#hof-modal', (m) => m.open);
  const press = (page, v) => click(page, `[data-hof-view="${v}"]`);
  const painted = (page, selector) => until(`que se pinte ${selector}`, async () => Boolean(await page.$(`#hof-list ${selector}`)));
  const PAINTED = { hof: '.fama-stage', dex: '.alb-book', ach: '.vit-cabinet', stats: '.piz-bars' };

  for (const [v, selector] of Object.entries(PAINTED)) {
    await test(`catálogo lento (${v}): «Cargando…» y luego se pinta sola`, async ({ page, api }) => {
      await press(page, v);
      await wait(500);
      const during = await screen(page);
      assert.match(during.body, /Cargando/);
      assert.doesNotMatch(during.body, /No hay dailies/);
      assert.deepEqual(await seenKeys(page), [null, null]);
      api.held[0].continue();
      await painted(page, selector);
      assert.equal((await screen(page)).view, v);
      assert.equal(api.asked, 1);
    }, 'hold');
  }
  await test('catálogo lento: se cambia de sección y se pinta solo la última', async ({ page, api }) => {
    await press(page, 'dex');
    await view(page, 'ach');
    await view(page, 'stats');
    api.held[0].continue();
    await painted(page, PAINTED.stats);
    await wait(500);
    assert.equal((await screen(page)).view, 'stats');
    assert.deepEqual(await seenKeys(page), [null, null], 'ni el álbum ni la vitrina se han visto');
  }, 'hold');
  await test('catálogo lento: cerrar mientras espera no abre, pinta ni da nada por visto', async ({ page, api }) => {
    for (const v of ['dex', 'ach']) { await press(page, v); await wait(200); await click(page, '#hof-close'); }
    api.held[0].continue();
    await until('el menú', () => page.$eval('#menu', (m) => !m.hidden));
    await wait(1500);
    assert.equal(await isOpen(page), false);
    for (const selector of Object.values(PAINTED)) assert.equal(await page.$(`#hof-list ${selector}`), null);
    assert.deepEqual(await seenKeys(page), [null, null]);
    await press(page, 'hof');
    await painted(page, PAINTED.hof);
  }, 'hold');
  await test('catálogo lento: cerrar y abrir otra mientras espera', async ({ page, api }) => {
    await press(page, 'dex');
    await click(page, '#hof-close');
    await press(page, 'hof');
    api.held[0].continue();
    await painted(page, PAINTED.hof);
    assert.deepEqual(await seenKeys(page), [null, null]);
  }, 'hold');
  await test('el catálogo falla: aviso y Reintentar, que pinta la sección', async ({ page, api }) => {
    await press(page, 'dex');
    await until('el aviso', async () => /No se ha podido cargar la lista de dailies/.test((await screen(page)).body));
    assert.doesNotMatch((await screen(page)).body, /No hay dailies/);
    await click(page, '[data-k="retry"]'); // sigue caído
    await until('otra petición', () => api.asked === 2);
    await until('el aviso otra vez', () => page.$('[data-k="retry"]'));
    assert.deepEqual(await seenKeys(page), [null, null]);
    await view(page, 'stats');
    assert.match((await screen(page)).body, /No se ha podido cargar la lista de dailies/);
    api.catalog = 'ok';
    await click(page, '[data-k="retry"]');
    await painted(page, PAINTED.stats);
    await until('el menú', () => page.$eval('#menu', (m) => !m.hidden));
  }, 'fail');
  await test('el catálogo falla al reintentar con la ventana cerrada: no se abre nada', async ({ page, api }) => {
    await press(page, 'ach');
    await until('el aviso', () => page.$('[data-k="retry"]'));
    api.catalog = 'hold';
    await click(page, '[data-k="retry"]');
    await until('la petición', () => api.held.length === 1);
    await click(page, '#hof-close');
    api.held[0].respond({ status: 503, body: '' });
    await wait(800);
    assert.equal(await isOpen(page), false);
    assert.equal(await page.$('[data-k="retry"]'), null);
  }, 'fail');
  await test('catálogo vacío de verdad: «No hay dailies en el catálogo»', async ({ page }) => {
    await press(page, 'hof');
    await until('el aviso', async () => /No hay dailies en el catálogo/.test((await screen(page)).body));
    assert.equal(await page.$('[data-k="retry"]'), null);
  }, 'empty');
} finally {
  await browser.close();
  server.kill();
}
console.log(`\n${ok} ok, ${failed} fallos`);
process.exit(failed ? 1 : 0);
