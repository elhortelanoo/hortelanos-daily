// «Tu progreso» en Chrome (sin pantalla): las cuatro secciones a cinco anchos, en los dos idiomas y con el
// historial vacío, corto y largo; con seis dailies, sin conexión, con teclado, los cromos nuevos, y que nada se
// descarga antes de abrir ni se cambia lo guardado. El ranking es falso (scripts/progreso-datos.mjs).
// Necesita puppeteer-core y Chrome:  npm i --no-save puppeteer-core ; npm run test:progreso-browser
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openMenu, sampleStorage } from './progreso-datos.mjs';

const CHROME = process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((c) => existsSync(c));
if (!CHROME) { console.error('No encuentro Chrome: define CHROME_PATH.'); process.exit(2); }
const PORT = Number(process.env.PROGRESO_TEST_PORT || 8811);
const BASE = `http://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url)), String(PORT)], { stdio: 'ignore' });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
let ok = 0;
let failed = 0;
const jobs = [];
const test = (name, options, fn) => jobs.push(async () => {
  let t;
  try {
    t = await openMenu(browser, BASE, options);
    await fn(t);
    assert.deepEqual(t.errors, [], 'errores en la página');
    ok += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FALLO ${name}\n`, err.message, t?.errors);
  } finally { await t?.ctx.close(); }
});

const click = (page, selector) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) throw new Error(`no está ${s}`); e.click(); }, selector);
const body = (page) => page.$eval('#hof-body', (e) => e.innerText);
const ready = (page) => page.waitForFunction(() => !/^(Cargando|Loading)/m.test(document.querySelector('#hof-body').innerText) && document.querySelector('#hof-list').children.length > 0, { timeout: 20000 });
async function open(page, view) {
  await page.evaluate((v) => {
    const inside = document.querySelector('#hof-modal').open;
    document.querySelector(inside ? `.hof-view[data-view="${v}"]` : `[data-hof-view="${v}"]`).click();
  }, view);
  await ready(page);
}
const everyone = async (page) => { await click(page, '.hof-side-tab:nth-child(2)'); await ready(page); };
const progress = (page) => page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => /:(history|stats)$/.test(k)).sort()));

/** Nada se sale a lo ancho (menos las tiras que se deslizan) y todo botón mide 44 px o más. */
const problems = (page) => page.evaluate(() => {
  const width = document.documentElement.clientWidth;
  const main = document.querySelector('#hof-body');
  const bad = main.scrollWidth > main.clientWidth + 1 ? [`desborde ${main.scrollWidth}>${main.clientWidth}`] : [];
  for (const e of main.querySelectorAll('*')) {
    const r = e.getBoundingClientRect();
    if (r.width && (r.right > width + 1 || r.left < -1) && !e.closest('.hof-tabs, .strip')) bad.push(`fuera: ${e.className}`);
  }
  for (const e of document.querySelectorAll('#hof-modal button, #hof-modal input')) {
    const r = e.getBoundingClientRect();
    if (r.width && (r.width < 43.5 || r.height < 43.5)) bad.push(`pequeño: ${e.className} ${Math.round(r.width)}x${Math.round(r.height)}`);
    if (e.tagName === 'BUTTON' && !e.textContent.trim() && !e.getAttribute('aria-label')) bad.push(`sin nombre: ${e.className}`);
  }
  return [...new Set(bad)];
});

async function walk(t) {
  const { page } = t;
  const before = await progress(page);
  for (const view of ['hof', 'dex', 'ach', 'stats']) {
    await open(page, view);
    assert.deepEqual(await problems(page), [], view);
    if (view === 'dex' || view === 'stats') {
      await everyone(page);
      assert.deepEqual(await problems(page), [], `${view}, la de todos`);
    }
    if (view === 'dex') {
      for (const list of ['wins', 'hard', 'unused']) { await click(page, `[data-list="${list}"]`); assert.deepEqual(await problems(page), [], list); }
    }
  }
  assert.equal(await progress(page), before, 'lo guardado no cambia');
}

for (const width of [1440, 1024, 980, 390, 360]) {
  for (const lang of ['es', 'en']) {
    for (const kind of ['vacio', 'corto', 'largo']) test(`las cuatro a ${width} (${lang}, ${kind})`, { width, lang, kind }, walk);
  }
}
for (const width of [1440, 1024, 360]) {
  test(`seis dailies a ${width}`, { width, extra: 2 }, async (t) => {
    await walk(t);
    await click(t.page, '.hof-side-tab:nth-child(1)');
    await ready(t.page);
    assert.equal(await t.page.$$eval('.piz-col', (l) => l.length), 6);
    await open(t.page, 'hof');
    assert.equal(await t.page.$$eval('.hof-tab', (l) => l.length), 7);
  });
}

test('no se descarga nada hasta abrir, y las imágenes solo al verse', {}, async ({ page, api }) => {
  const sections = () => api.local.filter((p) => /shell\/progress\/(?!common)/.test(p));
  assert.deepEqual(sections(), [], 'antes de abrir');
  assert.ok(!api.asked.includes('/pokedex'));
  await open(page, 'dex');
  assert.ok(sections().some((p) => p.endsWith('album.js')));
  assert.ok(!sections().some((p) => /logros|fama|stats/.test(p)), 'solo la sección abierta');
  assert.deepEqual(await page.$$eval('#hof-list img:not([loading="lazy"])', (l) => l.length), 0);
  assert.ok(await page.$$eval('.alb-sticker', (l) => l.length) <= 32);
});

test('sin conexión: aviso y Reintentar en las de todos; lo tuyo va igual', { mode: 'offline' }, async (t) => {
  const { page } = t;
  for (const [view, mine, all] of [['dex', '.alb-sticker', '.tod'], ['stats', '.piz-col', '.piz-score']]) {
    await open(page, view);
    assert.ok(await page.$(mine), `${view}: lo tuyo`);
    await everyone(page);
    assert.match(await body(page), /conexión/);
    t.api.mode = 'ok';
    await click(page, '[data-k="retry"]');
    await page.waitForSelector(all);
    t.api.mode = 'offline';
  }
});

test('teclado: flechas en las fotos, AvPág en el álbum y Escape cierra solo la tarjeta', {}, async ({ page }) => {
  await open(page, 'hof');
  const photo = () => page.$eval('.fama-thumb[aria-pressed="true"]', (e) => e.dataset.photo);
  const first = await photo();
  await page.keyboard.press('ArrowRight');
  assert.notEqual(await photo(), first);
  await page.keyboard.press('ArrowLeft');
  assert.equal(await photo(), first);
  await page.focus('.fama-make');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.fama-card[open] .hof-card-canvas');
  assert.equal(await page.$$eval('.hof-share-actions button', (l) => l.length), 3, 'compartir, copiar y guardar');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.fama-card'));
  assert.ok(await page.$('#hof-modal[open]'), 'la ventana sigue abierta');
  assert.ok(await page.evaluate(() => document.activeElement.matches('.fama-make')), 'el foco vuelve');
  assert.notEqual(await page.$eval('.fama-make', (e) => getComputedStyle(e).outlineStyle), 'none', 'el foco se ve');
  await open(page, 'dex');
  const page1 = await page.$eval('.hof-page', (e) => e.textContent);
  await page.keyboard.press('PageDown');
  assert.notEqual(await page.$eval('.hof-page', (e) => e.textContent), page1);
  await page.keyboard.press('PageUp');
  assert.equal(await page.$eval('.hof-page', (e) => e.textContent), page1);
  // La tecla Escape en el buscador borra; con él vacío, cierra.
  await page.type('.alb-search input', 'zzz');
  assert.equal(await page.$$eval('.alb-sticker', (l) => l.length), 0);
  await page.keyboard.press('Escape');
  assert.ok(await page.$('#hof-modal[open]'));
  assert.ok(await page.$$eval('.alb-sticker', (l) => l.length) > 0);
});

test('cromos y logros nuevos: nada tapado la primera vez; después, se destapan al tocar y se recuerda', {}, async ({ page }) => {
  await open(page, 'ach');
  assert.equal(await page.$$eval('.is-covered', (l) => l.length), 0);
  await open(page, 'dex');
  assert.equal(await page.$$eval('.is-covered', (l) => l.length), 0);
  const KEY = 'hortelano:album:vistos';
  const taken = await page.evaluate((k) => { const v = JSON.parse(localStorage.getItem(k)); const out = v.dailygold.splice(0, 2); localStorage.setItem(k, JSON.stringify(v)); return out; }, KEY);
  await click(page, '#hof-close');
  await open(page, 'dex');
  assert.equal(await page.$$eval('.alb-sticker.is-covered', (l) => l.length), 2);
  assert.deepEqual(await page.$$eval('.alb-sticker', (l) => l.slice(0, 2).map((b) => Number(b.dataset.id))), taken, 'van los primeros');
  assert.equal(await page.$eval('.alb-sticker.is-covered', (e) => e.querySelector('img')), null, 'boca abajo no se sabe cuál es');
  await click(page, '.alb-sticker.is-covered');
  assert.equal(await page.$$eval('.alb-sticker.is-covered', (l) => l.length), 1);
  const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).dailygold, KEY);
  assert.deepEqual(taken.map((id) => saved.includes(id)), [true, false]);
});

const KEY_STICKERS = 'hortelano:album:vistos';
const stored = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), KEY_STICKERS);
const has = (page, selector) => page.$$eval(selector, (l) => l.length);
for (const [name, storage] of [['sin nada guardado', {}], ['con la lista vacía de antes', { [KEY_STICKERS]: '{"dailygold":[],"dailyred":[]}' }]]) {
  test(`álbum vacío y luego importar (${name}): nada boca abajo`, { kind: 'vacio', storage }, async ({ page }) => {
    await open(page, 'dex');
    assert.deepEqual(await stored(page), storage[KEY_STICKERS] ? JSON.parse(storage[KEY_STICKERS]) : null, 'no se guarda nada');
    await click(page, '#hof-close');
    await page.evaluate((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }, sampleStorage('largo'));
    await open(page, 'dex');
    assert.ok(await has(page, '.alb-sticker.is-won') > 0);
    assert.deepEqual([await has(page, '.is-covered'), await has(page, '.alb-new')], [0, 0]);
    assert.ok((await stored(page)).dailygold.length > 100);
  });
}

test('12 cromos nuevos se tapan; con 13, etiqueta, y al salir quedan vistos sin perder nada', {}, async ({ page }) => {
  await open(page, 'dex');
  const all = await stored(page);
  const forget = async (n) => {
    await click(page, '#hof-close');
    await page.evaluate((k, v) => localStorage.setItem(k, JSON.stringify(v)), KEY_STICKERS, { ...all, dailygold: [...all.dailygold.slice(n), 9999], dailyred: all.dailyred.slice(13) });
    await open(page, 'dex');
  };
  await forget(12);
  assert.deepEqual([await has(page, '.is-covered'), await has(page, '.alb-new')], [12, 0]);
  await forget(13);
  assert.deepEqual([await has(page, '.is-covered'), await has(page, '.alb-new')], [0, 13]);
  assert.deepEqual(await problems(page), []);
  assert.deepEqual(await page.$$eval('.alb-sticker', (l) => l.slice(0, 13).map((b) => Number(b.dataset.id))), all.dailygold.slice(0, 13), 'van los primeros');
  assert.ok(await page.$eval('.alb-sticker .alb-name', (e) => e.textContent), 'se ve cuál es');
  assert.ok(!(await stored(page)).dailygold.includes(all.dailygold[0]), 'aún no');
  await open(page, 'ach');
  assert.deepEqual((await stored(page)).dailygold, [...all.dailygold, 9999], 'vistos, y los de antes siguen');
  assert.deepEqual((await stored(page)).dailyred, all.dailyred.slice(13), 'el daily que no se ha mirado sigue con los suyos');
  await open(page, 'dex');
  assert.equal(await has(page, '.alb-new'), 0);
});

const farfetchd = () => { // todos los equipos de Gold, con Farfetch'd el primero
  const key = 'hortelano:dailygold:history';
  const history = JSON.parse(sampleStorage('largo')[key]);
  for (const day of Object.values(history.days)) day.team[0].id = 83;
  return { [key]: JSON.stringify(history) };
};
for (const lang of ['es', 'en']) {
  test(`nombres de objetos, ataques y Farfetch'd (${lang})`, { lang, storage: farfetchd() }, async ({ page }) => {
    await open(page, 'hof');
    await click(page, '.hof-tab[data-game="dailygold"]');
    assert.equal(await page.$eval('.fama-detail h3', (e) => e.textContent), "Farfetch'd");
    await click(page, '.hof-tab');
    const texts = new Set();
    for (let i = 0; i < 12; i += 1) {
      for (const s of await page.evaluate(() => [...document.querySelectorAll('.fama-mon')].flatMap((_, n) => {
        document.querySelectorAll('.fama-mon')[n].click();
        return [document.querySelector('.fama-level').textContent.split(' · ')[1], ...[...document.querySelectorAll('.fama-moves li')].map((e) => e.textContent)];
      }))) texts.add(s);
      await page.keyboard.press('ArrowRight');
    }
    assert.ok(texts.size > 50);
    assert.deepEqual([...texts].filter((s) => /\p{Lu}{3,}/u.test(s) && !/\d/.test(s)), []);
    await open(page, 'dex');
    assert.equal(await page.$eval('.alb-sticker[data-id="83"] .alb-name', (e) => e.textContent).catch(async () => { await page.type('.alb-search input', '083'); return page.$eval('.alb-sticker .alb-name', (e) => e.textContent); }), "Farfetch'd");
    await everyone(page);
    await page.type('.tod-search input', '83');
    assert.equal(await page.$eval('[data-id="83"] .tod-name', (e) => e.textContent), "Farfetch'd");
  });
}

test('estadísticas: una barra cambia todo a ese daily, y un día sin victoria no dice por qué', {}, async ({ page }) => {
  await open(page, 'stats');
  const total = () => page.$eval('.piz-total strong', (e) => Number(e.textContent.replace(/\D/g, '')));
  const all = await total();
  const bars = await page.$$eval('.piz-col > strong', (l) => l.map((e) => Number(e.textContent)));
  assert.equal(bars.reduce((a, b) => a + b), all);
  await click(page, '.piz-col:nth-child(2)');
  assert.equal(await total(), bars[1]);
  assert.ok(await page.$$eval('.piz-dots', (l) => l.every((d) => d.children.length === 1)));
  const plain = await page.$$eval('.piz-day:not(.is-won)', (l) => [...new Set(l.map((e) => e.cloneNode(true)).map((e) => { e.textContent = ''; e.style.gridColumnStart = ''; if (!e.getAttribute('style')) e.removeAttribute('style'); return e.outerHTML; }))]);
  assert.equal(plain.length, 1, `días sin victoria distintos: ${plain}`);
  await click(page, '.piz-all');
  assert.equal(await total(), all);
  assert.doesNotMatch(await body(page), /derrota|perdid|ENTRE TODOS/i);
});

test('con «reducir movimiento» no se mueve nada', { calm: true }, async ({ page }) => {
  for (const view of ['hof', 'dex', 'ach', 'stats']) {
    await open(page, view);
    const moving = await page.evaluate(() => document.getAnimations().filter((a) => a.effect?.target?.closest('#hof-modal')).map((a) => a.animationName ?? a.transitionProperty));
    assert.deepEqual(moving, [], view);
  }
});

try {
  await wait(800);
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { while (next < jobs.length) await jobs[next++](); }));
} finally {
  await browser.close();
  server.kill();
}
console.log(`\n${ok} ok, ${failed} fallos`);
process.exit(failed ? 1 : 0);
