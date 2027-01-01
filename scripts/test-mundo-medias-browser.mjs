// El combate a medias de «Mundo de Campeones» en Chrome sin ventana, con la ROM de verdad. Necesita
// puppeteer-core, Chrome y el pack 0.2.0 en games/mundodecampeones/; no corre en la CI.
//   npm i --no-save puppeteer-core ; npm run test:mundo-medias-browser [-- caso…]
// MUNDO_JOBS=3 casos a la vez (como mucho 4). Los PS se tocan en memoria solo para provocar caídas, derrotas y
// victorias rápidas, siempre antes de que se guarde el estado del que se repite.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { KEYS, TOUCH, harness, info, key, play, shot, startRun, toFight, until, wait } from './lib-mundo-browser.mjs';

const symbols = JSON.parse(readFileSync(new URL('../games/mundodecampeones/symbols/mundo.json', import.meta.url), 'utf8')).addresses;
const PARTIES = Number(process.env.MUNDO_PARTIES || 0x020320ac); // gParties del ELF; solo para las pruebas
const LEAGUE = 1;
const ARCADE = 2;
const only = process.argv.slice(2);
const jobs = Math.min(4, Number(process.env.MUNDO_JOBS || 3));
const h = await harness(Number(process.env.MUNDO_TEST_PORT || 8878));

// --- Memoria -------------------------------------------------------------------------------------------------
const poke = (page, writes) => page.evaluate((list) => {
  const s = window.hortelanoMundo.session;
  const heap = s.emu.getEmscriptenModule().HEAPU8;
  for (const [addr, value] of list) {
    const at = s.reader.base + (addr - 0x02000000);
    heap[at] = value & 255;
    heap[at + 1] = value >> 8;
  }
}, writes);
const partyHp = (side, i) => PARTIES + side * 600 + i * 100 + 86;
const monHp = (battler) => symbols.battleMons + battler * 140 + 42;
const readHp = (page, battler) => page.evaluate((a) => {
  const s = window.hortelanoMundo.session;
  const heap = s.emu.getEmscriptenModule().HEAPU8;
  const at = s.reader.base + (a - 0x02000000);
  return heap[at] | (heap[at + 1] << 8);
}, monHp(battler));

// --- Traza ---------------------------------------------------------------------------------------------------
const trace = (page) => page.evaluate(() => window.__trace);
const span = (lines) => (lines.length ? `${lines.length} líneas, ${lines[0][0]}..${lines.at(-1)[0]}` : 'vacía');
/** Lo repetido tiene que ser igual, fotograma a fotograma, a lo jugado: azar, combatientes, resultado y menú. */
function compare(before, after) {
  const byFrame = new Map();
  for (const line of before) if (!byFrame.has(line[0])) byFrame.set(line[0], line);
  const last = before.at(-1)[0];
  const done = new Set();
  for (const line of after) {
    const old = byFrame.get(line[0]);
    if (!old || done.has(line[0]) || line[0] > last) continue;
    done.add(line[0]);
    assert.deepEqual([line[1], line[2], line[3], line[5]], [old[1], old[2], old[3], old[5]], `fotograma ${line[0]} (desde ${after[0][0]})`);
  }
  assert.ok(done.size > 20, `solo ${done.size} fotogramas en común (antes ${span(before)}; después ${span(after)})`);
  return done.size;
}

// --- Cerrar y volver -----------------------------------------------------------------------------------------
/** Cierra como se pida y devuelve la página nueva (y el navegador, si hubo que matarlo). */
async function closeBy(how, b, page, options) {
  const before = await trace(page);
  if (how === 'reload') {
    await page.reload({ waitUntil: 'load' });
    return { b, page, before };
  }
  if (how === 'hide') { // a segundo plano (el emulador se para y se anota) y después se cierra la pestaña
    const other = await b.newPage();
    await other.bringToFront();
    await page.waitForFunction(() => document.hidden, { polling: 100 });
    await wait(800);
    const seen = await trace(page);
    await page.close();
    const next = await h.open(b, options);
    await other.close();
    return { b, page: next, before: seen };
  }
  // Matar el navegador entero. Un segundo antes, para que el disco tenga lo escrito.
  await wait(Number(process.env.MUNDO_KILL_AFTER || 1500));
  let seen = await trace(page);
  const { pid } = b.process();
  let dead = false;
  const killed = new Promise((done) => {
    const over = () => { dead = true; done(); };
    if (process.platform === 'win32') execFile('taskkill', ['/F', '/T', '/PID', String(pid)], over);
    else { b.process().kill('SIGKILL'); over(); }
  });
  // El juego sigue corriendo mientras muere: la traza se lee hasta el último momento.
  while (!dead) {
    try { seen = await Promise.race([trace(page), killed.then(() => seen)]); } catch { break; }
    await wait(20);
  }
  await killed;
  await wait(1500);
  const again = await h.browser(b.profile);
  return { b: again, page: await h.open(again, options), before: seen };
}

async function offer(page) {
  await page.waitForSelector('#resume:not([hidden])', { timeout: 60000 });
  return (await info(page)).resume;
}
/** «Seguir» y esperar a que acabe la repetición. `during` se llama con la repetición en marcha. */
async function resumeFight(page, during = null) {
  assert.match(await offer(page), /mitad del combate|middle of the battle/);
  await page.click('#resume-go');
  await until(page, (i) => i.replaying || (i.loading === false && i.block), 90000, 'la repetición');
  if (during) await during();
  return until(page, (i) => i.state === 'playing' && i.loading === false && i.replaying === false, 180000, 'el mando de vuelta');
}

/** Hasta el menú del primer combate, a x2. */
async function reachFight(page, mode, pad = KEYS, beforeFight = null) {
  await play(page);
  await page.click('#speed');
  await startRun(page, mode, pad);
  await wait(800);
  if (beforeFight) await beforeFight();
  await toFight(page, pad);
  await until(page, (i) => i.stored, 30000, 'el estado del combate');
  await wait(1200);
}
/** Elegir «Luchar» y el primer ataque; espera a que se guarde con la acción elegida. */
async function attack(page, pad = KEYS) {
  await pad.a(page, 700);
  await pad.a(page, 100);
  await until(page, (i) => i.mark.played >= i.mark.fight, 20000, '«jugado»');
}

/** Pasa texto hasta que `done`. La B de vez en cuando sale del equipo si se ha abierto al caer el rival. */
async function advance(page, pad, done, ms = 90000, every = 300) {
  const end = Date.now() + ms;
  for (let i = 1; Date.now() < end; i += 1) {
    if (await done()) return true;
    // Ha caído el nuestro: en el equipo, el de al lado.
    if (await readHp(page, 0) === 0) { await pad.b(page, every); await pad.b(page, every); await pad.down(page, every); await pad.a(page, every); await pad.a(page, every); }
    await (i % 4 ? pad.a(page, every) : pad.b(page, every));
  }
  return done();
}

const MOMENTS = {
  menu: async () => {},
  moves: async (page, pad) => { await pad.a(page, 900); },
  attack: async (page, pad) => { await attack(page, pad); await wait(1500); },
  faint: async (page, pad) => {
    await poke(page, [[monHp(1), 1], [partyHp(1, 0), 1]]);
    await attack(page, pad);
    // Mirando a menudo: en cuanto cae entra el siguiente, con los PS enteros.
    await page.evaluate((hp) => {
      window.__fainted = false;
      const s = window.hortelanoMundo.session;
      const heap = s.emu.getEmscriptenModule().HEAPU8;
      const at = s.reader.base + (hp - 0x02000000);
      setInterval(() => { if (!heap[at] && !heap[at + 1]) window.__fainted = true; }, 5);
    }, monHp(1));
    assert.ok(await advance(page, pad, () => page.evaluate(() => window.__fainted), 40000, 100), 'no ha caído el rival');
    await wait(500);
  },
  between: async (page, pad) => { // el combate ganado y aún sin el siguiente punto de guardado
    // Al rival solo le queda el que está fuera, y con 1 PS.
    await poke(page, [[monHp(1), 1], ...Array.from({ length: 6 }, (_, i) => [partyHp(1, i), i ? 0 : 1])]);
    await attack(page, pad);
    assert.ok(await advance(page, pad, async () => (await info(page)).outcome === 1, 180000), 'no se ha ganado');
  },
};

async function point(mode, moment, how, { lang = 'es', touch = false, cpu = 1, twice = false, keys = false } = {}) {
  let b = await h.browser();
  const options = { lang, touch, cpu };
  const pad = touch ? TOUCH : KEYS;
  let page = await h.open(b, options);
  await reachFight(page, mode, pad);
  await MOMENTS[moment](page, pad);
  const was = await info(page);
  await shot(page, `${mode}-${moment}-antes`);
  let closed = await closeBy(how, b, page, options);
  ({ b, page } = closed);
  const during = keys ? async () => {
    // Con la repetición en marcha no llega nada: ni teclado ni mando.
    for (let i = 0; i < 12 && (await info(page)).replaying; i += 1) {
      await page.keyboard.press('x');
      await page.keyboard.press('ArrowDown');
      if (touch) await TOUCH.a(page, 50);
    }
  } : null;
  if (twice) {
    await offer(page);
    await page.click('#resume-go');
    await until(page, (i) => i.replaying, 90000, 'la repetición');
    await wait(400);
    await page.reload({ waitUntil: 'load' });
  }
  const now = await resumeFight(page, during);
  await shot(page, `${mode}-${moment}-despues`);
  assert.equal(now.block.game, was.block.game);
  assert.equal(now.block.mode, mode);
  assert.equal(now.mark.lostAt, null, 'sin marca de derrota');
  assert.equal(now.mark.reopened, true);
  const same = compare(closed.before, await trace(page));
  // Y se sigue jugando.
  const frame = now.frame;
  await wait(1500);
  assert.ok((await info(page)).frame > frame, 'el juego sigue');
  assert.deepEqual(page.errors, []);
  await b.close();
  return `${same} fotogramas iguales`;
}

// --- Casos que no pueden retomarse ---------------------------------------------------------------------------
const editFight = (page, how) => page.evaluate((what) => new Promise((resolve, reject) => {
  const open = indexedDB.open('hortelano-mundo-combate');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction(['fights', 'journals'], 'readwrite');
    const store = tx.objectStore('fights');
    if (what === 'delete') {
      store.delete('mundo');
      tx.objectStore('journals').delete('mundo');
      localStorage.removeItem('hortelano:mundo:diario:mundo');
    } else {
      store.get('mundo').onsuccess = (e) => {
        const record = e.target.result;
        record.state[record.state.length >> 1] ^= 255;
        store.put(record, 'mundo');
      };
    }
    tx.oncomplete = () => { open.result.close(); resolve(); };
  };
}), how);

async function unresumable(mode, how) {
  const b = await h.browser();
  let page = await h.open(b);
  await reachFight(page, mode);
  await attack(page);
  await wait(1500);
  const was = await info(page);
  // Desde otra página del mismo sitio: la del juego, al irse, aún anota.
  await page.goto(`${h.BASE}/catalog/extras.json`);
  await editFight(page, how);
  await page.goto(`${h.BASE}/mundo/?mundo=1`);
  assert.match(await offer(page), mode === LEAGUE ? /la sala/ : /al mapa/);
  await page.click('#resume-go');
  const now = await until(page, (i) => i.state === 'playing' && i.loading === false, 90000, 'el mapa');
  assert.equal(now.block.where === 3, false);
  assert.notEqual(now.mark.lostAt, null, 'marcada como perdida');
  assert.match(now.note, mode === LEAGUE ? /no da medalla/ : /sello plateado/);
  await shot(page, `${mode}-irrecuperable-${how}`);
  // Y se arrastra: cerrar otra vez en el mapa no la limpia.
  await page.reload({ waitUntil: 'load' });
  await offer(page);
  await page.click('#resume-go');
  const again = await until(page, (i) => i.state === 'playing' && i.loading === false, 90000, 'el mapa');
  assert.notEqual(again.mark.lostAt, null);
  assert.equal(again.saved.run, was.saved.run);
  await b.close();
  return `bloque tras retomar: continued=${now.block.continued} lost=${now.block.lost}`;
}

/** Perder de verdad (PS a 1 y el resto del equipo caído) y cerrar al caer el último. */
async function loss(mode) {
  const b = await h.browser();
  let page = await h.open(b);
  await reachFight(page, mode);
  await poke(page, [[monHp(0), 1], ...Array.from({ length: 6 }, (_, i) => [partyHp(0, i), i ? 0 : 1])]);
  await attack(page);
  await advance(page, KEYS, async () => Boolean((await info(page)).block.lost), 120000, 200);
  const was = await info(page);
  assert.equal(was.block.lost, 1, 'no se ha perdido');
  assert.notEqual(was.mark.lostAt, null, 'apuntado');
  await page.reload({ waitUntil: 'load' });
  const text = await offer(page).catch(() => null);
  if (mode === LEAGUE && text === null) { await b.close(); return 'la Liga perdida ya había acabado al cerrar'; }
  assert.match(text, mode === LEAGUE ? /la sala/ : /al mapa/);
  await page.click('#resume-go');
  const now = await until(page, (i) => i.state === 'playing' && i.loading === false, 90000, 'el mapa');
  assert.notEqual(now.block.where, 3);
  assert.notEqual(now.mark.lostAt, null);
  // El juego ya sabe que esa partida está perdida (CONF01, byte 28).
  await toFight(page);
  const fight = await info(page);
  await b.close();
  return `al volver: continued=${fight.block.continued} lost=${fight.block.lost}`;
}

/**
 * El hueco: la barra ya está a 0 y el juego aún no ha puesto el byte 25 (unos cientos de fotogramas). Cerrar ahí
 * tiene que retomar el combate (y acabar perdiéndolo) o dar la partida por perdida.
 */
async function gap(mode, how) {
  let b = await h.browser();
  let page = await h.open(b);
  await reachFight(page, mode);
  await poke(page, [[monHp(0), 1], ...Array.from({ length: 6 }, (_, i) => [partyHp(0, i), i ? 0 : 1])]);
  await page.evaluate((hp) => {
    const s = window.hortelanoMundo.session;
    const heap = s.emu.getEmscriptenModule().HEAPU8;
    const at = s.reader.base + (hp - 0x02000000);
    window.__zero = null;
    setInterval(() => { if (window.__zero === null && !heap[at] && !heap[at + 1]) window.__zero = s.live.frame(); }, 4);
  }, monHp(0));
  await attack(page);
  assert.ok(await advance(page, KEYS, () => page.evaluate(() => window.__zero !== null), 60000, 60), 'no ha caído');
  const was = await info(page);
  assert.equal(was.block.lost, 0, 'el byte 25 ya estaba puesto: no se ha probado el hueco');
  const zero = await page.evaluate(() => window.__zero);
  ({ b, page } = await closeBy(how, b, page, {}));
  const text = await offer(page);
  await page.click('#resume-go');
  const now = await until(page, (i) => i.state === 'playing' && i.loading === false && i.replaying === false && i.block, 180000, 'la vuelta');
  let out;
  if (/mitad/.test(text)) {
    await advance(page, KEYS, async () => Boolean((await info(page)).block.lost), 60000, 150);
    const end = await info(page);
    assert.equal(end.block.lost, 1);
    assert.notEqual(end.mark.lostAt, null);
    out = 'retomado y perdido';
  } else {
    assert.notEqual(now.mark.lostAt, null);
    out = 'al mapa, perdida';
  }
  await b.close();
  return `cerrado en el fotograma ${was.frame} (barra a 0 en el ${zero}): ${out}`;
}

/** En una partida retomada ya perdida, reiniciar vuelve a la portada y lo siguiente arranca sin el campo 28. */
async function resetMarked() {
  const b = await h.browser();
  const page = await h.open(b);
  await play(page);
  await page.click('#speed');
  await startRun(page, ARCADE);
  // La marca de derrota, puesta a mano: lo que deja haber perdido.
  await page.evaluate(() => {
    const marks = JSON.parse(localStorage.getItem('hortelano:mundo:marca') || '{"v":1,"runs":{}}');
    const { run } = window.hortelanoMundo.session.saved;
    marks.runs[run] = { fight: 0, played: 0, cleared: 0, lostAt: 0, at: Date.now() };
    localStorage.setItem('hortelano:mundo:marca', JSON.stringify(marks));
  });
  await page.reload({ waitUntil: 'load' });
  await offer(page);
  await page.click('#resume-go');
  await until(page, (i) => i.state === 'playing' && i.loading === false, 90000, 'el mapa');
  assert.equal(await page.evaluate(() => window.hortelanoMundo.session.lostGame), 1, 'campo 28');
  await wait(1000);
  for (const k of ['x', 'z', 'Enter', 'ShiftRight']) await page.keyboard.down(k);
  await wait(400);
  for (const k of ['x', 'z', 'Enter', 'ShiftRight']) await page.keyboard.up(k);
  await offer(page);
  assert.equal((await info(page)).state, 'title');
  await page.click('#resume-new');
  await until(page, (i) => i.state === 'playing' && i.block, 90000, 'el juego nuevo');
  assert.equal(await page.evaluate(() => window.hortelanoMundo.session.lostGame), 0, 'campo 28 a cero');
  await b.close();
  return 'relanzado con el campo 28 a 0';
}

/** A+B+Start+Select a mitad de combate: no hay vuelta limpia al mapa. */
async function reset() {
  const b = await h.browser();
  const page = await h.open(b);
  await reachFight(page, ARCADE);
  await attack(page);
  await wait(1200);
  const before = await trace(page);
  for (const k of ['x', 'z', 'Enter', 'ShiftRight']) await page.keyboard.down(k);
  await wait(400);
  for (const k of ['x', 'z', 'Enter', 'ShiftRight']) await page.keyboard.up(k);
  const text = await offer(page);
  assert.match(text, /mitad del combate/);
  const now = await resumeFight(page);
  assert.equal(now.block.where === 3 || now.inBattle, true);
  const same = compare(before, await trace(page));
  await b.close();
  return `${same} fotogramas iguales`;
}

// --- Partidas enteras ------------------------------------------------------------------------------------------
/** Gana lo que quede (al rival, un Pokémon con 1 PS) hasta que la partida tenga resultado. */
async function winRun(page, mode) {
  const end = Date.now() + 1800000;
  let seenAt = Date.now();
  let shots = 0;
  let fights = 0;
  while (Date.now() < end) {
    const now = await info(page);
    if (now.block?.result) return fights;
    // Rastro: una línea y una captura cada 40 s.
    if (Date.now() - seenAt > 40000) {
      seenAt = Date.now();
      shots += 1;
      console.log(`      [${mode}] ${shots}: combates=${fights} sitio=${now.block.where} ganados=${now.block.wins} menu=${now.menu} batalla=${now.inBattle}`);
      await shot(page, `entera-${mode}-${process.env.MUNDO_TAG || ''}${shots}`);
    }
    if (now.menu && now.inBattle) {
      fights += 1;
      // Y el nuestro, con PS de sobra para no caer.
      await poke(page, [[monHp(0), 999], [monHp(1), 1], ...Array.from({ length: 6 }, (_, i) => [partyHp(1, i), i ? 0 : 1])]);
      // Desde donde esté (la lista de ataques, el equipo): atrás hasta «Luchar» y el primer ataque.
      for (let i = 0; i < 6; i += 1) {
        for (const name of ['z', 'z', 'ArrowUp', 'ArrowLeft']) await key(page, name, 250);
        await KEYS.a(page, 700);
        // Cada vez un ataque: el primero puede no hacer daño.
        if (fights % 4 === 2 || fights % 4 === 0) await key(page, 'ArrowRight', 250);
        if (fights % 4 === 3 || fights % 4 === 0) await key(page, 'ArrowDown', 250);
        await KEYS.a(page, 900);
        const after = await info(page);
        if (after.mark.played >= after.mark.fight && !after.menu) break;
      }
      await advance(page, KEYS, async () => { const i = await info(page); return i.outcome !== 0 || !i.inBattle || i.menu; }, 120000);
      continue;
    }
    if (mode === LEAGUE && now.block?.where === 2 && !now.inBattle) {
      // Hasta el rival y, vencido, rodeándolo hasta la puerta. Las duraciones varían para no quedarse atascado.
      const hold = async (name, ms) => { await page.keyboard.down(name); await wait(ms); await page.keyboard.up(name); await wait(150); };
      await hold('ArrowUp', 700);
      await KEYS.a(page, 350);
      await hold('ArrowLeft', 120 + Math.random() * 200);
      await hold('ArrowUp', 400 + Math.random() * 1000);
      await hold('ArrowRight', 120 + Math.random() * 250);
      await hold('ArrowUp', 600);
    }
    await KEYS.a(page, 350);
  }
  throw new Error(`la partida no acaba (${fights} combates): ${JSON.stringify(await info(page))}`);
}
const stored = (page) => page.evaluate(() => new Promise((resolve) => {
  const read = (key) => { try { return JSON.parse(localStorage.getItem(`hortelano:mundo:${key}`)); } catch { return null; } };
  const open = indexedDB.open('hortelano-mundo');
  open.onsuccess = () => {
    const q = open.result.transaction('partida').objectStore('partida').get('actual');
    q.onsuccess = () => {
      open.result.close();
      resolve({ saved: Boolean(q.result), sellos: read('sellos')?.sellos ?? {}, medallas: read('medallas')?.medallas ?? {}, marcas: read('marca')?.runs ?? {} });
    };
  };
}));
/** Lo que la web le ha dicho a la ROM que está corriendo (MUNDOCAMP-CONF01). */
const conf = (page) => page.evaluate(() => {
  const heap = window.hortelanoMundo.emulator.getEmscriptenModule().HEAPU8;
  const magic = new TextEncoder().encode('MUNDOCAMP-CONF01');
  for (let i = heap.indexOf(magic[0]); i !== -1; i = heap.indexOf(magic[0], i + 1)) {
    if (!magic.every((b, j) => heap[i + j] === b)) continue;
    const u32 = (at) => (heap[i + at] | (heap[i + at + 1] << 8) | (heap[i + at + 2] << 16) | (heap[i + at + 3] << 24)) >>> 0;
    if (u32(16) === 1) return { gold: u32(20), seen: u32(24), run: u32(28) };
  }
  return null;
});

async function medal() {
  const b = await h.browser();
  const page = await h.open(b, { storage: { 'hortelano:mundo:sellos': JSON.stringify({ v: 1, sellos: { 5: { sello: 'oro', fecha: '2026-12-01' }, 6: { sello: 'plata', fecha: '2026-12-01' } } }) } });
  await play(page);
  await page.click('#speed');
  assert.deepEqual(await conf(page), { gold: 1 << 5, seen: 0, run: 0 });
  await startRun(page, LEAGUE);
  const fights = await winRun(page, LEAGUE);
  assert.equal((await info(page)).block.result, 1);
  await wait(1500);
  const end = await stored(page);
  assert.deepEqual(Object.keys(end.medallas), ['0']);
  assert.equal(end.sellos[0], undefined, 'la Liga no da sello');
  assert.equal(end.saved, false, 'sin partida guardada');
  assert.equal(Object.values(end.marcas)[0].done, true);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#play:not([hidden])', { timeout: 30000 });
  await b.close();
  return `${fights} combates ganados; medalla del 0`;
}

/** Perder, cerrar, seguir (el juego la da por continuada) y ganar el Arcade entero: sello plateado. */
async function silver() {
  const b = await h.browser();
  const page = await h.open(b);
  await reachFight(page, ARCADE);
  await poke(page, [[monHp(0), 1], ...Array.from({ length: 6 }, (_, i) => [partyHp(0, i), i ? 0 : 1])]);
  await attack(page);
  await advance(page, KEYS, async () => Boolean((await info(page)).block.lost), 120000, 200);
  assert.equal((await info(page)).block.lost, 1);
  await page.reload({ waitUntil: 'load' });
  assert.match(await offer(page), /al mapa/);
  await page.click('#resume-go');
  await until(page, (i) => i.state === 'playing' && i.loading === false, 90000, 'el mapa');
  assert.equal((await conf(page)).run, 1);
  await page.click('#speed').catch(() => {});
  const fights = await winRun(page, ARCADE);
  const now = await info(page);
  assert.equal(now.block.result, 1);
  await wait(1500);
  const end = await stored(page);
  assert.equal(end.sellos[0]?.sello, 'plata');
  assert.equal(end.saved, false);
  await b.close();
  return `${fights} combates ganados; continued=${now.block.continued}; sello plateado`;
}

/** Arcade entero sin perder, cerrando en el primer combate: sello dorado, y el juego lo recibe al volver. */
async function gold() {
  const b = await h.browser();
  const page = await h.open(b);
  await reachFight(page, ARCADE);
  await attack(page);
  await wait(1500);
  await page.reload({ waitUntil: 'load' });
  await resumeFight(page);
  const fights = await winRun(page, ARCADE);
  assert.equal((await info(page)).block.result, 1);
  await wait(1500);
  const end = await stored(page);
  assert.equal(end.sellos[0]?.sello, 'oro');
  assert.equal(end.saved, false);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#play:not([hidden])', { timeout: 30000 });
  await page.click('#play');
  await until(page, (i) => i.state === 'playing' && i.block, 90000, 'el menú');
  assert.equal((await conf(page)).gold, 1);
  await b.close();
  return `${fights} combates ganados; sello dorado`;
}

/** El tirón al guardar: el mayor hueco entre fotogramas en cada guardado frente a tramos iguales sin guardar. */
async function cost() {
  const lines = [];
  for (const cpu of (process.env.MUNDO_CPU || '1,4,6').split(',').map(Number)) {
    const b = await h.browser();
    const page = await h.open(b, { cpu });
    await play(page);
    await startRun(page, ARCADE);
    await toFight(page);
    const saves = [];
    for (let turn = 0; turn < 4; turn += 1) {
      await until(page, (i) => i.menu && i.stored, 90000, 'el menú');
      // Nadie cae: el mismo combate todo el rato.
      await poke(page, [[monHp(0), 281], [monHp(1), 300]]);
      await wait(2500);
      await attack(page);
      await advance(page, KEYS, async () => (await info(page)).menu, 90000, 500);
    }
    const out = await page.evaluate(() => {
      const s = window.hortelanoMundo.session;
      const t = window.__trace;
      const gap = (from) => {
        let max = 0;
        for (let i = Math.max(1, from); i < Math.min(t.length, from + 40); i += 1) max = Math.max(max, t[i][6] - t[i - 1][6]);
        return max;
      };
      const saved = s.saver.timings.map((x) => t.findIndex((l) => l[0] >= x.frame - 1)).filter((i) => i > 0);
      const quiet = [];
      for (let i = 60; i + 40 < t.length; i += 60) if (saved.every((k) => Math.abs(k - i) > 80)) quiet.push(gap(i));
      const mid = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
      return {
        saves: saved.length, ms: s.saver.timings.map((x) => x.ms), packed: s.saver.timings.at(-1)?.packed,
        save: [mid(saved.map(gap)), Math.max(0, ...saved.map(gap))], quiet: [mid(quiet), Math.max(0, ...quiet)],
      };
    });
    const f = (n) => Math.round(n * 10) / 10;
    lines.push(`CPU ${cpu}x: hueco al guardar ${f(out.save[0])}/${f(out.save[1])} ms, sin guardar ${f(out.quiet[0])}/${f(out.quiet[1])} ms (mediana/máx), ${out.saves} guardados de ${Math.min(...out.ms)}-${Math.max(...out.ms)} ms, ${Math.round(out.packed / 1024)} KB`);
    await b.close();
  }
  return `\n    ${lines.join('\n    ')}`;
}

const CASES = {
  'a-menu-reload': () => point(ARCADE, 'menu', 'reload'),
  'a-moves-reload': () => point(ARCADE, 'moves', 'reload', { keys: true }),
  'a-attack-hide': () => point(ARCADE, 'attack', 'hide'),
  'a-faint-kill': () => point(ARCADE, 'faint', 'kill'),
  'a-between-reload': () => point(ARCADE, 'between', 'reload'),
  'a-twice': () => point(ARCADE, 'attack', 'reload', { twice: true }),
  'a-touch': () => point(ARCADE, 'attack', 'hide', { touch: true, keys: true }),
  'a-en-cpu4': () => point(ARCADE, 'attack', 'reload', { lang: 'en', cpu: 4 }),
  'l-menu-kill': () => point(LEAGUE, 'menu', 'kill'),
  'l-moves-hide': () => point(LEAGUE, 'moves', 'hide'),
  'l-attack-reload': () => point(LEAGUE, 'attack', 'reload'),
  'l-faint-reload': () => point(LEAGUE, 'faint', 'reload'),
  'l-between-kill': () => point(LEAGUE, 'between', 'kill'),
  'a-damaged': () => unresumable(ARCADE, 'damage'),
  'l-deleted': () => unresumable(LEAGUE, 'delete'),
  'a-loss': () => loss(ARCADE),
  'l-loss': () => loss(LEAGUE),
  'l-medal': medal,
  'a-silver': silver,
  'a-gold': gold,
  'a-reset': reset,
  'a-reset-marked': resetMarked,
  'a-gap-reload': () => gap(ARCADE, 'reload'),
  'l-gap-hide': () => gap(LEAGUE, 'hide'),
  'a-gap-kill': () => gap(ARCADE, 'kill'),
};

const LOGS = [];
const openPage = h.open;
h.open = async (...args) => {
  const page = await openPage(...args);
  page.on('console', (m) => { if (m.type() === 'warn' || m.type() === 'error') LOGS.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => LOGS.push(e.message));
  return page;
};

if (only.includes('coste')) CASES.coste = cost;
const queue = Object.keys(CASES).filter((name) => !only.length || only.includes(name));
let failed = 0;
await Promise.all(Array.from({ length: jobs }, async () => {
  for (let name = queue.shift(); name; name = queue.shift()) {
    const started = Date.now();
    try {
      const detail = await CASES[name]();
      console.log(`  ok  ${name} (${Math.round((Date.now() - started) / 1000)} s): ${detail}`);
    } catch (err) {
      failed += 1;
      console.error(`  FAIL ${name}\n`, err.message.slice(0, 900));
      if (LOGS.length) console.error(LOGS.splice(0).join('\n'));
    }
  }
}));
await h.close();
console.log(failed ? `combate a medias de Mundo: ${failed} fallos.` : 'combate a medias de Mundo: todo bien.');
process.exit(failed ? 1 : 0);
