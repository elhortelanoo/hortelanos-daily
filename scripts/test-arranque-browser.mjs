// El arranque cuando no se puede leer el catálogo, en Chrome (sin pantalla): una frase, «Reintentar» y, al ir
// bien, el menú una sola vez. Necesita puppeteer-core y Chrome: npm run test:arranque-browser
// Con ARRANQUE_SHOTS=<carpeta> guarda una captura del aviso por tamaño e idioma.
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CHROME = process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((c) => existsSync(c));
if (!CHROME) { console.error('No encuentro Chrome: define CHROME_PATH.'); process.exit(2); }
const PORT = Number(process.env.ARRANQUE_TEST_PORT || 8817);
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.ARRANQUE_SHOTS;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const SIZES = [[360, 780, true], [390, 844, true], [1440, 900, false]];
const TEXT = {
  es: { fail: 'No se han podido cargar los dailies. Comprueba la conexión y vuelve a intentarlo.', retry: 'Reintentar', loading: 'Cargando…' },
  en: { fail: "Couldn't load the dailies. Check your connection and try again.", retry: 'Try again', loading: 'Loading…' },
};

const server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url)), String(PORT)], { stdio: 'ignore' });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
let ok = 0;
let failed = 0;

async function open({ size: [width, height, touch], lang, skip }) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const api = { mode: 'fail', asked: 0, held: [] };
  const errors = [];
  const logs = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => logs.push(m.text()));
  await page.setViewport({ width, height, isMobile: touch, hasTouch: touch });
  await page.setBypassServiceWorker(true);
  await page.evaluateOnNewDocument((l, s) => {
    localStorage.setItem('hortelano:lang', l);
    if (s) sessionStorage.setItem('hortelano:skip-boot', '1');
    // Cuántas veces aparece el menú.
    window.menuShown = 0;
    document.addEventListener('DOMContentLoaded', () => {
      const menu = document.getElementById('menu');
      new MutationObserver(() => { if (!menu.hidden) window.menuShown += 1; }).observe(menu, { attributeFilter: ['hidden'] });
    });
  }, lang, skip);
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (/^(data|blob):/.test(url.protocol)) { req.continue(); return; }
    if (url.origin !== BASE) { req.abort(); return; }
    if (url.pathname !== '/catalog/catalog.json') { req.continue(); return; }
    api.asked += 1;
    if (api.mode === 'hold') api.held.push(req);
    else if (api.mode === 'fail') req.respond({ status: 503, body: '' });
    else req.continue();
  });
  await page.goto(`${BASE}/shell/`, { waitUntil: 'domcontentloaded' });
  return { ctx, page, api, errors, logs, touch };
}

const see = (page) => page.evaluate(() => {
  const button = document.getElementById('boot-retry');
  return {
    text: document.getElementById('boot').innerText.replace(/\s+/g, ' ').trim(),
    button: button.checkVisibility(), disabled: button.disabled, height: button.getBoundingClientRect().height,
    wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
});
const failedScreen = (page) => page.waitForFunction(() => { const b = document.getElementById('boot-retry'); return b.checkVisibility() && !b.disabled; });
const menu = (page) => page.waitForFunction(() => !document.getElementById('menu').hidden);
const press = ({ page, touch }) => (touch ? page.tap('#boot-retry') : page.click('#boot-retry'));
async function checkFailed(page, words) {
  await failedScreen(page);
  const now = await see(page);
  assert.equal(now.text, `${words.fail} ${words.retry}`, 'una sola frase y el botón');
  assert.ok(now.height >= 44, `botón de ${now.height} px`);
  assert.ok(now.wide <= 0, 'no se sale de ancho');
}
async function checkMenuOnce(page) {
  await menu(page);
  await wait(900); // el arranque normal acaba llamando otra vez al menú si algo lo duplica
  assert.equal(await page.evaluate(() => window.menuShown), 1, 'el menú sale una vez');
  assert.equal((await see(page)).button, false);
}

async function test(name, options, fn) {
  const t = await open(options);
  try {
    await fn(t, TEXT[options.lang]);
    assert.deepEqual(t.errors, []);
    ok += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`  FALLO ${name}\n ${err.message}`);
  }
  await t.ctx.close();
}

try {
  for (let i = 0; i < 50; i += 1) { if (await fetch(`${BASE}/shell/`).then((r) => r.ok, () => false)) break; await wait(100); }
  for (const size of SIZES) for (const lang of ['es', 'en']) {
    const at = `${size[0]} (${lang})`;
    await test(`${at}: falla y luego va bien`, { size, lang }, async (t, words) => {
      await checkFailed(t.page, words);
      assert.ok(t.logs.some((l) => /503/.test(l)), 'el detalle, en la consola');
      if (SHOTS) await t.page.screenshot({ path: `${SHOTS}/arranque-aviso-${size[0]}-${lang}.png` });
      // Tocar la pantalla u otra tecla no cambia nada ni vuelve a pedirlo.
      if (t.touch) await t.page.tap('.boot-hint'); else await t.page.click('.boot-hint');
      await t.page.evaluate(() => document.activeElement?.blur());
      await t.page.keyboard.press('Enter');
      await t.page.keyboard.press('Space');
      await checkFailed(t.page, words);
      assert.equal(t.api.asked, 1);
      t.api.mode = 'hold';
      await press(t);
      await t.page.waitForFunction(() => document.getElementById('boot-retry').disabled);
      assert.equal((await see(t.page)).text, `${words.loading} ${words.retry}`);
      if (t.touch) await t.page.tap('.boot-hint'); else await t.page.click('.boot-hint');
      await t.page.keyboard.press('Enter');
      assert.equal((await see(t.page)).text, `${words.loading} ${words.retry}`, 'tocar mientras reintenta');
      t.api.held[0].continue();
      await checkMenuOnce(t.page);
      assert.equal(t.api.asked, 2);
    });
    await test(`${at}: falla dos veces`, { size, lang }, async (t, words) => {
      await checkFailed(t.page, words);
      t.api.mode = 'hold';
      await press(t);
      await t.page.waitForFunction(() => document.getElementById('boot-retry').disabled);
      t.api.held[0].respond({ status: 500, body: '' });
      await checkFailed(t.page, words);
      t.api.mode = 'ok';
      await press(t);
      await checkMenuOnce(t.page);
      assert.equal(t.api.asked, 3);
    });
    await test(`${at}: doble toque en Reintentar`, { size, lang }, async (t, words) => {
      await checkFailed(t.page, words);
      t.api.mode = 'hold';
      const box = await (await t.page.$('#boot-retry')).boundingBox();
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      if (t.touch) { await t.page.touchscreen.tap(x, y); await t.page.touchscreen.tap(x, y); } else await t.page.mouse.click(x, y, { count: 2 });
      await t.page.evaluate(() => { const b = document.getElementById('boot-retry'); b.dispatchEvent(new Event('click')); b.dispatchEvent(new Event('click')); });
      await wait(300);
      assert.equal(t.api.asked, 2, 'una sola lectura más');
      t.api.held[0].continue();
      await checkMenuOnce(t.page);
      assert.equal(t.api.asked, 2);
    });
    await test(`${at}: con el teclado y volviendo al menú (skip-boot)`, { size, lang, skip: true }, async (t, words) => {
      await checkFailed(t.page, words);
      assert.equal(await t.page.evaluate(() => document.activeElement.id), 'boot-retry');
      t.api.mode = 'ok';
      await t.page.keyboard.press('Enter');
      await checkMenuOnce(t.page);
      assert.equal(t.api.asked, 2);
      assert.equal(await t.page.evaluate(() => document.getElementById('boot-log').textContent.includes('Press START')), false, 'sin el arranque');
    });
  }
} finally {
  await browser.close();
  server.kill();
}
console.log(`\narranque-browser: ${ok} ok, ${failed} fallos`);
process.exit(failed ? 1 : 0);
