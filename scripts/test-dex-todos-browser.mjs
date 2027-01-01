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
const GAMES = ['dailygold', 'dailyred', 'dailysteven', 'dailycintia'];
const histories = Object.fromEntries(GAMES.map((id) => [id, readFileSync(`${ROOT}/tests/fixtures/history-real/${id}.json`, 'utf8')]));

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
    if (url.pathname === '/health') { json(req, { ok: true, games: GAMES }); return; }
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
const body = (page) => page.$eval('#hof-body', (e) => e.innerText);
const pickGame = (page, id) => click(page, `.hof-tab[data-game="${id}"]`);
async function openDex(page, game = 'dailycintia') {
  await click(page, '[data-hof-view="dex"]');
  await until('la Pokédex', () => page.$('.alb-book'));
  await pickGame(page, game);
}
const everyone = (page) => click(page, '.hof-side-tab:nth-child(2)');
/** Espera a que esté pintada «La de todos» (el podio de los que más salen). */
const ranked = (page) => page.$('.tod-step-1').then(Boolean);
/** Los de «Los que más salen», página a página, con la ficha de cada uno. */
const cards = (page) => page.evaluate(() => {
  const out = [];
  const text = (s) => document.querySelector(`.tod-detail ${s}`)?.textContent ?? '';
  for (;;) {
    for (const b of [...document.querySelectorAll('.tod-list [data-id]')].sort((x, y) => x.style.order - y.style.order)) {
      b.click();
      const place = Number(b.querySelector('.tod-place, .tod-step-name').textContent.match(/^\d+/)[0]);
      if (out[place - 1]) continue; // el podio sale en todas las páginas
      out[place - 1] = { name: text('h3'), odds: text('.tod-odds'), mine: Number(text('.tod-you').match(/\d+/)?.[0] ?? 0), src: document.querySelector('.tod-detail img')?.src ?? null };
    }
    const next = document.querySelector('.tod-list .hof-arrow:last-child');
    if (!next || next.disabled) return out;
    next.click();
  }
});
/** Los cromos de «Tu álbum»: [especie, veces en tu equipo]. */
const stickers = (page) => page.evaluate(() => {
  const out = [];
  for (;;) {
    for (const b of document.querySelectorAll('.alb-sticker')) { b.click(); out.push([Number(b.dataset.id), Number(document.querySelector('.alb-fact strong').textContent.replace(/\D/g, ''))]); }
    const next = document.querySelector('.alb-pages .hof-arrow:last-child');
    if (!next || next.disabled) return out;
    next.click();
  }
});

/** Nada se sale a lo ancho. */
const overflow = (page) => page.evaluate(() => {
  const bad = [];
  for (const s of ['.hof-modal', '.hof-body', '.hof-head', '.tod', '.tod-main', '.tod-stats', '.tod-podium', '.tod-row', '.tod-detail', '.tod-row span', '.alb-book', '.alb-right', '.alb-grid', '.alb-sticker span']) {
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
      await openDex(page, 'dailygold');
      assert.equal(await page.$eval('.hof-side-tab[aria-selected="true"]', (e) => e.textContent), lang === 'es' ? 'Tu álbum' : 'Your album');
      assert.deepEqual(t.asked, [], 'no se pide antes de abrir «La de todos»');
      for (const id of GAMES) {
        await click(page, '.hof-side-tab:nth-child(1)');
        await pickGame(page, id);
        const mineIds = await stickers(page);
        await everyone(page);
        await until(`la lista de ${id}`, () => ranked(page));
        const list = await cards(page);
        assert.equal(list.length, IDS.length, `${id}: salen todos`);
        assert.deepEqual(list.filter((c) => /^#|^\?/.test(c.name) || !c.name).map((c) => c.name), [], `${id}: nombres`);
        assert.equal(list[1].name, 'Garchomp');
        const broken = await page.evaluate((urls) => Promise.all(urls.map(async (u) => ((await fetch(u)).ok ? null : u))), list.map((c) => c.src).filter(Boolean));
        assert.deepEqual(broken.filter(Boolean), [], `${id}: sprites`);
        assert.ok(list.filter((c) => c.src).length >= IDS.length - 2, `${id}: casi todos con sprite`);
        // «a ti»: lo mismo que en «Tu álbum», y 0 en los demás.
        for (const [species, times] of mineIds) {
          const i = IDS.indexOf(species);
          if (i >= 0) assert.equal(list[i].mine, times, `${id}: especie ${species}`);
        }
        assert.equal(list.filter((c) => c.mine > 0).length, mineIds.filter(([s]) => IDS.includes(s)).length, `${id}: cuántos tuyos`);
        const text = await body(page);
        assert.match(text, lang === 'es' ? /8\.640/ : /8,640/);
        assert.match(text, lang === 'es' ? /1 de 12/i : /1 in 12/i);
        assert.match(text, lang === 'es' ? /Hasta ayer\. Los combates se cuentan desde el 30 de diciembre de 2026\./ : /Up to yesterday\. Battles are counted from 30 December 2026\./);
        assert.match(list[5].odds, lang === 'es' ? /nadie ha ganado aún/i : /no wins yet/i);
        assert.match(list.at(-1).odds, lang === 'es' ? /pocos combates/i : /too few battles/i);
      }
      assert.equal(new Set(t.asked).size, 4);
      await pickGame(page, 'dailygold');
      await until('la caché', () => ranked(page));
      assert.equal((await cards(page)).length, IDS.length);
      assert.equal(t.asked.length, 4, 'cada daily se pide una vez');
      assert.equal(await page.$$eval('.tod-step-1', (l) => l.length), 1);
      assert.equal(await page.$$eval('.tod img:not([loading="lazy"])', (l) => l.length), 0);
    }));
  }

  for (const lang of ['es', 'en']) {
    for (const width of [1149, 1366, 1440, 390, 360]) {
      const touch = width < 500;
      jobs.push(() => test(`sin desbordes a ${width} (${lang})`, { lang, width, height: touch ? 800 : 860, touch }, async ({ page }) => {
        await openDex(page);
        await everyone(page);
        await until('la lista', () => ranked(page));
        await until('las primeras imágenes', () => page.$$eval('.tod img', (l) => l.slice(0, 2).every((i) => i.complete && i.naturalWidth > 0)));
        await wait(400);
        assert.deepEqual(await overflow(page), []);
        const size = await page.$$eval('.hof-side-tab, .tod button', (l) => l.map((b) => [b.offsetWidth, b.offsetHeight]));
        if (touch) assert.ok(size.every(([w, h]) => w >= 44 && h >= 44), `44 px: ${size}`);
        if (SHOTS) {
          await page.screenshot({ path: `${SHOTS}/pokedex-todos-${width}-${lang}.png` });
          await page.$eval('.tod-rows', (e) => e.scrollIntoView());
          await wait(500);
          await page.screenshot({ path: `${SHOTS}/pokedex-todos-${width}-${lang}-tarjetas.png` });
        }
        await click(page, '.hof-side-tab:nth-child(1)');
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
      await click(page, '.hof-side-tab:nth-child(1)');
      assert.match(await body(page), /\d+ de \d+ cromos/, '«Tu álbum» sigue');
      if (mode !== 'empty') { // los errores no se guardan: se vuelve a pedir
        t.api.mode = 'ok';
        await everyone(page);
        await until('al volver el servidor', () => ranked(page));
        assert.equal((await cards(page)).length, IDS.length);
      }
    }));
  }

  jobs.push(() => test('una respuesta tardía no pisa al daily elegido; flechas', { mode: 'hold' }, async (t) => {
    const { page } = t;
    await openDex(page, 'dailyred');
    await page.focus('.hof-side-tab[aria-selected="true"]');
    await page.keyboard.press('ArrowRight');
    await until('la primera petición', () => t.held.length === 1);
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'La de todos', 'el foco sigue en la pestaña');
    await pickGame(page, 'dailygold');
    await until('la segunda petición', () => t.held.length === 2);
    t.held[1].reply(FAKE);
    await until('Gold', () => ranked(page));
    assert.equal((await cards(page)).length, IDS.length);
    t.held[0].reply(EMPTY);
    await wait(500);
    assert.equal((await cards(page)).length, IDS.length);
    assert.equal(await page.$eval('#hof-title', (e) => e.textContent), 'La Pokédex de todos');
    assert.equal(await page.$eval('.hof-tab[aria-selected="true"]', (e) => e.dataset.game), 'dailygold');
    await page.focus('.hof-side-tab[aria-selected="true"]');
    await page.keyboard.press('ArrowLeft');
    assert.match(await body(page), /\d+ de \d+ cromos/);
    assert.equal(await page.$eval('.hof-tab[aria-selected="true"]', (e) => e.dataset.game), 'dailygold');
    await click(page, '#hof-close');
    await click(page, '[data-hof-view="dex"]');
    await until('al reabrir', () => page.$('.alb-book'));
    assert.equal(await page.$eval('.hof-side-tab[aria-selected="true"]', (e) => e.textContent), 'Tu álbum');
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
