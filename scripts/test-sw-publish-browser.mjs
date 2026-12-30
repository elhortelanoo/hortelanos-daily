// Publicar la web con copias guardadas en el móvil: se abre la versión A, se publica la B (con un módulo que
// exporta algo nuevo) y se vuelve a abrir. El servidor hace lo que GitHub Pages: deja guardar cada archivo 10 minutos.
// Necesita puppeteer-core y Chrome, como test-sw-browser.   SW_FILE=<ruta>: probar otro sw.js (p. ej. el de antes)
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const CHROME = process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((c) => existsSync(c));
if (!CHROME) { console.error('No encuentro Chrome: define CHROME_PATH.'); process.exit(2); }
const PORT = Number(process.env.SW_PUBLISH_TEST_PORT || 8792);
const BASE = `http://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const ANDROID = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';

const server = spawn(process.execPath, [fileURLToPath(new URL('./sw-test-server.mjs', import.meta.url)), ROOT, String(PORT)], { stdio: 'ignore' });
await wait(1200);
const ctl = async (q) => (await fetch(`${BASE}/__ctl?${q}`)).json();
// Sin la copia de páginas vivas del navegador: «atrás» tiene que pasar por el service worker.
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost', '--disable-dev-shm-usage', '--disable-features=BackForwardCache'] });
let ok = 0;
const fails = [];
const check = (name, good, extra = '') => {
  if (good) { ok += 1; console.log(`  ok  ${name}`); } else { fails.push(name); console.log(`  FALLO ${name} ${extra}`); }
};

async function newPage(ctx, { sw = true } = {}) {
  const page = await ctx.newPage();
  await page.emulate({ viewport: { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true }, userAgent: ANDROID });
  if (!sw) await page.evaluateOnNewDocument(() => { delete Navigator.prototype.serviceWorker; });
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  return page;
}
/** Abre el menú en una pestaña nueva y dice qué versión se ve y si ha arrancado. */
async function openMenu(ctx, options) {
  const page = await newPage(ctx, options);
  await page.goto(`${BASE}/shell/`, { waitUntil: 'load' });
  await wait(2500);
  const seen = await page.evaluate(async () => ({
    version: window.__publicada ?? null,
    controlled: Boolean(navigator.serviceWorker?.controller),
    started: document.querySelectorAll('.trainer-slot').length > 0,
  }));
  const { errors } = page;
  await page.close();
  return { ...seen, errors };
}

/** `old`: lo que ya llevaba casi 10 minutos guardado cuando se abrió A. */
async function publish(name, { old = '', sw = true } = {}) {
  await ctl(`publish=A&old=${old}`);
  const ctx = await browser.createBrowserContext();
  await openMenu(ctx, { sw }); // primera visita: se instala el service worker
  const a = await openMenu(ctx, { sw });
  check(`${name}: la versión A se abre${sw ? ' con el service worker al mando' : ''}`, a.version === 'A' && a.started && a.controlled === sw, JSON.stringify(a));
  await ctl('publish=B&reset=1');
  await wait(1500); // caduca lo de `old`
  const b = await openMenu(ctx, { sw });
  const stats = await ctl('');
  await ctx.close();
  return { b, stats };
}

try {
  for (const [name, old] of [['todo guardado a la vez', ''], ['copias de distinta edad', '/shell/app.js']]) {
    const { b } = await publish(name, { old });
    check(`${name}: al volver tras publicar B, el menú arranca`, b.started && b.errors.length === 0, JSON.stringify(b));
    check(`${name}: y es la versión B`, b.version === 'B', JSON.stringify(b));
  }
  // Sin cerrar la pestaña: Chrome guarda además en memoria el JS de la página abierta.
  {
    await ctl('publish=A&old=/shell/app.js');
    const ctx = await browser.createBrowserContext();
    await openMenu(ctx);
    const page = await newPage(ctx);
    await page.goto(`${BASE}/shell/`, { waitUntil: 'load' });
    await wait(1500);
    await ctl('publish=B');
    for (const [name, go] of [['al recargar', () => page.reload({ waitUntil: 'load' })], ['al volver a entrar', () => page.goto(`${BASE}/shell/`, { waitUntil: 'load' })]]) {
      page.errors.length = 0;
      await go();
      await wait(2000);
      const seen = await page.evaluate(() => [window.__publicada, document.querySelectorAll('.trainer-slot').length > 0]);
      check(`misma pestaña, ${name}: arranca y es la versión B`, seen[0] === 'B' && seen[1] && !page.errors.length, `${seen} ${page.errors.join()}`);
    }
    await ctx.close();
  }
  // Entrar con un enlace que redirige, volver con «atrás» y abrir sin conexión: la navegación también se comprueba.
  {
    await ctl('publish=A&old=');
    const ctx = await browser.createBrowserContext();
    await openMenu(ctx);
    const page = await newPage(ctx);
    const slots = () => page.waitForFunction(() => document.querySelectorAll('.trainer-slot').length > 0, { timeout: 8000 }).then(() => true, () => false);
    await page.goto(`${BASE}/shell?a=1`, { waitUntil: 'load' });
    check('enlace con redirección: llega y arranca', await slots() && page.url() === `${BASE}/shell/?a=1`, page.url());
    await page.goto(`${BASE}/runner/licenses.txt`);
    await ctl('publish=B');
    await page.goBack({ waitUntil: 'load' });
    // Con «atrás» Chrome puede usar lo que aún tiene en memoria: vale la A, pero entera.
    check('«atrás» tras publicar: arranca', await slots() && !page.errors.length, page.errors.join());
    await page.goto(`${BASE}/shell/`, { waitUntil: 'load' });
    check('y al abrir otra vez es la versión B', await slots() && await page.evaluate(() => window.__publicada) === 'B', page.errors.join());
    await wait(1500);
    await ctl('offline=1');
    page.errors.length = 0;
    await page.goto(`${BASE}/shell/`, { waitUntil: 'load' });
    check('sin conexión: arranca con lo último visto', await slots() && await page.evaluate(() => window.__publicada) === 'B' && !page.errors.length, page.errors.join());
    await ctl('offline=0');
    await ctx.close();
  }
  // Lo que cuesta: volver a abrir el menú sin que se haya publicado nada.
  {
    await ctl('publish=A&old=');
    const ctx = await browser.createBrowserContext();
    await openMenu(ctx);
    await openMenu(ctx);
    await ctl('reset=1');
    await openMenu(ctx);
    const { gets, notModified, bytes, log } = await ctl('');
    console.log(`  coste al reabrir: ${gets} peticiones, ${notModified} con 304, ${Math.round(bytes / 1024)} KB de archivos`);
    if (process.env.VERBOSE) console.log(log.join('\n'));
    await ctx.close();
  }
  if (process.env.SIN_SW) {
    for (const old of ['', '/shell/app.js']) console.log('sin service worker', JSON.stringify((await publish('sin sw', { old, sw: false })).b));
  }
} finally {
  await browser.close();
  server.kill();
}
console.log(`\n${ok} bien, ${fails.length} mal`);
process.exit(fails.length ? 1 : 0);
