// Pruebas del service worker (sw.js): se carga el archivo real en un entorno aislado con red y cachés simuladas.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { shouldRegisterServiceWorker, registerServiceWorker } from '../shared/sw-register.js';

const SOURCE = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const SCOPE = 'http://site.test/app/';
const u = (rel) => new URL(rel, SCOPE).href;
const ROM = 'games/dailyred/rom/dailyred.gba.gz';
const MANIFEST = 'games/dailyred/game.manifest.json';
const WASM = 'runner/vendor/mgba_libretro.wasm';
const CORE_JS = 'runner/vendor/mgba_libretro.js';

let ok = 0;
async function test(name, fn) { await fn(); ok += 1; console.log(`  ok  ${name}`); }

// --- caché simulada ---
class FakeCache {
  constructor() { this.map = new Map(); }
  #key(req, opts) {
    const url = typeof req === 'string' ? req : req.url;
    return opts?.ignoreSearch ? url.split('?')[0] : url;
  }
  async match(req, opts) {
    const k = this.#key(req, opts);
    for (const [key, res] of this.map) if ((opts?.ignoreSearch ? key.split('?')[0] : key) === k) return basic(res.clone()); // el navegador conserva el tipo
    return undefined;
  }
  async put(req, res) { this.map.set(typeof req === 'string' ? req : req.url, res.clone()); }
  async delete(req) { return this.map.delete(typeof req === 'string' ? req : req.url); }
  async keys() { return [...this.map.keys()].map((url) => ({ url })); }
}
class FakeCaches {
  constructor() { this.store = new Map(); }
  async open(name) { if (!this.store.has(name)) this.store.set(name, new FakeCache()); return this.store.get(name); }
  async has(name) { return this.store.has(name); }
  async keys() { return [...this.store.keys()]; }
  async delete(name) { return this.store.delete(name); }
}

function basic(res) { Object.defineProperty(res, 'type', { value: 'basic' }); return res; }

// --- entorno: el sw.js se evalúa con estos globales ---
function makeWorker() {
  const net = { online: true, files: new Map(), log: [], delayMs: 0 };
  const caches = new FakeCaches();
  const listeners = {};
  const spy = { claim: 0, skipWaiting: 0 };
  const realSetTimeout = setTimeout;
  const sandbox = {
    console, URL, Request, Response, Headers, Promise, JSON,
    setTimeout: (fn, ms) => realSetTimeout(fn, ms >= 1000 ? 30 : ms), // los plazos de 4-5 s se acortan
    clearTimeout,
    caches,
    registration: { scope: SCOPE },
    clients: { claim: async () => { spy.claim += 1; } },
    skipWaiting: async () => { spy.skipWaiting += 1; },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    fetch: async (input, init = {}) => {
      const url = typeof input === 'string' ? input : input.url;
      const method = init.method || input.method || 'GET';
      net.log.push({ url, method, cache: init.cache ?? input.cache });
      if (net.delayMs) await new Promise((r) => realSetTimeout(r, net.delayMs));
      if (!net.online) throw new TypeError('Failed to fetch');
      const f = net.files.get(url);
      if (!f) return basic(new Response('no', { status: 404 }));
      const body = method === 'HEAD' ? null : f.body;
      return basic(new Response(body, { status: 200, headers: f.headers || {} }));
    },
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox);
  const run = async (urlOrReq, extra = {}) => {
    const request = typeof urlOrReq === 'string'
      ? { url: urlOrReq, method: 'GET', headers: new Headers(extra.headers || {}), mode: extra.mode || 'cors' }
      : urlOrReq;
    const event = { request, pending: [], response: null,
      respondWith(p) { this.response = p; }, waitUntil(p) { this.pending.push(p); } };
    listeners.fetch(event);
    if (!event.response) return { passed: true };
    let res; let error;
    try { res = await event.response; } catch (e) { error = e; }
    await Promise.allSettled(event.pending);
    return { res, error, passed: false };
  };
  const lifecycle = async (type) => {
    const event = { pending: [], waitUntil(p) { this.pending.push(p); } };
    listeners[type]?.(event);
    await Promise.all(event.pending);
  };
  const setFile = (rel, body, headers = {}) => net.files.set(u(rel), { body, headers });
  const setManifest = (version) => setFile(MANIFEST, JSON.stringify({ contentVersion: version }));
  const calls = (rel, method) => net.log.filter((c) => c.url === u(rel) && (!method || c.method === method));
  return { net, caches, run, lifecycle, spy, setFile, setManifest, calls, listeners };
}

// ---------------------------------------------------------------------------------------------
await test('lo que no es nuestro pasa sin tocar: otro origen, POST, Range, vídeo, sw.js', async () => {
  const w = makeWorker();
  assert.equal((await w.run('https://ranking.example.workers.dev/win')).passed, true);
  assert.equal((await w.run({ url: u('shell/app.js'), method: 'POST', headers: new Headers(), mode: 'cors' })).passed, true);
  assert.equal((await w.run(u('shell/fondo.js'), { headers: { range: 'bytes=0-10' } })).passed, true);
  assert.equal((await w.run(u('shell/fondo.mp4'))).passed, true);
  assert.equal((await w.run(u('sw.js'))).passed, true);
  assert.equal((await w.run('http://site.test/otra-app/x.js')).passed, true);
});

await test('páginas: con red siempre lo último; sin red, la copia; sin copia, error', async () => {
  const w = makeWorker();
  w.setFile('shell/app.js', 'v1');
  let r = await w.run(u('shell/app.js'));
  assert.equal(await r.res.text(), 'v1');
  w.setFile('shell/app.js', 'v2'); // despliegue nuevo
  r = await w.run(u('shell/app.js'));
  assert.equal(await r.res.text(), 'v2', 'con red no se sirve la copia vieja');
  w.net.online = false;
  r = await w.run(u('shell/app.js'));
  assert.equal(await r.res.text(), 'v2', 'sin red, la última copia');
  r = await w.run(u('shell/nunca-visto.js'));
  assert.ok(r.error, 'sin red y sin copia falla como siempre');
});

await test('iconos de la pantalla de inicio: con red siempre el nuevo, y sustituye a la copia vieja', async () => {
  for (const name of ['icon-192', 'icon-512', 'icon-512-maskable', 'apple-touch-icon']) {
    const w = makeWorker();
    const rel = `icons/${name}.png`;
    w.setFile(rel, 'viejo');
    await w.run(u(rel));
    w.setFile(rel, 'nuevo');
    assert.equal(await (await w.run(u(rel))).res.text(), 'nuevo');
    w.net.online = false;
    assert.equal(await (await w.run(u(rel))).res.text(), 'nuevo', 'la copia guardada también es la nueva');
  }
});

await test('páginas, JS, CSS y JSON se comprueban con el servidor; lo demás se pide como siempre', async () => {
  const w = makeWorker();
  const asked = async (rel, extra = {}) => {
    w.setFile(rel, 'x');
    await w.run({ url: u(rel), method: 'GET', headers: new Headers(), mode: 'cors', cache: 'default', ...extra });
    return w.calls(rel).at(-1).cache;
  };
  for (const rel of ['shell/app.js', 'shell/style.css', 'catalog/catalog.json', 'manifest.webmanifest', 'shell/index.html', 'shell/']) {
    assert.equal(await asked(rel), 'no-cache', rel);
    assert.equal(await asked(rel, { cache: 'force-cache' }), 'no-cache', `${rel}, con «atrás»`);
  }
  assert.equal(await asked('shell', { mode: 'navigate' }), 'no-cache', 'una navegación, aunque redirija');
  for (const rel of ['icons/icon-192.png', 'runner/vendor/jersey10-numeros.woff2']) assert.equal(await asked(rel), 'default', rel);
  for (const cache of ['no-store', 'reload', 'no-cache']) assert.equal(await asked('shell/app.js', { cache }), cache);
});

await test('JS y páginas llegan marcados para comprobarse siempre, con red o desde la copia; las imágenes no', async () => {
  const w = makeWorker();
  const headers = { 'cache-control': 'max-age=600', 'content-type': 'text/javascript' };
  w.setFile('shell/app.js', 'v1', headers);
  w.setFile('icons/icon-192.png', 'img', headers);
  const control = async (rel) => (await w.run(u(rel))).res.headers.get('cache-control');
  assert.equal(await control('icons/icon-192.png'), 'max-age=600');
  for (const online of [true, false]) {
    w.net.online = online;
    const { res } = await w.run(u('shell/app.js'));
    assert.deepEqual([res.headers.get('cache-control'), res.headers.get('content-type'), await res.text()], ['no-cache', 'text/javascript', 'v1']);
  }
});

await test('páginas: un error HTTP no se guarda ni sustituye a la copia buena', async () => {
  const w = makeWorker();
  w.setFile('shell/app.js', 'bueno');
  await w.run(u('shell/app.js'));
  w.net.files.delete(u('shell/app.js')); // ahora el servidor da 404
  const r = await w.run(u('shell/app.js'));
  assert.equal(r.res.status, 404);
  w.net.online = false;
  assert.equal(await (await w.run(u('shell/app.js'))).res.text(), 'bueno');
});

await test('páginas: red lentísima → se usa la copia (si la hay)', async () => {
  const w = makeWorker();
  w.setFile('shell/app.js', 'copia');
  await w.run(u('shell/app.js'));
  w.net.delayMs = 400; // más que el plazo acortado
  const r = await w.run(u('shell/app.js'));
  assert.equal(await r.res.text(), 'copia');
});

await test('navegación sin copia exacta: sirve la de la misma página con otra query', async () => {
  const w = makeWorker();
  w.setFile('runner/', '<html>runner</html>');
  w.net.files.set(u('runner/?game=dailyred'), { body: '<html>red</html>', headers: {} });
  await w.run({ url: u('runner/?game=dailyred'), method: 'GET', headers: new Headers(), mode: 'navigate' });
  w.net.online = false;
  const r = await w.run({ url: u('runner/?game=dailyred&seed=1'), method: 'GET', headers: new Headers(), mode: 'navigate' });
  assert.equal(await r.res.text(), '<html>red</html>');
});

// ---------------------------------------------------------------------------------------------
await test('ROM, primera vez: se baja, se guarda con su contentVersion y el manifiesto va con cache: no-store', async () => {
  const w = makeWorker();
  w.setManifest('0.2.1'); w.setFile(ROM, 'ROM-A');
  const r = await w.run(u(ROM));
  assert.equal(await r.res.text(), 'ROM-A');
  const manifestCalls = w.calls(MANIFEST);
  assert.equal(manifestCalls.length, 1);
  assert.equal(manifestCalls[0].cache, 'no-store', 'condición 3: salta la caché HTTP');
  assert.ok((await w.caches.open('hortelano-rom-dailyred')).map.has(u(ROM)));
});

await test('ROM ya guardada con la misma versión: no se vuelve a bajar (ni con red)', async () => {
  const w = makeWorker();
  w.setManifest('0.2.1'); w.setFile(ROM, 'ROM-A');
  await w.run(u(ROM));
  const r = await w.run(u(ROM));
  assert.equal(await r.res.text(), 'ROM-A');
  assert.equal(w.calls(ROM).length, 1, 'la ROM solo viajó una vez');
  assert.equal(w.calls(MANIFEST).length, 2, 'pero la versión se consulta siempre por la red');
  assert.ok(w.calls(MANIFEST).every((c) => c.cache === 'no-store'));
});

await test('ROM sin conexión: se sirve la guardada aunque el manifiesto no responda', async () => {
  const w = makeWorker();
  w.setManifest('0.2.1'); w.setFile(ROM, 'ROM-A');
  await w.run(u(ROM));
  w.net.online = false;
  const r = await w.run(u(ROM));
  assert.equal(await r.res.text(), 'ROM-A');
});

await test('ROM: cambia la contentVersion de su pack → se sustituye solo esa ROM', async () => {
  const w = makeWorker();
  w.setManifest('0.2.1'); w.setFile(ROM, 'ROM-A');
  await w.run(u(ROM));
  // otro daily con su propia ROM guardada
  w.setFile('games/dailycintia/game.manifest.json', JSON.stringify({ contentVersion: '0.1.3' }));
  w.setFile('games/dailycintia/rom/dailymaximo.gba.gz', 'ROM-C');
  await w.run(u('games/dailycintia/rom/dailymaximo.gba.gz'));
  w.setManifest('0.2.2'); w.setFile(ROM, 'ROM-B');
  const r = await w.run(u(ROM));
  assert.equal(await r.res.text(), 'ROM-B');
  const red = await (await w.caches.open('hortelano-rom-dailyred')).match(u(ROM));
  assert.equal(await red.text(), 'ROM-B', 'la copia guardada ya es la nueva');
  const r2 = await w.run(u(ROM));
  assert.equal(await r2.res.text(), 'ROM-B');
  assert.equal(w.calls(ROM).length, 2, 'se bajó una vez más y no más');
  const cintia = await (await w.caches.open('hortelano-rom-dailycintia')).match(u('games/dailycintia/rom/dailymaximo.gba.gz'));
  assert.equal(await cintia.text(), 'ROM-C', 'la de otro daily no se toca');
});

await test('ROM: si al renovarla falla la red, no se pierde la vieja', async () => {
  const w = makeWorker();
  w.setManifest('0.2.1'); w.setFile(ROM, 'ROM-A');
  await w.run(u(ROM));
  w.setManifest('0.2.2');
  w.net.files.delete(u(ROM)); // el manifiesto ya es nuevo pero la ROM no llega (404)
  const r = await w.run(u(ROM));
  assert.equal(r.res.status, 404);
  const still = await (await w.caches.open('hortelano-rom-dailyred')).match(u(ROM));
  assert.equal(await still.text(), 'ROM-A');
});

await test('ROM sin versión conocida (manifiesto inaccesible): se sirve pero no se guarda', async () => {
  const w = makeWorker();
  w.setFile(ROM, 'ROM-A'); // sin manifiesto → 404
  const r = await w.run(u(ROM));
  assert.equal(await r.res.text(), 'ROM-A');
  assert.equal((await w.caches.open('hortelano-rom-dailyred')).map.size, 0);
});

// ---------------------------------------------------------------------------------------------
await test('núcleo: se guarda; mismo archivo → no se vuelve a bajar; archivo nuevo → los dos juntos', async () => {
  const w = makeWorker();
  w.setFile(WASM, 'wasm-1', { etag: '"w1"' }); w.setFile(CORE_JS, 'js-1', { etag: '"j1"' });
  await w.run(u(WASM)); await w.run(u(CORE_JS));
  // segunda carga: copia + comprobación en segundo plano; nada ha cambiado
  let r = await w.run(u(WASM));
  assert.equal(await r.res.text(), 'wasm-1');
  assert.equal(w.calls(WASM, 'GET').length, 1, 'sin cambio, el wasm no se baja otra vez');
  assert.ok(w.calls(WASM, 'HEAD').length >= 1);
  assert.equal(w.calls(WASM, 'HEAD')[0].cache, 'no-store');
  // el archivo cambia en el servidor: se sirve aún la copia, pero en segundo plano se renuevan AMBOS
  w.setFile(WASM, 'wasm-2', { etag: '"w2"' }); w.setFile(CORE_JS, 'js-2', { etag: '"j2"' });
  r = await w.run(u(WASM));
  assert.equal(await r.res.text(), 'wasm-1', 'esta carga usa la copia');
  const wasm = await (await w.caches.open('hortelano-core')).match(u(WASM));
  const js = await (await w.caches.open('hortelano-core')).match(u(CORE_JS));
  assert.equal(await wasm.text(), 'wasm-2');
  assert.equal(await js.text(), 'js-2', 'js y wasm se renuevan a la vez');
});

await test('núcleo: sin conexión se sirve la copia y la comprobación no falla', async () => {
  const w = makeWorker();
  w.setFile(WASM, 'wasm-1', { etag: '"w1"' });
  await w.run(u(WASM));
  w.net.online = false;
  const r = await w.run(u(WASM));
  assert.equal(await r.res.text(), 'wasm-1');
  assert.equal(r.error, undefined);
});

// ---------------------------------------------------------------------------------------------
await test('condición 2: un despliegue (activar una versión nueva) no borra ROM, núcleo ni versiones', async () => {
  const w = makeWorker();
  w.setManifest('0.2.1'); w.setFile(ROM, 'ROM-A'); w.setFile(WASM, 'wasm-1', { etag: '"w1"' });
  await w.run(u(ROM)); await w.run(u(WASM)); await w.run(u('shell/app.js'));
  await w.caches.open('hortelano-shell-v0'); // caché de páginas de una versión antigua
  await w.lifecycle('activate');
  const names = await w.caches.keys();
  assert.ok(!names.includes('hortelano-shell-v0'), 'la caché de páginas antigua sí se tira');
  assert.ok(names.includes('hortelano-rom-dailyred'));
  assert.ok(names.includes('hortelano-core'));
  assert.ok(names.includes('hortelano-meta'));
  const rom = await (await w.caches.open('hortelano-rom-dailyred')).match(u(ROM));
  assert.equal(await rom.text(), 'ROM-A');
  // y con la misma contentVersion, la ROM sigue sin bajarse
  await w.run(u(ROM));
  assert.equal(w.calls(ROM).length, 1);
});

await test('condición 1: nunca skipWaiting y no se reclama en actualizaciones (solo la primera vez)', async () => {
  const w = makeWorker();
  await w.lifecycle('install');
  assert.equal(w.spy.skipWaiting, 0);
  await w.lifecycle('activate');
  assert.equal(w.spy.claim, 1, 'primera vez en el dispositivo: toma la página abierta (sin recargar)');
  await w.lifecycle('activate'); // una versión nueva activándose después
  assert.equal(w.spy.claim, 1, 'en actualizaciones no reclama nada');
  assert.equal(w.spy.skipWaiting, 0);
});

await test('condición 1 (guardia estática): sw.js y el registro no contienen skipWaiting ni recargas', () => {
  const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
  const code = noComments(SOURCE);
  assert.doesNotMatch(code, /skipWaiting\s*\(/);
  assert.doesNotMatch(code, /\.reload\s*\(|location\s*\.\s*(href|assign|replace)/);
  const reg = noComments(readFileSync(new URL('../shared/sw-register.js', import.meta.url), 'utf8'));
  assert.doesNotMatch(reg, /reload|controllerchange|skipWaiting|postMessage/);
});

// ---------------------------------------------------------------------------------------------
await test('registro: solo táctil, con soporte, http(s) y sin Tauri', () => {
  const base = { touch: true, hasServiceWorker: true, protocol: 'https:', tauri: false };
  assert.equal(shouldRegisterServiceWorker(base), true);
  assert.equal(shouldRegisterServiceWorker({ ...base, protocol: 'http:' }), true);
  assert.equal(shouldRegisterServiceWorker({ ...base, touch: false }), false, 'escritorio con ratón: nada');
  assert.equal(shouldRegisterServiceWorker({ ...base, tauri: true }), false, 'escritorio (Tauri): nada');
  assert.equal(shouldRegisterServiceWorker({ ...base, hasServiceWorker: false }), false);
  assert.equal(shouldRegisterServiceWorker({ ...base, protocol: 'tauri:' }), false);
  assert.equal(shouldRegisterServiceWorker({ ...base, protocol: 'file:' }), false);
});

await test('registro: no registra nada si no toca, y no toca el navegador', () => {
  let registered = 0;
  const nav = { serviceWorker: { register: () => { registered += 1; return Promise.resolve(); } } };
  const win = { location: { protocol: 'https:' }, document: { readyState: 'complete' }, addEventListener() {} };
  assert.equal(registerServiceWorker({ touch: false, win, nav }), false);
  assert.equal(registered, 0);
  assert.equal(registerServiceWorker({ touch: true, win: { ...win, __TAURI_INTERNALS__: {} }, nav }), false);
  assert.equal(registered, 0);
  assert.equal(registerServiceWorker({ touch: true, win, nav }), true);
  assert.equal(registered, 1);
});

console.log(`service-worker: ${ok} ok, 0 fallos`);
