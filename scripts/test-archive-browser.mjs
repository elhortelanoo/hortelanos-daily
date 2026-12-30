// «Equipos pasados» en Chrome real (sin pantalla), en los cuatro dailies: su emulador solo arranca al pulsar
// «Ver equipo», y al entrar «Jugar» está listo y no se bloquea en ningún momento.
// La fecha es fija (el reloj de la página se adelanta): la prueba da lo mismo el día que se pase.
// Necesita puppeteer-core y Chrome:  npm i --no-save puppeteer-core ; CHROME_PATH=<chrome> npm run test:archive-browser
// Con ARCHIVE_SHOTS=<carpeta> guarda una captura de antes y otra de después de pulsar.
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const CHROME = process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((c) => existsSync(c));
if (!CHROME) { console.error('No encuentro Chrome: define CHROME_PATH.'); process.exit(2); }
const PORT = Number(process.env.ARCHIVE_TEST_PORT || 8801);
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.ARCHIVE_SHOTS || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const NOW = '2027-01-05T12:00:00'; // hora local: hay varios días cerrados con la ROM actual en los cuatro
const YESTERDAY = '2027-01-04';
const OTHER_DAY = '2027-01-02';
const OLD_ROM_DAY = '2026-12-20'; // antes de `archiveSince` en los juegos que cambiaron de ROM
const QUIET_MS = 4000; // lo que se vigila sin tocar nada: antes, la generación empezaba en el primer segundo

const { games } = JSON.parse(readFileSync(`${ROOT}/catalog/catalog.json`, 'utf8'));
const server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url)), String(PORT)], { stdio: 'ignore' });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let ok = 0;
let failed = 0;

// Historial real de Red con la ROM anterior: ese día se enseña el equipo guardado.
const oldHistory = readFileSync(`${ROOT}/tests/fixtures/history-real/dailyred.json`, 'utf8');
const savedDay = Object.entries(JSON.parse(oldHistory).days).find(([, d]) => d.team && !d.pack)[0];

async function openGame(id, lang, stored = {}) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const errors = [];
  const downloads = []; // ROM y núcleo: solo los pide un emulador
  page.on('pageerror', (e) => { if (!/AudioContext|Cannot resume/.test(e.message)) errors.push(e.message); });
  await page.setViewport({ width: 1100, height: 1000 });
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (/^http/.test(url.protocol) && url.origin !== BASE) { req.abort(); return; } // nada sale de aquí
    if (req.method() === 'GET' && /\.gba\.gz$|mgba_libretro\.wasm$/.test(url.pathname)) downloads.push(url.pathname);
    req.continue();
  });
  await page.evaluateOnNewDocument((iso, l, saved) => {
    localStorage.setItem('hortelano:lang', l);
    localStorage.setItem('hortelano:ranking-ask', 'never'); // la pregunta del @ se prueba en test-intentos-browser
    for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, value);
    const Real = Date;
    window.skew = new Real(iso).getTime() - Real.now();
    window.Date = class extends Real {
      constructor(...a) { if (a.length) super(...a); else super(Real.now() + window.skew); }
      static now() { return Real.now() + window.skew; }
    };
    // Se apunta cada emulador de equipos pasados (su lienzo va fuera de la pantalla) y cada bloqueo de «Jugar».
    window.seen = { emulators: 0, blocked: 0 };
    new MutationObserver((list) => {
      for (const m of list) {
        for (const n of m.addedNodes) if (n.nodeName === 'CANVAS' && n.style.left === '-9999px') window.seen.emulators += 1;
        if (m.target.id === 'play' && m.target.disabled) window.seen.blocked += 1;
      }
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
  }, NOW, lang, stored);
  await page.goto(`${BASE}/runner/?game=${id}`, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('.app').dataset.state === 'title');
  await page.waitForFunction(() => !document.querySelector('#archive-status').hidden, { timeout: 15000 });
  return { ctx, page, errors, downloads };
}

const look = (page) => page.evaluate(() => {
  const $ = (id) => document.getElementById(id);
  return {
    ...window.seen, date: $('archive-date').value, text: $('archive-status').textContent,
    team: $('archive-team').hidden ? 0 : $('archive-team').children.length,
    names: [...$('archive-team').querySelectorAll('.archive-mon-name')].map((e) => e.textContent).join(),
    play: !$('play').disabled, view: !$('archive-preview').disabled, fight: !$('archive-fight').disabled,
  };
});
const setDate = (page, value) => page.evaluate((v) => {
  const input = document.getElementById('archive-date');
  input.value = v;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}, value);

async function test(name, id, fn, { lang = 'es', stored } = {}) {
  let t = null;
  try {
    t = await openGame(id, lang, stored);
    await fn(t);
    assert.deepEqual(t.errors, [], 'errores en la página');
    ok += 1;
    console.log(`  ok  [${id}] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FALLO [${id}] ${name}\n   ${err.message}`);
  } finally { await t?.ctx.close(); }
}

const INVITE = { es: /^Pulsa «Ver equipo» .*(\d{4}-\d\d-\d\d)\.$/, en: /^Press "View team" .*(\d{4}-\d\d-\d\d)\.$/ };
/** Sin tocar el botón: ni emulador, ni descargas, ni bloqueo, ni equipo a la vista. */
function assertIdle(s, downloads, date, lang = 'es') {
  assert.deepEqual([s.emulators, downloads, s.blocked], [0, [], 0], 'emuladores, descargas y bloqueos de «Jugar»');
  assert.equal(s.play, true, '«Jugar» listo');
  assert.equal(s.date, date);
  assert.equal(s.text.match(INVITE[lang])?.[1], date, s.text);
  assert.deepEqual([s.team, s.fight, s.view], [0, false, true], 'sin equipo, «Luchar» desactivado y «Ver equipo» activo');
}

async function checkGame({ id, archiveSince }) {
  await test('al entrar no arranca nada y «Jugar» empieza la partida', id, async ({ page, downloads }) => {
    assertIdle(await look(page), downloads, YESTERDAY);
    await wait(QUIET_MS);
    assertIdle(await look(page), downloads, YESTERDAY);
    await page.click('#play');
    await page.waitForFunction(() => document.querySelector('.app').dataset.state === 'playing', { timeout: 60000 });
    assert.equal((await look(page)).emulators, 0);
  });
  await test('ni al cambiar de fecha, de modo o de día', id, async ({ page, downloads }) => {
    await setDate(page, OTHER_DAY);
    assertIdle(await look(page), downloads, OTHER_DAY);
    const radio = '#mode-picker [role="radio"]';
    assert.ok(await page.$$eval(radio, (l) => l.length) > 1, 'hay dos modos');
    await page.$$eval(radio, (l) => l[1].click());
    assert.equal(await page.$eval('#archive', (e) => e.hidden), true);
    await page.$$eval(radio, (l) => l[0].click());
    assert.equal(await page.$eval('#archive', (e) => e.hidden), false);
    assertIdle(await look(page), downloads, OTHER_DAY);
    await page.evaluate(() => { window.skew += 24 * 3600 * 1000; });
    await page.waitForFunction((d) => document.getElementById('archive-date').max === d, { timeout: 5000 }, '2027-01-05');
    await wait(1500);
    assertIdle(await look(page), downloads, OTHER_DAY);
  });
  await test('«Ver equipo» lo genera, «Jugar» espera, y cada fecha enseña solo su equipo', id, async ({ page, downloads }) => {
    const shot = async (n) => {
      if (!SHOTS) return;
      await page.mouse.move(0, 0); // que la ficha de un Pokémon no tape la captura
      await wait(300);
      await (await page.$('#archive')).screenshot({ path: `${SHOTS}/${id}-${n}.png` });
    };
    await shot('1-antes');
    await page.click('#archive-preview');
    let s = await look(page);
    assert.deepEqual([s.play, s.view, s.fight, s.team], [false, false, false, 0], 'generando: todo espera');
    await page.waitForFunction(() => !document.getElementById('archive-team').hidden, { timeout: 60000 });
    await page.waitForFunction(() => !document.getElementById('play').disabled, { timeout: 5000 });
    s = await look(page);
    assert.deepEqual([s.emulators, s.team, s.fight, s.view], [1, 6, true, true]);
    assert.ok(s.text.includes(YESTERDAY), s.text);
    await shot('2-despues');
    const { names } = s;
    await setDate(page, OTHER_DAY);
    s = await look(page);
    assert.match(s.text, INVITE.es);
    assert.deepEqual([s.team, s.fight, s.play, s.emulators], [0, false, true, 1], 'otra fecha: sin el equipo de la anterior');
    await setDate(page, YESTERDAY);
    s = await look(page);
    assert.deepEqual([s.team, s.names, s.fight, s.emulators], [6, names, true, 1], 'el ya generado vuelve sin emulador');
    // Cambiar de fecha a medias: el que llega tarde no se pinta y «Ver equipo» no se queda bloqueado.
    await setDate(page, OTHER_DAY);
    await page.click('#archive-preview');
    await setDate(page, '2027-01-01');
    await page.waitForFunction(() => !document.getElementById('play').disabled, { timeout: 60000 });
    s = await look(page);
    assert.equal(s.text.match(INVITE.es)?.[1], '2027-01-01');
    assert.deepEqual([s.team, s.fight, s.view, s.emulators], [0, false, true, 2]);
    assert.ok(downloads.length > 0, 'la vigilancia de descargas ve las del emulador');
  });
  if (archiveSince) {
    await test('un día de la ROM anterior enseña su aviso sin emulador, también al pulsar', id, async ({ page, downloads }) => {
      await setDate(page, OLD_ROM_DAY);
      for (let i = 0; i < 2; i += 1) {
        const s = await look(page);
        assert.match(s.text, new RegExp(`${OLD_ROM_DAY}.*versión anterior`));
        assert.deepEqual([s.emulators, downloads, s.blocked, s.team, s.fight], [0, [], 0, 0, false]);
        await page.click('#archive-preview');
      }
    });
  }
}

try {
  await wait(1200);
  await Promise.all(games.map(checkGame));
  await test('la invitación, en inglés', games[0].id, async ({ page, downloads }) => {
    assertIdle(await look(page), downloads, YESTERDAY, 'en');
  }, { lang: 'en' });
  await test('el equipo guardado de la ROM anterior se enseña sin emulador y sin «Luchar»', 'dailyred', async ({ page, downloads }) => {
    await setDate(page, savedDay);
    let s = await look(page);
    assert.match(s.text, new RegExp(`Tu equipo del ${savedDay}`));
    assert.deepEqual([s.team, s.fight, s.emulators, downloads, s.blocked], [6, false, 0, [], 0]);
    await setDate(page, OTHER_DAY);
    s = await look(page);
    assertIdle(s, downloads, OTHER_DAY);
  }, { stored: { 'hortelano:dailyred:history': oldHistory } });
} finally {
  await browser.close();
  server.kill();
}
console.log(`\n${ok} ok, ${failed} fallos`);
process.exit(failed ? 1 : 0);
