// La práctica en Chrome real, en los cuatro dailies y como se sirve de verdad: la web, la app de escritorio
// (127.0.0.1 sin servidor de desarrollo) y desarrollo. Solo servidor local; nada sale de este PC.
//   npm run test:practice-browser        PRACTICE_TEST_PORT y CHROME_PATH, como en las demás
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';
import { addDays, configureDaily, dailySeed } from '../runner/daily.js';

const PORT = Number(process.env.PRACTICE_TEST_PORT || 8803);
const CHROME = process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((c) => existsSync(c));
if (!CHROME) { console.error('No encuentro Chrome: define CHROME_PATH.'); process.exit(2); }
const WEB = `http://web.test:${PORT}`;
const APP = `http://127.0.0.1:${PORT}`; // sin /__dev, como la app
const DEV = `http://localhost:${PORT}`;
const TODAY = '2027-03-10';
const noon = (date) => new Date(`${date}T12:00:00`).getTime();
const seedOf = (id, date) => {
  const { client } = JSON.parse(readFileSync(new URL(`../games/${id}/game.manifest.json`, import.meta.url), 'utf8'));
  configureDaily({ statsKey: client.statsKey, seedPrefix: client.seedPrefix });
  return dailySeed(date);
};

const server = spawn(process.execPath, ['scripts/serve.mjs', String(PORT)], { stdio: 'ignore' });
await new Promise((r) => { setTimeout(r, 700); });
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--no-sandbox', '--mute-audio', '--host-resolver-rules=MAP web.test 127.0.0.1, MAP * ~NOTFOUND , EXCLUDE localhost, EXCLUDE 127.0.0.1',
    `--unsafely-treat-insecure-origin-as-secure=${WEB}`],
});

/** `device`: hora del aparato; `real`: la del servidor, o null si no contesta. */
async function open(base, id, seed, { device = noon(TODAY), real = device } = {}) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  page.ctx = ctx;
  page.real = real;
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.protocol.startsWith('http') && url.origin !== base) r.abort();
    else if (url.pathname === '/__dev' && base !== DEV) r.respond({ status: 404, body: 'Not found' });
    else if (r.method() === 'HEAD' && url.pathname === '/runner/') {
      if (page.real === null) r.abort();
      else r.respond({ status: 200, headers: { Date: new Date(page.real).toUTCString() }, body: '' });
    } else r.continue();
  });
  await page.evaluateOnNewDocument((now) => {
    const Real = Date;
    window.skew = now - Real.now();
    window.Date = class extends Real {
      constructor(...a) { if (a.length) super(...a); else super(Real.now() + window.skew); }
      static now() { return Real.now() + window.skew; }
    };
    localStorage.setItem('hortelano:lang', 'es');
    localStorage.setItem('hortelano:ranking-ask', 'never');
    localStorage.setItem('hortelano:order-tip', 'never');
  }, device);
  await page.goto(`${base}/runner/?game=${id}${seed ? `&seed=${seed}` : ''}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.hortelano && document.querySelector('.app').dataset.state === 'title', { timeout: 30000 });
  return page;
}
const look = (page) => page.evaluate(() => ({
  state: document.querySelector('.app').dataset.state,
  practice: !document.querySelector('#practice-note').hidden,
  seed: new URL(location.href).searchParams.get('seed'),
  play: document.querySelector('#play').getClientRects().length > 0,
  touched: Object.keys(localStorage).filter((k) => /attempts|partida|:history$/.test(k)
    || (/:stats$/.test(k) && JSON.parse(localStorage.getItem(k)).pending)),
}));
const NORMAL = { state: 'title', practice: false, seed: null, play: true, touched: [] };
const setDevice = (page, date) => page.evaluate((now) => { window.skew += now - Date.now(); }, noon(date));
const press = (page, id) => page.evaluate((i) => document.getElementById(i).click(), id);
const settled = (page) => page.waitForFunction(() => ['title', 'playing', 'error'].includes(document.querySelector('.app').dataset.state), { timeout: 60000 });

let ok = 0;
let failed = 0;
async function test(name, fn) {
  const pages = [];
  try {
    await fn(async (...a) => { const p = await open(...a); pages.push(p); return p; });
    ok += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FALLO ${name}\n   ${err.message}`);
  } finally { await Promise.all(pages.map((p) => p.ctx.close())); }
}

try {
  for (const id of ['dailygold', 'dailyred', 'dailysteven', 'dailycintia']) {
    const seed = (days) => seedOf(id, addDays(TODAY, days));
    for (const [where, base] of [['web', WEB], ['escritorio', APP]]) {
      await test(`${id}, ${where}: hoy, mañana y dentro de 400 días abren la portada normal; ayer, la práctica`, async (go) => {
        for (const n of [0, 1, 400]) assert.deepEqual(await look(await go(base, id, seed(n))), NORMAL, `+${n}`);
        const past = await look(await go(base, id, seed(-1)));
        assert.deepEqual([past.practice, past.seed, past.play], [true, String(seed(-1)), true]);
      });
    }
    await test(`${id}: en desarrollo se puede practicar cualquier día`, async (go) => {
      assert.equal((await look(await go(DEV, id, seed(0)))).practice, true);
    });
    await test(`${id}: con la hora del aparato adelantada, hoy sigue sin poder practicarse`, async (go) => {
      const wrong = { device: noon(addDays(TODAY, 7)), real: noon(TODAY) };
      assert.deepEqual(await look(await go(WEB, id, seed(0), wrong)), NORMAL);
      const page = await go(WEB, id, null, wrong); // ni «Ver equipo» en Equipos pasados
      await page.evaluate((v) => { const i = document.getElementById('archive-date'); i.value = v; i.dispatchEvent(new Event('change', { bubbles: true })); }, TODAY);
      await press(page, 'archive-preview');
      await page.waitForFunction(() => /Elige una fecha/.test(document.getElementById('archive-status').textContent), { timeout: 10000 });
      assert.deepEqual(await page.evaluate(() => [document.getElementById('archive-team').hidden, document.getElementById('archive-fight').disabled]), [true, true]);
    });
    await test(`${id}: con la página abierta se vuelve a mirar al pulsar «Jugar»`, async (go) => {
      const page = await go(APP, id, seed(-1), { real: null });
      assert.equal((await look(page)).practice, true);
      await setDevice(page, addDays(TODAY, -1)); // el día de esa semilla vuelve a ser hoy
      await press(page, 'play');
      await page.waitForFunction(() => !new URL(location.href).searchParams.has('seed'), { timeout: 60000 });
      await settled(page);
      assert.deepEqual(await look(page), NORMAL);
    });
    await test(`${id}: medianoche, un segundo antes y uno después`, async (go) => {
      const midnight = new Date(`${addDays(TODAY, 1)}T00:00:00`).getTime();
      for (const device of [midnight - 1000, midnight + 1000]) {
        assert.deepEqual(await look(await go(WEB, id, seed(1), { device })), NORMAL);
      }
    });
    await test(`${id}: «Luchar» en Equipos pasados, con el de ayer`, async (go) => {
      const page = await go(APP, id, null);
      assert.equal(await page.$eval('#archive-date', (e) => e.value), addDays(TODAY, -1));
      await press(page, 'archive-preview');
      await page.waitForFunction(() => !document.getElementById('archive-fight').disabled, { timeout: 60000 });
      await press(page, 'archive-fight');
      await page.waitForFunction(() => document.querySelector('.app').dataset.state === 'playing', { timeout: 60000 });
      const s = await look(page);
      assert.deepEqual([s.seed, s.touched], [String(seed(-1)), []]);
    });
  }
} finally {
  await browser.close();
  server.kill();
}
console.log(`\n${ok} bien, ${failed} mal`);
process.exit(failed ? 1 : 0);
