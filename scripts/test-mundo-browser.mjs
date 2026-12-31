// «Mundo de Campeones» en Chrome real sin pantalla. Necesita puppeteer-core, Chrome y el pack en
// games/mundodecampeones/ (no está en el repositorio, así que esto no corre en la CI).
//   npm i --no-save puppeteer-core ; npm run test:mundo-browser [-- menu jugar guardar idioma sellos fallos dailies sinred]
// Nada sale de este PC: Chrome no resuelve ningún nombre que no sea localhost.
// Con MUNDO_SHOTS=<carpeta> guarda capturas.
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CHROME = process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((c) => existsSync(c));
if (!existsSync(new URL('../games/mundodecampeones/game.manifest.json', import.meta.url))) {
  console.error('Falta el pack en games/mundodecampeones/.');
  process.exit(2);
}
const PORT = Number(process.env.MUNDO_TEST_PORT || 8875);
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.MUNDO_SHOTS || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const only = process.argv.slice(2);

const serve = () => spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url)), String(PORT)], { stdio: 'ignore' });
let server = serve();
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost', '--autoplay-policy=no-user-gesture-required'],
});

const SIZES = { 360: [360, 740, true], 390: [390, 844, true], 844: [844, 390, true], 1440: [1440, 900, false] };
const outside = [];
let ok = 0;
let failed = 0;
async function test(group, name, fn) {
  if (group && only.length && !only.includes(group)) return;
  try { await fn(); ok += 1; console.log(`  ok  ${name}`); } catch (err) { failed += 1; console.error(`  FAIL ${name}\n`, err.message); }
}

async function open(path, { size = 1440, lang = 'es', context = null, storage = {}, noExtras = false, off = false, keepSw = false, init = null } = {}) {
  const ctx = context ?? await browser.createBrowserContext();
  const page = await ctx.newPage();
  const [width, height, touch] = SIZES[size];
  await page.setViewport({ width, height, isMobile: touch, hasTouch: touch });
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  // «Vas a perder la partida»: se acepta y se apunta.
  page.warnings = 0;
  page.on('dialog', (d) => { page.warnings += 1; void d.accept(); });
  page.on('request', (r) => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol) && u.hostname !== 'localhost') outside.push({ url: r.url(), from: new URL(page.url() || BASE, BASE).pathname }); });
  if (!keepSw) await page.setBypassServiceWorker(true);
  if (noExtras) {
    await page.setRequestInterception(true);
    page.on('request', (r) => (r.url().endsWith('/catalog/extras.json') ? r.respond({ status: 404, body: '' }) : r.continue()));
  }
  if (off) {
    // Como si catalog/extras.json lo tuviera apagado, aunque ya esté publicado.
    await page.setRequestInterception(true);
    page.on('request', (r) => (r.url().endsWith('/catalog/extras.json')
      ? r.respond({ contentType: 'application/json', body: JSON.stringify({ extras: [{ id: 'mundodecampeones', name: 'Mundo de Campeones', packPath: 'games/mundodecampeones', enabled: false }] }) })
      : r.continue()));
  }
  await page.evaluateOnNewDocument((l, data) => {
    if (!sessionStorage.getItem('prueba')) {
      sessionStorage.setItem('prueba', '1');
      localStorage.setItem('hortelano:lang', l);
      localStorage.setItem('hortelano:install-notice', '1');
      sessionStorage.setItem('hortelano:skip-boot', '1');
      for (const [k, v] of Object.entries(data)) localStorage.setItem(k, v);
    }
  }, lang, storage);
  if (init) await page.evaluateOnNewDocument(init);
  await page.goto(`${BASE}${path}`, { waitUntil: 'load' });
  return { page, ctx };
}

const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const STAMPS = JSON.stringify({ v: 1, sellos: { 0: { sello: 'oro', fecha: '2026-12-01' }, 8: { sello: 'plata', fecha: '2026-12-02' }, 12: { sello: 'oro', fecha: '2026-12-03' } } });
const withStamps = { 'hortelano:mundo:sellos': STAMPS };

// --- En la página del juego
const info = (page) => page.evaluate(() => {
  const app = document.querySelector('.app');
  const s = window.hortelanoMundo?.session;
  return { state: app.dataset.state, block: s?.block ?? null, loading: s?.loading ?? null, saved: s?.saved ? { ...s.saved, state: s.saved.state.length } : null };
});
async function until(page, check, ms = 30000, what = 'la condición') {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await info(page);
    if (check(last)) return last;
    await wait(250);
  }
  throw new Error(`no llega ${what}: ${JSON.stringify(last)}`);
}
async function key(page, name, after = 900) {
  await page.keyboard.down(name);
  await wait(120);
  await page.keyboard.up(name);
  await wait(after);
}
async function tap(page, selector, after = 900) {
  const box = await (await page.$(selector)).boundingBox();
  const touch = await page.touchscreen.touchStart(box.x + box.width / 2, box.y + box.height / 2);
  await wait(150);
  await (touch?.end ? touch.end() : page.touchscreen.touchEnd());
  await wait(after);
}
const KEYS = { down: (p) => key(p, 'ArrowDown', 600), a: (p) => key(p, 'x', 1800) };
const TOUCH = { down: (p) => tap(p, '.dpad-down', 600), a: (p) => tap(p, '.pad-a', 1800) };

async function play(page) {
  await page.waitForSelector('.app[data-state="title"]', { timeout: 30000 });
  await page.click('#play');
  await until(page, (i) => i.state === 'playing' && i.block, 60000, 'el menú del juego');
  await wait(1500);
}
/** mode: 1 Liga, 2 Arcade. Hasta el primer punto de guardado. */
async function startRun(page, mode, pad = KEYS) {
  for (let i = 0; i < mode; i += 1) await pad.down(page);
  for (let i = 0; i < 14; i += 1) {
    const now = await info(page);
    if (now.block?.saves >= 1) break;
    await pad.a(page);
  }
  const done = await until(page, (i) => i.saved, 30000, 'el guardado');
  assert.equal(done.block.mode, mode);
  return done;
}
async function resume(page, before) {
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#resume:not([hidden])', { timeout: 30000 });
  const text = await page.$eval('#resume-text', (n) => n.textContent);
  await page.click('#resume-go');
  const after = await until(page, (i) => i.state === 'playing' && i.loading === false && i.block, 60000, 'la partida recuperada');
  for (const k of ['game', 'mode', 'champion', 'wins']) assert.equal(after.block[k], before.block[k], k);
  return text;
}
/** Cambia el bloque en la memoria del juego, como si hubiera acabado una partida. */
const finish = (page, fields) => page.evaluate((f) => {
  const heap = window.hortelanoMundo.emulator.getEmscriptenModule().HEAPU8;
  const words = new Uint32Array(heap.buffer, 0, heap.length >>> 2);
  const sig = new Uint32Array(new TextEncoder().encode('MUNDOCAMP-STATE1').buffer);
  for (let i = words.indexOf(sig[0]); i !== -1; i = words.indexOf(sig[0], i + 1)) {
    if (words[i + 1] !== sig[1] || words[i + 2] !== sig[2] || words[i + 3] !== sig[3]) continue;
    const at = i * 4;
    heap[at + 18] = 2; heap[at + 20] = f.champion; heap[at + 23] = f.continued; heap[at + 24] = 1; heap[at + 28] = f.game;
  }
}, fields);

// --- Menú
const rects = (page) => page.evaluate(() => Object.fromEntries(['.select-display', '#play-btn'].map((s) => {
  const b = document.querySelector(s).getBoundingClientRect();
  return [s, [b.left, b.top, b.width, b.height].map(Math.round)];
})));
async function menu(query, options) {
  const out = await open(`/shell/${query}`, options);
  await out.page.waitForSelector('.trainer-slot', { visible: true });
  await wait(2000);
  return out;
}

await test('menu', 'apagado y sin ?mundo=1 el menú no tiene nada', async () => {
  for (const size of [360, 1440]) {
    const { page, ctx } = await menu('', { size, storage: withStamps, off: true });
    assert.equal(await page.$('.mundo-card, .mundo-tabs, .mundo-cover, link[href*="mundo"]'), null);
    await ctx.close();
  }
  const { page, ctx } = await open('/mundo/', { off: true });
  await page.waitForFunction(() => location.pathname === '/shell/', { timeout: 15000 });
  await ctx.close();
});

for (const lang of ['es', 'en']) {
  for (const size of [360, 390, 1440]) {
    await test('menu', `diseños A y B a ${size} en ${lang}: el daily y «Jugar» no se mueven en el móvil`, async () => {
      const plain = await menu('', { size, lang, off: true });
      const base = await rects(plain.page);
      await plain.ctx.close();
      for (const design of ['a', 'b']) {
        const { page, ctx } = await menu(`?mundo=1&menu=${design}`, { size, lang, storage: withStamps });
        await page.waitForSelector(design === 'a' ? '.mundo-card' : '.mundo-tabs');
        await wait(500);
        if (size !== 1440) assert.deepEqual(await rects(page), base, design);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'scroll horizontal');
        await shot(page, `menu-${design}-${lang}-${size}`);
        if (design === 'b') {
          await page.click('#mundo-tab-1');
          await wait(500);
          await shot(page, `portada-menu-b-${lang}-${size}`);
        }
        assert.deepEqual(page.errors, []);
        await ctx.close();
      }
      const title = await open('/mundo/?mundo=1', { size, lang, storage: withStamps });
      await title.page.waitForSelector('.app[data-state="title"]');
      await wait(1200);
      assert.equal(await title.page.$$eval('.mundo-cara:not([data-sello="no"])', (n) => n.length), 3);
      await shot(title.page, `portada-${lang}-${size}`);
      await title.page.evaluate(() => document.querySelector('#sellos').scrollIntoView({ block: 'end' }));
      await shot(title.page, `portada-sellos-${lang}-${size}`);
      await title.ctx.close();
    });
  }
}

await test('menu', 'con teclado: la tarjeta (A) y las pestañas (B)', async () => {
  const a = await menu('?mundo=1&menu=a', {});
  await a.page.waitForSelector('.mundo-card');
  await a.page.focus('.mundo-card');
  await Promise.all([a.page.waitForNavigation(), a.page.keyboard.press('Enter')]);
  assert.match(a.page.url(), /\/mundo\/$/);
  await a.ctx.close();
  const b = await menu('?mundo=1&menu=b', {});
  await b.page.waitForSelector('.mundo-tabs');
  const name = () => b.page.$eval('#display-name', (n) => n.textContent);
  const before = await name();
  await b.page.focus('#mundo-tab-0');
  await b.page.keyboard.press('ArrowRight');
  assert.equal(await b.page.$eval('#mundo-cover', (n) => n.hidden), false);
  await b.page.keyboard.press('ArrowDown');
  assert.equal(await name(), before, 'las flechas no mueven el daily tapado');
  await b.page.keyboard.press('ArrowLeft');
  assert.equal(await b.page.$eval('#mundo-cover', (n) => n.hidden), true);
  await b.page.keyboard.press('ArrowRight');
  await b.page.focus('.mundo-enter');
  await Promise.all([b.page.waitForNavigation(), b.page.keyboard.press('Enter')]);
  assert.match(b.page.url(), /\/mundo\/$/);
  await b.ctx.close();
});

await test('jugar', 'táctil a 390: Arcade entero hasta el mapa con la cruceta y A, y se guarda', async () => {
  const { page, ctx } = await open('/mundo/?mundo=1', { size: 390 });
  await play(page);
  await shot(page, 'jugando-390');
  await startRun(page, 2, TOUCH);
  await shot(page, 'arcade-390');
  assert.deepEqual(page.errors, []);
  await ctx.close();
});

await test('jugar', 'en inglés se carga la ROM inglesa y se juega', async () => {
  const { page, ctx } = await open('/mundo/?mundo=1', { lang: 'en', size: 360 });
  await play(page);
  await startRun(page, 2, TOUCH);
  await shot(page, 'arcade-en-360');
  assert.equal(await page.evaluate(() => window.hortelanoMundo.manifest.rom.path === window.hortelanoMundo.manifest.locales.en.rom), true);
  await ctx.close();
});

for (const [mode, label] of [[2, 'Arcade'], [1, 'Liga']]) {
  await test('guardar', `${label}: guardar, recargar y seguir; dos pestañas; empezar de nuevo`, async () => {
    const { page, ctx } = await open('/mundo/?mundo=1', {});
    await play(page);
    const before = await startRun(page, mode);
    const text = await resume(page, before);
    console.log(`      «${text}»`);
    await shot(page, `seguir-${mode}`);
    // Sigue jugando tras recuperar.
    const where = (await info(page)).block.where;
    for (let i = 0; i < 12 && (await info(page)).block.where === where; i += 1) {
      if (where === 2) await key(page, 'ArrowUp', 400);
      await key(page, 'x', 2500);
    }
    assert.notEqual((await info(page)).block.where, where, `avanza tras recuperar (${where})`);
    await shot(page, `seguido-${mode}`);
    // Segunda pestaña: juega, pero no toca lo guardado.
    const second = await open('/mundo/?mundo=1', { context: ctx });
    await play(second.page);
    await second.page.waitForSelector('#save-note:not([hidden])');
    for (let i = 0; i < 8; i += 1) await KEYS.a(second.page);
    assert.equal((await info(second.page)).saved, null);
    await second.page.close();
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('#resume:not([hidden])');
    assert.equal(await page.$eval('#resume-text', (n) => n.textContent), text, 'la otra pestaña no ha pisado la partida');
    await shot(page, `portada-seguir-${mode}`);
    // Empezar de nuevo: el menú del juego, y la partida vieja sigue hasta el siguiente guardado.
    await page.click('#resume-new');
    const fresh = await until(page, (i) => i.block, 60000, 'el menú');
    assert.equal(fresh.block.game, 0);
    await wait(1500);
    const next = await startRun(page, mode);
    assert.equal(next.saved.wins, 0);
    assert.deepEqual(page.errors, []);
    await ctx.close();
  });
}

await test('idioma', 'cambiar de idioma con una partida guardada pregunta antes de borrarla', async () => {
  const { page, ctx } = await open('/mundo/?mundo=1', {});
  const title = async () => { await page.waitForSelector('.app[data-state="title"]'); await wait(1200); };
  const asks = () => page.$eval('#lang-dialog', (d) => (d.open ? d.innerText.replace(/\s+/g, ' ').trim() : null));
  const language = () => page.evaluate(() => document.documentElement.lang);
  // En la portada no hay sesión: se mira en el almacén.
  const stored = () => page.evaluate(() => new Promise((done, fail) => {
    const open = indexedDB.open('hortelano-mundo');
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const get = open.result.transaction('partida').objectStore('partida').get('actual');
      get.onsuccess = () => { open.result.close(); done(get.result ? { ...get.result, state: get.result.state.length } : null); };
    };
  }));
  const other = (code) => page.click(`#lang-switch button[lang="${code}"]`);
  const reloaded = (action) => Promise.all([page.waitForNavigation({ waitUntil: 'load' }), action()]).then(title);

  // Sin partida no pregunta: cambia y ya.
  await title();
  await reloaded(() => other('en'));
  assert.equal(await language(), 'en');
  assert.equal(await asks(), null);
  await reloaded(() => other('es'));

  await play(page);
  const { saved } = await startRun(page, 2);
  await page.reload({ waitUntil: 'load' });
  await title();
  const kept = async (what) => {
    assert.deepEqual(await stored(), saved, `${what}: la partida sigue igual`);
    assert.equal(await language(), 'es', what);
    assert.equal(await page.$eval('#resume', (n) => n.hidden), false, `${what}: se ofrece «Seguir»`);
  };
  // Desde el selector: quedarse, con el botón y con Escape.
  await other('en'); await wait(400);
  assert.match(await asks(), /guardada en español \(ARCADE con .+, combate 1 de 8\)\. Si cambias a inglés, se borrará/);
  await shot(page, 'idioma-pregunta-es');
  await page.click('#lang-keep'); await wait(400);
  assert.equal(await asks(), null);
  await kept('botón');
  await other('en'); await wait(400);
  await page.keyboard.press('Escape'); await wait(400);
  assert.equal(await asks(), null);
  await kept('Escape');
  // El idioma se cambió fuera (en el menú): al llegar pregunta, y se puede volver.
  await page.evaluate(() => localStorage.setItem('hortelano:lang', 'en'));
  await page.reload({ waitUntil: 'load' }); await title();
  assert.match(await asks(), /saved run in Spanish \(ARCADE as .+, battle 1 of 8\)\. If you switch to English, it will be deleted/);
  assert.deepEqual(await stored(), saved);
  await shot(page, 'idioma-pregunta-en');
  // Cerrar la página sin contestar tampoco la borra.
  await page.reload({ waitUntil: 'load' }); await title();
  assert.deepEqual(await stored(), saved);
  await reloaded(() => page.click('#lang-keep'));
  await kept('volver');
  // La partida recuperada funciona.
  await page.click('#resume-go');
  await until(page, (i) => i.block?.saves >= 1, 90000, 'seguir');
  await page.reload({ waitUntil: 'load' }); await title();
  // Otra pestaña la está jugando: aquí se cambia sin preguntar y no se borra.
  await page.click('#resume-go');
  await until(page, (i) => i.block?.saves >= 1, 90000, 'seguir');
  const second = await open('/mundo/?mundo=1', { context: ctx });
  await second.page.waitForSelector('.app[data-state="title"]'); await wait(800);
  await Promise.all([second.page.waitForNavigation({ waitUntil: 'load' }), second.page.click('#lang-switch button[lang="en"]')]);
  await wait(1500);
  assert.equal(await second.page.$eval('#lang-dialog', (d) => d.open), false);
  assert.ok(await stored());
  await second.page.close();
  await page.evaluate(() => localStorage.setItem('hortelano:lang', 'es'));
  await page.reload({ waitUntil: 'load' }); await title();
  await kept('otra pestaña');
  // Aceptar: se borra y cambia.
  await other('en'); await wait(400);
  await reloaded(() => page.click('#lang-drop'));
  assert.equal(await language(), 'en');
  assert.equal(await stored(), null);
  assert.equal(await asks(), null);
  assert.equal(await page.$eval('#play', (n) => n.hidden), false);
  assert.deepEqual(page.errors, []);
  await ctx.close();
});

await test('guardar', 'con el almacenamiento lleno o bloqueado se juega igual, sin guardar', async () => {
  const { page, ctx } = await open('/mundo/?mundo=1', {
    init: () => {
      indexedDB.open = () => { throw new DOMException('bloqueado', 'SecurityError'); };
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function setItem(k, v) { if (this === localStorage && window.hortelanoMundo) throw new DOMException('lleno', 'QuotaExceededError'); return set.call(this, k, v); };
    },
  });
  await play(page);
  await KEYS.down(page);
  await KEYS.down(page);
  for (let i = 0; i < 8 && !((await info(page)).block.saves >= 1); i += 1) await KEYS.a(page);
  await page.waitForSelector('#save-note:not([hidden])', { timeout: 15000 });
  await finish(page, { champion: 1, continued: 0, game: 100 });
  await wait(800);
  assert.equal((await info(page)).state, 'playing');
  assert.deepEqual(page.errors, []);
  await ctx.close();
});

await test('sellos', 'plata, oro, y plata después de oro; el guardado se borra al acabar esa partida', async () => {
  const { page, ctx } = await open('/mundo/?mundo=1', {});
  await play(page);
  const saved = await startRun(page, 2);
  const stamp = () => page.evaluate(() => JSON.parse(localStorage.getItem('hortelano:mundo:sellos'))?.sellos?.[5]?.sello ?? null);
  for (const [continued, game, expected] of [[1, 100, 'plata'], [0, 101, 'oro'], [1, 102, 'oro']]) {
    await finish(page, { champion: 5, continued, game });
    await wait(800);
    assert.equal(await stamp(), expected, `partida ${game}`);
  }
  // Lo guardado era de la partida de verdad: esas tres no se lo llevan. Se sigue y se acaba esa.
  await resume(page, saved);
  await finish(page, { champion: 6, continued: 0, game: saved.saved.game });
  await wait(800);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('.app[data-state="title"]');
  await wait(1200);
  assert.equal(await page.$$eval('.mundo-cara[data-sello="oro"]', (n) => n.length), 2);
  assert.equal(await page.$eval('#resume', (n) => n.hidden), true, 'acabada la partida, no queda guardada');
  await shot(page, 'sello-ganado');
  await ctx.close();
});

// --- Fallos que no pueden volver -----------------------------------------------------------------------------
/** Tapa la pestaña con otra, como al cambiar de app, y devuelve cómo destaparla. */
async function hide(ctx, page) {
  const other = await ctx.newPage();
  await other.goto('about:blank');
  await other.bringToFront();
  await page.waitForFunction(() => document.hidden, { polling: 100 });
  return async () => { await other.close(); await page.bringToFront(); };
}
const hasSession = (page) => page.waitForFunction(() => Boolean(window.hortelanoMundo?.session), { timeout: 60000, polling: 5 });
const stored = (page) => page.evaluate(() => new Promise((resolve) => {
  const open = indexedDB.open('hortelano-mundo');
  open.onsuccess = () => {
    const db = open.result;
    if (!db.objectStoreNames.length) return resolve(null);
    const all = db.transaction(db.objectStoreNames[0]).objectStore(db.objectStoreNames[0]).getAll();
    all.onsuccess = () => { const r = all.result[0]; resolve(r ? { game: r.game, wins: r.wins, saves: r.saves, mode: r.mode } : null); db.close(); };
  };
}));
const note = (page, id) => page.$eval(id, (n) => (n.hidden ? '' : n.textContent));
/** Escribe en el bloque de la memoria del juego: {desplazamiento: byte}. */
const poke = (page, fields) => page.evaluate((f) => {
  const heap = window.hortelanoMundo.emulator.getEmscriptenModule().HEAPU8;
  const words = new Uint32Array(heap.buffer, 0, heap.length >>> 2);
  const sig = new Uint32Array(new TextEncoder().encode('MUNDOCAMP-STATE1').buffer);
  for (let i = words.indexOf(sig[0]); i !== -1; i = words.indexOf(sig[0], i + 1)) {
    if (words[i + 1] !== sig[1] || words[i + 2] !== sig[2] || words[i + 3] !== sig[3]) continue;
    for (const [at, value] of Object.entries(f)) heap[i * 4 + Number(at)] = value;
  }
}, fields);
async function savedGame(options = {}) {
  const out = await open('/mundo/?mundo=1', options);
  await play(out.page);
  out.before = await startRun(out.page, 2);
  out.record = await stored(out.page);
  return out;
}
async function goOn(page) {
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#resume:not([hidden])', { timeout: 30000 });
  await page.click('#resume-go');
}

await test('fallos', 'ocultar la pestaña más de 3 min 30 s mientras se sigue no borra la partida', async () => {
  const { page, ctx, record } = await savedGame();
  await goOn(page);
  await hasSession(page);
  const show = await hide(ctx, page);
  await wait(230000);
  assert.deepEqual(await stored(page), record, 'oculta, lo guardado sigue');
  await show();
  await until(page, (i) => i.state === 'playing' && i.loading === false && i.block, 60000, 'la partida recuperada');
  assert.deepEqual(await stored(page), record);
  await ctx.close();
});

await test('fallos', 'un fallo al cargar no borra la partida, el aviso se queda y se puede reintentar', async () => {
  const { page, ctx, record } = await savedGame();
  await goOn(page);
  await hasSession(page);
  await page.evaluate(() => { window.hortelanoMundo.session.emu.loadState = () => Promise.reject(new Error('a propósito')); });
  await page.waitForSelector('.app[data-state="title"]', { timeout: 60000 });
  await wait(1000);
  assert.deepEqual(await stored(page), record);
  const text = await note(page, '#title-note');
  assert.ok(text, 'hay aviso');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await wait(1500);
  assert.equal(await note(page, '#title-note'), text, 'el foco no se lleva el aviso');
  await shot(page, 'no-recuperada');
  await page.click('#resume-go');
  await until(page, (i) => i.state === 'playing' && i.loading === false && i.block, 60000, 'al reintentar');
  await ctx.close();
});

await test('fallos', 'ocultar la pestaña 30 s al empezar una partida nueva: al volver guarda', async () => {
  const { page, ctx } = await open('/mundo/?mundo=1', {});
  await page.waitForSelector('.app[data-state="title"]');
  await page.click('#play');
  await hasSession(page);
  const show = await hide(ctx, page);
  await wait(30000);
  await show();
  await until(page, (i) => i.block, 60000, 'el menú');
  await wait(1500);
  await startRun(page, 2);
  assert.equal((await stored(page)).wins, 0);
  await ctx.close();
});

await test('fallos', 'si guardar falla se reintenta y se avisa; cuando vuelve a ir, guarda', async () => {
  const { page, ctx, record } = await savedGame();
  await page.evaluate(() => {
    const { emu } = window.hortelanoMundo.session;
    window.real = emu.saveState.bind(emu);
    window.tries = 0;
    emu.saveState = () => { window.tries += 1; return Promise.reject(new Error('a propósito')); };
  });
  await poke(page, { 32: record.saves + 1 });
  await page.waitForSelector('#save-note:not([hidden])', { timeout: 20000 });
  assert.equal(await page.evaluate(() => window.tries), 3);
  await page.evaluate(() => { window.hortelanoMundo.session.emu.saveState = window.real; });
  await poke(page, { 32: record.saves + 2 });
  await until(page, (i) => i.saved?.saves === record.saves + 2, 20000, 'el guardado');
  assert.equal(await note(page, '#save-note'), '');
  await ctx.close();
});

await test('fallos', 'tras A+B+Start+Select vuelve a leer el juego: guarda y da el sello', async () => {
  const { page, ctx } = await savedGame();
  const combo = ['x', 'z', 'Enter', 'ShiftRight'];
  for (const k of combo) await page.keyboard.down(k);
  await wait(800);
  for (const k of combo) await page.keyboard.up(k);
  await until(page, (i) => i.block && i.block.game === 0 && i.block.saves === 0, 30000, 'el menú tras reiniciar');
  await wait(1500);
  const done = await startRun(page, 1);
  await until(page, (i) => i.saved?.mode === 1, 20000, 'la Liga guardada');
  assert.equal((await stored(page)).mode, 1);
  await finish(page, { champion: 7, continued: 0, game: done.block.game });
  await wait(1000);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('hortelano:mundo:sellos'))?.sellos?.[7]?.sello ?? null), 'oro');
  await ctx.close();
});

await test('fallos', 'con localStorage, sessionStorage e IndexedDB bloqueados se juega sin guardar', async () => {
  const { page, ctx } = await open('/mundo/?mundo=1', {
    off: false,
    init: () => {
      for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) {
        Object.defineProperty(window, name, { configurable: true, get: () => { throw new DOMException('bloqueado', 'SecurityError'); } });
      }
    },
  });
  // Sin almacenamiento no se recuerda ?mundo=1, pero la dirección lo sigue diciendo.
  await play(page);
  await page.waitForSelector('#save-note:not([hidden])', { timeout: 15000 });
  await KEYS.down(page);
  await KEYS.a(page);
  assert.equal((await info(page)).state, 'playing');
  assert.deepEqual(page.errors, []);
  await ctx.close();
});

await test('fallos', 'dos pestañas: la segunda se entera de que la primera se cerró y no pisa lo guardado', async () => {
  for (const at of ['enseguida', 'tras unos segundos']) {
    const first = await open('/mundo/?mundo=1', {});
    const { ctx } = first;
    const second = await open('/mundo/?mundo=1', { context: ctx });
    await second.page.waitForSelector('.app[data-state="title"]');
    await first.page.bringToFront();
    await play(first.page);
    await startRun(first.page, 2);
    const record = await stored(first.page);
    await second.page.bringToFront();
    await first.page.close();
    if (at === 'enseguida') await second.page.click('#play').catch(() => {});
    await second.page.waitForSelector('#resume:not([hidden])', { timeout: 15000 });
    assert.deepEqual(await stored(second.page), record, at);
    await ctx.close();
  }
  // Jugando la segunda (sin guardar) cuando se cierra la primera: se le dice.
  const first = await open('/mundo/?mundo=1', {});
  await play(first.page);
  const second = await open('/mundo/?mundo=1', { context: first.ctx });
  await play(second.page);
  const before = await note(second.page, '#save-note');
  await first.page.close();
  await second.page.waitForFunction((b) => document.querySelector('#save-note').textContent !== b, { timeout: 15000 }, before);
  await first.ctx.close();
});

const DAILIES = ['dailygold', 'dailyred', 'dailysteven', 'dailycintia'];
await test('dailies', 'los cuatro dailies se abren y empiezan', async () => {
  for (const [index, id] of DAILIES.entries()) {
    const { page, ctx } = await menu('?mundo=1', {});
    const slots = await page.$$('.trainer-slot');
    assert.equal(slots.length, 4);
    // Un toque elige el entrenador y otro (o el único, si ya estaba elegido) abre su daily.
    const navigation = page.waitForNavigation();
    await slots[index].click();
    await wait(800);
    if (new URL(page.url()).pathname === '/shell/') await (await page.$$('.trainer-slot'))[index]?.click().catch(() => {});
    await navigation;
    await page.waitForSelector('#play:not([hidden])', { visible: true, timeout: 30000 });
    await page.click('#play');
    // Sin @ pregunta si se quiere salir en el ranking: aquí, sin ranking.
    await wait(1500);
    if (await page.$('#handle-dialog[open]')) {
      await page.click('#handle-without');
      await wait(1500);
      if (await page.$eval('.app', (n) => n.dataset.state === 'title')) await page.click('#play');
    }
    await page.waitForSelector('.app[data-state="playing"]', { timeout: 60000 });
    await wait(2000);
    assert.ok(await page.$('canvas.game-canvas'), id);
    assert.deepEqual(page.errors, [], id);
    await shot(page, `daily-${id}`);
    await ctx.close();
  }
});

await test('dailies', 'Hall of Fame, Pokédex, logros, estadísticas y copia del progreso, iguales con y sin extras.json', async () => {
  const stats = { wins: 1, losses: 0, winStreak: 1, dayStreak: 1, lastPlayed: '2026-12-01', lastResult: 'won', pending: null };
  const history = { v: 2, gameId: 'dailygold', days: { '2026-12-01': { result: 'won', end: 'battle', at: '2026-12-01T10:00:00.000Z', content: null, rom: null, team: null, teamSource: null, rival: null, pack: null } }, pending: null };
  const storage = { 'hortelano:dailygold:stats': JSON.stringify(stats), 'hortelano:dailygold:history': JSON.stringify(history) };
  const seen = [];
  for (const noExtras of [true, false]) {
    const { page, ctx } = await menu(noExtras ? '' : '?mundo=1', { storage, noExtras });
    const out = {};
    for (const view of ['hof', 'dex', 'ach', 'stats']) {
      await page.click(`[data-hof-view="${view}"]`);
      await wait(2500);
      out[view] = await page.$eval('dialog[open]', (n) => n.innerText);
      await page.keyboard.press('Escape');
      await wait(400);
    }
    await page.evaluate(() => {
      const create = URL.createObjectURL;
      URL.createObjectURL = (blob) => { void blob.text().then((t) => { window.copia = t; }); return create(blob); };
    });
    await page.click('#progress-export');
    await page.waitForFunction(() => window.copia, { timeout: 15000 });
    out.copia = JSON.parse(await page.evaluate(() => window.copia));
    delete out.copia.exportedAt;
    seen.push(out);
    await ctx.close();
  }
  assert.deepEqual(seen[1], seen[0]);
});

await test('sinred', 'tras la primera descarga se juega sin conexión', async () => {
  // El service worker solo se registra en táctil.
  const { page, ctx } = await open('/mundo/?mundo=1', { keepSw: true, size: 390 });
  await page.waitForSelector('.app[data-state="title"]');
  await page.waitForFunction(async () => Boolean((await navigator.serviceWorker.getRegistration())?.active), { timeout: 30000 });
  await page.reload({ waitUntil: 'load' });
  await play(page);
  await wait(3000);
  server.kill();
  await wait(1000);
  // Sin servidor, cada intento de red tarda en fallar (en Windows, unos 2 s): se espera a la portada, no a «load».
  await page.reload({ waitUntil: 'domcontentloaded' });
  await play(page);
  await startRun(page, 2, TOUCH);
  await shot(page, 'sin-conexion');
  await ctx.close();
  server = serve();
});

await browser.close();
server.kill();
const fromGame = outside.filter((o) => o.from.startsWith('/mundo') && /workers\.dev|ranking/.test(o.url));
await test('', 'la página del juego no ha pedido nada al ranking', () => assert.deepEqual(fromGame, []));
console.log(`peticiones a fuera (ninguna sale: Chrome no las resuelve): ${outside.length}; desde mundo/ al ranking: ${fromGame.length}`);
console.log(`mundo-browser: ${ok} bien, ${failed} mal.`);
process.exit(failed ? 1 : 0);
