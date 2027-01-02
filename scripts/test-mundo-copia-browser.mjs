// La copia del progreso con medallas, en la pantalla de verdad del menú: exportar, importar (archivo nuevo y
// archivo de antes, sin medallas) y deshacer, en los dos idiomas. Necesita puppeteer-core y Chrome.
//   node scripts/test-mundo-copia-browser.mjs     (COPIA_VIEJA=<archivo> usa uno hecho con la web anterior)
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { harness, shot, wait } from './lib-mundo-browser.mjs';

const h = await harness(Number(process.env.MUNDO_COPIA_PORT || 8872));
const dir = mkdtempSync(join(tmpdir(), 'copia-'));
const stamps = (list) => JSON.stringify({ v: 1, sellos: Object.fromEntries(list.map(([n, sello]) => [n, { sello, fecha: '2026-12-01' }])) });
const medals = (list) => JSON.stringify({ v: 1, medallas: Object.fromEntries(list.map((n) => [n, '2026-12-01'])) });
const seen = (list) => JSON.stringify({ v: 1, vistos: list });
const KEYS = { sellos: 'hortelano:mundo:sellos', medallas: 'hortelano:mundo:medallas', vistos: 'hortelano:mundo:vistos' };

async function site(lang, data) {
  const b = await h.browser();
  const page = await b.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.setBypassServiceWorker(true);
  await page.evaluateOnNewDocument((l, stored) => {
    if (!localStorage.getItem('prueba')) {
      localStorage.setItem('prueba', '1');
      localStorage.setItem('hortelano:lang', l);
      localStorage.setItem('hortelano:install-notice', '1');
      for (const [k, v] of Object.entries(stored)) localStorage.setItem(k, v);
    }
    sessionStorage.setItem('hortelano:skip-boot', '1');
    // El archivo exportado, a mano.
    const create = URL.createObjectURL;
    URL.createObjectURL = (blob) => { blob.text().then((text) => { window.__file = text; }); return create.call(URL, blob); };
  }, lang, data);
  await page.goto(`${h.BASE}/shell/`, { waitUntil: 'load' });
  await page.waitForSelector('.trainer-slot', { visible: true });
  await wait(800);
  return { b, page };
}
const read = (page) => page.evaluate((keys) => Object.fromEntries(Object.entries(keys).map(([name, key]) => {
  const value = JSON.parse(localStorage.getItem(key));
  const inner = value?.[name] ?? (name === 'vistos' ? [] : {}); // sin nada guardado, como vacío
  return [name, Array.isArray(inner) ? inner : Object.fromEntries(Object.entries(inner).map(([n, x]) => [n, x.sello ?? true]))];
})), KEYS);
const click = (page, selector) => page.$eval(selector, (n) => n.click());
const modal = (page) => page.$eval('#progress-modal', (d) => (d.open ? d.innerText : null));
async function importFile(page, path) {
  await page.$eval('#progress-file', (n) => { n.value = ''; }); // como al pulsar «Importar»
  await (await page.$('#progress-file')).uploadFile(path);
  await page.waitForFunction(() => document.getElementById('progress-modal').open, { timeout: 30000 });
  await wait(500);
  return modal(page);
}
async function confirm(page) {
  await click(page, '#progress-confirm');
  await page.waitForFunction(() => !document.getElementById('progress-modal').open, { timeout: 30000 });
  await wait(500);
}
async function undo(page, name) {
  await page.waitForSelector('#progress-undo:not([hidden])', { timeout: 30000 });
  await click(page, '#progress-undo');
  await page.waitForFunction(() => document.getElementById('progress-modal').open, { timeout: 30000 });
  await wait(500);
  const text = await modal(page);
  await shot(page, name);
  await confirm(page);
  return text;
}

const TEXT = {
  es: { medals: /Medallas nuevas: 3\./, stamps: /Sellos nuevos o mejorados: 3\./, undo: /Medallas de Liga: 1\./, same: /Nada cambia/ },
  en: { medals: /New medals: 3\./, stamps: /New or upgraded seals: 3\./, undo: /League medals: 1\./, same: /Nothing changes/ },
};
let failed = 0;
for (const lang of ['es', 'en']) {
  try {
    // Sellos (dos de campeones 16 o más, con el último), medallas y anunciados.
    const source = await site(lang, { [KEYS.sellos]: stamps([[0, 'oro'], [17, 'plata'], [20, 'oro']]), [KEYS.medallas]: medals([0, 18, 19]), [KEYS.vistos]: seen([16, 17, 20]) });
    await click(source.page, '#progress-export');
    await source.page.waitForFunction(() => window.__file, { timeout: 30000 });
    const text = await source.page.evaluate(() => window.__file);
    const file = JSON.parse(text);
    assert.deepEqual(Object.keys(file.mundo.medallas), ['0', '18', '19']);
    assert.deepEqual(file.mundo.vistos, [16, 17, 20]);
    const status = await source.page.$eval('#progress-status', (n) => n.textContent);
    await shot(source.page, `copia-${lang}-exportado`);
    const path = join(dir, `nuevo-${lang}.json`);
    writeFileSync(path, text);
    await source.b.close();

    const dest = await site(lang, { [KEYS.sellos]: stamps([[5, 'oro']]), [KEYS.medallas]: medals([2]) });
    const start = await read(dest.page);
    const summary = await importFile(dest.page, path);
    await shot(dest.page, `copia-${lang}-importar`);
    assert.match(summary, TEXT[lang].stamps);
    assert.match(summary, TEXT[lang].medals);
    await confirm(dest.page);
    const after = await read(dest.page);
    assert.deepEqual(after, { sellos: { 0: 'oro', 5: 'oro', 17: 'plata', 20: 'oro' }, medallas: { 0: true, 2: true, 18: true, 19: true }, vistos: [16, 17, 20] });
    await shot(dest.page, `copia-${lang}-importado`);
    // Otra vez el mismo: no hay nada que hacer.
    await importFile(dest.page, path);
    assert.equal(await dest.page.$eval('#progress-confirm', (n) => n.disabled), true);
    await click(dest.page, '#progress-cancel');
    const undone = await undo(dest.page, `copia-${lang}-deshacer`);
    assert.match(undone, TEXT[lang].undo);
    assert.deepEqual(await read(dest.page), start);

    // Un archivo de antes: sellos y nada más. No quita medallas ni anunciados.
    let old = process.env.COPIA_VIEJA ? readFileSync(process.env.COPIA_VIEJA, 'utf8') : null;
    if (!old) {
      const copy = structuredClone(file);
      delete copy.mundo.medallas;
      delete copy.mundo.vistos;
      old = JSON.stringify(copy);
    }
    const oldPath = join(dir, `viejo-${lang}.json`);
    writeFileSync(oldPath, old);
    const oldStamps = Object.keys(JSON.parse(old).mundo.sellos);
    const oldSummary = await importFile(dest.page, oldPath);
    await shot(dest.page, `copia-${lang}-viejo`);
    assert.doesNotMatch(oldSummary, /Medal|Medall/i);
    await confirm(dest.page);
    const merged = await read(dest.page);
    assert.deepEqual(merged.medallas, start.medallas, 'las medallas siguen');
    for (const n of oldStamps) assert.ok(merged.sellos[n], `sello ${n}`);
    assert.ok(merged.sellos[5]);
    await undo(dest.page, `copia-${lang}-viejo-deshacer`);
    assert.deepEqual(await read(dest.page), start);

    // Solo anunciados nuevos: la tarjeta no se queda vacía.
    const only = { ...structuredClone(file), mundo: { v: 1, sellos: { 5: { sello: 'oro', fecha: '2026-12-01' } }, vistos: [16] } };
    const onlyPath = join(dir, `vistos-${lang}.json`);
    writeFileSync(onlyPath, JSON.stringify(only));
    assert.match(await importFile(dest.page, onlyPath), TEXT[lang].same);
    await click(dest.page, '#progress-cancel');
    assert.deepEqual(dest.page.errors, []);
    await dest.b.close();
    console.log(`  ok  copia ${lang}: «${status}»`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL copia ${lang}\n`, err.message ?? err);
  }
}
await h.close();
console.log(failed ? `copia del progreso en Chrome: ${failed} fallos.` : 'copia del progreso en Chrome: todo bien.');
process.exit(failed ? 1 : 0);
