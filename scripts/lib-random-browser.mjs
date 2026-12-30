// Lo común de las pruebas de «Combate al azar» en Chrome real: abrir un daily, mirar lo guardado y jugar solo.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const CHROME = process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((c) => existsSync(c));
if (!CHROME) { console.error('No encuentro Chrome: define CHROME_PATH.'); process.exit(2); }
export const GAMES = ['dailygold', 'dailyred', 'dailysteven', 'dailycintia'];
export const TODAY = '2027-03-10';
export const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
export const manifestOf = (game) => JSON.parse(readFileSync(new URL(`../games/${game}/game.manifest.json`, import.meta.url), 'utf8'));

export async function launch(port) {
  const server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url)), String(port)], { stdio: 'ignore' });
  await wait(700);
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new', protocolTimeout: 120000,
    args: ['--no-sandbox', '--mute-audio', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost', '--enable-precise-memory-info',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
  });
  return { base: `http://localhost:${port}`, browser, async close() { await browser.close(); server.kill(); } };
}

/**
 * Un daily abierto en su portada, con la fecha fija. Todo lo que no sea este PC se corta y se apunta en
 * `page.outside`: ahí saldría cualquier petición al ranking.
 * @param {{ratio?: number, stored?: object, lang?: string, view?: object, edit?: object}} o
 *   `ratio`: velocidad del emulador a «x2»; `edit`: { archivo: (texto) => texto }
 */
export async function openGame(world, game, { ratio = 2, speed = 'x2', stored = {}, lang = 'es', view = { width: 1280, height: 900 }, edit = {}, query = '' } = {}) {
  const ctx = await world.browser.createBrowserContext();
  const page = await ctx.newPage();
  page.ctx = ctx;
  page.outside = [];
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.setViewport(view);
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  const edits = { '/runner/game-speed.js': (s) => s.replace("'2.000000'", `'${ratio}.000000'`), ...edit };
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.protocol.startsWith('http') && url.origin !== world.base) { page.outside.push(url.href); r.abort(); }
    else if (edits[url.pathname]) r.respond({ contentType: 'text/javascript', body: edits[url.pathname](readFileSync(new URL(`..${url.pathname}`, import.meta.url), 'utf8')) });
    else r.continue();
  });
  await page.evaluateOnNewDocument((now, l, s, saved) => {
    const Real = Date;
    const skew = now - Real.now();
    window.Date = class extends Real {
      constructor(...a) { if (a.length) super(...a); else super(Real.now() + skew); }
      static now() { return Real.now() + skew; }
    };
    // Solo la primera vez: tras recargar manda lo guardado. (about:blank no tiene almacén.)
    try { if (localStorage.getItem('hortelano:lang')) return; } catch { return; }
    for (const [k, v] of Object.entries({
      'hortelano:lang': l, 'hortelano:speed': s, 'hortelano:ranking-ask': 'never', 'hortelano:order-tip': 'never', ...saved,
    })) localStorage.setItem(k, v);
  }, new Date(`${TODAY}T12:00:00`).getTime(), lang, speed, stored);
  await page.goto(`${world.base}/runner/?game=${game}${query}`, { waitUntil: 'load' });
  await atTitle(page);
  return page;
}

export const atTitle = (page, timeout = 60000) => page.waitForFunction(() => window.hortelano
  && document.querySelector('.app').dataset.state === 'title' && !document.querySelector('#archive').hidden, { timeout });
export const playing = (page) => page.waitForFunction(() => document.querySelector('.app').dataset.state === 'playing', { timeout: 60000 });
export const press = (page, id) => page.evaluate((i) => document.getElementById(i).click(), id);

/** Todo lo que el launcher tiene guardado: estadísticas, historial, intentos, combate a medias… */
export const savedState = (page) => page.evaluate(async () => {
  const out = { local: Object.fromEntries(Object.entries(localStorage).sort(([a], [b]) => (a < b ? -1 : 1))), db: {} };
  for (const { name } of await indexedDB.databases()) {
    const db = await new Promise((ok, no) => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result); r.onerror = no; });
    for (const store of db.objectStoreNames) {
      const all = (what) => new Promise((ok, no) => { const r = db.transaction(store).objectStore(store)[what](); r.onsuccess = () => ok(r.result); r.onerror = no; });
      const rows = await Promise.all((await all('getAll')).map(async (row) => JSON.stringify(row, (k, v) => (v instanceof Uint8Array ? [...v] : v))
        + (row?.state instanceof Blob ? row.state.size : '')));
      out.db[`${name}/${store}`] = [JSON.stringify(await all('getAllKeys')), rows];
    }
    db.close();
  }
  return out;
});

/** La RAM viva, en window.live. */
export async function locate(page) {
  for (let i = 0; i < 120; i += 1) {
    const found = await page.evaluate(async () => {
      const { createLiveMemory, findBases } = await import('/runner/live-memory.js');
      const emu = window.hortelano?.emulator;
      if (!emu) return false;
      const heap = emu.getEmscriptenModule().HEAPU8;
      // La semilla no se enseña en ningún sitio: se lee del propio bloque de estado.
      const words = new Uint32Array(heap.buffer, heap.byteOffset, heap.byteLength >>> 2);
      const magic = new Uint32Array(new TextEncoder().encode('DAILYMAX-STATUS1').buffer);
      for (let i = words.indexOf(magic[0]); i !== -1; i = words.indexOf(magic[0], i + 1)) {
        if (words[i + 1] !== magic[1] || words[i + 2] !== magic[2] || words[i + 3] !== magic[3] || !words[i + 4]) continue;
        if (!findBases(heap, words[i + 4]).length) continue;
        const live = createLiveMemory(emu, words[i + 4]);
        if (await live.locate()) { window.live = live; window.seed = words[i + 4]; return true; }
      }
      return false;
    }).catch(() => false);
    if (found) return page.evaluate(() => window.seed);
    await wait(250);
  }
  throw new Error('no se encuentra la RAM');
}

/** Escribe el resultado donde lo escribe la ROM, para no jugar un combate entero en cada caso. */
export const forceResult = (page, won) => page.evaluate((r) => { const s = window.live.read(0x02000af4, 24); s[20] = 2; s[21] = r; }, won ? 1 : 2);

const MOVES = [[], ['right'], ['down'], ['down', 'right']];
const turn = () => ['up', 'left', 'a', 'up', 'left', ...MOVES[Math.floor(Math.random() * 4)], 'a', 'a', 'a'];
/** Juega solo hasta que hay resultado. `won`: quién se queda con 1 PS. `onBattle`: al empezar el combate. */
export async function fight(page, game, won, { ratio = 2, minutes = 8, onBattle = null } = {}) {
  const symbols = JSON.parse(readFileSync(new URL(`../games/${game}/archive/symbols.json`, import.meta.url), 'utf8'));
  await locate(page);
  await page.evaluate(({ party, slots, win }) => {
    const { live } = window;
    const u16 = (b, at) => b[at] | (b[at + 1] << 8);
    const put = (b, at, v) => { b[at] = v & 0xff; b[at + 1] = v >> 8; };
    const one = (b, at) => { if (u16(b, at) > 1) put(b, at, 1); };
    const heal = (b, hp, max) => { if (u16(b, hp) && u16(b, max) < 1000) put(b, hp, u16(b, max)); };
    const foes = slots.length > 1 ? [1, 3] : [1];
    window.rig = setInterval(() => {
      if (!window.hortelano?.emulator || !live.inBattle()) return;
      const mons = live.read(0x020004f4, 560);
      const own = live.read(party, 600);
      for (let i = 0; i < 6; i += 1) (win ? heal : one)(own, i * 100 + 0x56, i * 100 + 0x58);
      for (const b of [0, 1, 2, 3]) {
        const at = b * 140;
        const foe = foes.includes(b);
        if (!foe && b && foes.length === 1) continue;
        if (foe === win) { one(mons, at + 42); for (const s of [2, 6, 8]) one(mons, at + s); } else heal(mons, at + 42, at + 46);
      }
      // Del bando que pierde solo quedan en pie los que están en pista: el combate acaba en un turno o dos.
      const lead = foes.length;
      for (const s of win ? slots : [0]) {
        const p = live.read(party + s * 600, 600);
        for (let i = win && lead > 1 ? 1 : lead; i < 6; i += 1) put(p, i * 100 + 0x56, 0);
      }
    }, 20);
  }, { party: symbols.gPlayerParty, slots: manifestOf(game).battle.opponentParties, win: won });
  let queue = [];
  let still = 0;
  let before = '';
  let k = 0;
  let started = false;
  const end = Date.now() + minutes * 60000;
  for (let n = 0; Date.now() < end; n += 1) {
    const s = await page.evaluate((results) => {
      if (!window.hortelano?.emulator || !window.live) return null;
      const r = window.live.read(results, 22);
      return { ...window.live.status(), inBattle: window.live.inBattle(), down: r[1], turns: r[21], hp: [...window.live.read(0x020004f4 + 42, 2), ...window.live.read(0x020004f4 + 182, 2)].join() };
    }, symbols.gBattleResults).catch(() => null);
    if (!s || s.result) return true;
    if (s.inBattle && !started) { started = true; await onBattle?.(); }
    let button = n % 4 < 2 ? 'up' : 'a';
    if (s.inBattle) {
      const now = JSON.stringify([s.hp, s.turns, s.down]);
      still = now === before ? still + 1 : 0;
      before = now;
      if (!queue.length && still > 18) { queue = ['b', 'b', ...Array((k % 5) + 1).fill('down'), 'a', 'a']; k += 1; still = 0; }
      if (!queue.length) queue = turn();
      button = queue.shift();
    }
    await page.evaluate((b, ms) => window.hortelano?.emulator?.press(b, 1, ms), button, Math.max(25, 120 / ratio)).catch(() => {});
    await wait(Math.max(50, 240 / ratio));
  }
  return false;
}
