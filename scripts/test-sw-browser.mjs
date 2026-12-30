// Service worker en Chrome táctil real (sin pantalla): sin conexión, versión de pack (si cambia el manifiesto
// se vuelve a bajar la ROM de ese daily, y solo esa) y no cortar «playing».
// Necesita puppeteer-core y Chrome:  npm i --no-save puppeteer-core ; CHROME_PATH=<chrome> npm run test:sw-browser
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const CHROME = process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((c) => existsSync(c));
if (!CHROME) { console.error('No encuentro Chrome: define CHROME_PATH.'); process.exit(2); }
const PORT = Number(process.env.SW_TEST_PORT || 8791);
const BASE = `http://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ANDROID = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';

const server = spawn(process.execPath, [fileURLToPath(new URL('./sw-test-server.mjs', import.meta.url)), ROOT, String(PORT)], { stdio: 'ignore' });
await wait(1200);
const ctl = async (q) => (await fetch(`${BASE}/__ctl?${q}`)).json();
const stats = async () => (await fetch(`${BASE}/__stats`)).json();

// Aquí se juega un daily de verdad: sin acceso al ranking real, o cada pasada sumaría combates al marcador.
const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--host-resolver-rules=MAP *.workers.dev ~NOTFOUND', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let ok = 0; const fails = [];
const check = (n, c, e = '') => { if (c) ok++; else { fails.push(n); console.log('  FALLO', n, e); } };
const h = (x) => createHash('sha1').update(x).digest('hex').slice(0, 10);

async function openPage(ctx, { touch = true, w = 390, hh = 844 } = {}) {
  const p = await ctx.newPage();
  // La pregunta del @ se prueba en test-intentos-browser.
  await p.evaluateOnNewDocument(() => { try { localStorage.setItem('hortelano:ranking-ask', 'never'); } catch { /* página sin almacenamiento */ } });
  if (touch) await p.emulate({ viewport: { width: w, height: hh, deviceScaleFactor: 1, isMobile: true, hasTouch: true }, userAgent: ANDROID });
  else await p.setViewport({ width: 1280, height: 800 });
  p.__errs = [];
  p.on('pageerror', (e) => { if (!/AudioContext|Cannot resume/.test(e.message)) p.__errs.push(e.message.slice(0, 100)); });
  return p;
}
const state = (p) => p.evaluate(() => document.querySelector('.app')?.dataset.state);
async function tapPlay(p) {
  const c = await p.evaluate(() => { const r = document.getElementById('play').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await p.touchscreen.tap(...c);
}
async function waitState(p, want, tries = 80) {
  for (let i = 0; i < tries; i++) { try { if (await state(p) === want) return true; } catch { /* navegando */ } await wait(300); }
  return false;
}
const frames = async (p) => {
  const el = await p.$('.screen');
  const out = new Set();
  // En un equipo lento (CI sin GPU) el emulador puede tardar en salir de una pantalla fija:
  // se muestrea al menos 8 veces y, mientras no haya movimiento, hasta ~40 s.
  const t0 = Date.now();
  for (let i = 0; i < 8 || (out.size < 2 && Date.now() - t0 < 40000); i++) { out.add(h(await el.screenshot())); await wait(600); }
  return out.size;
};
const swInfo = (p) => p.evaluate(async () => {
  const regs = await navigator.serviceWorker.getRegistrations();
  const r = regs[0];
  return { n: regs.length, active: r?.active?.scriptURL || null, waiting: r?.waiting?.scriptURL || null, installing: r?.installing?.scriptURL || null, controller: navigator.serviceWorker.controller?.scriptURL || null };
});
const cachesInfo = (p) => p.evaluate(async () => {
  const names = await caches.keys();
  const meta = names.includes('hortelano-meta') ? await (await caches.open('hortelano-meta')).match('https://sw.invalid/rom-version/dailyred') : null;
  const rom = names.includes('hortelano-rom-dailyred') ? (await (await caches.open('hortelano-rom-dailyred')).keys()).length : 0;
  const core = names.includes('hortelano-core') ? (await (await caches.open('hortelano-core')).keys()).length : 0;
  return { names, version: meta ? (await meta.json()).version : null, rom, core };
});
const manifestVersion = JSON.parse((await import('node:fs')).readFileSync(`${ROOT}/games/dailyred/game.manifest.json`, 'utf8')).contentVersion;

try {
  // =========================== A) sin conexión + condición 1 ===========================
  console.log('A) sin conexión y versión nueva del SW mientras se juega');
  await ctl('offline=0&version=');
  let ctx = await b.createBrowserContext();
  let p = await openPage(ctx);
  await p.goto(`${BASE}/shell/`, { waitUntil: 'networkidle2' });
  await p.evaluate(() => { window.__marca = 1; });
  for (let i = 0; i < 40; i++) { if ((await swInfo(p)).controller) break; await wait(300); }
  let info = await swInfo(p);
  check('A1 el service worker se registra en táctil', info.n === 1 && /\/sw\.js$/.test(info.active || ''), JSON.stringify(info));
  check('A1 la primera vez toma el control sin recargar la página', Boolean(info.controller) && await p.evaluate(() => window.__marca === 1), JSON.stringify(info));
  await p.goto(`${BASE}/runner/?game=dailyred`, { waitUntil: 'networkidle2' });
  await wait(2500);
  await tapPlay(p);
  check('A2 la partida arranca con el service worker puesto', await waitState(p, 'playing'));
  await wait(3500);
  const c1 = await cachesInfo(p);
  check('A2 quedan guardadas ROM, núcleo (js+wasm) y páginas', c1.names.includes('hortelano-rom-dailyred') && c1.names.some((n) => n.startsWith('hortelano-shell-')) && c1.rom === 1 && c1.core === 2, JSON.stringify(c1));
  check(`A2 la versión del pack guardada es la del manifiesto (${manifestVersion})`, c1.version === manifestVersion, JSON.stringify(c1));
  let st = await stats();
  check('A2 la ROM se bajó una vez', st.romGets === 1, JSON.stringify(st));

  // --- condición 1: llega una versión nueva del service worker mientras se juega ---
  await p.evaluate(() => { window.__marca = 42; window.__cc = 0; navigator.serviceWorker.addEventListener('controllerchange', () => { window.__cc += 1; }); });
  const before = await frames(p);
  check('C1 antes: el emulador avanza (hay movimiento)', before >= 2, String(before));
  await p.evaluate(async () => { await navigator.serviceWorker.register('/sw.js?v=2'); });
  await wait(4000);
  info = await swInfo(p);
  const after = await frames(p);
  check('C1 la página no se recarga con la versión nueva', await p.evaluate(() => window.__marca === 42));
  check('C1 sigue en «playing»', await state(p) === 'playing');
  check('C1 el emulador sigue avanzando', after >= 2, String(after));
  check('C1 la versión nueva queda esperando, sin activarse sola', Boolean(info.waiting) && /\/sw\.js$/.test(info.active || ''), JSON.stringify(info));
  check('C1 no hubo cambio de controlador', (await p.evaluate(() => window.__cc)) === 0);
  await wait(2500);
  check('C1 tras unos segundos más sigue igual (playing y sin recarga)', await state(p) === 'playing' && await p.evaluate(() => window.__marca === 42));

  // --- sin conexión ---
  await p.evaluate(async () => { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); });
  await p.close(); await ctx.close();
  ctx = await b.createBrowserContext(); p = await openPage(ctx);
  await ctl('offline=0');
  await p.goto(`${BASE}/shell/`, { waitUntil: 'networkidle2' });
  for (let i = 0; i < 40; i++) { if ((await swInfo(p)).controller) break; await wait(300); }
  await p.goto(`${BASE}/shell/`, { waitUntil: 'networkidle2' }); await wait(2500); // ya con el service worker al mando: esta visita sí se guarda
  await p.goto(`${BASE}/runner/?game=dailyred`, { waitUntil: 'networkidle2' }); await wait(2500);
  await tapPlay(p);
  check('O1 (en línea) arranca y se guarda', await waitState(p, 'playing'));
  await wait(3500);
  const romBefore = (await stats()).romGets;
  await ctl('offline=1');
  p.__errs.length = 0;
  await p.goto(`${BASE}/runner/?game=dailyred`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch((e) => console.log('goto offline:', e.message.slice(0, 80)));
  for (let i = 0; i < 40; i++) { if (await state(p).catch(() => null) === 'title') break; await wait(300); }
  check('O2 SIN CONEXIÓN la página carga (título del daily)', await state(p).catch(() => null) === 'title');
  await wait(3000);
  await tapPlay(p);
  check('O3 SIN CONEXIÓN «Jugar» arranca con la ROM guardada', await waitState(p, 'playing', 100), `estado=${await state(p).catch(() => '?')}`);
  await wait(1500);
  const fo = await frames(p);
  check('O3 SIN CONEXIÓN el juego se mueve', fo >= 2, String(fo));
  check('O3 sin errores de página', p.__errs.length === 0, JSON.stringify(p.__errs));
  await ctl('offline=1');
  check('O4 no se pidió la ROM a la red sin conexión', (await stats()).romGets === romBefore);
  await p.goto(`${BASE}/shell/`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
  for (let i = 0; i < 40; i++) { if (await p.evaluate(() => document.getElementById('boot')?.hidden === false || !document.getElementById('menu')?.hidden).catch(() => false)) break; await wait(300); }
  check('O5 SIN CONEXIÓN el lanzador (ya visitado) también carga', await p.evaluate(() => Boolean(document.getElementById('shell'))).catch(() => false));
  // La tarjeta de cada daily, aunque nunca se haya elegido: entrenador, sala, medalla y fuente de números.
  const offlineCards = await p.evaluate(async () => {
    const until = async (fn) => { for (let i = 0; i < 50; i += 1) { if (fn()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
    const loads = (src) => new Promise((r) => { const i = new Image(); i.onload = () => r(true); i.onerror = () => r(false); i.src = src; });
    const scene = document.getElementById('display-scene');
    await until(() => document.querySelectorAll('.trainer-slot').length);
    const out = [];
    for (const slot of document.querySelectorAll('.trainer-slot')) {
      const before = scene.firstElementChild;
      if (out.length) slot.click();
      const trainer = await until(() => scene.firstElementChild && (!out.length || scene.firstElementChild !== before));
      const room = scene.style.backgroundImage.match(/url\("(.+)"\)/)?.[1];
      out.push(trainer && Boolean(room) && await loads(room));
    }
    const font = await document.fonts.load('16px "Hortelano Numeros"', '0123').then((f) => f.length === 1, () => false);
    // La tarjeta de Cintia lleva otra imagen que su Hall of Fame: tienen que estar las dos.
    const hof = await loads(new URL('../runner/backgrounds/hall-of-fame/platino-captura.png', location.href).href);
    return { out, hof, medal: await loads(new URL('assets/medalla.png', location.href).href), font };
  }).catch((e) => String(e));
  check('O6 SIN CONEXIÓN las cuatro tarjetas, la sala de Cintia del Hall of Fame, la medalla y los números', offlineCards.hof && offlineCards.out?.length === 4 && offlineCards.out.every(Boolean) && offlineCards.medal && offlineCards.font, JSON.stringify(offlineCards));
  await p.close(); await ctx.close();
  await ctl('offline=0');

  // =========================== B) cambia la versión del pack ===========================
  console.log('B) versión del pack');
  await ctl('offline=0&version=');
  ctx = await b.createBrowserContext(); p = await openPage(ctx);
  await p.goto(`${BASE}/shell/`, { waitUntil: 'networkidle2' });
  for (let i = 0; i < 40; i++) { if ((await swInfo(p)).controller) break; await wait(300); }
  const playOnce = async () => {
    await p.goto(`${BASE}/runner/?game=dailyred`, { waitUntil: 'networkidle2' }); await wait(2200);
    await tapPlay(p);
    const good = await waitState(p, 'playing'); await wait(3000); return good;
  };
  await playOnce();
  const g0 = (await stats()).romGets;
  await playOnce();
  check('B1 misma versión: la ROM no se vuelve a bajar', (await stats()).romGets === g0, `${g0} → ${(await stats()).romGets}`);
  await ctl('version=9.9.9');
  check('B2 versión nueva: la partida arranca', await playOnce());
  const g2 = (await stats()).romGets;
  check('B2 versión nueva: se baja otra vez la ROM de ese daily', g2 === g0 + 1, `${g0} → ${g2}`);
  const c2 = await cachesInfo(p);
  check('B2 la versión guardada pasa a 9.9.9 y sigue habiendo una sola ROM', c2.version === '9.9.9' && c2.rom === 1, JSON.stringify(c2));
  await playOnce();
  check('B3 y después ya no se vuelve a bajar', (await stats()).romGets === g2);
  await p.close(); await ctx.close();
  await ctl('version=');

  // =========================== C) escritorio ===========================
  console.log('C) escritorio con ratón');
  ctx = await b.createBrowserContext(); p = await openPage(ctx, { touch: false });
  await p.goto(`${BASE}/shell/`, { waitUntil: 'networkidle2' }); await wait(2500);
  await p.goto(`${BASE}/runner/?game=dailyred`, { waitUntil: 'networkidle2' }); await wait(2500);
  const d = await p.evaluate(async () => ({ regs: (await navigator.serviceWorker.getRegistrations()).length, ctrl: Boolean(navigator.serviceWorker.controller) }));
  check('D1 escritorio: no se registra ningún service worker', d.regs === 0 && !d.ctrl, JSON.stringify(d));
  await ctx.close();
} finally {
  await b.close();
  server.kill();
}
console.log(`\n=== ${ok} ok, ${fails.length} fallos ===`);
for (const f of fails) console.log(' -', f);
if (fails.length) process.exitCode = 1;
