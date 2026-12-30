// El menú en Chrome real (sin pantalla), en varios tamaños y en los dos idiomas: el vídeo del fondo solo se
// ve cuando corre; los botones de «Tu progreso» caben y abren su vista; las tarjetas de los dailies miden
// lo mismo, con los entrenadores a la misma escala; el ranking (uno inventado, nunca el real), con teclado
// y sin conexión.
// Necesita puppeteer-core y Chrome:  npm i --no-save puppeteer-core ; CHROME_PATH=<chrome> npm run test:menu-browser
// Con MENU_SHOTS=<carpeta> guarda además una captura de cada tamaño, con el vídeo corriendo y bloqueado.
// Con RANKING_SHOTS=<carpeta>, las del ranking en sus dos vistas (ranking-menu-*.png).
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const CHROME = process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((c) => existsSync(c));
if (!CHROME) { console.error('No encuentro Chrome: define CHROME_PATH.'); process.exit(2); }
const PORT = Number(process.env.MENU_TEST_PORT || 8794);
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.MENU_SHOTS || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const RANK_SHOTS = process.env.RANKING_SHOTS || null;
if (RANK_SHOTS) mkdirSync(RANK_SHOTS, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const SIZES = [
  { name: '360', width: 360, height: 740, touch: true },
  { name: '390', width: 390, height: 844, touch: true },
  { name: '430', width: 430, height: 932, touch: true },
  { name: 'horizontal', width: 844, height: 390, touch: true },
  { name: '1000', width: 1000, height: 800, touch: false },
  { name: '1440', width: 1440, height: 900, touch: false },
  { name: '1920', width: 1920, height: 1080, touch: false },
];

const server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url)), String(PORT)], { stdio: 'ignore' });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
// Sin autoplay y con play() rechazado: lo que hace el iPhone en modo de bajo consumo.
const blockedHtml = readFileSync(`${ROOT}/shell/index.html`, 'utf8').replace(/^\s*autoplay\r?\n/m, '');
// Como mucho cuatro páginas de tarjetas a la vez.
let running = 0;
const waiting = [];
async function cardGate(fn) {
  if (running >= 4) await new Promise((go) => { waiting.push(go); });
  running += 1;
  try { await fn(); } finally { running -= 1; waiting.shift()?.(); }
}
let ok = 0;
let failed = 0;

const pad = (n) => String(n).padStart(2, '0');
const day = (back = 0) => { const d = new Date(); d.setDate(d.getDate() - back); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const LONG = 'nombre_larguisimo.de.30_letras';
const ME = 'elhortelanoo';
const PEOPLE = ['jugador_uno', LONG, 'rival_tres', ME, 'equipo_cinco', 'seis', 'siete'];
// Una insignia cualquiera de las que hay: la fila más ancha.
const BADGE = readFileSync(new URL('../shared/badges.js', import.meta.url), 'utf8').match(/^  '([\w-]+)': \{/m)[1];
// Dos sin turnos guardados; el del @ largo, además, fue el primero del día (la fila más ancha).
const TURNS = [19, 14, 11, 23, null, null, 30];
const RANKING = PEOPLE.map((instagram, i) => ({
  rank: i + 1, instagram, wins: 40 - i, current_streak: 12 - i, won_at: new Date(2026, 0, 1, 11 + i, 2 + i).toISOString(), badges: i === 1 ? [BADGE] : [],
  first_of_day: i === 1, turns: TURNS[i], has_metrics: TURNS[i] !== null, best_turns: TURNS[i],
}));
/** Lo que responde el servidor con `sort=turns`: por turnos y quien no los tiene, al final. */
const byTurns = (entries) => [...entries].sort((a, b) => (a.turns ?? 999) - (b.turns ?? 999)).map((e, i) => ({ ...e, rank: i + 1 }));
const stats = (o) => ({ wins: 5, losses: 1, winStreak: 0, dayStreak: 0, lastPlayed: null, lastResult: null, pending: null, ...o });
// Los tres estados, y el caso más ancho: una racha de tres cifras con el intento por gastar.
const PROGRESS = {
  dailygold: stats({ dayStreak: 365, lastPlayed: day(1), lastResult: 'won' }),
  dailyred: stats({ dayStreak: 1, lastPlayed: day(), lastResult: 'lost' }),
  dailysteven: stats({ dayStreak: 9, lastPlayed: day(5), lastResult: 'won' }),
  dailycintia: stats({ dayStreak: 8, lastPlayed: day(), lastResult: 'won' }),
};
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
function fakeRanking(url, entries) {
  const body = url.pathname === '/health' ? { ok: true, games: Object.keys(PROGRESS) }
    : url.pathname.startsWith('/ranking') ? { entries: url.searchParams.get('sort') === 'turns' ? byTurns(entries) : entries } : null;
  return body ? { contentType: 'application/json', headers: CORS, body: JSON.stringify(body) } : { status: 404, headers: CORS, body: '' };
}

async function openMenu({ size, lang = 'es', blocked = false, ranking = RANKING, me = ME }) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewport({ width: size.width, height: size.height, isMobile: size.touch, hasTouch: size.touch, deviceScaleFactor: size.touch ? 2 : 1 });
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.hostname.endsWith('.workers.dev') && ranking) req.respond(fakeRanking(url, ranking));
    else if (/^http/.test(url.protocol) && url.origin !== BASE) req.abort(); // nada sale de aquí
    else if (blocked && url.pathname === '/shell/') req.respond({ contentType: 'text/html; charset=utf-8', body: blockedHtml });
    else req.continue();
  });
  await page.evaluateOnNewDocument((l, block, progress, handle) => {
    localStorage.setItem('hortelano:lang', l);
    localStorage.setItem('hortelano:player:instagram', handle);
    for (const [id, s] of Object.entries(progress)) localStorage.setItem(`hortelano:${id}:stats`, JSON.stringify(s));
    sessionStorage.setItem('hortelano:skip-boot', '1');
    if (!block) return;
    window.playCalls = 0;
    window.realPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function play() {
      window.playCalls += 1;
      return Promise.reject(new DOMException('bloqueado', 'NotAllowedError'));
    };
  }, lang, blocked, PROGRESS, me);
  await page.goto(`${BASE}/shell/`, { waitUntil: 'load' });
  await page.waitForSelector('.trainer-slot', { visible: true });
  await page.waitForSelector('.display-trainer');
  await page.waitForSelector(ranking ? '.ranking-item, .ranking-empty' : '.ranking-empty');
  await page.evaluate(() => document.fonts.ready);
  if (!blocked) await page.waitForSelector('.world-loop.is-playing');
  return { ctx, page, errors };
}

async function test(name, options, fn) {
  const t = await openMenu(options);
  try {
    await fn(t.page);
    assert.deepEqual(t.errors, [], 'errores en la página');
    ok += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FALLO ${name}\n`, err.message, t.errors);
  } finally {
    await t.ctx.close();
  }
}

const videoOpacity = (page) => page.$eval('.world-loop', (v) => getComputedStyle(v).opacity);
const layout = (page) => page.evaluate(() => {
  const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width }; };
  const q = (s) => document.querySelector(s);
  return {
    tiles: [...document.querySelectorAll('.progress-tile')].map((b) => {
      const range = document.createRange();
      range.selectNodeContents(b.querySelector('.progress-tile-label'));
      const img = b.querySelector('img');
      return { ...rect(b), text: rect(range), label: b.innerText.trim(), icon: parseFloat(getComputedStyle(img).width) / img.naturalWidth };
    }),
    trainers: [...document.querySelectorAll('.trainer-slot')].map((s) => ({ ...rect(s), label: rect(s.querySelector('.slot-label')) })),
    rail: rect(q('.trainer-rail')),
    play: rect(q('.play-btn')),
    ranking: rect(q('#ranking-panel').hidden ? q('.rank-stage') : q('#ranking-panel')),
    stage: rect(q('.select-stage')),
    overflow: q('#shell').scrollWidth - q('#shell').clientWidth,
  };
});
const rowsOf = (items) => Object.values(Object.groupBy(items, (i) => Math.round(i.top / 10))).map((r) => r.length);

try {
  await wait(1200);
  const checkSize = async (size) => {
    for (const lang of ['es', 'en']) {
      await test(`${size.name} (${lang}): los cuatro botones caben y están en su sitio`, { size, lang }, async (page) => {
        const l = await layout(page);
        assert.deepEqual(l.tiles.map((b) => b.label.replace(/\s+/g, ' ')), lang === 'es'
          ? ['Hall of Fame', 'Pokédex', 'Logros', 'Estadísticas'] : ['Hall of Fame', 'Pokédex', 'Achievements', 'Statistics']);
        assert.ok(l.overflow <= 0, `se sale ${l.overflow} px a lo ancho`);
        assert.deepEqual(rowsOf(l.tiles), [4]);
        for (const b of l.tiles) {
          assert.ok(b.text.left >= b.left + 2 && b.text.right <= b.right - 2, `«${b.label}» no cabe`);
          assert.ok(Math.round(b.icon) >= 1 && Math.abs(b.icon - Math.round(b.icon)) < 0.001, /* Chrome da 31,997 por 32 */ `«${b.label}»: icono a ×${b.icon}`);
          assert.ok(b.left >= l.stage.left - 1 && b.right <= l.stage.right + 1, `«${b.label}» se sale de la columna`);
        }
        assert.ok(l.tiles[0].top >= l.rail.bottom, 'debajo de los entrenadores');
        if (size.touch) {
          assert.ok(l.tiles[0].top >= l.play.bottom, 'debajo de «Jugar»');
          assert.ok(l.tiles[0].bottom <= l.ranking.top, 'antes del ranking');
        }
        if (size.name !== 'horizontal') assert.deepEqual(new Set(l.trainers.map((s) => Math.round(s.bottom / 10))).size <= 2 && rowsOf(l.trainers.slice(1)), [3], 'cuatro entrenadores en una fila');
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/${size.name}-${lang}-video.png` });
      });
    }
    await test(`${size.name}: vídeo bloqueado, se ve la imagen`, { size, blocked: true }, async (page) => {
      await wait(300);
      assert.equal(await videoOpacity(page), '0');
      const bg = await page.$eval('.world', (w) => getComputedStyle(w).backgroundImage);
      assert.match(bg, size.touch && size.height > size.width ? /menu-vertical\.png/ : /emerald-intro-poster\.jpg/);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/${size.name}-es-bloqueado.png` });
      for (const [name, target] of SHOTS ? [['ranking', '#ranking-panel'], ['final', '#beta-notice']] : []) {
        await page.$eval(target, (e) => e.scrollIntoView({ block: 'start', behavior: 'instant' }));
        await page.screenshot({ path: `${SHOTS}/${size.name}-es-${name}.png` });
      }
      if (SHOTS && size.touch) {
        await page.evaluate(() => document.querySelector('.progress-nav').scrollIntoView({ block: 'center' }));
        await page.screenshot({ path: `${SHOTS}/${size.name}-es-bloqueado-progreso.png` });
      }
    });
    await test(`${size.name}: con seis entrenadores no se rompe`, { size }, async (page) => {
      await page.evaluate(() => {
        const rail = document.querySelector('.trainer-rail');
        for (const s of [...rail.children].slice(1, 3)) rail.append(s.cloneNode(true));
      });
      const l = await layout(page);
      assert.ok(l.overflow <= 0);
      for (const s of l.trainers) assert.ok(s.left >= l.stage.left - 1 && s.right <= l.stage.right + 1, 'un entrenador se sale');
      const sorted = [...l.trainers].sort((a, b) => a.left - b.left);
      for (const a of sorted) for (const b of sorted) {
        if (a !== b && Math.abs(a.top - b.top) < 10) assert.ok(a.right <= b.left + 1 || b.right <= a.left + 1, 'dos entrenadores se pisan');
      }
      assert.ok(l.tiles[0].top >= l.rail.bottom);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/${size.name}-seis.png` });
    });
  };
  // Cuatro tamaños a la vez; las de teclado van después, de una en una (el foco es de una sola página).
  const queue = [...SIZES];
  await Promise.all([1, 2, 3, 4].map(async () => { while (queue.length) await checkSize(queue.shift()); }));

  // Las cuatro tarjetas, una por una.
  await Promise.all(SIZES.flatMap((size) => ['es', 'en'].map((lang) => [size, lang])).map(([size, lang], i) => wait((i % 4) * 50).then(async () => {
    await cardGate(async () => test(`${size.name} (${lang}): las cuatro tarjetas miden lo mismo, con los pies en la misma línea`, { size, lang }, async (page) => {
      const cards = [];
      for (let n = 0; n < 4; n += 1) {
        if (n) await page.evaluate((k) => document.querySelectorAll('.trainer-slot')[k].click(), n);
        await page.waitForFunction((id) => document.querySelector('#display-scene').dataset.game === id && document.querySelector('.display-trainer'), {}, Object.keys(PROGRESS)[n]);
        cards.push(await page.evaluate(() => {
          const card = document.querySelector('#select-display').getBoundingClientRect();
          const scene = document.querySelector('#display-scene');
          const s = scene.getBoundingClientRect();
          const c = document.querySelector('.display-trainer');
          const b = c.getBoundingClientRect();
          const inner = s.left + scene.clientWidth / 2;
          const fits = [...document.querySelectorAll('#display-tags li, #display-attempt, #display-streak:not([hidden]), #display-name')]
            .every((e) => e.getBoundingClientRect().right <= card.right - 8 && e.scrollWidth <= e.clientWidth + 1 || getComputedStyle(e).display === 'inline');
          const today = document.querySelector('.display-today').getBoundingClientRect();
          return {
            width: card.width, height: card.height, name: document.querySelector('#display-name').textContent,
            scale: [parseFloat(c.style.width) / c.width, parseFloat(c.style.height) / c.height],
            feet: card.bottom - b.bottom, head: b.top - s.top, center: (b.left + b.right) / 2 - inner,
            tagRows: new Set([...document.querySelectorAll('#display-tags li')].map((e) => Math.round(e.getBoundingClientRect().top))).size,
            tagsRight: card.right - document.querySelector('#display-tags').lastElementChild.getBoundingClientRect().right,
            today: today.height, lefts: ['#display-name', '#display-tags', '.display-today'].map((q) => document.querySelector(q).getBoundingClientRect().left - card.left),
            tags: [...document.querySelectorAll('#display-tags li')].map((e) => e.textContent), rows: [...document.querySelector('.display-info').children].filter((e) => !e.hidden).length,
            focus: scene.clientWidth / 2 - parseFloat(scene.style.backgroundPositionX), sceneWidth: scene.clientWidth, tops: ['#display-name', '#display-tags', '.display-today'].map((q) => document.querySelector(q).getBoundingClientRect().top - card.top), room: scene.style.backgroundImage, fits,
            attempt: document.querySelector('#display-attempt').textContent, streak: document.querySelector('#display-streak').textContent,
            foot: [document.querySelector('.site-foot #display-meta').textContent, document.querySelector('.site-foot #display-repo').textContent],
            text: document.querySelector('#select-display').innerText,
          };
        }));
        if (SHOTS) {
          const card = await page.$('#select-display');
          await card.screenshot({ path: `${SHOTS}/tarjeta-${size.name}-${lang}-${n + 1}.png` });
        }
      }
      const [first] = cards;
      // A la centésima: Chrome da a veces 96,53531 y a veces 96,53534 para el mismo sitio.
      const near = (list) => list.map((n) => Math.round(n * 100) / 100);
      for (const c of cards) {
        assert.deepEqual([c.width, c.height, c.today], [first.width, first.height, first.today], `${c.name}: otro tamaño`);
        assert.deepEqual([near(c.lefts), near(c.tops)], [near(first.lefts), near(first.tops)], `${c.name}: textos en otro sitio`);
        assert.equal(new Set(c.lefts).size, 1, `${c.name}: textos sin alinear`);
        assert.equal(c.rows, 3, `${c.name}: solo nombre, etiquetas y hoy`);
        assert.deepEqual(c.scale, [2, 2], `${c.name}: escala`);
        assert.ok(Math.abs(c.feet - first.feet) < 0.1, `${c.name}: pies a ${c.feet} px, no a ${first.feet}`);
        assert.ok(c.head >= 24, `${c.name}: ${c.head} px sobre la cabeza`);
        assert.ok(Math.abs(c.center) <= 0.6, `${c.name}: descentrado ${c.center} px`);
        assert.equal(c.tagRows, 1, `${c.name}: etiquetas en ${c.tagRows} líneas`);
        assert.ok(c.tagsRight >= 8 && c.fits, `${c.name}: algo no cabe (${c.tagsRight})`);
        assert.match(c.room, /hall-of-fame/);
        assert.match(c.foot[0], /^protocol .* content /);
        assert.match(c.foot[1], /hortelanos-rooms/);
        assert.doesNotMatch(c.text, /protocol|perdid|lost|derrota/i);
      }
      assert.deepEqual(cards.map((c) => [c.attempt, c.streak]), lang === 'es'
        ? [['sin jugar', '🔥 365 días'], ['ya jugado', '🔥 1 día'], ['sin jugar', ''], ['ganado ✓', '🔥 8 días']]
        : [['not played', '🔥 365 days'], ['played', '🔥 1 day'], ['not played', ''], ['won ✓', '🔥 8 days']]);
      // Cada una con su sala; la de Cintia, sin personajes, con la máquina (x = 127) en el centro y sin huecos.
      assert.deepEqual(cards.map((c) => c.room.match(/([^/]+)\.png/)[1]), ['pokegold-5141f8d', 'pokefirered-037335f', 'pokeemerald-6794a61', 'platino-tarjeta']);
      const [gold, red, steven, cintia] = cards;
      assert.deepEqual([gold, red, steven].map((c) => c.focus), [null, null, null], 'las otras tres, centradas por CSS');
      assert.ok(Math.abs(cintia.focus - 127 * 2) <= 0.5, `Cintia: foco en ${cintia.focus / 2}`);
      assert.ok(cintia.sceneWidth / 2 <= 127 * 2, 'la sala de Cintia cubre la escena');
      const [one, two, third, fourth, cry] = lang === 'es' ? ['Individual', 'Doble', '3.ª gen', '4.ª gen', 'Chill'] : ['Single', 'Double', 'Gen 3', 'Gen 4', 'Chill'];
      assert.deepEqual(cards.map((c) => c.tags), [[one, third, cry], [one, third, cry], [two, third, cry], [one, fourth, cry]]);
      const same = await page.evaluate((p) => Object.entries(p).every(([id, s]) => localStorage.getItem(`hortelano:${id}:stats`) === JSON.stringify(s) && !localStorage.getItem(`hortelano:${id}:history`)), PROGRESS);
      assert.ok(same, 'el menú ha escrito en el progreso guardado');
    }));
  })));

  // El ranking, en Hoy, en Histórico y en «Ver más».
  const rows = (page, root) => page.$$eval(`${root} .ranking-item`, (list) => list.map((li) => {
    const name = li.querySelector('.ranking-handle-name');
    const rank = li.querySelector('.ranking-rank');
    return {
      text: name.textContent, cut: name.scrollWidth - name.clientWidth, size: parseFloat(getComputedStyle(name).fontSize), rank: rank.textContent,
      medal: getComputedStyle(rank).backgroundImage.includes('medalla'), you: li.querySelector('.ranking-you')?.textContent ?? null,
      over: li.scrollWidth - li.clientWidth, font: getComputedStyle(li.querySelector('.ranking-time')).fontFamily,
    };
  }));
  const checkRows = (list, you) => {
    assert.deepEqual(list.map((x) => x.medal), list.map((_, i) => i < 3));
    assert.deepEqual(list.map((x) => x.rank), list.map((_, i) => String(i + 1)));
    for (const x of list) {
      assert.ok(x.cut <= 1 && x.over <= 1, `@ cortado: ${x.text}`);
      assert.ok(x.size >= 12, `${x.text} a ${x.size} px`);
      assert.match(x.font, /Hortelano Numeros/);
    }
    assert.deepEqual(list.filter((x) => x.you).map((x) => x.you), [you]);
  };
  for (const size of [SIZES[0], SIZES[3], SIZES[4], SIZES[5]]) {
    // El caso más estrecho: tu fila es la del @ de 30 letras y con insignia.
    for (const me of [ME, LONG]) {
      await test(`${size.name}: ranking con medallas, tu fila y sin cortar (${me})`, { size, me, lang: me === LONG ? 'en' : 'es' }, async (page) => {
        const you = me === LONG ? 'YOU' : 'TÚ';
        checkRows(await rows(page, '#ranking-board'), you);
        if (SHOTS) await (await page.$('#ranking-panel')).screenshot({ path: `${SHOTS}/ranking-${size.name}-hoy-${you}.png` });
        await page.click('#ranking-tab-all');
        await page.waitForFunction(() => document.querySelector('.ranking-time').textContent.includes('🏆'));
        checkRows(await rows(page, '#ranking-board'), you);
        if (SHOTS) await (await page.$('#ranking-panel')).screenshot({ path: `${SHOTS}/ranking-${size.name}-historico-${you}.png` });
        await page.click('.ranking-more');
        await page.waitForSelector('#ranking-modal[open]');
        const all = await rows(page, '#ranking-modal');
        assert.equal(all.length, PEOPLE.length);
        checkRows(all, you);
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/ranking-${size.name}-ver-mas-${you}.png` });
      });
    }
  }
  // Las dos vistas, en Hoy y en Histórico, en los cinco anchos y los dos idiomas.
  const board = (page, root) => page.$$eval(`${root} .ranking-item`, (list) => list.map((li) => {
    const time = li.querySelector('.ranking-time');
    const box = (el) => el.getBoundingClientRect();
    return {
      who: li.querySelector('.ranking-handle-name').textContent, side: time.firstChild.textContent,
      sr: time.querySelector('.ranking-sr')?.textContent ?? null, first: li.querySelector('.ranking-first')?.textContent ?? null,
      // Ni la fila ni la cifra se salen.
      over: Math.max(li.scrollWidth - li.clientWidth, Math.ceil(box(time).right - box(li).right), time.scrollWidth - time.clientWidth),
    };
  }));
  const selectedSort = (page) => page.$eval('.ranking-sort[aria-selected="true"]', (b) => [b.dataset.rankSort, b.textContent]);
  const RANK_SIZES = [
    SIZES[0], SIZES[1], { name: '1149', width: 1149, height: 800, touch: false },
    { name: '1366', width: 1366, height: 768, touch: false }, SIZES[5],
  ];
  const WORDS = {
    es: { first: 'Primeros', fast: 'Más rápidos', wins: 'Victorias', label: 'Primero del día', turns: '11 turnos', none: 'sin turnos guardados' },
    en: { first: 'First', fast: 'Fastest', wins: 'Wins', label: 'First of the day', turns: '11 turns', none: 'no turns saved' },
  };
  await Promise.all(RANK_SIZES.flatMap((size) => ['es', 'en'].map((lang) => cardGate(() => test(
    `${size.name} ${lang}: «Primeros» y «Más rápidos», hoy e histórico`, { size, lang, me: LONG }, async (page) => {
      const w = WORDS[lang];
      // Buscar y pulsar de una vez: al llegar los datos la lista se repinta y el botón de antes ya no está.
      const tap = (selector) => page.evaluate((s) => document.querySelector(s).click(), selector);
      const shot = async (name) => { if (RANK_SHOTS) await (await page.$('#ranking-panel')).screenshot({ path: `${RANK_SHOTS}/ranking-menu-${size.name}-${lang}-${name}.png` }); };
      const fits = async () => assert.ok(await page.evaluate(() => document.querySelector('#ranking-panel').scrollWidth <= document.querySelector('#ranking-panel').clientWidth
        && document.documentElement.scrollWidth <= innerWidth), 'el panel se desborda');
      assert.deepEqual(await selectedSort(page), ['time', w.first], 'al abrir salen los primeros');
      let list = await board(page, '#ranking-board');
      assert.equal(list[1].first, w.label);
      assert.equal(list.filter((x) => x.first).length, 1);
      assert.ok(list.every((x) => x.over <= 1), JSON.stringify(list));
      await fits();
      await shot('hoy-primeros');
      await tap('.ranking-sort[data-rank-sort="turns"]');
      await page.waitForFunction(() => /turn/.test(document.querySelector('#ranking-board .ranking-time')?.textContent));
      list = await board(page, '#ranking-board');
      assert.deepEqual(await selectedSort(page), ['turns', w.fast]);
      assert.equal(list[0].side, w.turns);
      assert.equal(list.find((x) => x.who.includes(LONG)).first, w.label);
      assert.ok(list.every((x) => x.over <= 1), JSON.stringify(list));
      await fits();
      await shot('hoy-rapidos');
      await tap('.ranking-more');
      await page.waitForSelector('#ranking-modal[open]');
      const all = await board(page, '#ranking-modal');
      assert.deepEqual(all.map((x) => x.side), ['11 ', '14 ', '19 ', '23 ', '30 ', '—', '—'].map((n) => (n === '—' ? n : n + w.turns.slice(3))));
      assert.deepEqual(all.slice(-2).map((x) => x.sr), [w.none, w.none]);
      assert.match(await page.$eval('#ranking-modal-title', (e) => e.textContent), new RegExp(w.fast));
      assert.ok(all.every((x) => x.over <= 1), JSON.stringify(all));
      if (RANK_SHOTS) await page.screenshot({ path: `${RANK_SHOTS}/ranking-menu-${size.name}-${lang}-ver-mas.png` });
      await tap('.ranking-modal-close');
      await tap('#ranking-tab-all');
      await page.waitForFunction(() => document.querySelector('#ranking-board .ranking-item') && !document.querySelector('#ranking-board .ranking-first'));
      assert.deepEqual(await selectedSort(page), ['turns', w.fast]);
      assert.equal((await board(page, '#ranking-board'))[0].side, w.turns);
      await fits();
      await shot('historico-rapidos');
      await tap('.ranking-sort[data-rank-sort="time"]');
      await page.waitForFunction(() => document.querySelector('.ranking-time').textContent.includes('🏆'));
      assert.deepEqual(await selectedSort(page), ['time', w.wins]);
      await shot('historico-victorias');
    },
  )))));
  await test('las flechas cambian de vista sin cambiar de daily ni de pestaña', { size: SIZES[5] }, async (page) => {
    await page.focus('.ranking-sort[data-rank-sort="time"]');
    await page.keyboard.press('ArrowRight');
    assert.deepEqual(await page.evaluate(() => [document.activeElement.dataset.rankSort, document.activeElement.getAttribute('aria-selected'),
      document.querySelector('[data-rank-tab][aria-selected="true"]').dataset.rankTab]), ['turns', 'true', 'today']);
    assert.match(await page.$eval('#display-name', (e) => e.textContent), /Gold/);
  });
  for (const [name, ranking] of [['vacío', []], ['sin conexión', null]]) {
    await test(`ranking ${name}`, { size: SIZES[1], ranking }, async (page) => {
      assert.match(await page.$eval('.ranking-empty', (e) => e.innerText), ranking ? /Nadie ha ganado/ : /No se pudo cargar/);
      if (SHOTS) await (await page.$('#ranking-panel')).screenshot({ path: `${SHOTS}/ranking-${ranking ? 'vacio' : 'sin-conexion'}.png` });
    });
  }
  await test('ranking con teclado: flechas entre pestañas, Intro en «Ver más» y Esc cierra', { size: SIZES[5] }, async (page) => {
    await page.focus('#ranking-tab-today');
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'ranking-tab-all');
    assert.equal(await page.$eval('#ranking-tab-all', (b) => b.getAttribute('aria-selected')), 'true');
    await page.waitForFunction(() => document.querySelector('.ranking-time').textContent.includes('🏆'));
    assert.match(await page.$eval('#display-name', (e) => e.textContent), /Gold/, 'las flechas no cambian de daily');
    await page.focus('.ranking-more');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#ranking-modal[open]');
    await page.evaluate(() => { window.sameMenu = true; });
    await page.keyboard.press('Escape');
    await wait(400);
    assert.deepEqual(await page.evaluate(() => [window.sameMenu, document.querySelector('#ranking-modal').open]), [true, false], 'Esc no recarga el menú');
  });
  await test('aviso de beta: Intro en el botón abre el buzón', { size: SIZES[5] }, async (page) => {
    await page.focus('#feedback-open');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#feedback-modal[open]');
  });
  await test('un daily nuevo, sin color, sala ni imagen propia, no falla', { size: SIZES[1] }, async (page) => {
    const out = await page.evaluate(async () => {
      const { colorFor, tagsFor, noticesFor } = await import('./daily-card.js');
      const fresh = { id: 'dailynuevo', name: 'Daily Nuevo', playable: false };
      return [colorFor(fresh), tagsFor(fresh), noticesFor(fresh, { reason: 'Sin ROM local' }), noticesFor({ playable: true }, { update: '0.3.1' }), tagsFor({ ...fresh, manifest: { engine: { gen: 5 } } }), tagsFor({ ...fresh, manifest: { modes: ['daily', 'lloron'] } })];
    });
    assert.deepEqual(out, ['#5cff8a', [], { blocked: 'Sin ROM local', update: '' }, { blocked: '', update: 'Actualización 0.3.1 disponible' }, ['5.ª gen'], ['Chill']]);
  });

  const phone = SIZES[1];
  const desk = SIZES[5];
  await test('el vídeo se para: vuelve la imagen; al volver a la pestaña corre otra vez', { size: phone }, async (page) => {
    assert.equal(await videoOpacity(page), '1');
    await page.$eval('.world-loop', (v) => v.pause());
    await wait(100);
    assert.equal(await videoOpacity(page), '0');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForSelector('.world-loop.is-playing', { timeout: 3000 });
  });
  await test('bloqueado: se reintenta al volver a la pestaña y entonces se enseña', { size: phone, blocked: true }, async (page) => {
    const before = await page.evaluate(() => window.playCalls);
    assert.ok(before > 0, 'se intenta al cargar');
    await page.evaluate(() => {
      HTMLMediaElement.prototype.play = window.realPlay;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForSelector('.world-loop.is-playing', { timeout: 3000 });
    assert.equal(await videoOpacity(page), '1');
  });

  for (const [i, view] of ['hof', 'dex', 'ach', 'stats'].entries()) {
    await test(`teclado: Intro en el botón ${view} abre su vista y al cerrar vuelve el foco`, { size: desk }, async (page) => {
      await page.focus('[data-hof-view="hof"]');
      for (let n = 0; n < i; n += 1) await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement.dataset.hofView), view);
      await page.keyboard.press(i % 2 ? 'Space' : 'Enter');
      await page.waitForSelector('#hof-modal[open]');
      assert.equal(await page.$eval('.hof-view[aria-selected="true"]', (b) => b.dataset.view), view);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('#hof-modal').open);
      assert.equal(await page.evaluate(() => document.activeElement.dataset.hofView), view);
      assert.match(page.url(), /\/shell\//, 'no ha entrado en el combate');
    });
  }
  await test('las flechas desde un botón vuelven al selector', { size: desk }, async (page) => {
    await page.focus('[data-hof-view="dex"]');
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true);
    assert.equal(await page.$$eval('.trainer-slot', (s) => s.findIndex((e) => e.classList.contains('is-selected'))), 1);
  });
  await test('lector de pantalla: grupo con título y botones con nombre', { size: desk, lang: 'en' }, async (page) => {
    const root = await page.$('.progress-nav');
    const tree = await page.accessibility.snapshot({ root, interestingOnly: false });
    const names = [];
    const walk = (n) => { if (n.role === 'button') names.push(n.name); n.children?.forEach(walk); };
    walk(tree);
    assert.equal(tree.name.toLowerCase(), 'your progress');
    assert.deepEqual(names, ['Hall of Fame', 'Pokédex', 'Achievements', 'Statistics']);
  });
} finally {
  await browser.close();
  server.kill();
}
console.log(`\n${ok} ok, ${failed} fallos`);
process.exit(failed ? 1 : 0);
