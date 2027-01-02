// El combate a medias en Chrome real y con las ROM publicadas (docs/COMBATE-A-MEDIAS.md): se juegan turnos,
// se mata la pestaña (o Chrome entero) sin aviso, se vuelve, se pulsa «Seguir el combate» aporreando el mando
// y se compara fotograma a fotograma el azar, los PS, los Pokémon en pista y el turno con lo que se vio antes.
// Solo servidor local; ninguna petición sale de localhost.
//
//   node scripts/test-medias-browser.mjs <caso> [<caso>…]
//   casos:  <juego>:<es|en>   el recorrido completo en esa ROM
//           chrome            matar el proceso de Chrome con perfil en disco
//           rendirse, danada, idioma, pestanas, manana, salir, chill
//           marcador  con el Worker de verdad en `wrangler dev --local` (npm ci en services/ranking-api)
//           coste     mide el coste (ver la función)
//           reintentar perdido rancias jugarrancia tabla medianoche molestar bfcache  (revisión final)
//
// Necesita puppeteer-core y Chrome. MEDIAS_PORT cambia el puerto (de dos procesos a la vez, uno distinto cada uno).
// MEDIAS_SHOTS=<carpeta> guarda capturas.
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseResumeRoms } from '../runner/resume-roms.js';

const PORT = Number(process.env.MEDIAS_PORT || 8981);
const BASE = `http://localhost:${PORT}`;
const RATIO = Number(process.env.MEDIAS_RATIO || 5);
const SHOTS = process.env.MEDIAS_SHOTS || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const CHROME = process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((c) => existsSync(c));
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const json = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const DAY_ZERO = Date.UTC(2026, 10, 2, 12);
const ARGS = ['--no-sandbox', '--mute-audio', '--autoplay-policy=no-user-gesture-required',
  '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'];

const RESUME_ROMS = parseResumeRoms(json('runner/resume-roms.json'));
const gameOf = (id, lang) => {
  const manifest = json(`games/${id}/game.manifest.json`);
  const symbols = json(`games/${id}/${lang === 'en' ? manifest.locales.en.symbols : manifest.archive.symbols}`);
  return { id, lang, manifest, symbols, rom: RESUME_ROMS[symbols.romSha256] };
};

// --- El robot (como scripts/verify-battle-end.mjs) --------------------------------------------
const MOVES = [[], ['right'], ['down'], ['down', 'right']];
const turnKeys = () => ['up', 'left', 'a', 'up', 'left', ...MOVES[Math.floor(Math.random() * MOVES.length)], 'a', 'a', 'a'];
const PARTY = (k) => ['b', 'b', ...Array(k).fill('down'), 'a', 'a'];
const RESCUES = [PARTY(1), PARTY(2), PARTY(3), PARTY(4), PARTY(5)];

/** En la página, antes de que cargue nada: fecha fija y la traza de cada fotograma. */
function preload({ now, lang, symbols, choose, chosen, day, speed, handle }) {
  const Real = Date;
  const shift = now + day * 86400000 - Real.now();
  const xday = () => Number(localStorage.getItem('xday') || 0) * 86400000; // medianoche a mitad de prueba
  window.Date = class extends Real {
    constructor(...a) { if (a.length) super(...a); else super(Real.now() + shift + xday()); }
    static now() { return Real.now() + shift + xday(); }
  };
  localStorage.setItem('hortelano:speed', speed);
  localStorage.setItem('hortelano:ranking-ask', 'never');
  localStorage.setItem('hortelano:order-tip', 'never');
  localStorage.setItem('hortelano:lang', lang);
  if (handle) localStorage.setItem('hortelano:player:instagram', handle);
  const T = window.T = { trace: new Map(), confirms: [], frame: 0, fn: 0, live: null, mode: '', timings: [], ticks: [], rigs: [] };
  let last = null;
  window.__frame = (live, timings, mode) => {
    // Un fallo del gancho a propósito, a mitad de seguir el combate (se llama dentro de su try).
    if (window.__boom && (mode === 'loading' || mode === 'replay')) throw new Error('fallo provocado');
    T.live = live; T.timings = timings; T.mode = mode;
    const frame = live.frame();
    if (frame === last) return;
    last = frame;
    T.ticks.push([frame, performance.now()]);
    const fn = live.mainFunc();
    if (fn === chosen && T.fn !== chosen) T.confirms.push(frame);
    T.fn = fn; T.frame = frame;
    if (!live.inBattle()) return;
    const sig = [live.u32(0x03006c74), live.u32(0x03006c78)];
    for (let b = 0; b < 4; b += 1) sig.push(live.u16(0x020004f4 + b * 140), live.u16(0x020004f4 + b * 140 + 42));
    sig.push(live.u8(symbols.gBattleResults + 21));
    T.trace.set(frame, sig.join(','));
    T.choosing = fn === choose;
  };
}

let server;
let browser;
let worker = null; // caso «marcador»: a quién se le reenvía lo que iría a *.workers.dev

async function newPage(game, { context = null, day = 0, lang = game.lang, size = null, touch = false, speed = 'x2', handle = null, block = null, query = '' } = {}) {
  const ctx = context ?? await browser.createBrowserContext();
  const page = await ctx.newPage();
  page.ctx = ctx;
  page.block = block; // rutas que no llegan (sin red)
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  if (process.env.MEDIAS_LOG) page.on('console', (m) => console.log('  consola', m.type(), m.text().slice(0, 200)));
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (worker && url.hostname.endsWith('.workers.dev')) { void worker.forward(r, url); return; }
    const file = (path) => readFileSync(new URL(`..${path}`, import.meta.url), 'utf8');
    if (page.block?.test(url.pathname)) { r.abort(); return; }
    if (url.protocol.startsWith('http') && url.hostname !== 'localhost') r.abort();
    else if (url.pathname === '/runner/game-speed.js') {
      r.respond({ contentType: 'text/javascript', body: file(url.pathname).replace("'2.000000'", `'${RATIO}.000000'`) });
    } else if (url.pathname === '/runner/fight-saver.js') {
      r.respond({ contentType: 'text/javascript', body: file(url.pathname).replace('/*@test*/', 'globalThis.__frame?.(live, timings, mode);') });
    } else r.continue();
  });
  if (size) await page.setViewport({ width: size[0], height: size[1], hasTouch: touch, isMobile: touch });
  await page.evaluateOnNewDocument(preload, {
    now: worker ? Date.now() : DAY_ZERO, day, lang, speed, handle, symbols: game.symbols, choose: game.rom.choose, chosen: game.rom.chosen,
  });
  await page.goto(`${BASE}/runner/?game=${game.id}${query}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.hortelano && document.querySelector('.app').dataset.state === 'title'
    && document.querySelector('#game-title').textContent !== '…', { timeout: 60000 });
  return page;
}

const visible = (page, selector) => page.evaluate((s) => {
  const el = document.querySelector(s);
  return Boolean(el) && el.getClientRects().length > 0;
}, selector);
const click = (page, selector) => page.evaluate((s) => document.querySelector(s).click(), selector);

async function play(page) {
  await click(page, '#play');
  await page.waitForFunction(() => document.querySelector('.app').dataset.state === 'playing', { timeout: 60000 });
}

const look = (page) => page.evaluate(() => {
  const T = window.T;
  const live = T.live;
  const state = document.querySelector('.app').dataset.state;
  if (state !== 'playing') return { state };
  if (!live?.ready || !window.hortelano.emulator) return null;
  return {
    frame: T.frame, fn: T.fn, inBattle: live.inBattle(), choosing: T.inBattle !== false && T.choosing,
    confirms: T.confirms.length, lastConfirm: T.confirms.at(-1) ?? 0, sig: T.trace.get(T.frame) ?? null,
    state,
  };
});
const hpOf = (sig) => (sig ? sig.split(',').filter((_, i) => i >= 3 && i <= 9 && i % 2 === 1).join() : '');
const speciesOf = (sig) => (sig ? sig.split(',').filter((_, i) => i >= 2 && i <= 8 && i % 2 === 0).join() : '');

/** Juega hasta que `until(estado, datos)`; devuelve lo visto. */
async function robot(page, until, { minutes = 4, weaken = false, slots = [1] } = {}) {
  const seen = { hp: 0, switches: 0, weakened: 0, rescues: 0, newConfirms: 0 };
  let base = null; // elecciones ya contadas al empezar (la repetida al cargar incluida)
  let rigged = -1;
  let queue = [];
  let still = 0;
  let previous = '';
  let species = '';
  let lastConfirms = 0;
  let hpAtConfirm = '';
  const end = Date.now() + minutes * 60000;
  for (let n = 0; Date.now() < end; n += 1) {
    const s = await look(page);
    if (s && s.state !== 'playing') return { ...seen, ended: true, last: s };
    if (s) {
      base ??= s.confirms;
      seen.newConfirms = s.confirms - base;
      if (s.confirms !== lastConfirms) {
        lastConfirms = s.confirms;
        hpAtConfirm = hpOf(s.sig);
        seen.hpSinceConfirm = false;
        seen.switchSinceConfirm = false;
      }
      if (s.sig) {
        if (hpAtConfirm && hpOf(s.sig) !== hpAtConfirm) seen.hpSinceConfirm = true;
        const now = speciesOf(s.sig);
        if (species && now !== species && now.split(',')[0] !== species.split(',')[0]) { seen.switches += 1; seen.switchSinceConfirm = true; }
        species = now;
      }
      // Los propios en pista, a 1 PS: el primer golpe los tumba y hay relevo. Antes de elegir, así va en el estado.
      if (weaken && !seen.switchSinceConfirm && s.confirms !== rigged && s.inBattle && s.choosing) {
        rigged = s.confirms;
        seen.weakened += await page.evaluate(() => {
          const live = window.T.live;
          let done = false;
          for (const b of [0, 2]) {
            const at = 0x020004f4 + b * 140 + 42;
            if (live.u16(at) > 1) { live.read(at, 2).set([1, 0]); done = true; }
          }
          if (done) window.T.rigs.push(window.T.frame);
          return done;
        });
      }
      if (await until(s, seen)) return { ...seen, last: s };
    }
    if (process.env.MEDIAS_LOG && n % 40 === 0) {
      console.log('  robot', n, JSON.stringify({ s, seen }));
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/robot.png` });
    }
    const fighting = Boolean(s?.inBattle);
    let button = n % 4 < 2 ? 'up' : 'a';
    if (fighting) {
      const mark = `${hpOf(s.sig)}|${s.confirms}|${speciesOf(s.sig)}`;
      still = mark === previous ? still + 1 : 0;
      previous = mark;
      if (!queue.length && still >= 30) { queue = [...RESCUES[seen.rescues % RESCUES.length]]; seen.rescues += 1; still = 0; }
      if (!queue.length) queue = turnKeys();
      button = queue.shift();
    }
    await page.evaluate((b, ms) => window.hortelano.emulator?.press(b, 1, ms), button, Math.max(25, 120 / RATIO)).catch(() => {});
    await wait(Math.max(50, 240 / RATIO));
  }
  console.log('  atasco', JSON.stringify(await page.evaluate(() => ({
    state: document.querySelector('.app').dataset.state, mode: window.T?.mode, frame: window.T?.frame,
    live: window.T?.live?.ready ?? null, emu: Boolean(window.hortelano?.emulator), hidden: document.hidden,
  }))));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/fallo-${PORT}.png` });
  throw new Error(`el robot no llegó: ${JSON.stringify({ ...seen, last: await look(page) })}`);
}

// Los fotogramas en los que la prueba escribe en la RAM (tumbar a los propios) no salen del juego ni del
// diario: el de la escritura y el siguiente no se comparan.
const traceOf = (page) => page.evaluate(() => [...window.T.trace]
  .filter(([f]) => !window.T.rigs.some((rig) => f >= rig && f <= rig + 1)));

/** Mata la pestaña de golpe: el proceso de la página muere sin pagehide ni nada. */
async function crash(page) {
  const cdp = await page.createCDPSession();
  cdp.send('Page.crash').catch(() => {});
  await wait(600);
  await page.close().catch(() => {});
}

const savedInfo = (page) => page.evaluate(() => new Promise((resolve) => {
  const open = indexedDB.open('hortelano-partida', 1);
  open.onupgradeneeded = () => { open.result.createObjectStore('fights'); open.result.createObjectStore('journals'); };
  open.onsuccess = () => {
    const req = open.result.transaction('fights').objectStore('fights').getAll();
    req.onsuccess = () => {
      open.result.close();
      resolve(req.result.map((r) => ({ frame: r.frame, turn: r.turn, attemptId: r.attemptId, mode: r.mode, packed: r.state.length })));
    };
  };
}));

const attemptOf = (page, game) => page.evaluate((id) => Object.values(JSON.parse(localStorage.getItem('hortelano:attempts') || '{"entries":{}}').entries)
  .find((e) => e.gameId === id && e.mode === 'daily') ?? null, game.id);
const statsOf = (page, game) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || 'null'), game.manifest.client.statsKey);
const historyOf = (page, game) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || 'null'),
  game.manifest.client.statsKey.replace(/:stats$/, ':history'));

/** Aporrea como un jugador: teclado de verdad y mando en pantalla. */
async function mash(page, done) {
  const keys = ['x', 'z', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'q', 'w', 'ShiftRight', 'F2', 'F4', 'Space'];
  let presses = 0;
  while (!(await done())) {
    const key = keys[Math.floor(Math.random() * keys.length)];
    if (!['F2', 'F4', 'Space'].includes(key)) {
      await page.keyboard.down(key).catch(() => {});
      await wait(15);
      await page.keyboard.up(key).catch(() => {});
    }
    await page.evaluate((b) => {
      const el = document.querySelector(`[data-button="${b}"]`);
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
      el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
    }, presses % 2 ? 'a' : 'b').catch(() => {});
    presses += 1;
    await wait(25);
  }
  return presses;
}

const replaying = (page) => page.evaluate(() => !document.querySelector('#resume-banner').hidden);

/** Vuelve a la partida y compara con lo que se vio. `stopEarly`: se corta a mitad de la repetición. */
async function resume(game, page, before, { stopEarly = false, shot = null, handle = null, disturb = null } = {}) {
  const next = await newPage(game, { context: page.ctx, handle });
  assert.ok(await visible(next, '#resume-go'), `sin aviso de combate a medias (${game.id} ${game.lang})`);
  assert.ok(!(await visible(next, '#play')), '«Jugar» no debe verse');
  const [saved] = await savedInfo(next);
  if (shot && SHOTS) await next.screenshot({ path: `${SHOTS}/${shot}.png` });
  if (disturb) await next.evaluate(disturb);
  await click(next, '#resume-go');
  await next.waitForFunction(() => !document.querySelector('#resume-banner').hidden || window.T.mode === 'record', { timeout: 60000 });
  if (stopEarly) return { page: next, saved };
  const presses = await mash(next, async () => !(await replaying(next)));
  const after = new Map(await traceOf(next));
  const end = await next.evaluate(() => window.T.frame);
  // Del estado guardado hasta lo último visto antes, todo igual.
  const wanted = before.filter(([f]) => f > saved.frame && after.has(f) && f <= end);
  const bad = wanted.filter(([f, sig]) => after.get(f) !== sig);
  if (bad.length && process.env.MEDIAS_LOG) {
    const at = bad[0][0];
    const old = new Map(before);
    for (let f = at - 3; f <= at + 3; f += 1) console.log('  fotograma', f, 'guardado', saved.frame, '| antes', old.get(f), '| ahora', after.get(f));
  }
  assert.equal(bad.length, 0, `${bad.length} fotogramas distintos de ${wanted.length}; el primero ${bad[0]?.[0]}: ${bad[0]?.[1]} / ${after.get(bad[0]?.[0])}`);
  const beforeEnd = before.at(-1)[0];
  assert.ok(wanted.length >= Math.min(beforeEnd - saved.frame, 30) * 0.9, `solo se compararon ${wanted.length} fotogramas (${saved.frame}→${beforeEnd}, fin ${end})`);
  const hps = new Set(wanted.map(([, sig]) => hpOf(sig)));
  const species = new Set(wanted.map(([, sig]) => speciesOf(sig).split(',')[0]));
  return {
    page: next,
    saved,
    report: { desde: saved.frame, hasta: end, visto: beforeEnd, iguales: wanted.length, cambiosPS: hps.size - 1, relevos: species.size - 1, pulsaciones: presses, turno: saved.turn },
  };
}

/** Juego recién empezado hasta el primer menú de elegir. */
async function toBattle(game, page) {
  await play(page);
  return robot(page, (s) => s.inBattle && s.choosing);
}

const winRig = (page, game) => page.evaluate(({ party, slots }) => {
  const rig = () => {
    const live = window.T.live;
    if (!live?.ready || !window.hortelano.emulator) return;
    const one = (at) => { if (live.u16(at) > 1) live.read(at, 2).set([1, 0]); };
    for (const slot of slots) for (let i = 0; i < 6; i += 1) one(party + slot * 600 + i * 100 + 0x56);
    for (const b of slots.length > 1 ? [1, 3] : [1]) for (const at of [42, 2, 6, 8]) one(0x020004f4 + b * 140 + at);
    for (const b of slots.length > 1 ? [0, 2] : [0]) {
      const at = 0x020004f4 + b * 140 + 42;
      if (live.u16(at) > 0 && live.u16(at) < 60) live.read(at, 2).set([200, 0]);
      // Y siempre con algo que haga daño: con los suyos puede no haber golpe posible (inmunidad, sin PP) y el
      // combate no acaba. Cuatro tipos distintos (el robot elige uno al azar) y los PP repuestos.
      const mon = 0x020004f4 + b * 140;
      [129, 247, 94, 53].forEach((move, i) => {
        live.read(mon + 12 + i * 2, 2).set([move & 0xff, move >> 8]);
        live.read(mon + 37 + i, 1).set([15]);
      });
    }
    for (let i = 0; i < 6; i += 1) {
      const at = party + i * 100 + 0x56;
      const hp = live.u16(at);
      const max = live.u16(at + 2);
      if (hp > 0 && hp < max && max < 1000) live.read(at, 2).set([max & 0xff, max >> 8]);
    }
  };
  setInterval(rig, 20);
}, { party: game.symbols.gPlayerParty, slots: game.manifest.battle.opponentParties });

// --- Casos ------------------------------------------------------------------------------------

/** La última acción elegida antes de matar la pestaña va dentro del estado guardado. */
const chosenInside = (r, seen) => assert.ok(r.saved.frame >= seen.last.lastConfirm - 2,
  `el guardado (${r.saved.frame}) es anterior a la última elección (${seen.last.lastConfirm})`);

async function full(game) {
  const out = { rom: `${game.id} ${game.lang}` };
  let page = await newPage(game);
  await toBattle(game, page);
  // 1. Se elige, se ve el golpe y se mata la pestaña.
  let seen = await robot(page, (s, d) => s.confirms >= 2 && d.hpSinceConfirm && s.frame - s.lastConfirm > 200);
  let before = await traceOf(page);
  const id = (await attemptOf(page, game)).attemptId;
  const historyBefore = await historyOf(page, game);
  await crash(page);
  let r = await resume(game, page, before, { shot: `repeticion-${game.id}-${game.lang}` });
  out.golpe = r.report;
  chosenInside(r, seen);
  page = r.page;
  assert.equal((await attemptOf(page, game)).attemptId, id, 'cambió el attempt_id');
  assert.equal(r.saved.attemptId, id);
  // 2. Turno entero con un Pokémon caído y su relevo, hasta el menú siguiente.
  seen = await robot(page, (s, d) => d.newConfirms >= 1 && d.switchSinceConfirm && s.choosing && s.frame - s.lastConfirm > 100, { weaken: true, minutes: 6 });
  before = await traceOf(page);
  await crash(page);
  // 3. Se vuelve a matar a mitad de la repetición, y se sigue otra vez.
  r = await resume(game, page, before, { stopEarly: true });
  await crash(r.page);
  r = await resume(game, r.page, before);
  out.relevo = { ...r.report, cambiosVistos: seen.switches, eleccionesNuevas: seen.newConfirms };
  chosenInside(r, seen);
  page = r.page;
  // 4. Segundo plano: se escribe el diario en el acto; se mata estando oculta.
  seen = await robot(page, (s, d) => s.frame - s.lastConfirm > 100 && ((d.newConfirms >= 1 && d.hpSinceConfirm) || (d.newConfirms >= 3 && s.choosing)));
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await wait(400);
  before = await traceOf(page);
  await crash(page);
  r = await resume(game, page, before);
  out.oculto = r.report;
  chosenInside(r, seen);
  page = r.page;
  // 5. Se acaba de verdad y queda como un combate normal.
  await winRig(page, game);
  await robot(page, (s) => s.state !== 'playing', { minutes: 6 });
  await page.waitForFunction(() => document.querySelector('.app').dataset.state === 'title', { timeout: 30000 });
  await wait(1500);
  const stats = await statsOf(page, game);
  const history = await historyOf(page, game);
  const day = Object.values(history.days)[0];
  assert.equal(day.result, stats.lastResult);
  assert.equal(day.end, 'battle');
  assert.equal(stats.pending, null);
  assert.equal(stats.wins + stats.losses, 1);
  assert.equal(stats.dayStreak, 1);
  assert.ok(Array.isArray(day.team) && day.team.length === 6, 'el historial conserva el equipo');
  if (historyBefore?.pending?.team) assert.deepEqual(day.team.map((m) => m.id), historyBefore.pending.team.map((m) => m.id));
  assert.equal((await attemptOf(page, game)).result.outcome, stats.lastResult);
  assert.deepEqual(await savedInfo(page), [], 'la partida guardada no se ha borrado');
  assert.equal(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('hortelano:partida')).length), 0);
  out.final = { resultado: day.result, turnos: day.fight?.turns ?? null, rivales: day.fight?.rivals ?? null };
  assert.deepEqual(page.errors, []);
  await page.ctx.close();
  return out;
}

/** Un combate empezado, con al menos una acción elegida y guardada, y la pestaña muerta. */
async function left(game, { context, day } = {}) {
  const page = await newPage(game, { context, day });
  await toBattle(game, page);
  await robot(page, (s, d) => s.confirms >= 1 && d.hpSinceConfirm && s.frame - s.lastConfirm > 100);
  return page;
}

async function assertClosed(page, game, end = 'abandoned') {
  assert.ok(!(await visible(page, '#resume-go')), 'no debía ofrecer seguir');
  await page.waitForFunction(() => !document.querySelector('#played').hidden, { timeout: 15000 });
  const stats = await statsOf(page, game);
  assert.equal(stats.lastResult, 'lost');
  assert.equal(stats.losses, 1);
  assert.equal(Object.values((await historyOf(page, game)).days)[0].end, end);
  await wait(500);
  assert.deepEqual(await savedInfo(page), []);
}

const RED = () => gameOf('dailyred', 'es');

/**
 * Coste: lo que tarda el gancho en cada fotograma, la búsqueda en el montón y el hueco entre fotogramas al
 * guardar frente a sin guardar. MEDIAS_CPU=1|4|6 (freno de la CPU), a x1 y x2 de verdad (MEDIAS_RATIO=2).
 */
async function cost() {
  const cpu = Number(process.env.MEDIAS_CPU || 1);
  const out = {};
  for (const speed of ['x1', 'x2']) {
    const game = gameOf(process.env.MEDIAS_GAME || 'dailyred', 'es');
    const page = await newPage(game, { speed });
    const cdp = await page.createCDPSession();
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
    await toBattle(game, page);
    // El gancho, medido por fuera y sin la traza de la prueba.
    await page.evaluate(() => {
      const module = window.hortelano.emulator.getEmscriptenModule();
      const hook = module.postMainLoop;
      window.__hook = [];
      window.__frameKeep = window.__frame;
      module.postMainLoop = (...args) => {
        const t = performance.now();
        hook(...args);
        window.__hook.push(performance.now() - t);
      };
    });
    const end = Date.now() + 40000;
    await robot(page, () => Date.now() > end);
    const data = await page.evaluate(() => ({ hook: window.__hook, ticks: window.T.ticks, saves: window.T.timings, search: window.T.live.searchMs }));
    const sorted = (a) => [...a].sort((x, y) => x - y);
    const q = (a, p) => (a.length ? Math.round(sorted(a)[Math.min(a.length - 1, Math.floor(a.length * p))] * 10) / 10 : null);
    const near = data.saves.map(() => 0);
    const calm = [];
    let block = 0;
    let inBlock = 0;
    for (let i = 1; i < data.ticks.length; i += 1) {
      const [frame, at] = data.ticks[i];
      const gap = at - data.ticks[i - 1][1];
      const k = data.saves.findIndex((s) => frame >= s.frame - 2 && frame <= s.frame + 40);
      if (k >= 0) near[k] = Math.max(near[k], gap);
      else {
        block = Math.max(block, gap);
        inBlock += 1;
        if (inBlock === 43) { calm.push(block); block = 0; inBlock = 0; }
      }
    }
    const saves = near.filter(Boolean);
    out[speed] = {
      busquedaMs: Math.round(data.search),
      ganchoMs: { media: q(data.hook, 0.5), p99: q(data.hook, 0.99), max: q(data.hook, 1) },
      huecoAlGuardarMs: { n: saves.length, mediana: q(saves, 0.5), max: q(saves, 1) },
      huecoSinGuardarMs: { n: calm.length, mediana: q(calm, 0.5), max: q(calm, 1) },
      guardadoMs: q(data.saves.map((s) => s.ms), 0.5),
      estadoKB: data.saves[0] ? Math.round(data.saves[0].bytes / 1024) : null,
      comprimidoKB: q(data.saves.map((s) => s.packed / 1024), 0.5),
    };
    await page.ctx.close();
  }
  return { cpu, ...out };
}

/** El Worker de verdad con su D1 local en una carpeta temporal (como scripts/test-marcador-e2e.mjs). */
async function startWorker(port) {
  const api = fileURLToPath(new URL('../services/ranking-api', import.meta.url)).replaceAll('\\', '/');
  const wrangler = `${api}/node_modules/wrangler/bin/wrangler.js`;
  const tmp = mkdtempSync(join(tmpdir(), 'medias-d1-')).replaceAll('\\', '/');
  const env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: `${tmp}/logs` };
  delete env.CLOUDFLARE_API_TOKEN;
  delete env.CLOUDFLARE_ACCOUNT_ID;
  execFileSync(process.execPath, [wrangler, 'd1', 'migrations', 'apply', 'hortelanos-daily-ranking', '--local', '--persist-to', tmp, '--config', `${api}/wrangler.toml`], { cwd: api, env, stdio: 'pipe' });
  writeFileSync(`${tmp}/entry.js`, `import worker from '${api}/src/index.js';
import { clearMarcadorCache } from '${api}/src/marcador.js';
export default { fetch(request, env, ctx) { clearMarcadorCache(); return worker.fetch(request, env, ctx); } };
`);
  const child = spawn(process.execPath, [wrangler, 'dev', `${tmp}/entry.js`, '--config', `${api}/wrangler.toml`, '--local', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', String(port + 100), '--persist-to', tmp], { cwd: api, env, stdio: 'ignore' });
  const origin = `http://127.0.0.1:${port}`;
  const call = (path, init) => fetch(origin + path, init);
  for (let i = 0; i < 200; i += 1) {
    try { if ((await call('/health')).status === 200) break; } catch { /* aún no */ }
    await wait(300);
  }
  const d1 = `${tmp}/v3/d1/miniflare-D1DatabaseObject`;
  const file = readdirSync(d1).find((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite');
  const log = [];
  return {
    log,
    async forward(request, url) {
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
      try {
        if (request.method() === 'OPTIONS') return await request.respond({ status: 204, headers: cors });
        if (url.pathname.startsWith('/avatar/')) return await request.respond({ status: 404, headers: cors });
        const body = request.method() === 'POST' ? request.postData() ?? (await request.fetchPostData()) : undefined;
        const res = await call(url.pathname + url.search, { method: request.method(), body, headers: { 'content-type': 'application/json', 'cf-connecting-ip': '10.0.0.1' } });
        const text = await res.text();
        log.push({ path: url.pathname, status: res.status, body: body ? JSON.parse(body) : null, data: text });
        return await request.respond({ status: res.status, contentType: 'application/json', headers: cors, body: text });
      } catch { return undefined; }
    },
    get: async (path) => (await call(path)).json(),
    sql(text) {
      const db = new DatabaseSync(`${d1}/${file}`);
      try {
        db.exec('PRAGMA busy_timeout = 5000');
        return /^\s*SELECT/i.test(text) ? db.prepare(text).all() : db.exec(text);
      } finally { db.close(); }
    },
    stop() {
      if (process.platform === 'win32') { try { execFileSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' }); } catch { /* ya no está */ } } else child.kill();
    },
  };
}

const appState = (page) => page.evaluate(() => document.querySelector('.app').dataset.state);
const recording = (page) => page.waitForFunction(() => window.T.mode === 'record' && document.querySelector('#resume-banner').hidden, { timeout: 90000 });
const offered = (page) => page.waitForFunction(() => document.querySelector('#resume-go')?.getClientRects().length > 0, { timeout: 60000 });
/** Pulsa algo que recarga la página y espera a que la nueva esté en la portada. */
async function reloads(page, action) {
  await page.evaluate(() => { window.__vieja = 1; });
  await action();
  await page.waitForFunction(() => !window.__vieja && window.hortelano && document.querySelector('.app').dataset.state === 'title'
    && document.querySelector('#game-title').textContent !== '…', { timeout: 60000 });
}
const partidaLocks = (page) => page.evaluate(async () => (await navigator.locks.query()).held.filter((l) => l.name.startsWith('hortelano:partida:')).length);
const daysOf = async (page, game) => Object.entries((await historyOf(page, game))?.days ?? {}).map(([k, d]) => [k, d.result, d.end]);

/** Combate dejado a medias, abierto de nuevo; `fail` provoca el fallo al seguir. Luego «Reintentar». */
async function retryAfter(fail) {
  const game = RED();
  let page = await left(game);
  const before = await traceOf(page);
  const id = (await attemptOf(page, game)).attemptId;
  await crash(page);
  page = await newPage(game, { context: page.ctx });
  const [saved] = await savedInfo(page);
  await fail.set(page);
  await click(page, '#resume-go');
  await page.waitForFunction(() => document.querySelector('.app').dataset.state === 'error', { timeout: 90000 });
  assert.equal((await attemptOf(page, game)).result, null, 'no es una derrota');
  assert.equal((await statsOf(page, game)).lastPlayed, null);
  assert.equal((await savedInfo(page))[0].frame, saved.frame, 'sigue guardada');
  await fail.clear(page);
  await click(page, '#retry');
  await page.waitForFunction(() => window.T.mode === 'replay' || window.T.mode === 'record', { timeout: 60000 });
  await mash(page, async () => !(await replaying(page)));
  const after = new Map(await traceOf(page));
  const wanted = before.filter(([f]) => f > saved.frame && after.has(f));
  assert.ok(wanted.length > 30, `solo ${wanted.length} fotogramas: no es la misma partida`);
  assert.equal(wanted.filter(([f, sig]) => after.get(f) !== sig).length, 0);
  assert.equal((await attemptOf(page, game)).attemptId, id);
  // El mando no se queda bloqueado: se sigue jugando.
  await robot(page, (s, d) => d.newConfirms >= 1);
  await page.ctx.close();
  return { iguales: wanted.length };
}

/** Una práctica, con un combate a medias guardado: no lo toca, ni el intento, ni stats, ni historial. */
async function practice(game) {
  let page = await left(game);
  await crash(page);
  const all = (p) => p.evaluate(async () => {
    const dump = await new Promise((resolve) => {
      const open = indexedDB.open('hortelano-partida', 1);
      open.onsuccess = () => {
        const tx = open.result.transaction(['fights', 'journals']);
        const out = {};
        for (const name of ['fights', 'journals']) tx.objectStore(name).getAll().onsuccess = (e) => { out[name] = e.target.result; };
        tx.oncomplete = () => { open.result.close(); resolve(out); };
      };
    });
    const local = Object.fromEntries(Object.entries(localStorage).filter(([k]) => /partida|attempts|:stats$|:history$/.test(k)));
    return JSON.stringify({ local, dump }, (k, v) => (v instanceof Uint8Array ? [...v].join() : v));
  });
  page = await newPage(game, { context: page.ctx }); // la oferta repone lo que falte: se compara desde aquí
  const before = await all(page);
  await page.close();
  page = await newPage(game, { context: page.ctx, query: '&seed=12345' });
  assert.ok(await visible(page, '#play') && await visible(page, '#practice-note'));
  assert.ok(!(await visible(page, '#resume-go')), 'en la práctica no se ofrece seguir');
  await play(page);
  for (let i = 0; i < 260; i += 1) {
    await page.evaluate((b) => window.hortelano.emulator?.press(b, 1, 30), i % 4 < 2 ? 'up' : 'a').catch(() => {});
    await wait(60);
  }
  assert.equal(await page.evaluate(() => document.querySelector('.app').dataset.state), 'playing');
  assert.equal(await page.evaluate(() => window.T.live), null, 'la práctica no se guarda');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/practica-${game.id}.png` });
  assert.equal(await all(page), before, 'durante la práctica');
  await page.close(); // cerrar bien, con pagehide
  page = await newPage(game, { context: page.ctx });
  assert.ok(await visible(page, '#resume-go'), 'el combate sigue a medias');
  assert.equal(await all(page), before, 'después de la práctica');
  await page.ctx.close();
}

const CASES = {
  /** El almacén del navegador no contesta: el día se juega igual, sin errores y sin esperar medio minuto. */
  async colgada() {
    const game = RED();
    const page = await newPage(game);
    await page.evaluateOnNewDocument(() => { IDBFactory.prototype.open = () => ({}); });
    const started = Date.now();
    await page.goto(`${BASE}/runner/?game=${game.id}`, { waitUntil: 'load' });
    let errors = 0;
    while (!(await visible(page, '#play') && await page.evaluate(() => Boolean(window.hortelano)))) {
      if (await page.evaluate(() => document.querySelector('.app').dataset.state === 'error')) errors += 1;
      assert.ok(Date.now() - started < 9000, 'tarda demasiado');
      await wait(100);
    }
    assert.equal(errors, 0);
    const ms = Date.now() - started;
    await play(page);
    await page.ctx.close();
    return { ms };
  },
  async practica() {
    for (const id of ['dailyred', 'dailygold', 'dailysteven', 'dailycintia']) await practice(gameOf(id, 'es'));
    return { practica: 'ok' };
  },
  coste: cost,
  reintentar: () => retryAfter({
    set: (page) => { page.block = /\/games\/dailyred\/rom\//; },
    clear: (page) => { page.block = null; },
  }),
  perdido: () => retryAfter({
    set: (page) => page.evaluate(() => { window.__boom = true; }),
    clear: (page) => page.evaluate(() => { window.__boom = false; }),
  }),
  /** Dos portadas con la oferta; una juega; en la otra, «Rendirme» y «Seguir» viejos. */
  async rancias() {
    const game = RED();
    let page = await left(game);
    await crash(page);
    const p1 = await newPage(game, { context: page.ctx });
    const p2 = await newPage(game, { context: page.ctx });
    const p3 = await newPage(game, { context: page.ctx });
    await p1.bringToFront();
    await click(p1, '#resume-go');
    await recording(p1);
    const seen = await robot(p1, (s, d) => d.newConfirms >= 2 && d.hpSinceConfirm && s.frame - s.lastConfirm > 150);
    const before = await traceOf(p1);
    await crash(p1);
    await p3.bringToFront();
    await click(p3, '#resume-quit');
    await reloads(p3, () => click(p3, '#resume-yes'));
    assert.equal((await statsOf(p3, game)).lastPlayed, null, 'el «Rendirme» viejo no apunta nada');
    await p3.close();
    await p2.bringToFront();
    await reloads(p2, () => click(p2, '#resume-go'));
    assert.ok(await visible(p2, '#resume-go'));
    const [saved] = await savedInfo(p2);
    assert.ok(saved.frame >= seen.last.lastConfirm - 2, 'se ofrece lo último que jugó la otra');
    await click(p2, '#resume-go');
    await recording(p2);
    const after = new Map(await traceOf(p2));
    const wanted = before.filter(([f]) => f > saved.frame && after.has(f));
    assert.equal(wanted.filter(([f, sig]) => after.get(f) !== sig).length, 0);
    assert.ok((await look(p2)).frame >= seen.last.lastConfirm);
    await p2.ctx.close();
    return { iguales: wanted.length };
  },
  /** Portada con «Jugar» de antes de que otra pestaña empezara; y candado suelto al volver a la portada. */
  async jugarrancia() {
    const game = RED();
    const p2 = await newPage(game);
    const p1 = await left(game, { context: p2.ctx });
    const id = (await attemptOf(p1, game)).attemptId;
    await crash(p1);
    assert.ok(await visible(p2, '#play'));
    await p2.bringToFront();
    await reloads(p2, () => click(p2, '#play'));
    assert.ok(await visible(p2, '#resume-go') && !(await visible(p2, '#play')), 'ofrece seguir, no empieza otro');
    assert.equal((await attemptOf(p2, game)).attemptId, id);
    await p2.ctx.close();
    const q2 = await newPage(game);
    const q1 = await newPage(game, { context: q2.ctx });
    await toBattle(game, q1);
    await robot(q1, (s, d) => s.confirms >= 1 && d.hpSinceConfirm);
    await crash(q1);
    const q3 = await newPage(game, { context: q2.ctx });
    await click(q3, '#resume-quit');
    await click(q3, '#resume-yes');
    await q3.waitForFunction(() => !document.querySelector('#played').hidden, { timeout: 15000 });
    await q2.bringToFront();
    await click(q2, '#play');
    await q2.waitForFunction(() => document.querySelector('.app').dataset.state === 'title' && !document.querySelector('#played').hidden, { timeout: 60000 });
    assert.equal(await partidaLocks(q2), 0, 'el candado se suelta al volver a la portada');
    await q2.ctx.close();
    return { jugarVieja: 'ok' };
  },
  /** Sin la tabla de ROM no se borra ni se cierra nada: aviso y «Reintentar». */
  async tabla() {
    const game = RED();
    let page = await left(game);
    await crash(page);
    page = await newPage(game, { context: page.ctx, block: /resume-roms\.json$/ });
    const title = await page.evaluate(() => document.querySelector('#resume-title').textContent);
    assert.equal(title, 'No se ha podido comprobar tu combate');
    assert.ok(!(await visible(page, '#play')));
    assert.equal((await statsOf(page, game)).lastPlayed, null);
    assert.equal((await attemptOf(page, game)).result, null);
    assert.equal((await savedInfo(page)).length, 1);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/medias-sin-comprobar.png` });
    page.block = null;
    await reloads(page, () => click(page, '#resume-go'));
    await offered(page);
    assert.equal(await page.evaluate(() => document.querySelector('#resume-title').textContent), 'Tienes un combate a medias');
    await page.ctx.close();
    return { sinTabla: 'ok' };
  },
  /** Pasa la medianoche con el combate abierto en otra pestaña: no se toca nada y al ganar cuadra todo. */
  async medianoche() {
    const game = RED();
    const p1 = await left(game);
    const p2 = await newPage(game, { context: p1.ctx });
    assert.ok(await visible(p2, '#resume-title'));
    await reloads(p2, () => p2.evaluate(() => localStorage.setItem('xday', '1')));
    assert.ok(await visible(p2, '#resume-title'), 'sigue avisando de la otra pestaña');
    assert.ok(!(await visible(p2, '#play')));
    await wait(1000);
    assert.equal((await statsOf(p2, game)).lastPlayed, null);
    assert.deepEqual(await daysOf(p2, game), []);
    assert.equal((await savedInfo(p2)).length, 1);
    await p1.bringToFront();
    await winRig(p1, game);
    await robot(p1, (s) => s.state !== 'playing', { minutes: 6 });
    await p1.waitForFunction(() => document.querySelector('.app').dataset.state === 'title', { timeout: 30000 });
    await wait(1000);
    const stats = await statsOf(p1, game);
    assert.deepEqual([stats.wins, stats.losses, stats.dayStreak, stats.lastResult, stats.pending], [1, 0, 1, 'won', null]);
    assert.deepEqual((await daysOf(p1, game)).map(([, result, end]) => [result, end]), [['won', 'battle']]);
    assert.equal((await attemptOf(p1, game)).result.outcome, 'won');
    await p1.ctx.close();
    return { medianoche: 'ok' };
  },
  /** La repetición con la página ocultándose y perdiendo el foco sin parar. */
  async molestar() {
    const game = RED();
    let page = await left(game);
    const before = await traceOf(page);
    await crash(page);
    const r = await resume(game, page, before, { disturb: () => {
      let on = false;
      setInterval(() => {
        on = !on;
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => on });
        window.dispatchEvent(new Event('blur'));
        document.dispatchEvent(new Event('visibilitychange'));
        if (!on) window.dispatchEvent(new Event('focus'));
      }, 120);
    } });
    await r.page.ctx.close();
    return r.report;
  },
  /** La página vuelve del «atrás» del navegador (bfcache): se recarga. Y el idioma, bloqueado con oferta. */
  async bfcache() {
    const game = RED();
    const back = (page) => reloads(page, () => page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    }));
    const langOff = (page) => page.evaluate(() => [...document.querySelectorAll('.lang-button')].every((b) => b.disabled));
    let page = await newPage(game);
    assert.equal(await langOff(page), false);
    await back(page); // portada con «Jugar»
    await toBattle(game, page);
    await robot(page, (s, d) => s.confirms >= 1 && d.hpSinceConfirm);
    await back(page); // combate en marcha
    assert.ok(await visible(page, '#resume-go'), 'vuelve con la oferta');
    assert.equal(await langOff(page), true, 'idioma bloqueado con oferta');
    await back(page); // portada con oferta
    assert.equal((await statsOf(page, game)).lastPlayed, null);
    await click(page, '#resume-quit');
    await click(page, '#resume-yes');
    await page.waitForFunction(() => !document.querySelector('#played').hidden, { timeout: 15000 });
    assert.equal(await langOff(page), false, 'sin oferta se puede cambiar');
    await page.ctx.close();
    return { bfcache: 'ok' };
  },
  /** La portada con el aviso, en cada ancho y en los dos idiomas. Comprueba que todo cabe. */
  async capturas() {
    const sizes = [[1149, 800], [1366, 768], [1440, 900], [390, 844, true], [360, 740, true], [844, 390, true]];
    const out = {};
    for (const lang of ['es', 'en']) {
      const game = gameOf('dailycintia', lang);
      const first = await left(game);
      await crash(first);
      for (const [w, h, touch = false] of sizes) {
        const page = await newPage(game, { context: first.ctx, size: [w, h], touch });
        await wait(1200);
        for (const step of ['ask', 'sure']) {
          if (step === 'sure') await click(page, '#resume-quit');
          await wait(200);
          const fit = await page.evaluate(() => {
            const card = document.querySelector('.card-title').getBoundingClientRect();
            const buttons = [...document.querySelectorAll('.resume button')].filter((b) => b.getClientRects().length);
            return {
              scroll: document.documentElement.scrollWidth - window.innerWidth,
              fuera: buttons.filter((b) => { const r = b.getBoundingClientRect(); return r.left < card.left - 1 || r.right > card.right + 1 || (card.height && (r.bottom > card.bottom + 1 || r.top < card.top - 1)); }).length,
              botones: buttons.length,
              bajo: Math.round(Math.max(...buttons.map((b) => b.getBoundingClientRect().bottom)) - window.innerHeight),
            };
          });
          assert.equal(fit.botones, 2, `${w} ${lang} ${step}`);
          assert.ok(fit.scroll <= 0 && fit.fuera === 0, `no cabe a ${w}x${h} ${lang} ${step}: ${JSON.stringify(fit)}`);
          out[`${w}x${h}-${lang}-${step}`] = fit.bajo;
          if (SHOTS) await page.screenshot({ path: `${SHOTS}/medias-portada-${w}x${h}-${lang}${step === 'sure' ? '-rendirse' : ''}.png` });
        }
        await page.close();
      }
      // Y repitiendo: el rótulo, sin avisos del emulador encima. El primero en escritorio, el segundo en móvil.
      const [w, h, touch] = lang === 'es' ? [1366, 768, false] : [390, 844, true];
      const page = await newPage(game, { context: first.ctx, size: [w, h], touch });
      await click(page, '#resume-go');
      await page.waitForFunction(() => !document.querySelector('#resume-banner').hidden, { timeout: 60000 });
      await wait(250);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/medias-repitiendo-${w}x${h}-${lang}.png` });
      await first.ctx.close();
    }
    return out;
  },
  /** Mismo intento de principio a fin; contado como rival pasadas 2 h y corregido al ganar. */
  async marcador() {
    const game = RED();
    const handle = 'medias_prueba';
    worker = await startWorker(Number(process.env.MEDIAS_WORKER_PORT || 8986));
    try {
      let page = await newPage(game, { handle });
      await toBattle(game, page);
      await robot(page, (s, d) => s.confirms >= 1 && d.hpSinceConfirm && s.frame - s.lastConfirm > 100);
      const before = await traceOf(page);
      const id = (await attemptOf(page, game)).attemptId;
      await crash(page);
      const date = new Intl.DateTimeFormat('en-CA').format(new Date());
      const rows = () => worker.sql("SELECT attempt_id, result, opened_at FROM attempts WHERE game_id = 'dailyred'");
      assert.deepEqual(rows().map((r) => [r.attempt_id, r.result]), [[id, null]]);
      const counted = async () => {
        const g = (await worker.get(`/marcador?date=${date}`)).games.dailyred;
        return { fights: g.fights, rivals: g.rivals, players: g.players };
      };
      const recent = await counted();
      worker.sql(`UPDATE attempts SET opened_at = opened_at - ${3 * 3600_000}`);
      const old = await counted();
      assert.deepEqual(old, { fights: 1, rivals: 1, players: 0 }, 'pasadas 2 h cuenta para el rival');
      const r = await resume(game, page, before, { handle });
      page = r.page;
      await winRig(page, game);
      await robot(page, (s) => s.state !== 'playing', { minutes: 6 });
      await page.waitForFunction(() => document.querySelector('.app').dataset.state === 'title', { timeout: 30000 });
      for (let i = 0; i < 60 && !worker.log.some((e) => e.path === '/win' && e.status === 201); i += 1) await wait(500);
      const attempts = worker.log.filter((e) => e.path === '/attempt' && !e.body.check);
      assert.deepEqual([...new Set(attempts.map((e) => e.body.attempt_id))], [id], 'un solo attempt_id');
      const win = worker.log.find((e) => e.path === '/win');
      assert.equal(win.body.attempt_id, id);
      assert.equal(win.status, 201, win.data);
      assert.deepEqual(rows().map((row) => [row.attempt_id, row.result]), [[id, 'won']]);
      const after = await counted();
      assert.deepEqual(after, { fights: 1, rivals: 0, players: 1 }, 'el marcador se corrige');
      await page.ctx.close();
      return { recienDejado: recent, pasadas2h: old, alGanar: after };
    } finally {
      worker.stop();
      worker = null;
    }
  },
  async rendirse() {
    const game = RED();
    let page = await left(game);
    await crash(page);
    page = await newPage(game, { context: page.ctx });
    await click(page, '#resume-quit');
    assert.ok(await visible(page, '#resume-yes'));
    await click(page, '#resume-no');
    assert.ok(await visible(page, '#resume-go'), '«Volver» no rinde');
    await click(page, '#resume-quit');
    await click(page, '#resume-yes');
    await assertClosed(page, game, 'left');
    assert.equal((await attemptOf(page, game)).result.outcome, 'left');
    assert.deepEqual(page.errors, []);
    await page.ctx.close();
    return { rendirse: 'ok' };
  },
  async danada() {
    const game = RED();
    let page = await left(game);
    // Se estropea el estado desde el menú, con la pestaña del juego muerta.
    await crash(page);
    const menu = await page.ctx.newPage();
    await menu.goto(`${BASE}/shell/`, { waitUntil: 'domcontentloaded' });
    await menu.evaluate(() => new Promise((resolve) => {
      const open = indexedDB.open('hortelano-partida', 1);
      open.onsuccess = () => {
        const store = open.result.transaction('fights', 'readwrite').objectStore('fights');
        store.openCursor().onsuccess = (e) => {
          const cursor = e.target.result;
          if (!cursor) { open.result.close(); resolve(); return; }
          const record = cursor.value;
          record.state[100] ^= 0xff;
          cursor.update(record).onsuccess = () => cursor.continue();
        };
      };
    }));
    // El menú no da nada por abandonado.
    assert.equal((await statsOf(menu, game)).lastPlayed, null);
    await menu.close();
    page = await newPage(game, { context: page.ctx });
    await assertClosed(page, game);
    assert.deepEqual(page.errors, []);
    await page.ctx.close();
    return { danada: 'ok' };
  },
  async idioma() {
    const game = RED();
    let page = await left(game);
    await crash(page);
    page = await newPage(gameOf('dailyred', 'en'), { context: page.ctx });
    await assertClosed(page, game);
    await page.ctx.close();
    return { otroIdiomaYRom: 'ok' };
  },
  async manana() {
    const game = RED();
    let page = await left(game);
    await crash(page);
    page = await newPage(game, { context: page.ctx, day: 1 });
    assert.ok(!(await visible(page, '#resume-go')));
    assert.ok(await visible(page, '#play'), 'al día siguiente se puede jugar');
    const stats = await statsOf(page, game);
    assert.equal(stats.losses, 1);
    assert.equal(stats.pending, null);
    await wait(500);
    assert.deepEqual(await savedInfo(page), []);
    await page.ctx.close();
    return { otroDia: 'ok' };
  },
  async pestanas() {
    const game = RED();
    const first = await left(game);
    const second = await newPage(game, { context: first.ctx });
    assert.ok(await visible(second, '#resume-title'), 'la segunda pestaña avisa');
    assert.ok(!(await visible(second, '#resume-go')) && !(await visible(second, '#play')), 'ni se sigue ni se empieza');
    assert.equal((await statsOf(second, game)).lastPlayed, null, 'no la da por abandonada');
    assert.equal((await historyOf(second, game)).pending !== null, true);
    if (SHOTS) await second.screenshot({ path: `${SHOTS}/otra-pestana.png` });
    // Al cerrarse la primera, la segunda se entera sola y ofrece seguir.
    await crash(first);
    await second.waitForFunction(() => document.querySelector('#resume-go')?.getClientRects().length > 0, { timeout: 30000 });
    await click(second, '#resume-go');
    await second.waitForFunction(() => window.T.mode === 'record', { timeout: 60000 });
    const third = await newPage(game, { context: first.ctx });
    assert.ok(!(await visible(third, '#resume-go')) && !(await visible(third, '#play')));
    await first.ctx.close();
    return { dosPestanas: 'ok' };
  },
  async salir() {
    const game = RED();
    const page = await newPage(game, { size: [390, 844], touch: true });
    await toBattle(game, page);
    await robot(page, (s, d) => s.confirms >= 1 && d.hpSinceConfirm);
    assert.equal((await savedInfo(page)).length, 1);
    await click(page, '#back-menu');
    assert.ok(await visible(page, '#exit-leave'), 'sin diálogo de salir');
    await Promise.all([page.waitForNavigation(), click(page, '#exit-leave')]);
    const again = await newPage(game, { context: page.ctx, size: [390, 844], touch: true });
    await assertClosed(again, game);
    assert.equal((await attemptOf(again, game)).result.outcome, 'left');
    await page.ctx.close();
    return { salirEsRendirse: 'ok' };
  },
  async chill() {
    const game = RED();
    let page = await newPage(game);
    await page.evaluate(() => document.querySelector('.mode-option[data-mode="lloron"]').click());
    await toBattle(game, page);
    await robot(page, (s, d) => s.confirms >= 1 && d.hpSinceConfirm && s.frame - s.lastConfirm > 100);
    const before = await traceOf(page);
    await crash(page);
    const r = await resume(game, page, before);
    assert.equal(r.saved.mode, 'lloron');
    page = r.page;
    await crash(page);
    page = await newPage(game, { context: page.ctx });
    await click(page, '#resume-quit');
    await click(page, '#resume-yes');
    await wait(800);
    const stats = await statsOf(page, game);
    assert.ok(!stats || stats.losses === 0, 'Modo Chill no toca las stats');
    assert.equal(Object.values((await historyOf(page, game)).days)[0].mode, 'lloron');
    assert.deepEqual(await savedInfo(page), []);
    await page.ctx.close();
    return { chill: r.report };
  },
  /** El proceso de Chrome muere entero, con el perfil en disco. */
  async chrome() {
    const game = RED();
    const dir = mkdtempSync(join(tmpdir(), 'medias-perfil-'));
    const shared = browser;
    const launch = () => puppeteer.launch({ executablePath: CHROME, headless: 'new', userDataDir: dir, args: ARGS, protocolTimeout: 180000 });
    try {
      browser = await launch();
      let page = await left(game, { context: browser.defaultBrowserContext() });
      // Chrome escribe localStorage a disco con retraso (hasta un minuto): aquí se pierden el pendiente y el
      // intento, como al quedarse sin batería, y se reponen con lo guardado en IndexedDB.
      await wait(1000);
      const lost = await attemptOf(page, game);
      const before = await traceOf(page);
      const pid = browser.process().pid;
      if (process.platform === 'win32') execFileSync('taskkill', ['/F', '/T', '/PID', String(pid)], { stdio: 'ignore' });
      else browser.process().kill('SIGKILL');
      await wait(2000);
      browser = await launch();
      if (process.env.MEDIAS_LOG) {
        const probe = await newPage(game, { context: browser.defaultBrowserContext() });
        console.log('  tras matar Chrome', JSON.stringify({
          stats: await statsOf(probe, game), attempt: await attemptOf(probe, game), saved: await savedInfo(probe),
          journal: await probe.evaluate(() => Object.keys(localStorage).join()),
        }));
        await probe.close();
      }
      const r = await resume(game, { ctx: browser.defaultBrowserContext() }, before);
      page = r.page;
      assert.equal((await attemptOf(page, game)).attemptId, lost.attemptId, 'mismo attempt_id');
      assert.equal((await statsOf(page, game)).pending !== null, true);
      await browser.close();
      return { chromeMuerto: r.report };
    } finally {
      browser = shared;
      await wait(500);
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* lo suelta Windows luego */ }
    }
  },
};

const names = process.argv.slice(2);
if (!names.length || !CHROME) { console.error('uso: node scripts/test-medias-browser.mjs <caso>…'); process.exit(2); }
server = spawn(process.execPath, ['scripts/serve.mjs', String(PORT)], { stdio: 'ignore' });
await wait(700);
let bad = 0;
try {
  browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ARGS, protocolTimeout: 180000 });
  for (const name of names) {
    const started = Date.now();
    try {
      const [id, lang] = name.split(':');
      const out = lang ? await full(gameOf(id, lang)) : await CASES[name]();
      console.log('ok ', name, `${Math.round((Date.now() - started) / 1000)}s`, JSON.stringify(out));
    } catch (err) {
      bad += 1;
      console.log('MAL', name, err.stack?.slice(0, 900) ?? err);
    }
  }
} finally {
  await browser?.close();
  server.kill();
}
process.exit(bad ? 1 : 0);
