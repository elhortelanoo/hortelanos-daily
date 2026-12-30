// Los intentos en la pantalla de juego, en Chrome real: ganar, perder, salir, recargar, sin red, la pregunta
// del @, «ya has jugado», un servidor antiguo y lo que no debe enviar nada.
// El Worker es un doble en memoria (nunca se toca el de verdad) y el emulador y la lectura del estado del
// combate se sustituyen AQUÍ, interceptando esos dos módulos: en el juego no hay ningún atajo.
// Necesita puppeteer-core y Chrome:  npm i --no-save puppeteer-core ; CHROME_PATH=<chrome> npm run test:intentos-browser
// Con INTENTOS_SHOTS=<carpeta> guarda además las capturas. INTENTOS_SOLO=<texto> corre solo los que lo lleven.
// INTENTOS_PARTE=1/3 corre un caso de cada tres: con otro INTENTOS_TEST_PORT, las partes van a la vez.
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const CHROME = process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((c) => existsSync(c));
if (!CHROME) { console.error('No encuentro Chrome: define CHROME_PATH.'); process.exit(2); }
const PORT = Number(process.env.INTENTOS_TEST_PORT || 8799);
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.INTENTOS_SHOTS || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ONLY = process.env.INTENTOS_SOLO || '';
const [PART, PARTS] = (process.env.INTENTOS_PARTE || '1/1').split('/').map(Number);
let turn = 0;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const SIZES = {
  pc: { width: 1366, height: 768, touch: false },
  ancho: { width: 1440, height: 900, touch: false },
  390: { width: 390, height: 844, touch: true },
  360: { width: 360, height: 740, touch: true },
  horizontal: { width: 844, height: 390, touch: true },
};
const PHASE = { EXPLORING: 0, BATTLE: 1, FINISHED: 3 };
const GAMES = ['dailygold', 'dailyred', 'dailysteven', 'dailycintia'];
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS' };

// --- Lo que se sustituye --------------------------------------------------------------------------

// Un emulador que solo pinta rayas: no ejecuta nada.
const FAKE_EMULATOR = `export const Nostalgist = { async launch({ element }) {
  element.width = 240; element.height = 160;
  const ctx = element.getContext('2d');
  const paint = () => ['#3a7d44', '#9bd17a', '#e8f0c0', '#4a90d9'].forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect(0, i * 40, 240, 40); });
  paint();
  const timer = setInterval(paint, 50);
  return {
    exit: () => { clearInterval(timer); element.remove(); }, pause() {}, resume() {}, pressDown() {}, pressUp() {}, sendCommand() {},
    getStatus: () => 'running', getEmscriptenModule: () => ({}),
    saveState: async () => { throw new Error('sin memoria'); },
  };
} };`;

// El protocolo de verdad, salvo que el estado del combate lo pone el test en window.__combate.
const PROTOCOL = 'dailymax-conf-v1+status-v1.js';
const FAKE_PROTOCOL = readFileSync(`${ROOT}/runner/protocols/${PROTOCOL}`, 'utf8')
  .replace('export function createGameLink(', 'function realGameLink(')
  + '\nexport function createGameLink() { return () => window.__combate ?? null; }\n';

/** Doble del Worker. `net`: 'ok' | 'sin-red' | 'antiguo'. */
function fakeWorker() {
  const w = {
    net: 'ok',
    log: [], // { path, body }
    attempts: new Map(), // juego|fecha|modo → cuerpo de /attempt
    wins: new Map(),
    played: false, // check y /attempt contestan «ya jugado»
    identity: [200, null],
    delayCheck: 0,
    day: { streak: 0, best_streak: 4, wins: 3, fights: 40, cut_streak: 0 },
    horte: { attempted: true, published: true, result: 'lost', turns: 19, alive_count: 0, rivals_down: 4, better: 27 },
  };
  w.sent = (path) => w.log.filter((c) => c.path === path);
  w.real = () => w.sent('/attempt').filter((c) => !c.body.check);
  w.reply = (path, body, query) => {
    const key = body && `${body.game_id}|${body.play_date}|${body.mode ?? 'daily'}`;
    if (path === '/health') return [200, { ok: true, games: GAMES }];
    if (path.startsWith('/ranking')) return [200, { entries: [] }];
    if (path === '/horte') return [200, { game_id: query.get('game'), play_date: query.get('date'), ...w.horte }];
    if (path === '/identity') {
      return w.identity[0] === 200
        ? [200, { ok: true, instagram: body.instagram, created: true, changed: false, renames_left: 2 }]
        : w.identity;
    }
    if (w.net === 'antiguo' && path.startsWith('/attempt')) return [404, { error: 'not_found' }];
    if (path === '/attempt') {
      if (w.played) return [409, { error: 'already_played' }];
      if (body.check) return [200, { ok: true, check: true }];
      w.attempts.set(key, body);
      return [201, { ok: true, already: false, ranked: Boolean(body.instagram), counted: true }];
    }
    if (path === '/attempt/finish') {
      if (!w.attempts.has(key)) return [404, { error: 'attempt_missing' }];
      return [200, { ok: true, already: false, day: w.day }];
    }
    if (path === '/win') {
      if (w.net !== 'antiguo' && body.attempt_id && !w.attempts.has(key)) return [409, { error: 'attempt_missing' }];
      const already = w.wins.has(key);
      w.wins.set(key, body);
      return [already ? 200 : 201, { ok: true, already, rank: 3, entries: [], ...(w.net === 'antiguo' ? {} : { day: w.day }) }];
    }
    return [404, { error: 'not_found' }];
  };
  return w;
}

const server = spawn(process.execPath, ['scripts/serve.mjs'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  // La red de seguridad: aunque algo se escapara de la interceptación, el Worker de verdad no se resuelve.
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--host-resolver-rules=MAP *.workers.dev 127.0.0.1:1'],
});
let ok = 0;
let failed = 0;

/** Un navegador limpio (con su localStorage) y su Worker. `tab()` abre pestañas en él. */
async function session({ size = 'pc', lang = 'es', handle = 'me.player', orderTip = false, ua = null, store = {} } = {}) {
  const ctx = await browser.createBrowserContext();
  const worker = fakeWorker();
  const errors = [];
  const sz = SIZES[size];
  const s = { ctx, worker, errors, size, lang };

  s.tab = async (path = '/runner/?game=dailygold') => {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    if (ua) await page.setUserAgent(ua);
    await page.setViewport({ width: sz.width, height: sz.height, isMobile: sz.touch, hasTouch: sz.touch, deviceScaleFactor: sz.touch ? 2 : 1 });
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await page.setBypassServiceWorker(true);
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      const url = new URL(req.url());
      const js = (body) => req.respond({ status: 200, contentType: 'text/javascript; charset=utf-8', body });
      if (url.hostname.endsWith('.workers.dev')) {
        if (worker.net === 'sin-red') return req.abort();
        if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: CORS });
        const body = req.postData() ? JSON.parse(req.postData()) : null;
        worker.log.push({ path: url.pathname, body });
        const [status, data] = worker.reply(url.pathname, body, url.searchParams);
        const answer = () => req.respond({ status, contentType: 'application/json', headers: CORS, body: JSON.stringify(data) }).catch(() => {});
        if (body?.check && worker.delayCheck) return setTimeout(answer, worker.delayCheck);
        return answer();
      }
      if (url.pathname.endsWith('/runner/vendor/nostalgist.js')) return js(FAKE_EMULATOR);
      if (decodeURIComponent(url.pathname).endsWith(`/runner/protocols/${PROTOCOL}`)) return js(FAKE_PROTOCOL);
      if (/^http/.test(url.protocol) && url.origin !== BASE) return req.abort();
      return req.continue();
    });
    await page.evaluateOnNewDocument((l, me, tip, extra) => {
      if (localStorage.getItem('test:ready')) return;
      localStorage.setItem('test:ready', '1');
      localStorage.setItem('hortelano:lang', l);
      if (me) localStorage.setItem('hortelano:player:instagram', me);
      if (!tip) localStorage.setItem('hortelano:order-tip', 'never');
      for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v);
    }, lang, handle, orderTip, store);
    await page.goto(`${BASE}${path}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.hortelano && document.getElementById('game-title').textContent !== '…', { timeout: 20000 });
    await page.evaluate(() => document.fonts.ready);
    return page;
  };
  s.shot = async (page, name, options = {}) => {
    if (!SHOTS) return;
    await wait(250);
    await page.screenshot({ path: `${SHOTS}/${name}-${size}-${lang}.png`, ...options });
  };
  return s;
}

async function test(name, options, fn) {
  if (ONLY && !name.includes(ONLY)) return;
  turn += 1;
  if (turn % PARTS !== PART % PARTS) return;
  const s = await session(options);
  try {
    await fn(s);
    assert.deepEqual(s.errors, [], 'errores en la página');
    ok += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FALLO ${name}\n`, err.message, s.errors, s.worker.log.map((c) => `${c.path}${c.body?.check ? '?check' : ''} ${c.body?.result ?? ''}`));
  } finally {
    await s.ctx.close();
  }
}

// --- Pasos ----------------------------------------------------------------------------------------

const state = (page) => page.$eval('.app', (a) => a.dataset.state);
const inState = (page, name, timeout = 20000) => page.waitForFunction((n) => document.querySelector('.app').dataset.state === n, { timeout }, name);
const combate = (page, phase, result = 0, mode = 0) => page.evaluate((v) => { window.__combate = v; }, { phase, result, mode });
const visible = (page, sel) => page.$eval(sel, (n) => Boolean(n.offsetParent || n.getClientRects().length) && !n.closest('[hidden]')).catch(() => false);
const textOf = (page, sel) => page.$eval(sel, (n) => n.textContent.replace(/\s+/g, ' ').trim());
const isOpen = (page, id) => page.$eval(`#${id}`, (d) => d.open);
const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('hortelano:attempts') ?? '{}').entries ?? {});

async function until(check, label, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await wait(50);
  }
  throw new Error(`no llegó: ${label}`);
}

async function play(page) {
  await page.click('#play');
  await inState(page, 'playing');
}

async function fight(s, page) {
  await combate(page, PHASE.BATTLE);
  await until(() => s.worker.real().length > 0 || s.worker.net !== 'ok', '/attempt');
}

async function finish(page, result) {
  await combate(page, PHASE.FINISHED, result);
  await inState(page, 'title');
}

const won = (page) => finish(page, 1);
const lost = (page) => finish(page, 2);

// --- Casos ----------------------------------------------------------------------------------------

await test('ganar: un intento, un /win con él y la frase y Horte en la portada', {}, async (s) => {
  const page = await s.tab();
  await play(page);
  await fight(s, page);
  await won(page);
  await until(() => s.worker.sent('/win').length === 1, '/win');
  const [attempt] = s.worker.real();
  const [win] = s.worker.sent('/win');
  assert.equal(attempt.body.instagram, 'me.player');
  assert.equal(win.body.attempt_id, attempt.body.attempt_id);
  assert.equal(win.body.play_date, attempt.body.play_date);
  await until(async () => (await textOf(page, '#played-phrase')).includes('Solo 3'), 'la frase');
  await until(async () => (await visible(page, '#versus-open')) || (await visible(page, '#played-versus')), 'Tú contra Horte');
  await wait(2500);
  await page.reload({ waitUntil: 'load' });
  await until(async () => (await textOf(page, '#played-phrase')).includes('Solo 3'), 'la frase al recargar');
  assert.equal(s.worker.sent('/win').length, 1, 'sin doble envío');
  assert.equal(s.worker.real().length, 1);
});

await test('perder: /attempt/finish lost una vez y sin /win', {}, async (s) => {
  s.worker.day = { streak: 7, best_streak: 9, wins: 1, fights: 30, cut_streak: 0 };
  const page = await s.tab();
  await play(page);
  await fight(s, page);
  await lost(page);
  await until(() => s.worker.sent('/attempt/finish').length === 1, 'finish');
  assert.equal(s.worker.sent('/attempt/finish')[0].body.result, 'lost');
  assert.equal(s.worker.sent('/win').length, 0);
  await until(async () => (await textOf(page, '#played-phrase')).includes('7'), 'la frase de la racha');
});

await test('salir del combate: left', {}, async (s) => {
  const page = await s.tab();
  await play(page);
  await fight(s, page);
  await combate(page, PHASE.EXPLORING);
  await inState(page, 'title');
  await until(() => s.worker.sent('/attempt/finish').length === 1, 'finish');
  assert.equal(s.worker.sent('/attempt/finish')[0].body.result, 'left');
});

await test('recargar a mitad: al volver se cierra como abandonado', {}, async (s) => {
  const page = await s.tab();
  await play(page);
  await fight(s, page);
  await page.evaluate(() => { // como si hubiera pasado el margen del latido
    const data = JSON.parse(localStorage.getItem('hortelano:attempts'));
    for (const e of Object.values(data.entries)) e.seen -= 60_000;
    localStorage.setItem('hortelano:attempts', JSON.stringify(data));
  });
  await page.reload({ waitUntil: 'load' });
  await until(() => s.worker.sent('/attempt/finish').length === 1, 'finish');
  assert.equal(s.worker.sent('/attempt/finish')[0].body.result, 'left');
});

await test('página restaurada (bfcache): se recarga solo si la pelea ya se dio por dejada', {}, async (s) => {
  const page = await s.tab();
  await play(page);
  await fight(s, page);
  const restore = () => page.evaluate(() => {
    window.__misma = true;
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  await restore();
  await wait(1000);
  assert.equal(await state(page), 'playing', 'una pelea viva sigue');
  assert.equal(await page.evaluate(() => window.__misma), true);
  await page.evaluate(() => { // otra pestaña o el menú la cerró como abandonada
    const data = JSON.parse(localStorage.getItem('hortelano:attempts'));
    for (const e of Object.values(data.entries)) e.result = { outcome: 'left' };
    localStorage.setItem('hortelano:attempts', JSON.stringify(data));
  });
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), restore()]);
  await inState(page, 'title');
  assert.equal(await page.evaluate(() => window.__misma), undefined);
});

await test('una segunda pestaña no cierra la pelea de la primera', {}, async (s) => {
  const first = await s.tab();
  await play(first);
  await fight(s, first);
  const second = await s.tab();
  await wait(1500);
  assert.equal(s.worker.sent('/attempt/finish').length, 0);
  await first.bringToFront();
  await won(first);
  await until(() => s.worker.sent('/win').length === 1, '/win');
  await wait(1000);
  assert.equal(s.worker.sent('/attempt/finish').length, 0);
  await second.close();
});

await test('cerrar la página justo al ganar: la victoria sale al volver a abrir, una vez', {}, async (s) => {
  const page = await s.tab();
  await play(page);
  await fight(s, page);
  await combate(page, PHASE.FINISHED, 1);
  await until(async () => Object.values(await saved(page)).some((e) => e.result?.outcome === 'won'), 'guardada');
  await page.close();
  assert.equal(s.worker.sent('/win').length, 0, 'aún estaba leyendo los datos');
  const again = await s.tab();
  await until(() => s.worker.sent('/win').length === 1, '/win al volver');
  await wait(1500);
  await again.reload({ waitUntil: 'load' });
  await wait(1500);
  assert.equal(s.worker.sent('/win').length, 1);
  assert.equal(s.worker.sent('/attempt/finish').length, 0);
});

await test('cerrar justo al ganar y abrir solo el menú: también sale', {}, async (s) => {
  const page = await s.tab();
  await play(page);
  await fight(s, page);
  await combate(page, PHASE.FINISHED, 1);
  await until(async () => Object.values(await saved(page)).some((e) => e.result), 'guardada');
  await page.close();
  const menu = await s.ctx.newPage();
  await menu.setRequestInterception(true);
  menu.on('request', (req) => {
    const url = new URL(req.url());
    if (url.hostname.endsWith('.workers.dev')) {
      if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: CORS });
      const body = req.postData() ? JSON.parse(req.postData()) : null;
      s.worker.log.push({ path: url.pathname, body });
      const [status, data] = s.worker.reply(url.pathname, body, url.searchParams);
      return req.respond({ status, contentType: 'application/json', headers: CORS, body: JSON.stringify(data) });
    }
    if (/^http/.test(url.protocol) && url.origin !== BASE) return req.abort();
    return req.continue();
  });
  await menu.goto(`${BASE}/shell/`, { waitUntil: 'load' });
  await until(() => s.worker.sent('/win').length === 1, '/win desde el menú');
});

await test('la red se cae antes de ganar: no frena el juego, avisa y sale al volver', {}, async (s) => {
  const page = await s.tab();
  await play(page);
  await fight(s, page);
  s.worker.net = 'sin-red';
  await won(page);
  await until(async () => (await textOf(page, '#rank-note')).includes('guardada'), 'aviso de pendiente');
  await s.shot(page, 'aviso-victoria-guardada');
  s.worker.net = 'ok';
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await until(() => s.worker.sent('/win').length === 1, '/win');
  await until(async () => (await textOf(page, '#rank-note')).includes('ya está en el ranking'), 'aviso de publicada');
  await wait(1000);
  assert.equal(s.worker.sent('/win').length, 1);
});

await test('sin red todo el combate: se juega igual y se dice que no contará', {}, async (s) => {
  const page = await s.tab();
  s.worker.net = 'sin-red';
  await play(page);
  await combate(page, PHASE.BATTLE);
  await wait(500);
  await won(page);
  s.worker.net = 'ok';
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await until(async () => (await textOf(page, '#rank-note')).includes('no contará'), 'aviso', 20000);
  assert.equal(s.worker.wins.size, 0);
  await s.shot(page, 'aviso-sin-inicio');
});

await test('servidor antiguo: la victoria llega a /win sin attempt_id', {}, async (s) => {
  s.worker.net = 'antiguo';
  const page = await s.tab();
  await play(page);
  await combate(page, PHASE.BATTLE);
  await until(() => s.worker.real().length > 0, '/attempt');
  await wait(300);
  await won(page);
  await until(() => s.worker.sent('/win').length === 1, '/win');
  assert.equal(s.worker.sent('/win')[0].body.attempt_id, undefined);
  assert.equal(await visible(page, '#rank-note'), false);
  assert.equal(await visible(page, '#played-phrase'), false);
});

await test('sin @: la pregunta sale una vez al día entre dailies, y «¿Quién sale primero?» después', { handle: '', orderTip: true }, async (s) => {
  const page = await s.tab();
  await page.click('#play');
  await until(() => isOpen(page, 'handle-dialog'), 'la pregunta');
  assert.equal(await state(page), 'title', 'antes de cargar nada');
  assert.equal(await visible(page, '#order-tip'), false);
  await s.shot(page, 'pregunta-arroba');
  await page.click('#handle-without');
  await inState(page, 'playing');
  await page.waitForSelector('#order-tip:not([hidden])');
  assert.equal(await isOpen(page, 'handle-dialog'), false);
  await page.click('#order-tip-ok');
  await combate(page, PHASE.BATTLE);
  await until(() => s.worker.real().length === 1, '/attempt anónimo');
  assert.equal(s.worker.real()[0].body.instagram, undefined);
  await won(page);
  await until(() => s.worker.sent('/attempt/finish').length === 1, 'finish anónimo');
  assert.equal(s.worker.sent('/win').length, 0);
  const red = await s.tab('/runner/?game=dailyred');
  await red.click('#play');
  await wait(400);
  assert.equal(await isOpen(red, 'handle-dialog'), false, 'ya salió hoy');
  assert.equal(s.worker.sent('/attempt').filter((c) => c.body.check).length, 0);
});

await test('«No volver a mostrar» y Escape', { handle: '' }, async (s) => {
  const page = await s.tab();
  await page.click('#play');
  await until(() => isOpen(page, 'handle-dialog'), 'la pregunta');
  await page.click('#handle-never');
  await page.keyboard.press('Escape');
  await wait(200);
  assert.equal(await state(page), 'title', 'Escape no empieza la partida');
  assert.equal(await page.evaluate(() => localStorage.getItem('hortelano:ranking-ask')), 'never');
});

await test('a quien dijo que no en el menú no se le pregunta', { handle: '', store: { 'hortelano:player:instagram-declined': '1' } }, async (s) => {
  const page = await s.tab();
  await play(page);
  assert.equal(await isOpen(page, 'handle-dialog'), false);
});

await test('poner el @ en la pregunta: se guarda y empieza la partida', { handle: '' }, async (s) => {
  const page = await s.tab();
  await page.click('#play');
  await until(() => isOpen(page, 'handle-dialog'), 'la pregunta');
  await page.click('#handle-add');
  await page.type('#handle-input', 'mal escrito!');
  await page.click('#handle-save');
  assert.ok((await textOf(page, '#handle-status')).length > 0);
  await page.$eval('#handle-input', (n) => { n.value = ''; });
  await page.type('#handle-input', 'Nueva.Persona');
  await s.shot(page, 'pregunta-arroba-escribir');
  await page.click('#handle-save');
  await inState(page, 'playing');
  assert.equal(await page.evaluate(() => localStorage.getItem('hortelano:player:instagram')), 'nueva.persona');
  assert.deepEqual(await saved(page), {}, 'no toca el intento');
  await fight(s, page);
  assert.equal(s.worker.real()[0].body.instagram, 'nueva.persona');
});

await test('@ ya registrado y sin red al guardar: se dice y se puede jugar sin ranking', { handle: '' }, async (s) => {
  s.worker.identity = [409, { error: 'instagram_taken' }];
  const page = await s.tab();
  await page.click('#play');
  await until(() => isOpen(page, 'handle-dialog'), 'la pregunta');
  await page.click('#handle-add');
  await page.type('#handle-input', 'otra.persona');
  await page.click('#handle-save');
  await until(async () => (await textOf(page, '#handle-status')).includes('ya está registrado'), 'error');
  await s.shot(page, 'pregunta-arroba-ocupado');
  s.worker.net = 'sin-red';
  await page.click('#handle-save');
  await until(async () => (await textOf(page, '#handle-status')).includes('No hay conexión'), 'sin red');
  assert.equal(await page.evaluate(() => localStorage.getItem('hortelano:player:instagram')), null);
  await page.click('#handle-skip');
  await inState(page, 'playing');
});

await test('navegador de otra app: avisa antes de pedir el @', { size: '390', handle: '', ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0' }, async (s) => {
  const page = await s.tab();
  await page.click('#play');
  await until(() => isOpen(page, 'handle-dialog'), 'la pregunta');
  await page.click('#handle-add');
  assert.equal(await visible(page, '#handle-inapp-copy'), true);
  await s.shot(page, 'pregunta-arroba-otra-app');
  await page.click('#handle-inapp-stay');
  assert.equal(await visible(page, '#handle-input'), true);
});

await test('ya jugado, antes de cargar: Volver no gasta nada; Pelear igualmente juega', {}, async (s) => {
  s.worker.played = true;
  const page = await s.tab();
  await until(() => s.worker.sent('/attempt').length === 1, 'check al pintar la portada');
  await wait(300);
  await page.click('#play');
  await until(() => isOpen(page, 'played-dialog'), 'el aviso');
  assert.equal(await state(page), 'title');
  await s.shot(page, 'ya-jugado');
  await page.click('#played-back');
  await wait(200);
  assert.equal(await state(page), 'title');
  assert.deepEqual(await saved(page), {});
  await page.click('#play');
  await until(() => isOpen(page, 'played-dialog'), 'el aviso otra vez');
  await page.click('#played-fight');
  await inState(page, 'playing');
  await combate(page, PHASE.BATTLE);
  await wait(800);
  assert.equal(await visible(page, '#rank-note'), false, 'ya lo sabe: no se le repite');
  await won(page);
  await wait(1500);
  assert.equal(s.worker.sent('/win').length, 0);
  assert.equal(s.worker.sent('/attempt').filter((c) => c.body.check).length, 1, 'un solo check');
});

await test('ya jugado, la respuesta llega cargando: avisa antes de lanzar el emulador', {}, async (s) => {
  s.worker.played = true;
  s.worker.delayCheck = 250;
  const page = await s.tab();
  // Se pulsa antes de que conteste; la ROM tarda en bajar más que la respuesta.
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      if (String(input).includes('/rom/')) await new Promise((r) => setTimeout(r, 1500));
      return original(input, init);
    };
  });
  await page.click('#play');
  await until(() => isOpen(page, 'played-dialog'), 'el aviso', 20000);
  assert.equal(await state(page), 'loading');
  assert.equal(await page.$('.game-canvas'), null);
  await page.click('#played-back');
  await inState(page, 'title');
});

await test('ya jugado, la respuesta llega tarde: aviso al empezar el combate, sin bloquear', {}, async (s) => {
  s.worker.played = true;
  s.worker.delayCheck = 60_000;
  const page = await s.tab();
  await play(page);
  await combate(page, PHASE.BATTLE);
  await until(async () => (await textOf(page, '#rank-note')).includes('no contará'), 'la nota');
  assert.equal(await isOpen(page, 'played-dialog'), false);
  await s.shot(page, 'ya-jugado-tarde-jugando');
});

await test('Modo Chill: intento en su modo, /attempt/finish y ni /win ni pregunta', { handle: '' }, async (s) => {
  const page = await s.tab();
  await page.click('.mode-option[data-mode="lloron"]');
  await play(page);
  assert.equal(await isOpen(page, 'handle-dialog'), false);
  await combate(page, PHASE.BATTLE, 0, 1);
  await until(() => s.worker.real().length === 1, '/attempt');
  assert.equal(s.worker.real()[0].body.mode, 'lloron');
  await combate(page, PHASE.FINISHED, 1, 1);
  await inState(page, 'title');
  await until(() => s.worker.sent('/attempt/finish').length === 1, 'finish');
  assert.equal(s.worker.sent('/attempt/finish')[0].body.result, 'won');
  assert.equal(s.worker.sent('/win').length, 0);
});

const sends = (w) => w.log.filter((c) => ['/attempt', '/attempt/finish', '/win', '/identity'].includes(c.path));

await test('práctica (?seed=): ni pregunta ni envíos', { handle: '' }, async (s) => {
  const page = await s.tab('/runner/?game=dailygold&seed=12345');
  await play(page);
  assert.equal(await isOpen(page, 'handle-dialog'), false);
  await combate(page, PHASE.BATTLE);
  await wait(500);
  await combate(page, PHASE.FINISHED, 1);
  await wait(2500);
  assert.deepEqual(sends(s.worker), []);
  assert.deepEqual(await saved(page), {});
});

await test('práctica con @: tampoco', {}, async (s) => {
  const page = await s.tab('/runner/?game=dailygold&seed=12345');
  await play(page);
  await combate(page, PHASE.BATTLE);
  await wait(500);
  assert.deepEqual(sends(s.worker), []);
  await combate(page, PHASE.FINISHED, 1);
  await wait(2500);
  // Al acabar vuelve a la portada del día: ahí sí se pregunta (check), pero no sale nada de la práctica.
  assert.deepEqual(sends(s.worker).filter((c) => !c.body.check), []);
  assert.deepEqual(await saved(page), {});
});

await test('victoria simulada (?simulate=1): no envía ni guarda intentos', {}, async (s) => {
  const page = await s.tab('/runner/?game=dailygold&simulate=1');
  await page.waitForFunction(() => window.hortelano.simulateDailyWin);
  const before = sends(s.worker).filter((c) => !c.body.check).length;
  await page.evaluate(() => window.hortelano.simulateDailyWin());
  await wait(2500);
  assert.equal(sends(s.worker).filter((c) => !c.body.check).length, before);
  assert.deepEqual(await saved(page), {});
});

await test('táctil: la pantalla completa se pide al pulsar lo que empieza la partida', { size: '390', handle: '' }, async (s) => {
  const page = await s.tab();
  const full = () => page.evaluate(() => Boolean(document.fullscreenElement) || document.getElementById('console').classList.contains('is-fs'));
  await page.click('#play');
  await until(() => isOpen(page, 'handle-dialog'), 'la pregunta');
  assert.equal(await full(), false, 'la pregunta no va a pantalla completa');
  await page.click('#handle-without');
  await inState(page, 'playing');
  await until(full, 'pantalla completa');
});

// --- Capturas en los dos idiomas y todos los tamaños ----------------------------------------------

if (SHOTS) {
  for (const lang of ['es', 'en']) {
    for (const size of ['pc', 'ancho', '390', '360', 'horizontal']) {
      await test(`capturas ${size} ${lang}: pregunta y ya jugado`, { size, lang, handle: '' }, async (s) => {
        const page = await s.tab();
        await s.shot(page, '00-portada');
        await page.click('#play');
        await until(() => isOpen(page, 'handle-dialog'), 'la pregunta');
        await s.shot(page, '01-pregunta');
        await page.click('#handle-add');
        await page.type('#handle-input', 'nueva.persona');
        await s.shot(page, '02-pregunta-escribir');
        s.worker.identity = [409, { error: 'instagram_taken' }];
        await page.click('#handle-save');
        await wait(500);
        await s.shot(page, '03-pregunta-ocupado');
      });
      await test(`capturas ${size} ${lang}: portada tras ganar y avisos`, { size, lang }, async (s) => {
        const page = await s.tab();
        s.worker.played = false;
        await play(page);
        await fight(s, page);
        s.worker.net = 'sin-red';
        await won(page);
        await wait(2500);
        if (await isOpen(page, 'card-modal')) await page.click('#card-modal-close');
        await s.shot(page, '04-aviso-pendiente', { fullPage: false });
        s.worker.net = 'ok';
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await until(() => s.worker.sent('/win').length === 1, '/win');
        await wait(800);
        await page.click('#rank-note-close').catch(() => {});
        await until(async () => (await visible(page, '#versus-open')) || (await visible(page, '#played-versus')), 'Horte');
        await wait(500);
        await s.shot(page, '05-portada-ganada');
        if (size === '390' || size === '360') await s.shot(page, '05b-portada-ganada-entera', { fullPage: true });
        if (await visible(page, '#versus-open')) {
          await page.click('#versus-open');
          await s.shot(page, '06-horte-dialogo');
        }
      });
      await test(`capturas ${size} ${lang}: ya jugado y jugando`, { size, lang }, async (s) => {
        s.worker.played = true;
        const page = await s.tab();
        await wait(600);
        await page.click('#play');
        await until(() => isOpen(page, 'played-dialog'), 'el aviso');
        await s.shot(page, '07-ya-jugado');
        await page.evaluate(() => sessionStorage.clear());
        s.worker.delayCheck = 60_000;
        const late = await s.tab('/runner/?game=dailyred');
        s.worker.played = true;
        await late.click('#play');
        await inState(late, 'playing');
      });
      await test(`capturas ${size} ${lang}: aviso durante el combate`, { size, lang }, async (s) => {
        s.worker.played = true;
        s.worker.delayCheck = 60_000;
        const page = await s.tab();
        await play(page);
        await combate(page, PHASE.BATTLE);
        await wait(800);
        await s.shot(page, '08-aviso-jugando');
      });
    }
  }
}

await browser.close();
server.kill();
console.log(`intentos-browser: ${ok} ok, ${failed} fallos`);
process.exit(failed ? 1 : 0);
