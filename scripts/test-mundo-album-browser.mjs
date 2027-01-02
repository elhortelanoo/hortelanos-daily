// El álbum con los campeones que se abren, en Chrome sin ventana: que sin desbloquear no se descargue ni se
// enseñe nada de ellos, las medallas de Liga, y que al actualizar desde el pack 0.1.5 los sellos sigan.
// Necesita puppeteer-core, Chrome y el pack 0.2.0 en games/mundodecampeones/; no corre en la CI.
//   node scripts/test-mundo-album-browser.mjs     (MUNDO_PACK_VIEJO=<carpeta del 0.1.5> para la actualización)
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { harness, info, play, shot, startRun, until, wait } from './lib-mundo-browser.mjs';

const h = await harness(Number(process.env.MUNDO_ALBUM_PORT || 8874));
const captures = process.env.MUNDO_CAPTURAS || null;
const first = (n) => Array.from({ length: n }, (_, i) => i);
const stamps = (list) => JSON.stringify({ v: 1, sellos: Object.fromEntries(list.map((n) => [n, { sello: 'oro', fecha: '2026-12-01' }])) });
const medals = (list) => JSON.stringify({ v: 1, medallas: Object.fromEntries(list.map((n) => [n, '2026-12-01'])) });
const data = (golds, medalList = []) => ({ 'hortelano:mundo:sellos': stamps(first(golds)), 'hortelano:mundo:medallas': medals(medalList) });
const names = [16, 17, 18, 19, 20].flatMap((n) => {
  const file = JSON.parse(readFileSync(new URL(`../shared/mundo-campeones/${n}.json`, import.meta.url), 'utf8'));
  return [file.es, file.en].map((text) => Buffer.from(text, 'base64').toString('utf8'));
});
const HINTS = /mundo-campeones|caras\/\d|\b(de|of) (1[7-9]|2[01])\b/;
const leaks = (text) => [...new Set([...names.filter((name) => new RegExp(`(?<![\\p{L}])${name}(?![\\p{L}])`, 'u').test(text)), ...(HINTS.exec(text)?.slice(0, 1) ?? [])])];

let failed = 0;
async function test(name, fn) {
  try { const detail = await fn(); console.log(`  ok  ${name}${detail ? `: ${detail}` : ''}`); } catch (err) { failed += 1; console.error(`  FAIL ${name}\n`, err.message ?? err); }
}

/** Una página del sitio con lo guardado puesto, apuntando todo lo que se pide. */
async function site(path, { lang = 'es', size = [360, 740, true], storage = {}, b = null } = {}) {
  const browser = b ?? await h.browser();
  const page = await browser.newPage();
  await page.setViewport({ width: size[0], height: size[1], isMobile: size[2], hasTouch: size[2] });
  page.errors = [];
  page.asked = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('request', (r) => page.asked.push(r.url().replace(h.BASE, '')));
  await page.setBypassServiceWorker(true);
  await page.evaluateOnNewDocument((l, stored) => {
    if (!localStorage.getItem('prueba')) {
      localStorage.setItem('prueba', '1');
      localStorage.setItem('hortelano:lang', l);
      localStorage.setItem('hortelano:install-notice', '1');
      for (const [k, v] of Object.entries(stored)) localStorage.setItem(k, v);
    }
    sessionStorage.setItem('hortelano:skip-boot', '1');
    const create = URL.createObjectURL;
    URL.createObjectURL = (blob) => { if (blob.type.includes('json')) blob.text().then((text) => { window.__file = text; }); return create.call(URL, blob); };
  }, lang, storage);
  await page.goto(`${h.BASE}${path}`, { waitUntil: 'load' });
  return { b: browser, page };
}
const MENU = '/shell/?mundo=1';
const GAME = '/mundo/?mundo=1';
async function mundoTab(page) {
  await page.waitForSelector('.mundo-tabs', { visible: true, timeout: 30000 });
  await wait(500);
  await page.click('#mundo-tab-1');
  await wait(1200);
}
const albumOf = (page) => page.evaluate(() => {
  const root = document.querySelector('#sellos') ?? document.querySelector('.mundo-section-sellos');
  return {
    text: root.querySelector('.mundo-sellos-head, .mundo-cover-head').innerText.replace(/\s+/g, ' '),
    faces: root.querySelectorAll('.mundo-cara').length,
    medals: root.querySelectorAll('.mundo-medalla').length,
    labels: [...root.querySelectorAll('.mundo-cara-foto')].map((n) => n.getAttribute('aria-label')),
    wide: document.documentElement.scrollWidth > innerWidth,
  };
});
const dom = (page) => page.evaluate(() => `${document.documentElement.outerHTML}\n${document.body.innerText}`);
async function capture(page, selector, name) {
  await shot(page, name);
  if (!captures) return;
  const node = await page.$(selector);
  await node.screenshot({ path: `${captures}/d-${name}.png` });
}

// Sin nada guardado no hay copia que exportar: por eso hay además un caso con un plateado (0 dorados).
const silver = { 'hortelano:mundo:sellos': JSON.stringify({ v: 1, sellos: { 3: { sello: 'plata', fecha: '2026-12-01' } } }) };
for (const [label, stored] of [['nada guardado', {}], ['0 dorados y un plateado', silver], ['15 dorados', data(15)]]) {
  for (const lang of ['es', 'en']) {
    await test(`con ${label} en ${lang} no se pide ni se enseña nada de los que faltan`, async () => {
      const { b, page } = await site(MENU, { lang, storage: stored });
      await mundoTab(page);
      const album = await albumOf(page);
      assert.equal(album.faces, 16);
      assert.deepEqual(leaks(await dom(page)), [], 'menú, pestaña de Mundo');
      if (Object.keys(stored).length) {
        await page.click('#mundo-tab-0');
        await page.$eval('#progress-export', (n) => n.click());
        await page.waitForFunction(() => window.__file, { timeout: 30000 });
        const file = await page.evaluate(() => window.__file);
        const path = join(mkdtempSync(join(tmpdir(), 'album-')), 'copia.json');
        writeFileSync(path, file);
        await (await page.$('#progress-file')).uploadFile(path);
        await page.waitForFunction(() => document.getElementById('progress-modal').open, { timeout: 30000 });
        await wait(800);
        assert.deepEqual(leaks(await dom(page)), [], 'progreso: exportar e importar');
      }
      await page.goto(`${h.BASE}${GAME}`, { waitUntil: 'load' });
      await page.waitForSelector('.app[data-state="title"]', { timeout: 60000 });
      await wait(1500);
      assert.equal((await albumOf(page)).faces, 16);
      assert.deepEqual(leaks(await dom(page)), [], 'portada del juego');
      const bad = page.asked.filter((url) => /mundo-campeones|\/caras\//.test(url));
      assert.deepEqual(bad, []);
      assert.deepEqual(page.errors, []);
      await b.close();
      return `${page.asked.length} peticiones, ninguna de ellos`;
    });
  }
}

for (const lang of ['es', 'en']) {
  const of = lang === 'es' ? 'de' : 'of';
  const league = lang === 'es' ? 'Liga' : 'League';
  for (const [golds, faces] of [[15, 16], [16, 17], [17, 18], [20, 21]]) {
    await test(`álbum con ${golds} dorados en ${lang}`, async () => {
      const notes = [];
      // Sin medallas, con tres y con todas (también la del último, que no debe contar ni salir).
      for (const [medalList, count] of [[[], 0], [[0, 5, 9], 3], [first(21), Math.min(faces, 20)]]) {
        const { b, page } = await site(MENU, { lang, storage: data(golds, medalList) });
        await mundoTab(page);
        const album = await albumOf(page);
        assert.equal(album.faces, faces);
        assert.equal(album.medals, count, 'medallas pintadas');
        assert.ok(album.text.includes(`${golds} ${of} ${faces}`), album.text);
        assert.ok(album.text.includes(`${league}: ${count} ${of} ${Math.min(faces, 20)}`), album.text);
        assert.equal(album.wide, false, 'sin desplazamiento a lo ancho');
        assert.ok(album.labels.every((label) => /^\S.*: /.test(label)), `sin nombre en ${album.labels.filter((x) => !/^\S.*: /.test(x))}`);
        const asked = page.asked.filter((url) => /mundo-campeones|\/caras\//.test(url)).map((url) => Number(/(\d+)\./.exec(url)[1]));
        assert.deepEqual([...new Set(asked)].sort((a, c) => a - c), first(faces).slice(16), 'solo lo de los abiertos');
        if (medalList.length === 3) await capture(page, '.mundo-section-sellos', `album-${golds}-medallas-menu-movil-${lang}`);
        notes.push(album.text);
        await page.goto(`${h.BASE}${GAME}`, { waitUntil: 'load' });
        await page.waitForSelector('.app[data-state="title"]', { timeout: 60000 });
        await wait(1500);
        const title = await albumOf(page);
        assert.deepEqual([title.faces, title.medals, title.wide], [faces, count, false]);
        if (medalList.length === 3) await capture(page, '#sellos', `album-${golds}-medallas-juego-movil-${lang}`);
        await page.setViewport({ width: 1366, height: 900 });
        await wait(800);
        if (medalList.length === 3) await capture(page, '#sellos', `album-${golds}-medallas-escritorio-${lang}`);
        assert.equal((await albumOf(page)).wide, false);
        assert.deepEqual(page.errors, []);
        await b.close();
      }
      return notes.at(-1);
    });
  }
}

const old = process.env.MUNDO_PACK_VIEJO;
if (old) {
  const games = fileURLToPath(new URL('../games/mundodecampeones', import.meta.url));
  const fresh = join(mkdtempSync(join(tmpdir(), 'pack-')), 'nuevo');
  cpSync(games, fresh, { recursive: true });
  const swap = (from) => { rmSync(games, { recursive: true, force: true }); cpSync(from, games, { recursive: true }); };
  for (const lang of ['es', 'en']) {
    await test(`actualizar desde el 0.1.5 en ${lang}`, async () => {
      swap(old);
      try {
        const storage = { 'hortelano:mundo:sellos': stamps([0, 3, 8]) };
        const { b, page } = await site(GAME, { lang, storage, size: [1366, 768, false] });
        await play(page);
        await startRun(page, 2);
        const saved = (await info(page)).saved;
        assert.ok(saved, 'partida guardada con el 0.1.5');
        await page.goto(`${h.BASE}${GAME}`, { waitUntil: 'load' });
        await page.waitForSelector('#resume:not([hidden])', { timeout: 60000 });
        const before = await albumOf(page);
        swap(fresh);
        await page.reload({ waitUntil: 'load' });
        await page.waitForSelector('#play:not([hidden])', { timeout: 60000 });
        await wait(1500);
        const after = await info(page);
        assert.equal(after.resume, '');
        assert.match(after.title, lang === 'es' ? /se ha actualizado/ : /updated/);
        const album = await albumOf(page);
        assert.deepEqual(album, before);
        assert.equal(await page.evaluate(() => localStorage.getItem('hortelano:mundo:sellos')), stamps([0, 3, 8]));
        await play(page);
        const block = (await until(page, (i) => i.block, 60000, 'el bloque')).block;
        assert.equal(block.version, 2);
        assert.deepEqual(page.errors, []);
        await b.close();
        return `sellos intactos (${album.text}); la partida a medias del 0.1.5 se descarta con aviso «${after.title}»`;
      } finally { swap(fresh); }
    });
  }
}

await h.close();
console.log(failed ? `álbum de Mundo: ${failed} fallos.` : 'álbum de Mundo: todo bien.');
process.exit(failed ? 1 : 0);
