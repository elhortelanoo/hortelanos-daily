// El @ y el progreso en Chrome real: el diálogo «Tu @ y tu progreso», la ventana que pide el @, el error
// de @ ya registrado y el aviso del navegador de otra app. El ranking es inventado: nada sale de aquí.
// Necesita puppeteer-core y Chrome:  npm i --no-save puppeteer-core ; CHROME_PATH=<chrome> npm run test:identity-browser
// Con IDENTITY_SHOTS=<carpeta> guarda además las capturas.
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const CHROME = process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((c) => existsSync(c));
if (!CHROME) { console.error('No encuentro Chrome: define CHROME_PATH.'); process.exit(2); }
const PORT = Number(process.env.IDENTITY_TEST_PORT || 8796);
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.IDENTITY_SHOTS || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const SIZES = [
  { name: '360', width: 360, height: 740, touch: true },
  { name: '390', width: 390, height: 844, touch: true },
  { name: '1440', width: 1440, height: 900, touch: false },
];
const INSTAGRAM = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const TEXT = {
  es: { title: 'Tu @ y tu progreso', open: 'Cómo se guardan tu @ y tu progreso', taken: /^Ese @ ya está registrado en otro navegador o dispositivo\. Si es tuyo, entra desde donde lo pusiste la primera vez\. ¿Por qué pasa esto\? Escribir a @elhortelanoo/, hint: '¿Ya lo pusiste antes? Quizá entraste desde otro navegador. ¿Por qué pasa esto?', file: /No exportes con un combate a medias.*El @ no se pasa con el archivo/ },
  en: { title: 'Your @ and your progress', open: 'How your @ and your progress are saved', taken: /^That @ is already registered in another browser or device\..* Why does this happen\? Message @elhortelanoo/, hint: 'Added it before? Maybe you used a different browser. Why does this happen?', file: /Don't export mid-battle.*The @ doesn't move with the file/ },
};

const server = spawn(process.execPath, ['scripts/serve.mjs'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
// Un navegador por tamaño, a la vez: así cada uno tiene su propio foco de teclado.
const browsers = await Promise.all(SIZES.map(() => puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })));
let ok = 0;
let failed = 0;

async function test(name, { size, lang = 'es', ua = null }, fn) {
  const ctx = await browsers[SIZES.indexOf(size)].createBrowserContext();
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    if (ua) await page.setUserAgent(ua);
    await page.setViewport({ width: size.width, height: size.height, isMobile: size.touch, hasTouch: size.touch, deviceScaleFactor: size.touch ? 2 : 1 });
    await page.setBypassServiceWorker(true);
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      const url = new URL(req.url());
      const json = (status, body) => req.respond({ status, contentType: 'application/json', headers: CORS, body: JSON.stringify(body) });
      if (url.hostname.endsWith('.workers.dev')) {
        if (req.method() === 'OPTIONS') req.respond({ status: 204, headers: CORS });
        else if (url.pathname === '/health') json(200, { ok: true, games: ['dailygold'] });
        else if (url.pathname.startsWith('/ranking')) json(200, { entries: [] });
        else if (url.pathname === '/identity') json(409, { error: 'instagram_taken' });
        else json(404, {});
      } else if (/^http/.test(url.protocol) && url.origin !== BASE) req.abort();
      else req.continue();
    });
    await page.evaluateOnNewDocument((l) => {
      localStorage.setItem('hortelano:lang', l);
      localStorage.setItem('hortelano:install-notice', '1');
      sessionStorage.setItem('hortelano:skip-boot', '1');
      window.opened = [];
      window.open = (u) => { window.opened.push(u); return null; };
    }, lang);
    await page.goto(`${BASE}/shell/`, { waitUntil: 'load' });
    await page.waitForSelector('.trainer-slot', { visible: true });
    await page.evaluate(() => { window.sameMenu = true; return document.fonts.ready; });
    await fn(page, async (file) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${file}-${size.name}-${lang}.png` }); });
    assert.deepEqual(errors, [], 'errores en la página');
    ok += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FALLO ${name}\n`, err.message, errors);
  } finally {
    await ctx.close();
  }
}

const text = (page, sel) => page.$eval(sel, (e) => e.innerText.replace(/\s+/g, ' ').trim());
const isOpen = (page, id) => page.$eval(id, (d) => d.open);
const click = (page, sel) => page.$eval(sel, (e) => { e.scrollIntoView({ block: 'center', behavior: 'instant' }); e.click(); });
const step = (page) => page.$eval('[data-ig-step]:not([hidden])', (e) => e.dataset.igStep);
/** El botón del menú para poner el @ abre la ventana que lo pide (al lanzar un daily ya no sale). */
const join = async (page) => { await click(page, '#ig-cta-open'); await page.waitForSelector('#ig-onboard-modal[open]'); };
const inside = (page, sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; });

try {
  await wait(1200);
  await Promise.all(SIZES.map(async (size) => { for (const lang of ['es', 'en']) {
    const id = `${size.name} (${lang})`;
    await test(`${id}: la «i» mide 44 px, abre el diálogo entero y Esc solo lo cierra a él`, { size, lang }, async (page, shot) => {
      const button = await page.$eval('#identity-help-open', (b) => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), b.getAttribute('aria-label')]; });
      assert.deepEqual(button, [44, 44, TEXT[lang].open]);
      assert.match(await page.$eval('#identity-help-modal', (e) => e.textContent.replace(/\s+/g, ' ')), TEXT[lang].file);
      await page.$eval('#progress-panel', (e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
      assert.equal(await page.$eval('#progress-panel', (e) => e.scrollWidth - e.clientWidth), 0, 'el panel no se desborda');
      await shot('panel');
      await page.focus('#identity-help-open');
      await page.keyboard.press('Enter');
      await page.waitForSelector('#identity-help-modal[open]');
      assert.equal((await text(page, '#identity-help-title')).toLowerCase(), TEXT[lang].title.toLowerCase());
      assert.ok(await inside(page, '.identity-help-card'), 'cabe en la pantalla');
      await shot('dialogo-arriba');
      const body = await page.$eval('#identity-help-body', (b) => ({ wide: b.scrollWidth - b.clientWidth, tall: b.scrollHeight - b.clientHeight, list: b.querySelectorAll('li').length, heads: b.querySelectorAll('h3').length }));
      assert.deepEqual([body.wide, body.list, body.heads], [0, 12, 7]);
      if (size.touch) assert.ok(body.tall > 0, 'en el móvil se desplaza');
      await page.$eval('#identity-help-body', (b) => { b.scrollTop = b.scrollHeight; });
      assert.ok(await inside(page, '#identity-help-dm'), 'se llega al botón');
      assert.ok(await inside(page, '#identity-help-close'), 'el botón de cerrar sigue a la vista');
      await shot('dialogo-abajo');
      await page.click('#identity-help-dm');
      assert.deepEqual(await page.evaluate(() => window.opened), ['https://ig.me/m/elhortelanoo']);
      await page.keyboard.press('Escape');
      await wait(200);
      assert.deepEqual(await page.evaluate(() => [window.sameMenu, document.querySelector('#identity-help-modal').open, document.activeElement.id]), [true, false, 'identity-help-open']);
    });
    await test(`${id}: la ventana del @ lleva la línea y el error abre el diálogo encima`, { size, lang }, async (page, shot) => {
      await join(page);
      assert.equal(await step(page), 'ask');
      assert.equal(await text(page, '#ig-onboard-hint'), TEXT[lang].hint);
      await shot('pide-arroba');
      await click(page, '#ig-onboard-hint button');
      await page.waitForSelector('#identity-help-modal[open]');
      await page.keyboard.press('Escape');
      await wait(200);
      assert.deepEqual([await isOpen(page, '#identity-help-modal'), await isOpen(page, '#ig-onboard-modal'), await step(page)], [false, true, 'ask']);
      await click(page, '#ig-onboard-yes');
      await page.type('#ig-onboard-input', 'jugador_uno');
      await click(page, '#ig-onboard-save');
      await page.waitForSelector('#ig-onboard-status .why-link');
      assert.match(await text(page, '#ig-onboard-status'), TEXT[lang].taken);
      assert.equal(await page.$eval('#ig-onboard-status a', (a) => a.href), 'https://ig.me/m/elhortelanoo');
      assert.equal(await page.$eval('#ig-onboard-hint', (e) => getComputedStyle(e).display), 'none', 'un solo «¿Por qué pasa esto?»');
      assert.ok(await inside(page, '#ig-onboard-modal .ig-onboard-card'), 'la ventana cabe');
      await shot('error');
      await click(page, '#ig-onboard-status .why-link');
      await page.waitForSelector('#identity-help-modal[open]');
      await click(page, '#identity-help-close');
      assert.deepEqual([await isOpen(page, '#identity-help-modal'), await isOpen(page, '#ig-onboard-modal'), await step(page)], [false, true, 'input']);
      assert.equal(await page.evaluate(() => localStorage.getItem('hortelano:player:instagram')), null, 'no se guarda un @ rechazado');
      await click(page, '#ig-onboard-back');
      await click(page, '#ig-onboard-no');
      assert.equal(await page.$eval('#ig-onboard-hint', (e) => e.hidden), true);
    });
    if (!size.touch) continue;
    await test(`${id}: en el navegador de Instagram se avisa antes de pedir el @`, { size, lang, ua: INSTAGRAM }, async (page, shot) => {
      // Aunque ya se cerrara el aviso del menú.
      await page.evaluate(() => localStorage.setItem('hortelano:inapp-notice', '1'));
      await join(page);
      assert.equal(await step(page), 'inapp');
      assert.match(await text(page, '#ig-onboard-modal'), /Chrome .* Safari/);
      assert.equal(await page.$eval('#ig-onboard-hint', (e) => e.hidden), true);
      await shot('navegador-instagram');
      await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (v) => { window.copied = v; } } }));
      await click(page, '#ig-inapp-copy');
      await page.waitForFunction(() => document.querySelector('#ig-inapp-status').textContent);
      assert.equal(await page.evaluate(() => window.copied), `${BASE}/`);
      await click(page, '#ig-inapp-stay');
      assert.equal(await step(page), 'ask');
    });
  } }));
} finally {
  await Promise.all(browsers.map((b) => b.close()));
  server.kill();
}
console.log(`\nidentity-browser: ${ok} ok, ${failed} fallos`);
process.exit(failed ? 1 : 0);
