// Pasar el @ con un código, entero y en Chrome real: dos «navegadores» y el Worker de verdad sobre una base
// en memoria. Nada sale de aquí: lo que iría al ranking lo contesta esa copia.
// Necesita puppeteer-core y Chrome:  npm i --no-save puppeteer-core ; CHROME_PATH=<chrome> npm run test:transfer-browser
// Con TRANSFER_SHOTS=<carpeta> guarda además las capturas.
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHarness } from '../services/ranking-api/test/harness.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const CHROME = process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((c) => existsSync(c));
if (!CHROME) { console.error('No encuentro Chrome: define CHROME_PATH.'); process.exit(2); }
const PORT = Number(process.env.TRANSFER_TEST_PORT || 8797);
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.TRANSFER_SHOTS || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const SIZES = [
  { name: '360', width: 360, height: 740, touch: true },
  { name: '390', width: 390, height: 844, touch: true },
  { name: '1440', width: 1440, height: 900, touch: false },
];
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

const ranking = createHarness();
const server = spawn(process.execPath, ['scripts/serve.mjs'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
const browsers = await Promise.all(SIZES.map(() => puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })));
let ok = 0;
let failed = 0;

/** Un «sitio» nuevo: su almacenamiento, y por tanto su device_id. */
async function openSite(sites, size, lang, handle = '') {
  const ctx = await browsers[SIZES.indexOf(size)].createBrowserContext();
  const page = await ctx.newPage();
  sites.push({ ctx, errors: [] });
  const { errors } = sites.at(-1);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewport({ width: size.width, height: size.height, isMobile: size.touch, hasTouch: size.touch, deviceScaleFactor: size.touch ? 2 : 1 });
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  page.on('request', async (req) => {
    const url = new URL(req.url());
    if (url.hostname.endsWith('.workers.dev')) {
      if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: CORS });
      if (url.pathname.startsWith('/avatar/')) return req.respond({ status: 404, headers: CORS });
      const [status, body] = await ranking.call(url.pathname + url.search, req.postData() ? JSON.parse(req.postData()) : undefined);
      return req.respond({ status, contentType: 'application/json', headers: CORS, body: JSON.stringify(body) });
    }
    return /^http/.test(url.protocol) && url.origin !== BASE ? req.abort() : req.continue();
  });
  await page.evaluateOnNewDocument((l) => {
    localStorage.setItem('hortelano:lang', l);
    localStorage.setItem('hortelano:install-notice', '1');
    sessionStorage.setItem('hortelano:skip-boot', '1');
  }, lang);
  await page.goto(`${BASE}/shell/`, { waitUntil: 'load' });
  await page.waitForSelector('.trainer-slot', { visible: true });
  if (handle) {
    assert.equal(await page.evaluate(async (h) => {
      const client = await import('../shared/ranking-client.js');
      client.saveInstagram(h);
      return (await client.setIdentity()).ok;
    }, handle), true);
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.trainer-slot', { visible: true });
  }
  return page;
}

async function test(name, fn) {
  const sites = [];
  try {
    await fn(sites);
    assert.deepEqual(sites.flatMap((s) => s.errors), [], 'errores en la página');
    ok += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FALLO ${name}\n`, err.message, sites.flatMap((s) => s.errors));
  } finally {
    await Promise.all(sites.map((s) => s.ctx.close()));
  }
}

const click = (page, sel) => page.$eval(sel, (e) => { e.scrollIntoView({ block: 'center', behavior: 'instant' }); e.click(); });
const text = (page, sel) => page.$eval(sel, (e) => e.innerText.replace(/\s+/g, ' ').trim());
const mine = (page) => page.evaluate(() => localStorage.getItem('hortelano:player:instagram'));
const view = (page, name) => page.waitForSelector(`#transfer-modal[open] [data-transfer-view="${name}"]:not([hidden])`);
const fits = async (page) => assert.ok(await page.$eval('#transfer-modal .help-modal-card', (e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && e.scrollWidth <= e.clientWidth; }), 'la ventana cabe');
async function getCode(page) {
  await click(page, '#transfer-start-open');
  await view(page, 'warn');
  await click(page, '#transfer-create');
  await view(page, 'code');
  return text(page, '#transfer-code');
}
async function useCode(page, code) {
  await click(page, '#transfer-claim-open');
  await view(page, 'enter');
  await page.$eval('#transfer-input', (e) => { e.value = ''; });
  await page.type('#transfer-input', code.toLowerCase());
  await click(page, '#transfer-claim');
}
const claimError = async (page) => {
  await page.waitForFunction(() => { const e = document.querySelector('#transfer-enter-status'); return e.textContent && !document.querySelector('#transfer-claim').disabled; });
  return text(page, '#transfer-enter-status');
};

try {
  await wait(1200);
  await Promise.all(SIZES.map(async (size) => {
    for (const lang of ['es', 'en']) {
      const id = `${size.name} (${lang})`;
      const who = `pasa.${size.name}.${lang}`;
      const es = lang === 'es';
      const shot = async (page, name) => { await fits(page); if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${size.name}-${lang}.png` }); };
      await test(`${id}: traspaso normal, y el código usado no vale otra vez`, async (sites) => {
        const old = await openSite(sites, size, lang, who);
        const fresh = await openSite(sites, size, lang);
        await old.$eval('#progress-panel', (e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
        assert.equal(await old.$eval('#progress-panel', (e) => e.scrollWidth - e.clientWidth), 0);
        if (SHOTS) await old.screenshot({ path: `${SHOTS}/panel-${size.name}-${lang}.png` });
        await click(old, '#transfer-start-open');
        await view(old, 'warn');
        assert.match(await text(old, '#transfer-modal'), es ? /este sitio dejará de tener el @/ : /this place will no longer have the @/);
        assert.ok((await text(old, '#transfer-modal')).includes(`@${who}`));
        await shot(old, 'avisa');
        await click(old, '#transfer-create');
        await view(old, 'code');
        const code = await text(old, '#transfer-code');
        assert.match(code, /^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/);
        assert.match(await text(old, '#transfer-left'), /(10:00|9:5\d)$/);
        await old.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (v) => { window.copied = v; } } }));
        await click(old, '#transfer-copy');
        await old.waitForFunction(() => window.copied);
        assert.equal(await old.evaluate(() => window.copied), code);
        await shot(old, 'codigo');
        await useCode(fresh, code);
        await view(fresh, 'done');
        await shot(fresh, 'llego');
        assert.equal(await mine(fresh), who);
        assert.equal(await text(fresh, '#ig-card-handle'), `@${who}`);
        // El sitio antiguo se entera al cerrar la ventana.
        await click(old, '[data-transfer-view="code"] [data-transfer-close]');
        await old.waitForFunction(() => !localStorage.getItem('hortelano:player:instagram'));
        await old.waitForFunction((h) => document.querySelector('#ig-status').textContent.includes(h), {}, `@${who}`);
        assert.equal(await old.$eval('#ig-card', (e) => e.hidden), true);
        // Usado dos veces: desde un tercer sitio no vale.
        const third = await openSite(sites, size, lang);
        await useCode(third, code);
        assert.match(await claimError(third), es ? /ha caducado o ya se usó/ : /expired or already used/);
        await shot(third, 'no-vale');
        assert.equal(await mine(third), null);
      });
      if (!es) continue;
      await test(`${id}: caducado, aquí y en el servidor`, async (sites) => {
        const handle = `caduca.${size.name}`;
        const old = await openSite(sites, size, lang, handle);
        const code = await getCode(old);
        ranking.exec(`UPDATE identity_transfers SET expires_at = '2020-01-01T00:00:00.000Z' WHERE instagram = '${handle}'`);
        const fresh = await openSite(sites, size, lang);
        await useCode(fresh, code);
        assert.match(await claimError(fresh), /ha caducado/);
        assert.equal(await mine(fresh), null);
        await old.evaluate(() => { const now = Date.now; Date.now = () => now() + 601_000; });
        await old.waitForSelector('#transfer-code.is-expired');
        assert.equal(await text(old, '#transfer-left'), 'Este código ha caducado.');
        assert.deepEqual(await old.evaluate(() => [document.querySelector('#transfer-copy').hidden, document.querySelector('#transfer-again').hidden]), [true, false]);
        await shot(old, 'caducado');
        assert.equal(await mine(old), handle, 'el @ sigue en su sitio');
      });
      for (const l of ['es', 'en']) await test(`${size.name} ${l}: el panel, con el @ puesto, cabe y no pisa nada`, async (sites) => {
        const page = await openSite(sites, size, l, `panel.${size.name}.${l}`);
        await page.waitForSelector('#ig-card:not([hidden])');
        // En ordenador, también las ventanas más bajas: allí se desplaza, pero la columna nunca crece.
        const windows = size.touch ? [[size.width, size.height]] : [[1440, 900], [1366, 768], [1536, 730], [1920, 950], [1320, 860], [1300, 820], [1250, 820], [1149, 749], [1100, 820], [1000, 820], [980, 700]];
        for (const [width, height] of windows) {
          if (!size.touch) await page.setViewport({ width, height });
          await page.evaluate(() => document.fonts.ready);
          await wait(100);
          const m = await page.evaluate(() => {
            const box = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
            const lines = (el) => { const r = document.createRange(); r.selectNodeContents(el); return new Set([...r.getClientRects()].map((c) => Math.round(c.bottom / 6))).size; };
            return {
              card: box('#ig-card'), panel: box('#progress-panel'), lang: box('.lang-buttons'), keys: box('#menu-help'), fab: box('.help-fab'),
              // Lo que se ve y se puede pulsar de verdad en el centro de cada botón, con la página arriba.
              covered: ['#ig-edit', '#ig-photo', '.lang-buttons button', '.lang-buttons button:last-child'].filter((sel) => {
                const el = document.querySelector(sel); const r = el.getBoundingClientRect();
                const y = r.top + r.height / 2;
                return y < innerHeight && !document.elementFromPoint(r.left + r.width / 2, y)?.closest(sel);
              }),
              buttons: [...document.querySelectorAll('.progress-actions .ranking-tab')].map((b) => [b.textContent, lines(b), b.scrollWidth <= b.clientWidth]),
              at: [...document.fonts].filter((f) => f.unicodeRange === 'U+40').map((f) => f.status),
              kicker: (() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.player-ig-card-kicker')); return box('#ig-photo').left - r.getBoundingClientRect().right; })(),
              overflow: document.documentElement.scrollWidth - innerWidth,
            };
          });
          const where = `${width}x${height}: ${JSON.stringify(m)}`;
          assert.equal(m.buttons.length, 4);
          for (const [, count, fits] of m.buttons) assert.ok(count === 1 && fits, where);
          assert.deepEqual(m.at, ['loaded'], where);
          assert.ok(m.overflow <= 0, where);
          if (size.touch) continue;
          assert.ok(m.card.top >= m.lang.bottom - 1, where);
          assert.deepEqual(m.covered, [], where);
          if (width > 980) assert.ok(m.kicker >= 2, where);
          // La leyenda o el botón redondo, nunca los dos; y ninguno encima de la sesión ni del idioma.
          const help = width >= 1310 ? m.keys : m.fab;
          const gone = width >= 1310 ? m.fab : m.keys;
          assert.ok(help.right > help.left && gone.right === gone.left, where);
          assert.ok(m.card.right <= help.left - 8 || m.card.top >= help.bottom, where);
          assert.ok(m.lang.right <= help.left, where);
          if (width <= 980) continue; // dos columnas: la sesión va debajo
          // Lo que medía antes del código, en inglés (716), más la fila «Primeros / Más rápidos» del ranking (3.5.0).
          if (width > 1180) assert.ok(m.panel.bottom - m.card.top <= 760, where);
          if (height >= 900) assert.ok(m.panel.bottom <= height - 24, where);
        }
        if (!size.touch) await page.setViewport({ width: 1440, height: 900 });
        else await page.$eval('#progress-panel', (el) => el.scrollIntoView({ block: 'end' }));
        await shot(page, `panel-${l}`);
      });
      await test(`${id}: un sitio que ya tiene otro @ no lo pierde`, async (sites) => {
        const old = await openSite(sites, size, lang, `dueno.${size.name}`);
        const busy = await openSite(sites, size, lang, `ocupado.${size.name}`);
        await useCode(busy, await getCode(old));
        assert.match(await claimError(busy), /ya tiene su propio @/);
        await shot(busy, 'ocupado');
        assert.equal(await mine(busy), `ocupado.${size.name}`);
      });
      await test(`${id}: sin @, tres códigos al día, y se fue con la página cerrada`, async (sites) => {
        const handle = `tres.${size.name}`;
        const none = await openSite(sites, size, lang);
        await click(none, '#transfer-start-open');
        await view(none, 'warn');
        assert.equal(await none.$eval('#transfer-create', (b) => b.disabled), true);
        await click(none, '[data-transfer-view="warn"] [data-transfer-close]');
        const old = await openSite(sites, size, lang, handle);
        await getCode(old);
        for (let n = 0; n < 2; n += 1) await old.evaluate(async () => (await import('../shared/ranking-client.js')).startTransfer());
        const last = await old.evaluate(async () => (await import('../shared/ranking-client.js')).startTransfer());
        assert.equal(last.error, 'transfer_limit');
        // Otro día, otro código, que se canjea con la página antigua cerrada.
        ranking.exec(`UPDATE identity_transfers SET created_at = '2020-01-01T00:00:00.000Z' WHERE instagram = '${handle}'`);
        await old.reload({ waitUntil: 'load' });
        const again = await getCode(old);
        await old.goto(`${BASE}/package.json`); // fuera del menú
        await useCode(none, again);
        await view(none, 'done');
        await old.goto(`${BASE}/shell/`, { waitUntil: 'load' });
        await old.waitForFunction((h) => document.querySelector('#ig-status').textContent.includes(h), {}, `@${handle}`);
        assert.equal(await mine(old), null);
      });
    }
  }));
} finally {
  await Promise.all(browsers.map((b) => b.close()));
  server.kill();
  ranking.close();
}
console.log(`\ntransfer-browser: ${ok} ok, ${failed} fallos`);
process.exit(failed ? 1 : 0);
