// «Pokédex de todos» en Chrome (sin pantalla): los cuatro dailies en los dos idiomas, cinco anchos,
// sin red / servidor antiguo / 503 / primer día, respuesta que llega tarde y teclado. El ranking es
// falso (se intercepta todo lo que no sea este servidor local): nunca se toca el real.
// CAPTURAS=<carpeta> guarda además las capturas «pokedex-*».
// Necesita puppeteer-core y Chrome:  npm i --no-save puppeteer-core ; npm run test:dex-todos-browser
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const CHROME = process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((c) => existsSync(c));
if (!CHROME) { console.error('No encuentro Chrome: define CHROME_PATH.'); process.exit(2); }
const PORT = Number(process.env.DEX_TEST_PORT || 8797);
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.CAPTURAS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const GAMES = { dailygold: 'Daily Gold', dailyred: 'Daily Red', dailysteven: 'Daily Steven', dailycintia: 'Daily Cintia' };
const histories = Object.fromEntries(Object.keys(GAMES).map((id) => [id, readFileSync(`${ROOT}/tests/fixtures/history-real/${id}.json`, 'utf8')]));

// Cifras inventadas: 190 Pokémon, los primeros como los de la maqueta.
const TOP = [373, 445, 248, 376, 448, 130, 94, 143];
const IDS = [...TOP, ...Array.from({ length: 400 }, (_, i) => i + 1).filter((id) => !TOP.includes(id))].slice(0, 190);
const FAKE = {
  since: '2026-12-30', until: '2027-01-20', fights: 8640, wins: 720, pokemon: IDS.length, days: 22, days_with_team: 22,
  species: IDS.map((species, i) => {
    const fights = i < 180 ? 5120 - i * 27 : 190 - i; // las últimas, con menos de 20
    return { species, fights, wins: i === 5 ? 0 : Math.round(fights / (7 + (i % 9))) };
  }),
};
const EMPTY = { since: '2026-12-30', until: '2026-12-29', fights: 0, wins: 0, pokemon: 0, days: 0, days_with_team: 0, species: [] };

const server = spawn(process.execPath, [`${ROOT}/scripts/serve.mjs`, String(PORT)], { stdio: 'ignore' });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
let ok = 0;
let failed = 0;

/** `api.mode`: 'ok' | 'empty' | 'old' (404) | 'down' (503) | 'offline' | 'hold' (sin contestar). */
async function openShell({ lang = 'es', width = 1366, height = 900, touch = false, mode = 'ok' } = {}) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const t = { ctx, page, errors: [], api: { mode }, asked: [], held: [] };
  page.on('pageerror', (e) => t.errors.push(e.message));
  await page.setViewport({ width, height, hasTouch: touch, isMobile: touch });
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  const json = (req, body, status = 200) => req.respond({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.protocol === 'data:' || url.protocol === 'blob:' || url.origin === BASE) { req.continue(); return; }
    if (req.method() !== 'GET') { req.abort(); return; }
    if (url.pathname === '/health') { json(req, { ok: true, games: Object.keys(GAMES) }); return; }
    if (url.pathname !== '/pokedex') { json(req, { entries: [] }); return; }
    const game = url.searchParams.get('game');
    t.asked.push(game);
    const { mode: m } = t.api;
    if (m === 'hold') t.held.push({ game, reply: (body) => json(req, { game_id: game, ...body }) });
    else if (m === 'offline') req.abort('internetdisconnected');
    else if (m === 'old') json(req, { error: 'not_found' }, 404);
    else if (m === 'down') json(req, { error: 'unavailable' }, 503);
    else json(req, { game_id: game, ...(m === 'empty' ? EMPTY : FAKE) });
  });
  await page.goto(`${BASE}/shell/`, { waitUntil: 'domcontentloaded' });
  await page.evaluate((h, l) => {
    for (const [id, text] of Object.entries(h)) localStorage.setItem(`hortelano:${id}:history`, text);
    localStorage.setItem('hortelano:lang', l);
  }, histories, lang);
  await page.reload({ waitUntil: 'networkidle2' });
  return t;
}

async function until(what, fn) {
  for (let i = 0; i < 150; i += 1) { if (await fn()) return; await wait(100); }
  throw new Error(`sin respuesta: ${what}`);
}
const click = (page, selector, text) => page.evaluate((s, x) => {
  const el = [...document.querySelectorAll(s)].find((e) => !x || e.textContent === x);
  if (!el) throw new Error(`no está ${s} ${x ?? ''}`);
  el.click();
}, selector, text ?? null);
const body = (page) => page.$eval('#hof-list', (e) => e.innerText);
async function openDex(page, game = 'Daily Cintia') {
  await click(page, '[data-hof-view="dex"]');
  await until('la Pokédex', () => page.$('.hof-dextab'));
  await click(page, '.hof-tab', game);
}
const everyone = (page) => click(page, '.hof-dextab:nth-child(2)');
const cards = (page) => page.$$eval('.hof-dexall-card', (list) => list.map((c) => ({
  name: c.querySelector('.hof-dexall-name').textContent,
  odds: c.querySelector('.hof-dexall-odds').textContent,
  mine: c.querySelector('.hof-dexall-mine').textContent,
  src: c.querySelector('img')?.src ?? null,
})));

/** Nada se sale a lo ancho. */
const overflow = (page) => page.evaluate(() => {
  const bad = [];
  for (const s of ['.hof-window', '.hof-body', '.hof-head', '.hof-dexhead', '.hof-dexall', '.hof-dexall-stats', '.hof-dexall-card', '.hof-dexall-card span']) {
    for (const el of document.querySelectorAll(s)) {
      const r = el.getBoundingClientRect();
      if (el.scrollWidth > el.clientWidth + 1 && !el.matches('span')) bad.push(`${s} ${el.scrollWidth}>${el.clientWidth}`);
      if (r.left < -0.5 || r.right > document.documentElement.clientWidth + 0.5) bad.push(`${s} fuera (${r.left}..${r.right})`);
    }
  }
  return [...new Set(bad)];
});

async function test(name, options, fn) {
  let t;
  try {
    t = await openShell(options);
    await fn(t);
    assert.deepEqual(t.errors, [], 'errores en la página');
    ok += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FALLO ${name}\n`, err.message, t?.errors);
  } finally {
    await t?.ctx.close();
  }
}

try {
  await wait(1000);
  const jobs = [];

  for (const lang of ['es', 'en']) {
    jobs.push(() => test(`los cuatro dailies (${lang})`, { lang }, async (t) => {
      const { page } = t;
      await openDex(page, 'Daily Gold');
      assert.equal(await page.$eval('.hof-dextab[aria-selected="true"]', (e) => e.textContent), lang === 'es' ? 'Tú' : 'You');
      assert.deepEqual(t.asked, [], 'no se pide antes de abrir «Todos»');
      for (const [id, name] of Object.entries(GAMES)) {
        await click(page, '.hof-dextab:nth-child(1)');
        await click(page, '.hof-tab', name);
        const mineIds = await page.$$eval('.hof-dex-card', (l) => l.map((c) => [Number(c.querySelector('.hof-dex-num').textContent.replace(/\D/g, '')), c.querySelector('.hof-dex-counts').textContent]));
        await everyone(page);
        await until(`las tarjetas de ${id}`, async () => (await cards(page)).length === IDS.length);
        const list = await cards(page);
        assert.deepEqual(list.filter((c) => /^#|^\?/.test(c.name) || !c.name).map((c) => c.name), [], `${id}: nombres`);
        assert.equal(list[1].name, 'Garchomp');
        const broken = await page.evaluate((urls) => Promise.all(urls.map(async (u) => ((await fetch(u)).ok ? null : u))), list.map((c) => c.src).filter(Boolean));
        assert.deepEqual(broken.filter(Boolean), [], `${id}: sprites`);
        assert.ok(list.filter((c) => c.src).length >= IDS.length - 2, `${id}: casi todos con sprite`);
        // «a ti»: lo mismo que ×N en «Tú», y 0 en los demás.
        for (const [species, counts] of mineIds) {
          const i = IDS.indexOf(species);
          if (i >= 0) assert.equal(Number(list[i].mine.match(/\d+$/)[0]), Number(counts.match(/×(\d+)/)[1]), `${id}: especie ${species}`);
        }
        assert.equal(list.filter((c) => !/ 0$/.test(c.mine)).length, mineIds.filter(([s]) => IDS.includes(s)).length, `${id}: cuántos tuyos`);
        const text = await body(page);
        assert.match(text, lang === 'es' ? /8\.640/ : /8,640/);
        assert.match(text, lang === 'es' ? /1 de 12/i : /1 in 12/i);
        assert.match(text, lang === 'es' ? /Hasta ayer\. Los combates se cuentan desde el 30 de diciembre de 2026\./ : /Up to yesterday\. Battles are counted from 30 December 2026\./);
        assert.match(list[5].odds, lang === 'es' ? /nadie ha ganado aún/ : /no wins yet/);
        assert.match(list.at(-1).odds, lang === 'es' ? /pocos combates/ : /too few battles/);
      }
      assert.equal(new Set(t.asked).size, 4);
      await click(page, '.hof-tab', 'Daily Gold');
      await until('la caché', async () => (await cards(page)).length === IDS.length);
      assert.equal(t.asked.length, 4, 'cada daily se pide una vez');
      assert.equal(await page.$$eval('.hof-dexall-top', (l) => l.length), 1);
      assert.equal(await page.$$eval('.hof-dexall img:not([loading="lazy"])', (l) => l.length), 0);
    }));
  }

  for (const lang of ['es', 'en']) {
    for (const width of [1149, 1366, 1440, 390, 360]) {
      const touch = width < 500;
      jobs.push(() => test(`sin desbordes a ${width} (${lang})`, { lang, width, height: touch ? 800 : 860, touch }, async ({ page }) => {
        await openDex(page);
        await everyone(page);
        await until('las tarjetas', async () => (await cards(page)).length === IDS.length);
        await until('las primeras imágenes', () => page.$$eval('.hof-dexall img', (l) => l.slice(0, 2).every((i) => i.complete && i.naturalWidth > 0)));
        await wait(400);
        assert.deepEqual(await overflow(page), []);
        const size = await page.$$eval('.hof-dextab', (l) => l.map((b) => [b.offsetWidth, b.offsetHeight]));
        if (touch) assert.ok(size.every(([w, h]) => w >= 44 && h >= 44), `44 px: ${size}`);
        if (SHOTS) {
          await page.screenshot({ path: `${SHOTS}/pokedex-todos-${width}-${lang}.png` });
          await page.$eval('.hof-dexall-grid', (e) => e.scrollIntoView());
          await wait(500);
          await page.screenshot({ path: `${SHOTS}/pokedex-todos-${width}-${lang}-tarjetas.png` });
        }
        await click(page, '.hof-dextab:nth-child(1)');
        assert.deepEqual(await overflow(page), []);
        if (SHOTS && lang === 'es') await page.screenshot({ path: `${SHOTS}/pokedex-tu-${width}-${lang}.png` });
      }));
    }
  }

  for (const [mode, expected] of [['old', /no está disponible/], ['down', /no está disponible/], ['offline', /No hay conexión/], ['empty', /Mañana saldrán los primeros datos/]]) {
    jobs.push(() => test(`respuesta «${mode}»`, { mode, width: 390, touch: true }, async (t) => {
      const { page } = t;
      await openDex(page);
      await everyone(page);
      await until(mode, async () => expected.test(await body(page)));
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/pokedex-${mode}-390-es.png` });
      await click(page, '.hof-dextab:nth-child(1)');
      assert.match(await body(page), /EN TUS EQUIPOS/, '«Tú» sigue');
      if (mode !== 'empty') { // los errores no se guardan: se vuelve a pedir
        t.api.mode = 'ok';
        await everyone(page);
        await until('al volver el servidor', async () => (await cards(page)).length === IDS.length);
      }
    }));
  }

  jobs.push(() => test('una respuesta tardía no pisa al daily elegido; flechas', { mode: 'hold' }, async (t) => {
    const { page } = t;
    await openDex(page, 'Daily Red');
    await page.focus('.hof-dextab[aria-selected="true"]');
    await page.keyboard.press('ArrowRight');
    await until('la primera petición', () => t.held.length === 1);
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Todos', 'el foco sigue en la pestaña');
    await click(page, '.hof-tab', 'Daily Gold');
    await until('la segunda petición', () => t.held.length === 2);
    t.held[1].reply(FAKE);
    await until('Gold', async () => (await cards(page)).length === IDS.length);
    t.held[0].reply(EMPTY);
    await wait(500);
    assert.equal((await cards(page)).length, IDS.length);
    assert.match(await body(page), /POKÉDEX DE GOLD/i);
    await page.focus('.hof-dextab[aria-selected="true"]');
    await page.keyboard.press('ArrowLeft');
    assert.match(await body(page), /EN TUS EQUIPOS/);
    assert.equal(await page.$eval('.hof-tab[aria-selected="true"]', (e) => e.textContent), 'Daily Gold');
    await click(page, '#hof-close');
    await click(page, '[data-hof-view="dex"]');
    await until('al reabrir', () => page.$('.hof-dextab'));
    assert.equal(await page.$eval('.hof-dextab[aria-selected="true"]', (e) => e.textContent), 'Tú');
  }));

  // De cuatro en cuatro.
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { while (next < jobs.length) await jobs[next++](); }));
} finally {
  await browser.close();
  server.kill();
}
console.log(`\n${ok} ok, ${failed} fallos`);
process.exit(failed ? 1 : 0);
