// Manejar «Mundo de Campeones» en Chrome sin ventana, para las pruebas del combate a medias. Necesita
// puppeteer-core, Chrome y el pack 0.2.0 en games/mundodecampeones/ (no van al repositorio).
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CHROME = process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((c) => existsSync(c));
export const SHOTS = process.env.MUNDO_SHOTS || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
export const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

export async function harness(port) {
  const server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url)), String(port)], { stdio: ['ignore', 'pipe', 'ignore'] });
  // Con el puerto ocupado (un servidor de una tanda cortada) no se sigue: las páginas vendrían de otro.
  await new Promise((ready, fail) => {
    server.stdout.once('data', ready);
    server.once('exit', () => fail(new Error(`no arranca el servidor en el puerto ${port}`)));
  });
  const BASE = `http://localhost:${port}`;
  const profiles = [];
  /** Un navegador con perfil propio en disco: se puede matar el proceso y volver a abrir el mismo. */
  async function browser(dir = null) {
    const profile = dir ?? mkdtempSync(join(tmpdir(), 'mundo-'));
    if (!dir) profiles.push(profile);
    const b = await puppeteer.launch({
      executablePath: CHROME,
      headless: 'new',
      userDataDir: profile,
      args: ['--no-sandbox', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost', '--autoplay-policy=no-user-gesture-required'],
    });
    b.profile = profile;
    return b;
  }
  async function open(b, { lang = 'es', touch = false, cpu = 1, storage = {}, init = null } = {}) {
    const page = await b.newPage();
    await page.setViewport(touch ? { width: 360, height: 740, isMobile: true, hasTouch: true } : { width: 1366, height: 768 });
    page.errors = [];
    page.logs = [];
    page.on('pageerror', (e) => page.errors.push(e.message));
    // Toda respuesta con error, con su URL: «Failed to load resource» no dice qué archivo era.
    page.on('response', (r) => { if (r.status() >= 400) console.log(`      HTTP ${r.status()} ${r.url().replace(BASE, '')}`); });
    page.on('requestfailed', (r) => { const why = r.failure()?.errorText; if (why !== 'net::ERR_ABORTED') console.log(`      sin respuesta (${why}) ${r.url().replace(BASE, '')}`); });
    page.on('console', (m) => { if (/partida|Error/.test(m.text())) page.logs.push(m.text()); });
    page.on('dialog', (d) => { void d.accept(); });
    await page.setBypassServiceWorker(true);
    await page.evaluateOnNewDocument((l, data) => {
      if (!localStorage.getItem('prueba')) {
        localStorage.setItem('prueba', '1');
        localStorage.setItem('hortelano:lang', l);
        localStorage.setItem('hortelano:install-notice', '1');
        for (const [k, v] of Object.entries(data)) localStorage.setItem(k, v);
      }
      sessionStorage.setItem('hortelano:skip-boot', '1');
    }, lang, storage);
    if (init) await page.evaluateOnNewDocument(init);
    // La traza: una línea por fotograma con lo que tiene que salir igual al repetir.
    await page.evaluateOnNewDocument(() => {
      window.__trace = [];
      const hooked = new WeakSet();
      setInterval(() => {
        const s = window.hortelanoMundo?.session;
        if (!s?.emu) return;
        let module;
        try { module = s.emu.getEmscriptenModule(); } catch { return; }
        if (hooked.has(module)) return;
        hooked.add(module);
        const before = module.postMainLoop;
        module.postMainLoop = (...args) => {
          before?.(...args);
          if (!s.live || s.loading) return;
          try {
            const a = s.symbols.addresses;
            const heap = module.HEAPU8;
            const from = s.reader.base + (a.battleMons - 0x02000000);
            let hash = 2166136261;
            for (let i = from; i < from + 4 * 0x80; i += 1) hash = Math.imul(hash ^ heap[i], 16777619) >>> 0;
            const hp = (n) => heap[from + n * 140 + 42] | (heap[from + n * 140 + 43] << 8);
            const line = [s.live.frame(), s.live.rng(), hash, s.live.outcome(), s.live.keys(), s.live.mainFunc(), performance.now(),
              heap[s.reader.base + (a.mundo - 0x02000000) + 25], hp(0), hp(1)];
            window.__trace.push(line);
            // Orden de matar (la prueba): lo que pasa mientras muere se sigue mandando, fotograma a fotograma.
            if (window.__dying) window.__more(line);
            if (window.__watch?.(line)) { window.__watch = null; window.__kill(); }
            if (window.__trace.length > 40000) window.__trace.splice(0, 10000);
          } catch { /* cerrando */ }
        };
      }, 5);
    });
    if (cpu > 1) await (await page.createCDPSession()).send('Emulation.setCPUThrottlingRate', { rate: cpu });
    await page.goto(`${BASE}/mundo/?mundo=1`, { waitUntil: 'load' });
    return page;
  }
  async function close() {
    server.kill();
    await wait(500);
    for (const dir of profiles) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows aún lo tiene */ } }
  }
  return { BASE, browser, open, close };
}

export const info = (page) => page.evaluate(() => {
  const app = document.querySelector('.app');
  const s = window.hortelanoMundo?.session;
  const live = s?.live;
  return {
    state: app.dataset.state,
    block: s?.block ?? null,
    loading: s?.loading ?? null,
    replaying: s?.replaying ?? null,
    saved: s?.saved ? { wins: s.saved.wins, mark: s.saved.mark, run: s.saved.run, game: s.saved.game } : null,
    mark: s?.keeper?.mark ?? null,
    stored: s?.saver?.stored ?? false,
    mode: s?.saver?.mode ?? null,
    menu: Boolean(live) && live.mainFunc() === s.symbols.addresses.choose,
    inBattle: Boolean(live) && live.inBattle(),
    outcome: live ? live.outcome() : null,
    frame: live ? live.frame() : null,
    note: document.getElementById('save-note').hidden ? '' : document.getElementById('save-note-text').textContent,
    resume: document.getElementById('resume').hidden ? '' : document.getElementById('resume-text').textContent,
    title: document.getElementById('title-note').textContent,
  };
});

export async function until(page, check, ms = 60000, what = 'la condición') {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await info(page);
    if (check(last)) return last;
    await wait(100);
  }
  throw new Error(`no llega ${what}: ${JSON.stringify(last)}`);
}

export async function key(page, name, after = 300) {
  await page.keyboard.down(name);
  await wait(100);
  await page.keyboard.up(name);
  await wait(after);
}
export async function tap(page, selector, after = 300) {
  const box = await (await page.$(selector)).boundingBox();
  const touch = await page.touchscreen.touchStart(box.x + box.width / 2, box.y + box.height / 2);
  await wait(110);
  await (touch?.end ? touch.end() : page.touchscreen.touchEnd());
  await wait(after);
}
export const KEYS = { a: (p, ms) => key(p, 'x', ms), b: (p, ms) => key(p, 'z', ms), down: (p, ms) => key(p, 'ArrowDown', ms) };
export const TOUCH = { a: (p, ms) => tap(p, '.pad-a', ms), b: (p, ms) => tap(p, '.pad-b', ms), down: (p, ms) => tap(p, '.dpad-down', ms) };

export async function play(page) {
  await page.waitForSelector('.app[data-state="title"]', { timeout: 60000 });
  await page.click('#play');
  await until(page, (i) => i.state === 'playing' && i.block, 90000, 'el menú del juego');
  await wait(1500);
}
/** mode: 1 Liga, 2 Arcade. Hasta el primer punto de guardado. */
export async function startRun(page, mode, pad = KEYS) {
  for (let i = 0; i < mode; i += 1) await pad.down(page, 500);
  for (let i = 0; i < 20; i += 1) {
    if ((await info(page)).block?.saves >= 1) break;
    await pad.a(page, 1500);
  }
  return until(page, (i) => i.saved, 60000, 'el guardado');
}
/** Del punto de guardado al menú de elegir acción del siguiente combate. En la Liga hay que llegar al rival. */
export async function toFight(page, pad = KEYS) {
  const end = Date.now() + 240000;
  let turns = 0;
  while (Date.now() < end) {
    const now = await info(page);
    if (now.menu && now.inBattle) return now;
    if (now.block?.mode === 1 && now.block.where === 2 && !now.inBattle) {
      // La sala: hay que andar hasta el rival.
      await page.keyboard.down('ArrowUp'); await wait(900); await page.keyboard.up('ArrowUp');
    }
    await pad.a(page, 500);
    turns += 1;
  }
  throw new Error(`no llega el menú del combate (${turns}): ${JSON.stringify(await info(page))}`);
}
/** La pantalla azul de un aserto del juego (CrashScreen): casi todo el lienzo en azul puro. */
export async function blueScreen(page) {
  const box = await (await page.$('canvas:not(#camp-canvas):not(#pad-scene)')).boundingBox(); // el del juego
  const png = await page.screenshot({ clip: box, encoding: 'base64' });
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 60; canvas.height = 40;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0, 60, 40);
    const px = ctx.getImageData(0, 0, 60, 40).data;
    let blue = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i + 2] > 180 && px[i] < 90 && px[i + 1] < 90) blue += 1;
    return blue > 60 * 40 * 0.6;
  }, png);
}
export const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
