// El marcador en Chrome real: la tira del menú (sin mover nada), su panel, «Tú contra Horte» y el @ desde
// el menú. El Worker es inventado y está interceptado: nada sale de aquí, nunca se toca el de verdad.
// Necesita puppeteer-core y Chrome:  npm i --no-save puppeteer-core ; CHROME_PATH=<chrome> npm run test:marcador-browser
// Con MARCADOR_SHOTS=<carpeta> guarda además las capturas.
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const CHROME = process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((c) => existsSync(c));
if (!CHROME) { console.error('No encuentro Chrome: define CHROME_PATH.'); process.exit(2); }
const PORT = Number(process.env.MARCADOR_TEST_PORT || 8798);
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.MARCADOR_SHOTS || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const SIZES = [
  { name: '1149', width: 1149, height: 749, touch: false },
  { name: '1366', width: 1366, height: 768, touch: false },
  { name: '1440', width: 1440, height: 900, touch: false },
  { name: '390', width: 390, height: 844, touch: true },
  { name: '360', width: 360, height: 740, touch: true },
];
const size = (name) => SIZES.find((s) => s.name === name);
const GAMES = ['dailygold', 'dailyred', 'dailysteven', 'dailycintia'];
const pad = (n) => String(n).padStart(2, '0');
const NOW = new Date();
const TODAY = `${NOW.getFullYear()}-${pad(NOW.getMonth() + 1)}-${pad(NOW.getDate())}`;

const counts = (rivals, players, extra = {}) => ({ fights: rivals + players, rivals, players, fighting: 0, losses: rivals, lefts: 0, streak: 0, best_streak: 0, best_turns: null, perfect: 0, ...extra });
const sum = (games) => Object.values(games).reduce((t, g) => ({ fights: t.fights + g.fights, rivals: t.rivals + g.rivals, players: t.players + g.players, fighting: t.fighting + g.fighting, people: t.people + Math.ceil((g.rivals + g.players) * 0.4) }), { fights: 0, rivals: 0, players: 0, fighting: 0, people: 0 });
const view = (today, all, hardest = null) => ({ today: sum(today), games: today, all_time: { ...sum(all), people: undefined, games: all, hardest_day: hardest } });
function board(today, { all = today, chill = {}, chillAll = chill, hardest = null } = {}) {
  const fill = (games) => Object.fromEntries(GAMES.map((id) => [id, games[id] ?? counts(0, 0)]));
  return { date: TODAY, ...view(fill(today), fill(all), hardest), chill: view(fill(chill), fill(chillAll)) };
}
const FULL = board({
  dailygold: counts(96, 8, { fighting: 2, streak: 12, best_streak: 31, best_turns: 14, perfect: 1 }),
  dailyred: counts(44, 16, { streak: 0, best_streak: 9, best_turns: 11, perfect: 4 }),
  dailysteven: counts(71, 3, { fighting: 1, streak: 42, best_streak: 42, best_turns: 22 }),
  dailycintia: counts(101, 1, { streak: 57, best_streak: 57, best_turns: 31 }),
}, {
  all: {
    dailygold: counts(4210, 388, { best_streak: 77, best_turns: 9, perfect: 41 }),
    dailyred: counts(2980, 611, { best_streak: 33, best_turns: 8, perfect: 102 }),
    dailysteven: counts(3302, 140, { best_streak: 120, best_turns: 15, perfect: 6 }),
    dailycintia: counts(1502, 39, { best_streak: 88, best_turns: 18, perfect: 2 }),
  },
  hardest: { game_id: 'dailysteven', fights: 122, players: 2 },
  chill: { dailyred: counts(9, 14), dailycintia: counts(3, 1) },
  chillAll: { dailyred: counts(210, 388), dailycintia: counts(130, 41), dailygold: counts(77, 60) },
});
// Los números más anchos: cinco cifras en los dos lados y en el histórico.
const WIDE = board({ dailygold: counts(23456, 12345, { streak: 12345, best_streak: 12345, best_turns: 255, perfect: 12345 }), dailyred: counts(22222, 33333) });
const FEW = board({ dailygold: counts(9, 1), dailyred: counts(5, 3) });
const ONE = board({ dailygold: counts(1, 0, { streak: 1, best_streak: 1 }), dailyred: counts(0, 1) });
const EMPTY = board({});

const HORTE = {
  dailygold: { attempted: true, published: true, result: 'lost', turns: 19, alive_count: 0, rivals_down: 4, better: 27 },
  dailyred: { attempted: true, published: false },
  dailysteven: { attempted: false, published: false },
  dailycintia: { attempted: true, published: true, result: 'won', turns: 31, alive_count: 2, rivals_down: 6, better: 0 },
};
const day = (result, fight) => ({ result, end: 'battle', at: Date.now() - 3600_000, content: null, rom: null, team: null, teamSource: null, ...(fight ? { fight } : {}) });
const history = (id, days) => [`hortelano:${id}:history`, { v: 2, game: id, days, pending: null }];
// Gold ganado, Red perdido, Steven sin terminar (Horte tampoco) y Cintia solo en Modo Chill.
const PLAYED = [
  history('dailygold', { [TODAY]: day('won', { turns: 14, alive: 3, rivals: 6 }) }),
  history('dailyred', { [TODAY]: day('lost', { turns: 9, alive: 0, rivals: 2 }) }),
  history('dailycintia', { [`${TODAY}#lloron`]: { ...day('won', { turns: 8, alive: 6, rivals: 6 }), mode: 'lloron' } }),
];

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const server = spawn(process.execPath, ['scripts/serve.mjs'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
// Los casos se apuntan y se reparten entre varios navegadores: en uno compartido, las páginas de detrás se frenan.
const launch = () => puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const WORKERS = Number(process.env.MARCADOR_TEST_WORKERS || 4);
const cases = [];
let ok = 0;
let failed = 0;

/** `marcador`: cuerpo de la respuesta, un número (estado HTTP), 'abort' o un texto que no es JSON. */
async function open(browser, { sz = size('1440'), lang = 'es', marcador = FULL, horte = HORTE, handle = '', store = [], path = '/shell/', ua = null, identity = [409, { error: 'instagram_taken' }] } = {}) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const log = { errors: [], console: [], marcador: [], horte: [], other: [], server: { marcador } };
  page.on('pageerror', (e) => log.errors.push(e.message));
  // Chrome anota por su cuenta las respuestas 404 y los fallos de red: eso no lo puede callar la página.
  page.on('console', (m) => { if (['error', 'warn', 'warning'].includes(m.type()) && !m.text().startsWith('Failed to load resource')) log.console.push(m.text()); });
  if (ua) await page.setUserAgent(ua);
  await page.setViewport({ width: sz.width, height: sz.height, isMobile: sz.touch, hasTouch: sz.touch, deviceScaleFactor: sz.touch ? 2 : 1 });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const url = new URL(req.url());
    const json = (status, body) => req.respond({ status, contentType: 'application/json', headers: CORS, body: typeof body === 'string' ? body : JSON.stringify(body) });
    if (url.hostname.endsWith('.workers.dev')) {
      if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: CORS });
      if (url.pathname === '/marcador') {
        log.marcador.push(url.searchParams.get('date'));
        const value = log.server.marcador;
        if (value === 'abort') return req.abort();
        if (typeof value === 'number') return json(value, { error: 'not_found' });
        return json(200, value);
      }
      if (url.pathname === '/horte') {
        const id = url.searchParams.get('game');
        log.horte.push(id);
        return json(200, { game_id: id, play_date: url.searchParams.get('date'), ...horte[id] });
      }
      if (url.pathname === '/health') return json(200, { ok: true, games: GAMES });
      if (url.pathname.startsWith('/ranking')) return json(200, { entries: [] });
      log.other.push(url.pathname);
      if (url.pathname === '/identity') return json(...identity);
      return json(404, { error: 'not_found' });
    }
    if (/^http/.test(url.protocol) && url.origin !== BASE) return req.abort();
    return req.continue();
  });
  await page.evaluateOnNewDocument((l, me, entries) => {
    // Solo la primera vez: al recargar se conserva lo que haya.
    if (sessionStorage.getItem('test:ready')) return;
    sessionStorage.setItem('test:ready', '1');
    localStorage.setItem('hortelano:lang', l);
    localStorage.setItem('hortelano:install-notice', '1');
    localStorage.setItem('hortelano:inapp-notice', '1');
    if (me) localStorage.setItem('hortelano:player:instagram', me);
    for (const [key, value] of entries) localStorage.setItem(key, JSON.stringify(value));
    sessionStorage.setItem('hortelano:skip-boot', '1');
  }, lang, handle, store);
  await page.goto(`${BASE}${path}`, { waitUntil: 'load' });
  await page.waitForSelector('.trainer-slot', { visible: true });
  await page.waitForSelector('.display-trainer');
  await page.waitForSelector('.ranking-empty');
  await page.evaluate(() => { window.sameMenu = true; return document.fonts.ready; });
  return { ctx, page, log };
}

function test(name, options, fn) { cases.push([name, options, fn]); }

async function runCase(browser, [name, options, fn]) {
  let t;
  try {
    t = await open(browser, options);
    await fn(t.page, t.log);
    assert.deepEqual(t.log.errors, [], 'errores en la página');
    assert.deepEqual(t.log.console, [], 'avisos en la consola');
    ok += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FALLO ${name}\n`, err.message, t?.log.errors, t?.log.console);
  } finally {
    await t?.ctx.close();
  }
}

const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const text = (page, sel) => page.$eval(sel, (e) => e.innerText.replace(/\s+/g, ' ').trim());
const has = (page, sel) => page.$(sel).then(Boolean);
const strip = (page) => page.waitForSelector('#marcador-strip', { visible: true });
const openPanel = async (page) => { await strip(page); await page.click('#marcador-strip'); await page.waitForSelector('#marcador-modal[open]'); };
const click = (page, sel) => page.$eval(sel, (e) => { e.scrollIntoView({ block: 'center', behavior: 'instant' }); e.click(); });
const isOpen = (page, sel) => page.$eval(sel, (d) => d.open);
const versusBoxes = (page) => page.$$eval('#marcador-versus > div', (list) => list.map((d) => d.dataset.game).filter(Boolean));
/** La caja de todo lo que hay en el menú, menos la tira. */
const boxes = (page) => page.evaluate(() => [...document.querySelectorAll('#shell, #menu, #menu *, .lang-anchor, #menu-help, #help-fab')]
  .filter((e) => !e.closest('#marcador-strip'))
  .map((e) => {
    const r = e.getBoundingClientRect();
    return [`${e.tagName}.${String(e.getAttribute('class')).replace(' has-marcador', '')}`, r.x, r.y, r.width, r.height];
  }));
const settle = async (page) => { await page.waitForNetworkIdle({ idleTime: 400 }); await wait(150); };

try {
  await wait(1200);

  for (const sz of SIZES) {
    for (const lang of ['es', 'en']) {
      test(`${sz.name} (${lang}): la tira ocupa el hueco de la frase y no mueve nada`, { sz, lang, marcador: 404 }, async (page, log) => {
        await settle(page);
        assert.equal(await page.$eval('#marcador-strip', (b) => b.hidden), true);
        const without = await boxes(page);
        await shot(page, `menu-sin-tira-${sz.name}-${lang}`);
        for (const [name, value] of [['tira', FULL], ['tira-5cifras', WIDE]]) {
          log.server.marcador = value;
          await page.evaluate((n) => { const real = Date.now.bind(Date); window.skew = (window.skew ?? 0) + n; Date.now = () => real() + window.skew; window.dispatchEvent(new Event('focus')); }, 61_000);
          await page.waitForFunction((wide) => !document.querySelector('#marcador-strip').hidden && /\d{2}[.,]\d{3}/.test(document.querySelector('#marcador-strip-text').textContent) === wide, {}, value === WIDE);
          await settle(page);
          assert.deepEqual(await boxes(page), without, `${name}: algo se ha movido`);
          const g = await page.evaluate(() => {
            const r = (s) => document.querySelector(s).getBoundingClientRect();
            const b = document.querySelector('#marcador-strip');
            const s = r('#marcador-strip');
            // Por dentro de los 10 de cada lado: justo en el borde, el redondeo cambia de un sistema a otro.
            const hits = [[s.x + s.width / 2, s.y - 8], [s.x + s.width / 2, s.bottom + 8], [s.x + 3, s.y + s.height / 2]]
              .map(([x, y]) => b.contains(document.elementFromPoint(x, y)));
            return {
              zone: s.height - 4 - parseFloat(getComputedStyle(b, '::after').top) - parseFloat(getComputedStyle(b, '::after').bottom),
              strip: s.toJSON(), slot: r('.tagline-slot').toJSON(), card: r('#select-display').toJSON(), badge: r('#beta-badge').toJSON(), cut: b.scrollWidth - b.clientWidth,
              phrase: getComputedStyle(document.querySelector('.tagline')).visibility, hits,
            };
          });
          assert.equal(g.phrase, 'hidden');
          assert.ok(g.cut <= 0, `${name}: cortada ${g.cut} px`);
          assert.ok(g.strip.left >= g.slot.left - 0.5 && g.strip.right <= g.slot.right + 0.5, `${name}: se sale de la columna ${JSON.stringify([g.strip, g.slot])}`);
          assert.ok(Math.abs((g.strip.top + g.strip.bottom) / 2 - (g.slot.top + g.slot.bottom) / 2) <= 0.6, 'centrada en el hueco');
          assert.ok(g.strip.bottom <= g.card.top - 2, 'pisa la tarjeta');
          if (sz.touch) assert.ok(g.badge.bottom <= g.strip.top + 0.5, `pisa la etiqueta BETA (${g.badge.bottom - g.strip.top})`);
          assert.deepEqual(g.hits, [true, true, true], 'se puede tocar alrededor de la tira');
          assert.ok(g.zone >= 43.9, `zona táctil de ${g.zone} px`);
          await shot(page, `menu-${name}-${sz.name}-${lang}`);
        }
        assert.equal(await text(page, '#marcador-strip-text'), lang === 'es' ? 'Hoy: Rivales 45.678 – 45.678 Jugadores' : 'Today: Rivals 45,678 – 45,678 Players');
      });

      test(`${sz.name} (${lang}): el panel cabe, se desplaza y se cierra sin recargar`, { sz, lang, store: PLAYED, handle: 'jugador_uno' }, async (page) => {
        await openPanel(page);
        await page.waitForSelector('#marcador-versus .versus-table');
        const fit = await page.evaluate(() => {
          const card = document.querySelector('.marcador-card').getBoundingClientRect();
          const body = document.querySelector('#marcador-body');
          const wide = [...body.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > body.getBoundingClientRect().left + body.clientWidth + 0.5).map((e) => e.className);
          return { inside: card.left >= 0 && card.right <= innerWidth && card.top >= 0 && card.bottom <= innerHeight, over: body.scrollWidth - body.clientWidth, tall: body.scrollHeight - body.clientHeight, wide };
        });
        assert.deepEqual([fit.inside, fit.over, fit.wide], [true, 0, []]);
        assert.ok(sz.name === '1440' ? fit.tall === 0 : fit.tall > 0, `se desplaza salvo en 1440×900 (${fit.tall})`);
        // En el ordenador, ancho y en dos columnas con los dailies en fila; en móvil, una y de dos en dos.
        const shape = await page.evaluate(() => { const x = (s) => new Set([...document.querySelectorAll(s)].map((e) => Math.round(e.getBoundingClientRect().x))).size; return [x('.marcador-col'), x('.marcador-game'), x('.marcador-facts li')]; });
        assert.deepEqual(shape, sz.touch ? [1, 2, 2] : [2, 4, 4]);
        await shot(page, `panel-arriba-${sz.name}-${lang}`);
        for (const [name, sel] of [['versus', '.marcador-versus'], ['dailies', '.marcador-dailies'], ['historico', '.marcador-alltime'], ['chill', '.marcador-chill']]) {
          await page.$eval(sel, (e) => e.scrollIntoView({ block: 'start', behavior: 'instant' }));
          await shot(page, `panel-${name}-${sz.name}-${lang}`);
        }
        await page.keyboard.press('Escape');
        await wait(300);
        assert.deepEqual(await page.evaluate(() => [window.sameMenu, document.querySelector('#marcador-modal').open, document.activeElement.id]), [true, false, 'marcador-strip']);
        await openPanel(page);
        await page.click('#marcador-close');
        assert.equal(await isOpen(page, '#marcador-modal'), false);
        await openPanel(page);
        await page.mouse.click(4, 4);
        await wait(100);
        assert.deepEqual(await page.evaluate(() => [window.sameMenu, document.querySelector('#marcador-modal').open]), [true, false], 'al tocar el fondo');
      });
    }
  }

  test('teclado: Intro en la tira abre el panel y las flechas no cambian de daily', {}, async (page) => {
    await strip(page);
    await page.focus('#marcador-strip');
    assert.equal(await page.$eval('#marcador-strip', (b) => [b.getAttribute('aria-haspopup'), getComputedStyle(b).outlineStyle].join()), 'dialog,solid');
    await shot(page, 'tira-foco-1440-es');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#marcador-modal[open]');
    await page.keyboard.press('ArrowRight');
    assert.match(await text(page, '#display-name'), /Gold/);
    assert.match(page.url(), /\/shell\//);
  });

  test('el panel: total, fichas, hueso, una frase por daily, histórico y Chill', {}, async (page, log) => {
    await openPanel(page);
    assert.deepEqual(log.marcador, [TODAY]);
    assert.equal(await text(page, '.marcador-today .marcador-score'), '312 RIVALES – 28 JUGADORES');
    assert.equal(await text(page, '.marcador-live'), '3 peleando ahora');
    assert.deepEqual(await page.$$eval('.marcador-facts li', (l) => l.map((e) => e.textContent)), ['340 combates hoy', '1 de 12 gana su combate', '137 han jugado hoy', '5 ganaron con el equipo entero']);
    assert.deepEqual(await page.$$eval('.marcador-game', (l) => l.map((e) => [e.querySelector('h4').textContent, e.querySelector('.marcador-tag')?.textContent ?? '', e.querySelector('.marcador-phrase').textContent, e.querySelectorAll('.marcador-phrase').length])), [
      ['Gold', '', 'Lleva 12 seguidos sin perder', 1], ['Red', '', 'El más asequible de hoy', 1], ['Steven', '', 'Lleva 42 seguidos sin perder', 1], ['Cintia', 'El hueso de hoy', 'Lleva 57 seguidos sin perder', 1]]);
    await page.waitForFunction(() => [...document.querySelectorAll('.marcador-trainer')].filter((i) => i.naturalWidth === 64).length === 4);
    assert.equal(await page.$eval('[data-game="dailysteven"] .marcador-score', (e) => e.textContent), '71 Rivales – 3 Jugadores', 'también se lee de quién es cada número');
    assert.deepEqual(await page.$$eval('.marcador-alltime dl > div', (l) => l.map((e) => e.textContent)), [
      'Rivales – Jugadores11.994 – 1178', 'Racha más larga de un rivalSteven, 120', 'El día más duroSteven, 1 de 61', 'Victoria más rápida8 turnos']);
    assert.match(await page.$eval('.marcador-chill', (e) => e.textContent), /Hoy12 Rivales – 15 Jugadores.*En total417 Rivales – 489 Jugadores.*Va aparte/);
    assert.equal(await has(page, '#marcador-versus > div'), false, 'sin haber terminado ningún daily');
    assert.equal(await has(page, '.marcador-after'), false);
    assert.deepEqual(log.horte, [], 'sin terminar no se pregunta por Horte');
  });

  test('menos de 20 combates: ni proporciones, ni hueso, ni Chill vacío', { marcador: FEW, store: PLAYED }, async (page) => {
    await openPanel(page);
    await page.waitForSelector('#marcador-versus .versus-table');
    assert.equal(await text(page, '.marcador-today .marcador-score'), '14 RIVALES – 4 JUGADORES');
    for (const sel of ['[data-fact="odds"]', '.marcador-tag', '.marcador-live', '.marcador-chill', '.marcador-after']) assert.equal(await has(page, sel), false, sel);
    assert.equal(await text(page, '.marcador-dailies [data-game="dailysteven"]'), 'Steven Sin combates');
  });

  test('singulares', { marcador: ONE }, async (page) => {
    await openPanel(page);
    assert.equal(await text(page, '#marcador-strip-text'), 'Hoy: Rival 1 – 1 Jugador');
    assert.equal(await text(page, '.marcador-today .marcador-score'), '1 RIVAL – 1 JUGADOR');
    assert.equal(await page.$eval('.marcador-dailies [data-game="dailygold"] .marcador-score', (e) => e.textContent.replace(/ Rival| Jugadores/g, '')), '1 – 0');
  });

  for (const lang of ['es', 'en']) {
    test(`cero combates (${lang})`, { sz: size('360'), lang, marcador: EMPTY }, async (page) => {
      await openPanel(page);
      assert.equal(await text(page, '#marcador-strip-text'), lang === 'es' ? 'Hoy: Rivales 0 – 0 Jugadores' : 'Today: Rivals 0 – 0 Players');
      assert.equal(await text(page, '.marcador-today .marcador-empty'), lang === 'es' ? 'Aún no ha peleado nadie hoy' : 'Nobody has battled today yet');
      for (const sel of ['.marcador-bar', '.marcador-alltime', '.marcador-chill', '.marcador-facts']) assert.equal(await has(page, sel), false, sel);
      await shot(page, `panel-sin-combates-360-${lang}`);
    });
  }

  for (const [name, value] of [['404', 404], ['500', 500], ['sin red', 'abort'], ['no es JSON', '<html>'], ['vacío', {}], ['null', 'null'],
    ['números como texto', { today: { fights: '3', rivals: 2, players: 1 }, games: {} }], ['negativos', { today: { fights: 3, rivals: -2, players: 1 }, games: {} }], ['sin dailies', { today: counts(1, 1) }]]) {
    test(`sin tira y sin ruido: ${name}`, { marcador: value }, async (page, log) => {
      await settle(page);
      assert.equal(log.marcador.length, 1);
      assert.deepEqual(await page.evaluate(() => [document.querySelector('#marcador-strip').hidden, getComputedStyle(document.querySelector('.tagline')).visibility]), [true, 'visible']);
    });
  }

  test('se refresca al volver, como mucho cada 60 s; si falla, vuelve la frase', {}, async (page, log) => {
    await strip(page);
    const back = () => page.evaluate(() => {
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('pageshow'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await back();
    await back();
    await settle(page);
    assert.equal(log.marcador.length, 1);
    log.server.marcador = FEW;
    await page.evaluate(() => { const real = Date.now.bind(Date); Date.now = () => real() + 61_000; });
    await back();
    await page.waitForFunction(() => document.querySelector('#marcador-strip-text').textContent.includes('Rivales 14'));
    assert.equal(log.marcador.length, 2);
    log.server.marcador = 404;
    await page.evaluate(() => { const real = Date.now.bind(Date); Date.now = () => real() + 61_000; });
    await back();
    await page.waitForSelector('#marcador-strip', { hidden: true });
  });

  test('Tú contra Horte: publicado y sin publicar, solo de lo terminado en modo daily', { handle: 'jugador_uno', store: PLAYED }, async (page, log) => {
    await openPanel(page);
    await page.waitForSelector('#marcador-versus .versus-table');
    assert.deepEqual(log.horte.sort(), ['dailygold', 'dailyred']);
    assert.deepEqual(await page.$$eval('.marcador-pick', (l) => l.map((b) => [b.textContent, b.getAttribute('aria-pressed')])), [['Gold', 'true'], ['Red', 'false']]);
    assert.deepEqual(await versusBoxes(page), ['dailygold']);
    const box = '#marcador-versus .versus';
    assert.equal(await text(page, `${box} .versus-when`), 'Gold, hoy');
    assert.equal(await text(page, `${box} .versus-verdict`), '¡Tú has podido y Horte no!');
    assert.deepEqual(await page.$$eval(`${box} thead .versus-side`, (l) => l.map((e) => [...e.children].map((x) => x.textContent))), [['Tú', 'Victoria'], ['Horte', 'Derrota']]);
    assert.deepEqual(await page.$$eval(`${box} tbody tr`, (l) => l.map((tr) => [...tr.cells].map((x) => (x.classList.contains('is-best') ? `*${x.textContent}` : x.textContent)))), [
      ['*6', 'rivales tumbados', '4'], ['14', 'turnos aguantados', '19'], ['*3', 'Pokémon en pie', '0']]);
    assert.equal(await text(page, `${box} .versus-better`), '27 lo han hecho mejor que Horte hoy');
    assert.equal(await text(page, '.marcador-after'), 'DESPUÉS DE PELEAR ¡Solo 8 han podido hoy con Gold! Hoy se han ganado 8 de 104 combates.');
    await click(page, '.marcador-pick[data-pick="dailyred"]');
    assert.deepEqual(await versusBoxes(page), ['dailyred']);
    assert.equal(await text(page, `${box} .versus-note`), 'Horte ya ha jugado. Su resultado sale a medianoche.');
    assert.equal(await has(page, `${box} table`), false);
    assert.deepEqual(await page.$$eval('.marcador-pick', (l) => l.map((b) => b.getAttribute('aria-pressed'))), ['false', 'true']);
  });

  test('Tú contra Horte en inglés: perder contra una victoria', { lang: 'en', sz: size('390'), store: [history('dailycintia', { [TODAY]: day('lost', { turns: 12, alive: 0, rivals: 3 }) })] }, async (page) => {
    await openPanel(page);
    await page.waitForSelector('#marcador-versus .versus-table');
    assert.equal(await text(page, '.versus-verdict'), 'Horte wins this time');
    assert.equal(await text(page, '.versus-better'), 'Nobody has done better than Horte today');
    await page.$eval('.marcador-versus', (e) => e.scrollIntoView({ block: 'start', behavior: 'instant' }));
    await shot(page, 'versus-derrota-390-en');
  });

  for (const [name, options] of [['sin haber terminado ningún daily', { handle: 'jugador_uno' }], ['siendo @elhortelanoo', { handle: 'elhortelanoo', store: PLAYED }]]) {
    test(`sin «Tú contra Horte» ${name}`, options, async (page, log) => {
      await openPanel(page);
      await settle(page);
      assert.equal(await has(page, '#marcador-versus > div'), false);
      assert.deepEqual(log.horte, []);
    });
  }

  test('lanzar un daily ya no pide el @: se entra directamente', {}, async (page) => {
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), click(page, '.trainer-slot')]);
    assert.match(page.url(), /\/runner\/\?game=dailygold$/);
  });

  for (const sz of [size('360'), size('1440')]) {
    test(`${sz.name}: sin @ está el botón para ponerlo, con sus pasos`, { sz }, async (page) => {
      await page.waitForSelector('#ig-cta', { visible: true });
      await click(page, '#ig-cta-open');
      await page.waitForSelector('#ig-onboard-modal[open]');
      assert.equal(await page.$eval('[data-ig-step]:not([hidden])', (e) => e.dataset.igStep), 'ask');
      await click(page, '#ig-onboard-yes');
      assert.equal(await text(page, '#ig-onboard-save'), 'Guardar');
    });
    test(`${sz.name}: ?arroba=1 abre directamente el paso de escribir el @`, { sz, path: '/shell/?arroba=1' }, async (page) => {
      await page.waitForSelector('#ig-onboard-modal[open]');
      assert.equal(await page.$eval('[data-ig-step]:not([hidden])', (e) => e.dataset.igStep), 'input');
      assert.equal(await page.evaluate(() => location.search), '');
      await shot(page, `arroba-${sz.name}-es`);
    });
  }
  test('?arroba=1 con el @ ya puesto no abre nada', { path: '/shell/?arroba=1', handle: 'jugador_uno' }, async (page) => {
    await wait(300);
    assert.deepEqual([await isOpen(page, '#ig-onboard-modal'), await page.evaluate(() => location.search)], [false, '']);
  });
  test('?arroba=1 dentro de Instagram: primero el aviso y luego escribir', { sz: size('390'), path: '/shell/?arroba=1', ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0' }, async (page) => {
    await page.waitForSelector('#ig-onboard-modal[open]');
    assert.equal(await page.$eval('[data-ig-step]:not([hidden])', (e) => e.dataset.igStep), 'inapp');
    await click(page, '#ig-inapp-stay');
    assert.equal(await page.$eval('[data-ig-step]:not([hidden])', (e) => e.dataset.igStep), 'input');
  });

  for (const [lang, message] of [['es', 'Hoy ya has peleado con este @. Podrás cambiarlo mañana.'], ['en', "You've already battled today with this @. You can change it tomorrow."]]) {
    test(`cambiar el @ después de pelear (${lang}): se dice por qué no`, { lang, handle: 'jugador_uno', identity: [409, { error: 'handle_locked_today', instagram: 'jugador_uno' }] }, async (page) => {
      await click(page, '#ig-edit');
      await page.type('#ig-edit-input', 'jugador_dos');
      await click(page, '#ig-edit-confirm');
      await page.waitForFunction((m) => document.querySelector('#ig-edit-status').textContent.includes(m), {}, message);
      assert.equal(await page.evaluate(() => localStorage.getItem('hortelano:player:instagram')), 'jugador_uno');
      await shot(page, `arroba-bloqueado-1440-${lang}`);
    });
  }

  for (const lang of ['es', 'en']) {
    test(`la «i» explica los intentos (${lang})`, { sz: size('360'), lang }, async (page) => {
      await click(page, '#identity-help-open');
      await page.waitForSelector('#identity-help-modal[open]');
      const all = await page.$eval('#identity-help-body', (e) => e.textContent.replace(/\s+/g, ' '));
      assert.match(all, lang === 'es' ? /antes de pelear.*un intento por @, daily y día.*hasta mañana.*No se guarda la IP/ : /before you battle.*one attempt per @, daily and day.*until tomorrow.*IP isn't saved/);
      assert.equal(await page.$eval('#identity-help-body', (e) => e.scrollWidth - e.clientWidth), 0);
      await shot(page, `ayuda-360-${lang}`);
      await page.$eval('#identity-help-body', (e) => { e.scrollTop = e.scrollHeight; });
      await shot(page, `ayuda-final-360-${lang}`);
    });
  }
  await Promise.all(Array.from({ length: WORKERS }, async () => {
    const browser = await launch();
    try { while (cases.length) await runCase(browser, cases.shift()); } finally { await browser.close(); }
  }));
} finally {
  server.kill();
}
console.log(`\nmarcador-browser: ${ok} ok, ${failed} fallos`);
process.exit(failed ? 1 : 0);
