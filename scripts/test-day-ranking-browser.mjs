// El ranking de la portada de la pantalla de juego (runner/day-ranking.js) en Chrome real, con un ranking
// inventado: no pide nada hasta abrirlo, sale «Primeros», las dos vistas en Hoy e Histórico, teclado, los
// cinco anchos en los dos idiomas, sin desbordes, y la portada del móvil en horizontal igual que sin él.
// Necesita puppeteer-core y Chrome:  npm run test:day-ranking-browser
// Con RANKING_SHOTS=<carpeta> guarda además las capturas (ranking-juego-*.png).
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const CHROME = process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((c) => existsSync(c));
if (!CHROME) { console.error('No encuentro Chrome: define CHROME_PATH.'); process.exit(2); }
const PORT = Number(process.env.DAY_RANKING_TEST_PORT || 8797);
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.RANKING_SHOTS || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const LONG = 'nombre_larguisimo.de.30_letras';
const TURNS = [19, 14, 11, 23, null, null, 30];
const PEOPLE = ['jugador_uno', LONG, 'rival_tres', 'cuarto', 'equipo_cinco', 'seis', 'siete'];
const ENTRIES = PEOPLE.map((instagram, i) => ({
  rank: i + 1, instagram, wins: 40 - i, current_streak: 12 - i, won_at: new Date(2026, 0, 1, 11 + i, 2 + i).toISOString(), badges: [],
  first_of_day: i === 1, turns: TURNS[i], has_metrics: TURNS[i] !== null, best_turns: TURNS[i],
}));
// Con un «sin turnos» a propósito en medio: la pantalla lo manda al final.
const FAST = [2, 4, 1, 0, 3, 6, 5].map((i, n) => ({ ...ENTRIES[i], rank: n + 1 }));
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

const SIZES = [
  { name: '360', width: 360, height: 740, touch: true },
  { name: '390', width: 390, height: 844, touch: true },
  { name: '1149', width: 1149, height: 800, touch: false },
  { name: '1366', width: 1366, height: 768, touch: false },
  { name: '1440', width: 1440, height: 900, touch: false },
];
const LANDSCAPE = { name: 'horizontal', width: 844, height: 390, touch: true };
const WORDS = {
  es: { summary: 'Ranking de hoy', first: 'Primeros', fast: 'Más rápidos', label: 'Primero del día', turns: '11 turnos', you: 'TÚ', none: 'sin turnos guardados' },
  en: { summary: "Today's leaderboard", first: 'First', fast: 'Fastest', label: 'First of the day', turns: '11 turns', you: 'YOU', none: 'no turns saved' },
};

const server = spawn(process.execPath, ['scripts/serve.mjs', String(PORT)], { cwd: ROOT, stdio: 'ignore' });
let up = false;
for (let i = 0; i < 80 && !up; i += 1) {
  up = await fetch(`${BASE}/runner/`).then((r) => r.ok, () => false);
  if (!up) await wait(100);
}
assert.ok(up, 'el servidor de pruebas no arrancó');
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
let ok = 0;
let failed = 0;

async function openRunner(size, lang, { offline = false } = {}) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const errors = [];
  const asked = []; // lo que se pide del ranking y los archivos propios del panel
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewport({ width: size.width, height: size.height, isMobile: size.touch, hasTouch: size.touch, deviceScaleFactor: size.touch ? 2 : 1 });
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (/\/ranking(\.css|\/all)?$|day-ranking\.js$/.test(url.pathname)) asked.push(url.pathname);
    if (url.hostname.endsWith('.workers.dev')) {
      if (offline) req.abort();
      else {
        const body = url.pathname === '/health' ? { ok: true, games: ['dailygold', 'dailyred', 'dailysteven', 'dailycintia'] }
          : url.pathname.startsWith('/ranking') ? { entries: url.searchParams.get('sort') === 'turns' ? FAST : ENTRIES } : null;
        req.respond(body ? { contentType: 'application/json', headers: CORS, body: JSON.stringify(body) } : { status: 404, headers: CORS, body: '' });
      }
    } else if (/^http/.test(url.protocol) && url.origin !== BASE) req.abort(); // nada sale de aquí
    else req.continue();
  });
  await page.evaluateOnNewDocument((l, me) => {
    localStorage.setItem('hortelano:lang', l);
    localStorage.setItem('hortelano:player:instagram', me);
  }, lang, LONG);
  await page.goto(`${BASE}/runner/?game=dailygold`, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('#game-title').textContent !== '…' && !document.querySelector('#play').disabled, { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready);
  return { ctx, page, errors, asked };
}

async function test(name, size, lang, options, fn) {
  let open;
  try {
    open = await openRunner(size, lang, options);
    await fn(open);
    assert.deepEqual(open.errors, [], 'errores en la página');
    ok += 1;
    console.log(`  ok    ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`  FALLO ${name}: ${err.message}`);
  } finally {
    await open?.ctx.close();
  }
}

const open = async (page) => {
  await page.click('#day-ranking > summary');
  await page.waitForSelector('#day-ranking .ranking-item, #day-ranking .ranking-empty');
};
const rows = (page, root) => page.$$eval(`${root} .ranking-item`, (list) => list.map((li) => {
  const time = li.querySelector('.ranking-time');
  const box = (el) => el.getBoundingClientRect();
  return {
    side: time.firstChild.textContent, sr: time.querySelector('.ranking-sr')?.textContent ?? null,
    first: li.querySelector('.ranking-first')?.textContent ?? null, you: li.querySelector('.ranking-you')?.textContent ?? null,
    button: li.querySelector('.ranking-handle').tagName, rank: li.querySelector('.ranking-rank').textContent,
    over: Math.max(li.scrollWidth - li.clientWidth, Math.ceil(box(time).right - box(li).right), time.scrollWidth - time.clientWidth),
  };
}));

try {
  const queue = SIZES.flatMap((size) => ['es', 'en'].map((lang) => ({ size, lang })));
  await Promise.all([1, 2, 3].map(async () => {
    while (queue.length) {
      const { size, lang } = queue.shift();
      const w = WORDS[lang];
      await test(`${size.name} ${lang}: se abre, dos vistas, hoy e histórico`, size, lang, {}, async ({ page, asked }) => {
        const shot = async (name) => { if (SHOTS) await (await page.$('#day-ranking')).screenshot({ path: `${SHOTS}/ranking-juego-${size.name}-${lang}-${name}.png` }); };
        const fits = async (list) => {
          assert.ok(list.every((x) => x.over <= 1), JSON.stringify(list));
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'la página se desborda');
        };
        await wait(500);
        assert.deepEqual(asked, [], 'pide algo antes de abrirlo');
        assert.equal(await page.$eval('#day-ranking > summary', (e) => e.textContent.trim()), w.summary);
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/ranking-juego-${size.name}-${lang}-portada.png` });
        await open(page);
        assert.equal(await page.$eval('#day-ranking .ranking-sort[aria-selected="true"]', (b) => b.textContent), w.first);
        let list = await rows(page, '#day-ranking');
        assert.equal(list[1].first, w.label);
        assert.equal(list[1].you, w.you);
        assert.ok(list.every((x) => x.button === 'SPAN'), 'en la pantalla de juego no hay ficha de jugador');
        await fits(list);
        await shot('hoy-primeros');
        await page.click('#day-ranking .ranking-sort[data-rank-sort="turns"]');
        await page.waitForFunction(() => /turn/.test(document.querySelector('#day-ranking .ranking-time')?.textContent));
        list = await rows(page, '#day-ranking');
        assert.equal(list[0].side, w.turns);
        assert.ok(list.some((x) => x.first === w.label));
        await fits(list);
        await shot('hoy-rapidos');
        await page.click('#day-ranking .ranking-more');
        await page.waitForSelector('#ranking-modal[open]');
        const all = await rows(page, '#ranking-modal');
        assert.equal(all.length, PEOPLE.length);
        assert.deepEqual(all.slice(-2).map((x) => [x.side, x.sr]), [['—', w.none], ['—', w.none]], 'sin turnos, al final y sin cifra');
        assert.deepEqual(all.map((x) => x.rank), ['1', '2', '3', '4', '5', '6', '7'], 'el número va con su sitio');
        await fits(all);
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/ranking-juego-${size.name}-${lang}-ver-mas.png` });
        await page.click('.ranking-modal-close');
        await page.click('#day-ranking [data-rank-tab="all"]');
        await page.waitForFunction(() => document.querySelector('#day-ranking .ranking-item') && !document.querySelector('#day-ranking .ranking-first'));
        assert.equal((await rows(page, '#day-ranking'))[0].side, w.turns);
        await shot('historico-rapidos');
        await page.click('#day-ranking .ranking-sort[data-rank-sort="time"]');
        await page.waitForFunction(() => document.querySelector('#day-ranking .ranking-time').textContent.includes('🏆'));
        await shot('historico-victorias');
        // Mientras se carga o se juega, no está.
        assert.equal(await page.evaluate(() => {
          document.querySelector('.app').dataset.state = 'playing';
          return getComputedStyle(document.querySelector('#day-ranking')).display;
        }), 'none');
      });
    }
  }));

  await test('teclado: Intro abre y las flechas cambian de vista y de pestaña', SIZES[4], 'es', {}, async ({ page }) => {
    await page.focus('#day-ranking > summary');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#day-ranking .ranking-item');
    await page.focus('#day-ranking .ranking-sort[data-rank-sort="time"]');
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.rankSort), 'turns');
    await page.focus('#day-ranking [data-rank-tab="today"]');
    await page.keyboard.press('ArrowRight');
    assert.deepEqual(await page.evaluate(() => [document.activeElement.dataset.rankTab, document.querySelector('.app').dataset.state]), ['all', 'title']);
  });
  await test('sin conexión: lo dice y no rompe la portada', SIZES[1], 'es', { offline: true }, async ({ page }) => {
    await open(page);
    assert.match(await page.$eval('#day-ranking', (e) => e.innerText), /No se pudo cargar|Sin conexión/);
    assert.equal(await page.$eval('#play', (b) => b.disabled), false);
  });
  await test('móvil en horizontal: la portada queda igual que sin el panel', LANDSCAPE, 'es', {}, async ({ page, asked }) => {
    const layout = () => page.evaluate(() => ['#play', '.screen', '#game-title'].map((s) => JSON.stringify(document.querySelector(s).getBoundingClientRect())));
    const withPanel = await layout();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/ranking-juego-horizontal-es-portada.png` });
    await page.$eval('#day-ranking', (e) => { e.hidden = true; });
    assert.deepEqual(await layout(), withPanel);
    assert.deepEqual(asked, []);
  });
} finally {
  await browser.close();
  server.kill();
}
console.log(`\n${ok} ok, ${failed} fallos`);
process.exit(failed ? 1 : 0);
