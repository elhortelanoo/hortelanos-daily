// El combate a medias de «Mundo de Campeones» en Chrome sin ventana, con la ROM de verdad. Necesita
// puppeteer-core, Chrome y el pack 0.2.0 en games/mundodecampeones/; no corre en la CI.
//   npm i --no-save puppeteer-core ; npm run test:mundo-medias-browser [-- caso…]
// MUNDO_JOBS=3 casos a la vez (como mucho 4). Los PS se tocan en memoria solo para provocar caídas, derrotas y
// victorias rápidas, siempre antes de que se guarde el estado del que se repite.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync } from 'node:fs';
import {
  KEYS, TOUCH, blueScreen, harness, info, key, play, shot, startRun, tap, toFight, until, wait,
} from './lib-mundo-browser.mjs';
import { mundoElf } from './mundo-elf.mjs';

const symbols = JSON.parse(readFileSync(new URL('../games/mundodecampeones/symbols/mundo.json', import.meta.url), 'utf8')).addresses;
const elf = mundoElf(); // direcciones del juego que solo usan las pruebas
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
const partyHp = (side, i) => elf.parties + side * 600 + i * 100 + 86;
const monHp = (battler) => symbols.battleMons + battler * 140 + 42;
const readHp = (page, battler) => page.evaluate((a) => {
  const s = window.hortelanoMundo.session;
  const heap = s.emu.getEmscriptenModule().HEAPU8;
  const at = s.reader.base + (a - 0x02000000);
  return heap[at] | (heap[at + 1] << 8);
}, monHp(battler));

/** Escrituras que dejan a ese bando solo con el que está en el campo. Dejar en pie a otro descuadra el combate. */
async function onlyActive(page, side) {
  const active = await page.evaluate((addr) => {
    const s = window.hortelanoMundo.session;
    return s.emu.getEmscriptenModule().HEAPU8[s.reader.base + (addr - 0x02000000)];
  }, elf.partyIndexes + side * 2); // qué sitio del equipo está en el campo
  assert.ok(active < 6, `sitio en el campo: ${active}`);
  return Array.from({ length: 6 }, (_, i) => i).filter((i) => i !== active).map((i) => [partyHp(side, i), 0]);
}

/**
 * Lo que el rival tiene ya elegido con el menú abierto (del ELF, solo para las pruebas). Si va a cambiar, el
 * sitio al que cambia está fijado: ponerlo a 0 PS ahora hace saltar un aserto del juego al ir a sacarlo.
 */
const rivalPlan = (page) => page.evaluate(({ mons, elf }) => {
  const s = window.hortelanoMundo.session;
  const heap = s.emu.getEmscriptenModule().HEAPU8;
  const at = (a) => s.reader.base + (a - 0x02000000);
  const u8 = (a) => heap[at(a)];
  const u16 = (a) => heap[at(a)] | (heap[at(a) + 1] << 8);
  const battle = (u16(elf.battleStruct) | (u16(elf.battleStruct + 2) << 16)) >>> 0; // *gBattleStruct
  const rival = mons + 140;
  return {
    action: u8(elf.chosenAction + 1), // gChosenActionByBattler[1]: 0 atacar, 2 cambiar
    move: u16(elf.chosenMove + 2), // gChosenMoveByBattler[1]
    target: u8(battle + elf.switchInto + 1), // gBattleStruct->monToSwitchIntoId[1]
    active: u8(elf.partyIndexes + 2), // gBattlerPartyIndexes[1]
    species: u16(rival),
    ability: u16(rival + 32),
    types: [u8(rival + 34), u8(rival + 35), u8(rival + 36)],
    item: u16(rival + 48),
    hp: u16(rival + 42),
  };
}, { mons: symbols.battleMons, elf });
const SWITCH = 2;
const SWIFT = 129; // no falla y es de tipo Normal
const SPLASH = 150; // no hace nada
const NORMAL = 1;
/**
 * Que nuestro ataque dé siempre: el primero del equipo solo sabe subir sus estadísticas, y a un rival de verdad
 * puede no afectarle, protegerse, curarse o caer por su propio rebote. Los nuestros pasan a ser `move` y al
 * rival se le deja sin habilidad ni objeto, de tipo Normal y con Salpicadura (también la que ya tenía elegida).
 */
const sureHit = (move) => {
  const rival = symbols.battleMons + 140;
  return [
    ...[0, 1, 2, 3].map((m) => [symbols.battleMons + 12 + m * 2, move]),
    ...[0, 1, 2, 3].map((m) => [rival + 12 + m * 2, SPLASH]),
    [elf.chosenMove + 2, SPLASH], // gChosenMoveByBattler[1]
    [rival + 32, 0], [rival + 34, NORMAL | (NORMAL << 8)], [rival + 36, NORMAL], [rival + 48, 0],
  ];
};
// MUNDO_BAD_POKE=1: el error de la prueba, a propósito (dar por hecho que en el campo está el primero del equipo).
// MUNDO_BAD_POKE=cambio: solo cuando el rival ha elegido cambiar, poner a 0 PS justo a quién va a sacar.
const badPoke = () => Array.from({ length: 6 }, (_, i) => [partyHp(1, i), i ? 0 : 1]);

/** Hasta un menú en el que el rival vaya a atacar: así no tiene fijado a quién sacar. */
async function untilRivalAttacks(page) {
  for (let i = 0; i < 6; i += 1) {
    const plan = await rivalPlan(page);
    if (plan.action !== SWITCH) return plan;
    console.log(`      el rival iba a cambiar (${JSON.stringify(plan)}): se juega un turno antes`);
    await attack(page);
    assert.ok(await advance(page, KEYS, async () => (await info(page)).menu, 90000, 300), 'no vuelve el menú');
    await wait(1200);
  }
  throw new Error('el rival no deja de cambiar');
}

// --- Traza ---------------------------------------------------------------------------------------------------
const trace = (page) => page.evaluate(() => window.__trace);
const span = (lines) => (lines.length ? `${lines.length} líneas, ${lines[0][0]}..${lines.at(-1)[0]}` : 'vacía');
/** Lo repetido tiene que ser igual, fotograma a fotograma, a lo jugado: azar, combatientes, resultado y menú. */
// `min`: matando a los pocos milisegundos de guardar, entre el estado y la muerte caben muy pocos fotogramas.
function compare(before, after, min = 20) {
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
  assert.ok(done.size > min, `solo ${done.size} fotogramas en común (antes ${span(before)}; después ${span(after)})`);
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
    await untilRivalAttacks(page);
    await poke(page, [[monHp(1), 1], ...sureHit(SWIFT)]);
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
    await untilRivalAttacks(page);
    await poke(page, [[monHp(1), 1], ...sureHit(SWIFT), ...await onlyActive(page, 1)]);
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
  await poke(page, [[monHp(0), 1], ...await onlyActive(page, 0)]);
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
  await poke(page, [[monHp(0), 1], ...await onlyActive(page, 0)]);
  // En el fotograma en que la barra llega a 0 la propia página mata o congela el juego: Node llegaría tarde.
  let seen = null;
  if (how === 'kill') ({ dead: seen } = await armKill(b, page, '() => (line) => line[8] === 0', null));
  else {
    await page.evaluate(() => {
      window.__zero = null;
      window.__watch = (line) => {
        if (line[8] !== 0) return false;
        window.__zero = { frame: line[0], lost: line[7] };
        window.__kill = () => window.hortelanoMundo.session.emu.pauseGame();
        return true;
      };
    });
  }
  let zero;
  if (how === 'kill') {
    try {
      await attack(page);
      await advance(page, KEYS, async () => !b.connected, 60000, 60);
    } catch { /* ya ha muerto */ }
    const lines = await Promise.race([seen, wait(60000).then(() => null)]);
    assert.ok(lines, 'no ha caído');
    zero = { frame: lines.trigger, lost: lines.find((l) => l[0] === lines.trigger)[7] };
    ({ b, page } = await reopen(b));
  } else {
    await attack(page);
    assert.ok(await advance(page, KEYS, () => page.evaluate(() => window.__zero !== null), 60000, 60), 'no ha caído');
    zero = await page.evaluate(() => window.__zero);
    ({ b, page } = await closeBy(how, b, page, {}));
  }
  assert.equal(zero.lost, 0, 'el byte 25 ya estaba puesto: no se ha probado el hueco');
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
  return `barra a 0 y byte 25 sin poner en el fotograma ${zero.frame}: ${out}`;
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
  assert.equal((await conf(page)).run, 0, 'en la ROM, bytes 28 a 31');
  // La partida nueva repite número y es limpia.
  await startRun(page, ARCADE);
  const fresh = await info(page);
  assert.equal(fresh.block.game, 1);
  assert.deepEqual([fresh.mark.lostAt, fresh.mark.rewound, fresh.block.continued], [null, false, 0]);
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
  assert.equal(now.mark.rewound, false, 'reiniciar no cuenta como volver atrás');
  await b.close();
  return `${same} fotogramas iguales`;
}

// --- Partidas enteras ------------------------------------------------------------------------------------------
/** El jugador y los demás objetos de la sala (gObjectEvents). */
const room = (page) => page.evaluate((objects) => {
  const s = window.hortelanoMundo.session;
  const heap = s.emu.getEmscriptenModule().HEAPU8;
  const at = (a) => s.reader.base + (a - 0x02000000);
  const s16 = (a) => ((heap[at(a)] | (heap[at(a) + 1] << 8)) << 16) >> 16;
  const out = { player: null, rival: null, others: [] };
  for (let i = 0; i < 16; i += 1) {
    const o = objects + i * 36;
    if (!(heap[at(o)] & 1)) continue;
    const here = { x: s16(o + 16), y: s16(o + 18) };
    if (heap[at(o + 2)] & 1) out.player = here;
    else {
      out.others.push(here);
      if (heap[at(o + 8)] === 1) out.rival = here;
    }
  }
  return out;
}, elf.objects);
const STEPS = [['ArrowUp', 0, -1], ['ArrowLeft', -1, 0], ['ArrowRight', 1, 0], ['ArrowDown', 0, 1]];
/** Anda por la sala rodeando lo que haya: hasta debajo del rival (`talk`) o hasta la puerta. */
async function walkRoom(page, talk) {
  const walls = new Set();
  for (let n = 0; n < 40; n += 1) {
    const now = await info(page);
    if (now.block?.where !== 2 || now.inBattle) return;
    const { player, rival, others } = await room(page);
    if (!player || !rival) return;
    const goal = talk ? (c) => c.x === rival.x && c.y === rival.y + 1 : (c) => c.x === rival.x && c.y === rival.y - 4;
    if (goal(player)) break;
    const taken = new Set([...others.map((o) => `${o.x},${o.y}`), ...walls]);
    const seen = new Set([`${player.x},${player.y}`]);
    const queue = [{ ...player, first: null }];
    let first = null;
    while (queue.length && !first) {
      const c = queue.shift();
      for (const [name, dx, dy] of STEPS) {
        const next = { x: c.x + dx, y: c.y + dy, first: c.first ?? name };
        const id = `${next.x},${next.y}`;
        if (seen.has(id) || taken.has(id) || Math.abs(next.x - rival.x) > 6 || next.y < rival.y - 4 || next.y > rival.y + 4) continue;
        seen.add(id);
        if (goal(next)) { first = next.first; break; }
        queue.push(next);
      }
    }
    if (!first) return;
    // Hasta que cambie de casilla; si no cambia, ahí hay pared (o un texto abierto).
    await page.keyboard.down(first);
    let moved = false;
    for (let i = 0; i < 30 && !moved; i += 1) {
      await wait(20);
      const p = (await room(page)).player;
      moved = p && (p.x !== player.x || p.y !== player.y);
    }
    await page.keyboard.up(first);
    await wait(200);
    if (!moved) {
      const [, dx, dy] = STEPS.find(([name]) => name === first);
      walls.add(`${player.x + dx},${player.y + dy}`);
      await KEYS.a(page, 350);
    }
  }
  await page.keyboard.down('ArrowUp'); await wait(500); await page.keyboard.up('ArrowUp'); await wait(200);
  await KEYS.a(page, 350);
}

/** Lo que hay en el campo, para decir por qué un combate no avanza. */
const field = (page) => page.evaluate((mons) => {
  const s = window.hortelanoMundo.session;
  const heap = s.emu.getEmscriptenModule().HEAPU8;
  const at = (a) => s.reader.base + (a - 0x02000000);
  const u16 = (a) => heap[at(a)] | (heap[at(a) + 1] << 8);
  return [mons, mons + 140].map((m) => ({
    species: u16(m), hp: u16(m + 42), ability: u16(m + 32), types: [34, 35, 36].map((o) => heap[at(m + o)]), item: u16(m + 48),
    moves: [0, 1, 2, 3].map((k) => u16(m + 12 + k * 2)), pp: [37, 38, 39, 40].map((o) => heap[at(m + o)]),
  }));
}, symbols.battleMons);

/** Más menús que estos en un mismo combate es que la prueba está repitiendo algo que no sirve. */
const MENUS_PER_FIGHT = 12;

/**
 * Gana lo que quede hasta que la partida tenga resultado: al rival se le deja un Pokémon con 1 PS y el nuestro
 * pega un golpe que no puede fallar (`sureHit`), con PP de sobra y sin objeto que le ate a otro ataque.
 */
async function winRun(page, mode) {
  const end = Date.now() + 1800000;
  let seenAt = Date.now();
  let shots = 0;
  let fights = 0;
  let looked = Date.now();
  const plans = [];
  let talk = false;
  let fight = null;
  let menus = 0;
  while (Date.now() < end) {
    const now = await info(page);
    if (now.block?.result) return fights;
    if (Date.now() - looked > 8000) {
      looked = Date.now();
      if (await blueScreen(page)) {
        await shot(page, `azul-${mode}-${process.env.MUNDO_TAG || ''}${Date.now() % 100000}`);
        throw new Error(`pantalla azul del juego tras ${fights} menús. Ahora ${JSON.stringify(await rivalPlan(page))}. Últimos menús: ${JSON.stringify(plans.slice(-3))}`);
      }
    }
    // Rastro: una línea y una captura cada 40 s.
    if (Date.now() - seenAt > 40000) {
      seenAt = Date.now();
      shots += 1;
      console.log(`      [${mode}] ${shots}: combates=${fights} sitio=${now.block.where} ganados=${now.block.wins} menu=${now.menu} batalla=${now.inBattle}`);
      await shot(page, `entera-${mode}-${process.env.MUNDO_TAG || ''}${shots}`);
    }
    if (now.inBattle && !now.menu && await readHp(page, 0) === 0) {
      for (const name of ['z', 'z', 'ArrowDown', 'x', 'x']) await key(page, name, 350);
      continue;
    }
    if (now.menu && now.inBattle) {
      fights += 1;
      const current = `${now.block.where}:${now.block.wins}`;
      menus = current === fight ? menus + 1 : 1;
      fight = current;
      if (menus > MENUS_PER_FIGHT) {
        await shot(page, `sin-avanzar-${mode}-${Date.now() % 100000}`);
        throw new Error(`el combate no avanza: ${menus - 1} menús con ${now.block.wins} ganados. En el campo (nuestro, rival): ${JSON.stringify(await field(page))}. Rival: ${JSON.stringify(await rivalPlan(page))}`);
      }
      // Y el nuestro, con PS de sobra para no caer. Si el rival va a cambiar, este turno no se toca su equipo.
      await wait(300);
      const plan = await rivalPlan(page);
      if (process.env.MUNDO_BAD_POKE) plans.push({ ...plan, forzado: 'primer sitio' });
      else plans.push(plan);
      if (plan.action === SWITCH) console.log(`      el rival va a cambiar: ${JSON.stringify(plan)}`);
      let rivalParty = plan.action === SWITCH ? [] : await onlyActive(page, 1);
      if (process.env.MUNDO_BAD_POKE === '1') rivalParty = badPoke();
      if (process.env.MUNDO_BAD_POKE === 'cambio') {
        // Sin tocar al resto del equipo rival: lo único distinto de jugar normal es el objetivo del cambio.
        rivalParty = plan.action === SWITCH ? [[partyHp(1, plan.target), 0]] : [];
        if (plan.action === SWITCH) console.log(`      puesto a 0 el objetivo del cambio (sitio ${plan.target})`);
      }
      const ours = symbols.battleMons;
      await poke(page, [[monHp(0), 999], [monHp(1), 1], ...sureHit(SWIFT), [ours + 37, 0x0f0f], [ours + 39, 0x0f0f], [ours + 48, 0], ...rivalParty]);
      // Desde donde esté (la lista de ataques, el equipo): atrás hasta «Luchar» y el ataque donde quedara el cursor.
      for (let i = 0; i < 6; i += 1) {
        for (const name of ['z', 'z', 'ArrowUp', 'ArrowLeft']) await key(page, name, 250);
        await KEYS.a(page, 700);
        await KEYS.a(page, 900);
        const after = await info(page);
        if (after.mark.played >= after.mark.fight && !after.menu) break;
      }
      await advance(page, KEYS, async () => { const i = await info(page); return i.outcome !== 0 || !i.inBattle || i.menu; }, 120000);
      continue;
    }
    if (mode === LEAGUE && now.block?.where === 2 && !now.inBattle) {
      // Una vez a hablar con el rival (desde abajo) y otra a la puerta, que está en su columna, al fondo.
      talk = !talk;
      await walkRoom(page, talk);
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
  await poke(page, [[monHp(0), 1], ...await onlyActive(page, 0)]);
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

// --- Volver atrás, premios y descargas -------------------------------------------------------------------------
const running = async (page, what) => {
  const frame = (await info(page)).frame;
  await wait(700);
  assert.ok((await info(page)).frame > frame, `el juego se ha parado (¿menú del emulador?) tras ${what}`);
};

/** Ni el teclado ni el mando abren el menú, guardan, cargan, paran ni rebobinan. */
async function shortcuts() {
  const b = await h.browser();
  const page = await h.open(b, {
    // Un mando de mentira, con la disposición estándar.
    init: () => {
      const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
      const pad = { id: 'Standard Gamepad', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons, timestamp: 0 };
      window.__pad = (list, on) => { for (const n of list) buttons[n] = { pressed: on, touched: on, value: on ? 1 : 0 }; pad.timestamp += 1; };
      navigator.getGamepads = () => [pad, null, null, null];
      window.__plug = () => window.dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: pad }));
    },
  });
  await play(page);
  await startRun(page, ARCADE);
  await page.evaluate(() => window.__plug());
  await wait(1000);
  await running(page, 'nada');
  const before = await trace(page);
  for (const name of ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F11', 'F12', 'Escape', 'Space', 'KeyP', 'KeyK',
    'KeyR', 'KeyH', 'KeyE', 'KeyL', 'KeyF', 'KeyM', 'KeyN', 'KeyU', 'KeyY', 'KeyT', 'KeyI', 'Backquote', 'ScrollLock']) {
    await page.keyboard.press(name, { delay: 120 });
    await running(page, name);
  }
  for (const [label, list] of [['guía', [16]], ['L3+R3', [10, 11]], ['Start+Select', [9, 8]], ['L+R+Start+Select', [4, 5, 9, 8]]]) {
    await page.evaluate((l) => window.__pad(l, true), list);
    await wait(2500);
    await page.evaluate((l) => window.__pad(l, false), list);
    await running(page, `mando ${label}`);
  }
  const frames = (await trace(page)).slice(before.length).map((line) => line[0]);
  assert.ok(frames.every((f, i) => !i || f >= frames[i - 1]), 'el fotograma ha retrocedido');
  assert.equal((await info(page)).mark.rewound, false);
  assert.deepEqual(page.errors, []);
  await b.close();
  return 'el juego no se para ni retrocede';
}

/** El camino de la revisión, forzado por código (los atajos están cerrados): cargar un estado de antes de perder. */
async function rewound() {
  const b = await h.browser();
  const page = await h.open(b);
  await play(page);
  await page.click('#speed');
  await startRun(page, ARCADE);
  await wait(800);
  await page.evaluate(async () => { window.__state = (await window.hortelanoMundo.emulator.saveState()).state; });
  await toFight(page);
  await until(page, (i) => i.stored, 30000, 'el estado del combate');
  await wait(1200);
  await poke(page, [[monHp(0), 1], ...await onlyActive(page, 0)]);
  await attack(page);
  await advance(page, KEYS, async () => Boolean((await info(page)).block.lost), 120000, 200);
  const saves = (await info(page)).block.saves;
  await advance(page, KEYS, async () => { const i = await info(page); return i.block.saves > saves && i.block.where !== 3; }, 180000);
  await wait(1500);
  assert.notEqual((await info(page)).mark.lostAt, null);
  await page.evaluate(() => window.hortelanoMundo.emulator.loadState(window.__state));
  await wait(2000);
  const now = await info(page);
  assert.equal(now.state, 'playing');
  assert.deepEqual([now.mark.lostAt !== null, now.mark.rewound, now.block.lost], [true, true, 0]);
  const fights = await winRun(page, ARCADE);
  await wait(1500);
  assert.equal((await stored(page)).sellos[0]?.sello, 'plata');
  await b.close();
  return `${fights} combates; tras volver atrás, sello plateado`;
}

/** Ganar con localStorage sin sitio para el sello: se avisa, y al abrir con sitio aparece una sola vez. */
async function prizeFull() {
  const b = await h.browser();
  const page = await h.open(b, {
    init: () => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function limited(key, value) {
        if (key === 'hortelano:mundo:sellos' && !sessionStorage.getItem('sitio')) throw new DOMException('lleno', 'QuotaExceededError');
        return set.call(this, key, value);
      };
    },
  });
  await play(page);
  await page.click('#speed');
  await startRun(page, ARCADE);
  const fights = await winRun(page, ARCADE);
  await wait(2000);
  assert.equal((await stored(page)).sellos[0], undefined);
  assert.match((await info(page)).note, /premio/);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#play:not([hidden])', { timeout: 60000 });
  await wait(1500);
  assert.match((await info(page)).title, /premio/);
  await page.evaluate(() => sessionStorage.setItem('sitio', '1'));
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#play:not([hidden])', { timeout: 60000 });
  await wait(1500);
  const end = await stored(page);
  assert.deepEqual(Object.entries(end.sellos).map(([n, s]) => [n, s.sello]), [['0', 'oro']]);
  assert.equal((await info(page)).title, '');
  await b.close();
  return `${fights} combates; avisado y repuesto al haber sitio`;
}

/** Matar el navegador en cuanto la partida consta como acabada: el sello no se pierde. */
async function prizeKill() {
  let b = await h.browser();
  let page = await h.open(b);
  await play(page);
  await page.click('#speed');
  await startRun(page, ARCADE);
  const { dead } = await armKill(b, page, "() => () => (localStorage.getItem('hortelano:mundo:marca') || '').includes('\"done\":true')", null);
  try { await winRun(page, ARCADE); } catch { /* ya ha muerto */ }
  assert.ok(await Promise.race([dead, wait(60000).then(() => null)]), 'la partida no ha acabado');
  ({ b, page } = await reopen(b));
  await page.waitForSelector('.app[data-state="title"]', { timeout: 60000 });
  await wait(2000);
  const end = await stored(page);
  let out = 'sello repuesto';
  if (end.sellos[0]?.sello !== 'oro') {
    // No llegó nada al disco: la partida sigue ahí para acabarla.
    assert.match(await offer(page), /Seguir|Continue/);
    await page.click('#resume-go');
    await until(page, (i) => i.state === 'playing' && i.loading === false, 180000, 'la vuelta');
    await winRun(page, ARCADE);
    await wait(2000);
    assert.equal((await stored(page)).sellos[0]?.sello, 'oro');
    out = 'no llegó al disco: se retomó y se volvió a ganar';
  }
  await b.close();
  return out;
}

/** El pack declara direcciones y no se pueden bajar: no se empieza, se dice, y al volver la red se puede. */
async function noSymbols() {
  const b = await h.browser();
  const page = await h.open(b);
  await page.waitForSelector('.app[data-state="title"]', { timeout: 60000 });
  let down = true;
  await page.setRequestInterception(true);
  page.on('request', (r) => (down && /symbols\/mundo/.test(r.url()) ? r.abort() : r.continue()));
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#play:not([hidden])', { timeout: 60000 });
  await page.click('#play');
  await page.waitForSelector('.app[data-state="error"]', { timeout: 60000 });
  assert.match(await page.evaluate(() => document.body.innerText), /No se ha podido descargar una parte del juego/);
  down = false;
  await page.click('#retry');
  await until(page, (i) => i.state === 'playing' && i.block, 90000, 'el menú del juego');
  await b.close();
  return 'no arranca sin ellas; al reintentar, sí';
}

/** Recuperar el foco y pulsar «Seguir» en el acto sigue la partida, no empieza otra. */
async function resumeOnFocus() {
  const b = await h.browser();
  const page = await h.open(b);
  await play(page);
  await startRun(page, ARCADE);
  const { saved } = await info(page);
  await page.reload({ waitUntil: 'load' });
  await offer(page);
  for (let i = 0; i < 5; i += 1) {
    assert.equal(await page.evaluate(() => { window.dispatchEvent(new Event('focus')); return document.getElementById('resume').hidden; }), false);
    await wait(30);
  }
  await page.evaluate(() => { window.dispatchEvent(new Event('focus')); document.getElementById('resume-go').click(); });
  const now = await until(page, (i) => i.state === 'playing' && i.loading === false, 90000, 'la partida');
  assert.equal(now.saved.run, saved.run);
  await b.close();
  return 'sigue la misma partida';
}

// --- Los campeones que se abren (parte D) --------------------------------------------------------------------
const OPEN_KEYS = {
  up: (p, ms) => key(p, 'ArrowUp', ms), down: KEYS.down, left: (p, ms) => key(p, 'ArrowLeft', ms), right: (p, ms) => key(p, 'ArrowRight', ms), a: KEYS.a,
};
const OPEN_TOUCH = {
  up: (p, ms) => tap(p, '.dpad-up', ms), down: TOUCH.down, left: (p, ms) => tap(p, '.dpad-left', ms), right: (p, ms) => tap(p, '.dpad-right', ms), a: TOUCH.a,
};
const championFile = (n) => JSON.parse(readFileSync(new URL(`../shared/mundo-campeones/${n}.json`, import.meta.url), 'utf8'));
const nameOf = (n, lang = 'es') => Buffer.from(championFile(n)[lang], 'base64').toString('utf8');
const first = (n) => Array.from({ length: n }, (_, i) => i);
const progress = (golds, seen = []) => ({
  'hortelano:mundo:sellos': JSON.stringify({ v: 1, sellos: Object.fromEntries(first(golds).map((n) => [n, { sello: 'oro', fecha: '2026-12-01' }])) }),
  'hortelano:mundo:vistos': JSON.stringify({ v: 1, vistos: seen }),
});
const albumText = (page) => page.evaluate(() => ({
  count: document.getElementById('sellos-count').textContent,
  league: document.getElementById('medallas-count').textContent,
  faces: document.querySelectorAll('#sellos-grid .mundo-cara').length,
}));
const seenList = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('hortelano:mundo:vistos'))?.vistos ?? []);

/** Del menú del juego al primer punto de guardado de un Arcade con ese campeón. `moves`: del 0 a su casilla. */
async function arcadeWith(page, pad, champion, moves, team = null) {
  await pad.down(page, 500);
  await pad.down(page, 500);
  await pad.a(page, 1500);
  let presses = 0;
  const press = async (name, ms = 900) => { presses += 1; await pad[name](page, ms); };
  for (const move of moves) await press(move, 600);
  await press('a', 1500);
  if (team) {
    // Equipo del último: dos filas de diez campeones; en los seis, el cursor empieza en el primero libre.
    let at = 0;
    for (const pick of team) {
      if (Math.floor(at / 10) !== Math.floor(pick / 10)) { await press('down', 500); at = (at + 10) % 20; }
      let right = ((pick % 10) - (at % 10) + 10) % 10;
      const name = right > 5 ? 'left' : 'right';
      for (right = right > 5 ? 10 - right : right; right > 0; right -= 1) await press(name, 500);
      at = pick;
      await press('a');
      await press('a', 1200);
    }
    await wait(1500);
    await shot(page, 'equipo');
    if (process.env.MUNDO_CAPTURAS && pad === OPEN_TOUCH) await page.screenshot({ path: `${process.env.MUNDO_CAPTURAS}/d-equipo-20-tactil.png` });
    await press('a', 2000); // empezar
  }
  for (let i = 0; i < 20; i += 1) {
    if ((await info(page)).block?.saves >= 1) break;
    await pad.a(page, 1500);
  }
  const now = await until(page, (i) => i.saved, 60000, 'el guardado');
  assert.equal(now.block.champion, champion);
  return presses;
}

/** Los seis del equipo, leídos de la RAM: personalidad y especie. */
const party = (page) => page.evaluate((parties) => {
  const s = window.hortelanoMundo.session;
  const heap = s.emu.getEmscriptenModule().HEAPU8;
  const u32 = (a) => { const i = s.reader.base + (a - 0x02000000); return (heap[i] | (heap[i + 1] << 8) | (heap[i + 2] << 16) | (heap[i + 3] << 24)) >>> 0; };
  const growth = [0, 0, 0, 0, 0, 0, 1, 1, 2, 3, 2, 3, 1, 1, 2, 3, 2, 3, 1, 1, 2, 3, 2, 3];
  return Array.from({ length: 6 }, (_, i) => {
    const at = parties + i * 100;
    const personality = u32(at);
    // El juego a veces los descifra en el sitio: manda la suma de control (de los datos en claro).
    const key = (personality ^ u32(at + 4)) >>> 0;
    const sum = (mask) => Array.from({ length: 12 }, (_x, w) => (u32(at + 32 + w * 4) ^ mask) >>> 0)
      .reduce((total, v) => (total + (v & 0xffff) + (v >>> 16)) & 0xffff, 0);
    const mask = sum(key) === (u32(at + 28) & 0xffff) ? key : 0;
    const species = (u32(at + 32 + growth[personality % 24] * 12) ^ mask) & 0x7ff;
    return `${personality.toString(16)}:${species}`;
  });
}, elf.parties);

/** Ganar el dorado que falta: sello, sorpresa apuntada, álbum al día y no se vuelve a anunciar. */
async function chain(champion, moves) {
  const next = champion + 1;
  const total = champion === 15 ? 16 : 20;
  const seen = first(21).slice(16, total);
  const b = await h.browser();
  const page = await h.open(b, { storage: progress(champion, seen) });
  const asked = [];
  page.on('request', (r) => { const m = /(mundo-campeones|caras)\/(\d+)\./.exec(r.url()); if (m) asked.push(Number(m[2])); });
  await play(page);
  await page.click('#speed');
  assert.match((await albumText(page)).count, new RegExp(`^${champion} de ${total}$`));
  assert.ok(!asked.some((n) => n >= total), `pide ${asked}`);
  await arcadeWith(page, OPEN_KEYS, champion, moves);
  const fights = await winRun(page, ARCADE);
  assert.equal((await info(page)).block.result, 1);
  const end = Date.now() + 240000;
  while (!(await seenList(page)).includes(next)) {
    assert.ok(Date.now() < end, `no llega el anunciado ${next}: ${JSON.stringify(await info(page))}`);
    await KEYS.a(page, 900);
  }
  await wait(1500);
  assert.equal((await stored(page)).sellos[champion]?.sello, 'oro');
  // Sin recargar.
  const after = await albumText(page);
  assert.match(after.count, new RegExp(`^${champion + 1} de ${champion === 15 ? 17 : 21}$`));
  assert.equal(after.faces, champion === 15 ? 17 : 21);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#play:not([hidden])', { timeout: 60000 });
  await wait(1500);
  assert.deepEqual(await albumText(page), after);
  await play(page);
  const told = await conf(page);
  assert.equal(told.gold, 2 ** next - 1);
  assert.ok(told.seen & (1 << next), `visto ${next}: ${told.seen}`);
  // Nada que anunciar: el byte 26 sigue sin nadie aunque se pulse.
  for (let i = 0; i < 3; i += 1) { await KEYS.a(page, 900); assert.equal((await info(page)).block.announced, 255); await key(page, 'z', 900); }
  assert.deepEqual(page.errors, []);
  await b.close();
  // Y el contraste: sin lo apuntado, el juego sí lo anuncia al entrar.
  const other = await h.browser();
  const again = await h.open(other, { storage: progress(next, []) });
  await play(again);
  const said = [];
  for (let i = 0; i < 30 && !said.includes(next); i += 1) {
    await KEYS.a(again, 900);
    const who = (await info(again)).block.announced;
    if (who !== 255 && !said.includes(who)) said.push(who);
  }
  assert.ok(said.includes(next), `sin apuntar, anuncia ${said}`);
  await other.close();
  return `${fights} combates; dorado del ${champion}, anunciado el ${next} y ya no se repite (sin apuntarlo anuncia ${said.join(', ')})`;
}

/** El último: equipo con el mando táctil, matar el navegador a mitad de combate, retomar y ganar. */
async function extraTouch() {
  let b = await h.browser();
  const options = { touch: true, storage: progress(20, [16, 17, 18, 19, 20]) };
  let page = await h.open(b, options);
  await play(page);
  assert.match((await albumText(page)).count, /^20 de 21$/);
  await page.click('#speed');
  const presses = await arcadeWith(page, OPEN_TOUCH, 20, ['left'], [0, 9, 19, 18, 17, 16]);
  await toFight(page, OPEN_TOUCH);
  await until(page, (i) => i.stored, 30000, 'el estado del combate');
  await wait(1200);
  const team = await party(page);
  assert.equal(new Set(team.map((x) => x.split(':')[1])).size, 6, `especies: ${team}`);
  await attack(page, OPEN_TOUCH);
  await wait(1500);
  const was = await info(page);
  const closed = await closeBy('kill', b, page, options);
  ({ b, page } = closed);
  assert.ok((await offer(page)).includes(`ARCADE con ${nameOf(20)}`), (await info(page)).resume);
  const now = await resumeFight(page);
  assert.equal(now.block.champion, 20);
  assert.equal(now.block.game, was.block.game);
  assert.equal(now.mark.lostAt, null);
  assert.deepEqual(await party(page), team);
  const same = compare(closed.before, await trace(page));
  const fights = await winRun(page, ARCADE);
  assert.equal((await info(page)).block.result, 1);
  await wait(1500);
  assert.equal((await stored(page)).sellos[20]?.sello, 'oro');
  assert.match((await albumText(page)).count, /^21 de 21$/);
  assert.match((await albumText(page)).league, /^Liga: 0 de 20$/);
  await b.close();
  return `${presses} pulsaciones de la casilla al empezar; equipo ${team.map((x) => x.split(':')[1]).join(',')}; ${same} fotogramas iguales; ${fights} combates; sello 20 dorado`;
}

/** Con un campeón de los nuevos, cerrar yendo a perder no deja el dorado. */
async function extraLosing() {
  const b = await h.browser();
  const page = await h.open(b, { storage: progress(20, [16, 17, 18, 19, 20]) });
  await play(page);
  await page.click('#speed');
  await arcadeWith(page, OPEN_KEYS, 20, ['left'], [0, 0, 0, 0, 0, 0]);
  await toFight(page);
  await until(page, (i) => i.stored, 30000, 'el estado del combate');
  await wait(1200);
  await poke(page, [[monHp(0), 1], ...await onlyActive(page, 0)]);
  await attack(page);
  await wait(800);
  await page.reload({ waitUntil: 'load' });
  assert.equal((await info(page)).mark, null);
  await resumeFight(page);
  await advance(page, KEYS, async () => Boolean((await info(page)).block.lost), 120000, 200);
  assert.equal((await info(page)).block.lost, 1, 'al repetir se pierde');
  await page.reload({ waitUntil: 'load' });
  assert.match(await offer(page), /al mapa/);
  await page.click('#resume-go');
  await until(page, (i) => i.state === 'playing' && i.loading === false, 90000, 'el mapa');
  const told = await conf(page);
  assert.equal(told.run, 1);
  assert.equal(told.gold, 2 ** 20 - 1);
  await page.click('#speed').catch(() => {});
  const fights = await winRun(page, ARCADE);
  const now = await info(page);
  assert.equal(now.block.result, 1);
  await wait(1500);
  assert.equal((await stored(page)).sellos[20]?.sello, 'plata');
  await b.close();
  return `${fights} combates; continued=${now.block.continued}; sello 20 plateado`;
}

// --- Matar el árbol entero de procesos -------------------------------------------------------------------------
const log = (...what) => { if (process.env.MUNDO_DEBUG) console.log(new Date().toISOString().slice(11, 19), ...what); };
/** Apunta la hora a la que cada escritura queda hecha de verdad (la transacción completa). */
function spyWrites() {
  window.__writes = [];
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function spied(value, key) {
    const line = { store: this.name, key, asked: performance.now(), t: null };
    if (this.name === 'fights') line.frame = value.frame;
    if (this.name === 'journals') line.keys = value.entries.map((e) => e[0]);
    if (key === 'marcas') line.lost = Object.values(value).some((m) => m.lostAt !== null);
    this.transaction.addEventListener('complete', () => { line.t = performance.now(); });
    window.__writes.push(line);
    return put.call(this, value, key);
  };
}

/** Los procesos de ese navegador: el principal y los que lleva su perfil o cuelgan de él. */
async function processTree(b) {
  const root = b.process().pid;
  if (process.platform !== 'win32') return [root];
  const name = b.profile.split(/[\\/]/).at(-1);
  // Sin bloquear: con otro caso en marcha, Node tiene que poder atender su orden de matar en el acto.
  const { stdout: list } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-Command',
    `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -match '${name}' -or $_.ParentProcessId -eq ${root} } | ForEach-Object { $_.ProcessId }`]);
  return [...new Set([root, ...list.split(/\s+/).map(Number).filter(Boolean)])];
}

/**
 * Deja puesta la orden de matar: `watch` mira cada línea de la traza y, si dice que sí, se termina en el acto el
 * árbol entero de procesos (TerminateProcess a cada uno, lo de `taskkill /F`; después, `taskkill /F /T` por si
 * hubiera nacido alguno). Devuelve lo que se llegó a ver, y en qué fotograma saltó la orden.
 */
async function armKill(b, page, watch, arg) {
  let resolve;
  const dead = new Promise((done) => { resolve = done; });
  const seen = [];
  let pids = [];
  await page.exposeFunction('__more', (line) => { seen.push(line); });
  await page.exposeFunction('__die', (lines) => {
    for (const pid of pids) { try { process.kill(pid); } catch { /* ya no está */ } }
    const trigger = lines.at(-1)[0];
    seen.unshift(...lines);
    const over = () => setTimeout(() => {
      seen.trigger = trigger;
      log(`murió ${seen.at(-1)[0] - trigger} fotogramas después de la orden`);
      resolve(seen);
    }, 200); // las últimas líneas llegan por el canal antes de que se cierre
    if (process.platform === 'win32') execFile('taskkill', ['/F', '/T', '/PID', String(b.process().pid)], over);
    else { b.process().kill('SIGKILL'); over(); }
  });
  await page.evaluate("window.__kill = () => { window.__dying = true; window.__die(window.__trace.slice(-4000)); }; 1");
  pids = await processTree(b);
  await page.evaluate(`window.__watch = (${watch})(${JSON.stringify(arg)}); 1`);
  return { dead }; // envuelto: si no, quien espera la orden esperaría la muerte
}
const reopen = async (b, options = {}) => {
  await wait(1500);
  const again = await h.browser(b.profile);
  return { b: again, page: await h.open(again, options) };
};
const turnOf = (page) => page.evaluate(() => {
  const s = window.hortelanoMundo.session;
  return s.live.u8(s.symbols.addresses.turn) + 1;
});
const noStamps = (page) => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('hortelano:mundo:sellos'))?.sellos ?? {}).length === 0
  && Object.keys(JSON.parse(localStorage.getItem('hortelano:mundo:medallas'))?.medallas ?? {}).length === 0);

/**
 * Elegir ataque y matar: en cuanto se ve el golpe en gBattleMons (`when` 'damage') o a `when` ms de elegir.
 * Al volver, lo visto tiene que repetirse: mismo turno, mismos PS, nunca otra vez ese menú tras haber visto el golpe.
 */
async function killAfterChoice(mode, when, { speed = true, cpu = 1 } = {}) {
  let b = await h.browser();
  log('abriendo');
  let page = await h.open(b, { cpu });
  await play(page);
  log('jugando');
  if (speed) await page.click('#speed');
  await startRun(page, mode);
  await wait(800);
  log('mapa');
  await toFight(page);
  log('combate');
  await until(page, (i) => i.stored, 30000, 'el estado del combate');
  await wait(1200);
  const turn = await turnOf(page);
  log('turno', turn);
  assert.equal((await info(page)).block.mode, mode, 'el modo');
  const hp = [await readHp(page, 0), await readHp(page, 1)];
  const armed = (await info(page)).frame;
  const { dead } = await armKill(b, page, `(a) => { let at = null; let done = false; return (line) => {
    if (a.when === 'damage') return line[8] !== a.hp[0] || line[9] !== a.hp[1];
    if (at === null && line[5] === a.chosen) { at = line[6]; setTimeout(() => window.__kill(), a.when); done = true; }
    return false;
  }; }`, { when, hp, chosen: symbols.chosen });
  log('armado', when, turn, hp);
  try {
    await KEYS.a(page, 700);
    await KEYS.a(page, 300);
    // Si el golpe depende de pasar algún texto, se pasa.
    for (let i = 0; i < 80 && when === 'damage' && b.connected; i += 1) await KEYS.a(page, 250);
  } catch (err) { log('teclas', err.message); }
  log('teclas fuera', b.connected, await info(page).catch((e) => e.message));
  const before = await Promise.race([dead, wait(90000).then(() => null)]);
  assert.ok(before, 'no se ha llegado a matar');
  // Solo lo de después de dejar puesta la orden: antes del combate gBattleMons dice otra cosa.
  const changed = (lines) => lines.find((l) => l[0] > armed && (l[8] !== hp[0] || l[9] !== hp[1]));
  const hit = changed(before);
  log('muerto', before.length);
  ({ b, page } = await reopen(b, { cpu }));
  log('abierto');
  const text = await offer(page);
  assert.match(text, /mitad del combate/, text);
  const now = await resumeFight(page);
  log('de vuelta', now.frame, now.menu);
  const back = { menu: now.menu, turn: await turnOf(page), hp: [await readHp(page, 0), await readHp(page, 1)] };
  const again = back.menu && back.turn === turn && back.hp[0] === hp[0] && back.hp[1] === hp[1];
  assert.equal(now.mark.lostAt, null);
  if (again) {
    assert.ok(!hit, `otra vez el menú del turno ${turn} habiendo visto el golpe (${hit?.[8]}/${hit?.[9]})`);
    await b.close();
    return `murió ${before.at(-1)[0] - before.trigger} fotogramas tras la orden; otra vez el menú del turno ${turn}; no se había visto ningún golpe`;
  }
  // Pasando texto con B (otro ritmo que antes) hasta el siguiente menú: el primer golpe tiene que ser el mismo.
  await advance(page, { ...KEYS, a: KEYS.b }, async () => {
    const i = await info(page);
    return i.menu || !i.inBattle || i.outcome !== 0;
  }, 90000, 250);
  const after = await trace(page);
  const same = compare(before, after, when === 'damage' ? 20 : 5);
  const replayed = changed(after);
  if (hit) {
    assert.ok(replayed, 'el golpe no ha vuelto a salir');
    assert.deepEqual([replayed[0], replayed[8], replayed[9]], [hit[0], hit[8], hit[9]], 'el golpe sale distinto');
  }
  await b.close();
  const late = before.at(-1)[0] - before.trigger;
  return `murió ${late} fotogramas tras la orden; ${hit ? `golpe visto (${hp} -> ${hit[8]}/${hit[9]}) e igual al volver` : 'sin golpe a la vista; turno ya elegido'}; ${same} fotogramas iguales`;
}

/** Matar justo al ponerse el byte 25: nunca dorado ni medalla. */
async function killAtLost(mode) {
  let b = await h.browser();
  let page = await h.open(b);
  await reachFight(page, mode);
  await poke(page, [[monHp(0), 1], ...await onlyActive(page, 0)]);
  const { dead } = await armKill(b, page, '() => (line) => line[7] === 1', null);
  try {
    await attack(page);
    await advance(page, KEYS, async () => !b.connected, 90000, 150);
  } catch { /* ya ha muerto */ }
  const seen = await Promise.race([dead, wait(60000).then(() => null)]);
  assert.ok(seen, 'no se ha llegado a matar');
  const late = seen.at(-1)[0] - seen.trigger;
  ({ b, page } = await reopen(b));
  const text = await offer(page).catch(() => null);
  assert.ok(text !== null, 'no se ofrece seguir la partida');
  await page.click('#resume-go');
  const now = await until(page, (i) => i.state === 'playing' && i.loading === false && i.replaying === false && i.block, 180000, 'la vuelta');
  if (/mitad/.test(text)) await advance(page, KEYS, async () => Boolean((await info(page)).block.lost), 60000, 150);
  const end = await info(page);
  assert.notEqual(end.mark.lostAt, null, 'sin marca de derrota');
  assert.ok(await noStamps(page), 'sin sello ni medalla');
  await b.close();
  const how = /mitad/.test(text) ? `retomado y perdido otra vez (marca al volver: ${now.mark.lostAt})` : 'al mapa o sala, perdida';
  return `murió ${late} fotogramas tras el byte 25: ${how}`;
}

/** Los dos con su último Pokémon y los dos caen en el mismo turno: empate, que cuenta como derrota. */
async function draw(mode) {
  const EXPLOSION = 153;
  const b = await h.browser();
  const page = await h.open(b);
  await reachFight(page, mode);
  await untilRivalAttacks(page);
  console.log(`      antes de forzar: ${JSON.stringify(await rivalPlan(page))}`);
  // Con Explosión: a un Fantasma no le afecta y el que ataque antes puede no dejarnos llegar a explotar.
  await poke(page, [
    [monHp(0), 900], [monHp(1), 1], ...sureHit(EXPLOSION),
    ...await onlyActive(page, 0), ...await onlyActive(page, 1),
  ]);
  await attack(page);
  await advance(page, KEYS, async () => (await info(page)).outcome !== 0, 90000, 250);
  const now = await info(page);
  console.log(`      después: outcome=${now.outcome} lost=${now.block.lost} marca=${now.mark.lostAt} nuestro=${await readHp(page, 0)} rival=${await readHp(page, 1)} ${JSON.stringify(await rivalPlan(page))}`);
  // Caídos todos los nuestros (empate o no), la partida queda marcada.
  if (now.outcome !== 1) {
    assert.equal(now.block.lost, 1, 'byte 25');
    assert.notEqual(now.mark.lostAt, null, 'marcada como perdida');
  }
  assert.equal(now.outcome, 3, 'no ha sido empate');
  await shot(page, `${mode}-empate`);
  await wait(1500);
  await page.reload({ waitUntil: 'load' });
  const text = await offer(page).catch(() => null);
  assert.ok(await noStamps(page));
  if (text !== null) {
    assert.doesNotMatch(text, /mitad/);
    await page.click('#resume-go');
    const back = await until(page, (i) => i.state === 'playing' && i.loading === false && i.block, 90000, 'la vuelta');
    assert.notEqual(back.mark.lostAt, null);
  }
  await b.close();
  return `gBattleOutcome 3, byte 25 a 1, marcada; ${text === null ? 'partida ya acabada al cerrar' : 'al volver sigue perdida'}`;
}

// --- Retomar cuando toca elegir sustituto ------------------------------------------------------------------------
/** La pantalla de equipo, abierta: gMain.callback2 es CB2_UpdatePartyMenu. */
const inParty = (page) => page.evaluate(({ callback2, partyMenu }) => {
  const s = window.hortelanoMundo.session;
  const u32 = (a) => s.live.u8(a) | (s.live.u8(a + 1) << 8) | (s.live.u8(a + 2) << 16) | (s.live.u8(a + 3) << 24);
  return u32(callback2) >>> 0 === partyMenu;
}, elf);
/**
 * Que caiga el nuestro este turno: a 1 PS, sin habilidad ni objeto, solo con Salpicadura (así el rival no cae y el
 * combate sigue) y el rival solo con Rapidez. Se escribe con el menú abierto, antes de elegir, así que va dentro
 * del estado que se guarda y la repetición lo reproduce. Después de retomar ya no se toca nada.
 */
const sureFall = () => {
  const ours = symbols.battleMons;
  const rival = ours + 140;
  return [
    ...[0, 1, 2, 3].map((m) => [ours + 12 + m * 2, SPLASH]),
    ...[0, 1, 2, 3].map((m) => [rival + 12 + m * 2, SWIFT]),
    [elf.chosenMove + 2, SWIFT], // gChosenMoveByBattler[1]
    [ours + 32, 0], [ours + 34, NORMAL | (NORMAL << 8)], [ours + 36, NORMAL], [ours + 48, 0],
    // Los PP, después de los tipos: cada escritura son dos bytes y la de +36 pisa el primero.
    [ours + 37, 0x0f0f], [ours + 39, 0x0f0f], [rival + 37, 0x0f0f], [rival + 39, 0x0f0f],
    [ours + 42, 1],
  ];
};
/** Jugar hasta que caiga uno de los nuestros y el juego pida a quién sacar. */
async function untilSubstitute(page) {
  const end = Date.now() + 180000;
  while (Date.now() < end) {
    const now = await info(page);
    assert.ok(now.inBattle && now.outcome === 0, `el combate acabó sin pedir sustituto (${now.outcome})`);
    if (await readHp(page, 0) === 0) {
      // Solo B: pasa el texto y no puede elegir por nosotros si la pantalla se abre a media pulsación.
      for (let i = 0; i < 60; i += 1) {
        if (await inParty(page)) return;
        await KEYS.b(page, 250);
      }
      throw new Error('ha caído el nuestro y no se abre el equipo');
    }
    if (now.menu) {
      await wait(300);
      await poke(page, sureFall());
      // Atrás hasta «Luchar»: la lista de ataques se lee al abrirla.
      for (const name of ['z', 'z', 'ArrowUp', 'ArrowLeft']) await key(page, name, 250);
      await KEYS.a(page, 500);
      await KEYS.a(page, 500);
    } else await KEYS.b(page, 300);
  }
  await shot(page, 'no-cae-ninguno');
  throw new Error(`no cae ninguno de los nuestros. En el campo (nuestro, rival): ${JSON.stringify(await field(page))}`);
}
async function notBlue(page, when) {
  if (!await blueScreen(page)) return;
  await shot(page, `azul-sustituto-${Date.now() % 100000}`);
  assert.fail(`pantalla azul del juego ${when}: ${JSON.stringify(await rivalPlan(page))}`);
}
async function substitute(mode, how) {
  let b = await h.browser();
  let page = await h.open(b);
  await reachFight(page, mode);
  await untilSubstitute(page);
  await wait(2000);
  await notBlue(page, 'antes de cerrar');
  await shot(page, `${mode}-sustituto-antes`);
  const plan = await rivalPlan(page);
  const closed = await closeBy(how, b, page, {});
  ({ b, page } = closed);
  await resumeFight(page);
  await wait(1500);
  await shot(page, `${mode}-sustituto-despues`);
  await notBlue(page, 'al volver');
  assert.equal(await inParty(page), true, 'vuelve a la pantalla de elegir sustituto');
  assert.equal(await readHp(page, 0), 0);
  const same = compare(closed.before, await trace(page));
  // Elegir al de al lado, y seguir jugando dos turnos más (con las caídas que vengan), sin tocar ningún PS.
  await KEYS.down(page, 500);
  await KEYS.a(page, 700);
  await KEYS.a(page, 700);
  let turns = 0;
  const end = Date.now() + 240000;
  while (turns < 3 && Date.now() < end) {
    await notBlue(page, 'después de elegir');
    const now = await info(page);
    if (!now.inBattle || now.outcome !== 0) break;
    if (now.menu) { turns += 1; if (turns < 3) { await KEYS.a(page, 500); await KEYS.a(page, 1500); } continue; }
    if (await readHp(page, 0) === 0 && await inParty(page)) { await KEYS.down(page, 500); await KEYS.a(page, 700); await KEYS.a(page, 700); continue; }
    await KEYS.b(page, 400);
  }
  const last = await info(page);
  assert.ok(turns >= 1, 'tras elegir no vuelve el menú');
  assert.deepEqual(page.errors, []);
  await b.close();
  return `pedía sustituto (rival: acción ${plan.action}); ${same} fotogramas iguales; ${turns} menús después, outcome ${last.outcome}, sin pantalla azul`;
}

// --- El aserto del cambio del rival, a propósito ------------------------------------------------------------------
/**
 * Con los dos usando solo Salpicadura nadie cae, y el rival acaba eligiendo cambiar. Con el menú abierto y el
 * cambio ya elegido se tocan los PS de su equipo como indique `how` y se mira si salta la pantalla azul:
 * `viejo` el error de la prueba (todos a 0 menos el primer sitio), `menos-activo` el recorrido que se creyó
 * corregido, `objetivo` solo a quién va a sacar, `nada` como queda ahora.
 */
async function blueCase(how) {
  const b = await h.browser();
  const page = await h.open(b);
  await reachFight(page, ARCADE);
  for (let turn = 1; turn <= 25; turn += 1) {
    assert.ok(await advance(page, KEYS, async () => (await info(page)).menu, 90000, 300), 'no vuelve el menú');
    await wait(1200);
    const plan = await rivalPlan(page);
    const splash = [0, 1, 2, 3].map((m) => [symbols.battleMons + 12 + m * 2, SPLASH]);
    if (plan.action !== SWITCH || (how === 'viejo' && plan.target === 0)) {
      await poke(page, [...splash, ...[0, 1, 2, 3].map((m) => [symbols.battleMons + 140 + 12 + m * 2, SPLASH]), [monHp(0), 999]]);
      await attack(page);
      continue;
    }
    const writes = how === 'viejo' ? badPoke() : how === 'menos-activo' ? await onlyActive(page, 1)
      : how === 'objetivo' ? [[partyHp(1, plan.target), 0]] : [];
    console.log(`      turno ${turn}: el rival cambia del sitio ${plan.active} al ${plan.target}; se escribe «${how}»`);
    await poke(page, [...splash, ...writes]);
    await attack(page);
    let blue = false;
    for (let i = 0; i < 20 && !blue; i += 1) { await KEYS.a(page, 500); blue = await blueScreen(page); }
    await shot(page, `aserto-${how}`);
    await b.close();
    assert.equal(blue, how !== 'nada', blue ? 'ha salido la pantalla azul' : 'no ha salido la pantalla azul');
    return `turno ${turn}, cambio ${plan.active} -> ${plan.target}, «${how}»: ${blue ? 'pantalla azul' : 'sin pantalla azul'}`;
  }
  await b.close();
  throw new Error('el rival no ha elegido cambiar en 25 turnos');
}

// --- Cuánto tarda en estar escrito -------------------------------------------------------------------------------
const stats = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length ? `mediana ${Math.round(s[Math.floor(s.length / 2)])} ms, máx ${Math.round(s.at(-1))} ms (n=${s.length})` : 'sin muestras';
};

async function gaps() {
  const lines = [];
  for (const cpu of (process.env.MUNDO_CPU || '1,4,6').split(',').map(Number)) {
    const state = [];
    const diary = [];
    let b = await h.browser();
    let page = await h.open(b, { cpu, init: spyWrites });
    await play(page);
    await startRun(page, ARCADE);
    await toFight(page);
    for (let turn = 0; turn < 10; turn += 1) {
      await until(page, (i) => i.menu && i.stored, 90000, 'el menú');
      await poke(page, [[monHp(0), 281], [monHp(1), 300]]);
      await wait(2000);
      await page.evaluate(() => { window.__trace.length = 0; window.__writes.length = 0; });
      await attack(page);
      await wait(2500);
      const sample = await page.evaluate((chosenFunc) => {
        const t = window.__trace;
        const k = t.findIndex((l) => l[5] === chosenFunc);
        if (k < 0) return null;
        const chosen = t[k];
        // La última A antes de darse por elegida: el diario tiene que tenerla en disco.
        let press = null;
        for (let i = k; i > 0; i -= 1) if ((t[i][4] & 1) && !(t[i - 1][4] & 1)) { press = t[i]; break; }
        const done = window.__writes.filter((w) => w.t !== null);
        const saved = done.find((w) => w.store === 'fights' && w.frame >= chosen[0] - 2);
        const noted = press && done.find((w) => w.store === 'journals' && w.keys.some((f) => f >= press[0] - 1));
        return { state: saved ? saved.t - chosen[6] : null, diary: noted ? noted.t - press[6] : null };
      }, symbols.chosen);
      if (sample?.state != null) state.push(sample.state);
      if (sample?.diary != null) diary.push(sample.diary);
      console.log(`      ${new Date().toISOString().slice(11, 19)} cpu ${cpu} turno ${turn}: ${JSON.stringify(sample)}`);
      await advance(page, KEYS, async () => (await info(page)).menu, 90000, 500);
    }
    await b.close();

    const mark = [];
    for (let n = 0; n < 5; n += 1) {
      b = await h.browser();
      page = await h.open(b, { cpu, init: spyWrites });
      await reachFight(page, ARCADE);
      await poke(page, [[monHp(0), 1], ...await onlyActive(page, 0)]);
      await attack(page);
      await advance(page, KEYS, async () => Boolean((await info(page)).block.lost), 120000, 200);
      await wait(1500);
      const ms = await page.evaluate(() => {
        const seen = window.__trace.find((l) => l[7] === 1);
        const done = window.__writes.find((w) => w.lost && w.t !== null);
        return seen && done ? done.t - seen[6] : null;
      });
      if (ms !== null) mark.push(ms);
      console.log(`      ${new Date().toISOString().slice(11, 19)} cpu ${cpu} derrota ${n}: ${ms}`);
      await b.close();
    }
    lines.push(`CPU ${cpu}x`, `  elegir -> estado escrito: ${stats(state)}`, `  pulsar A -> diario con ella escrito: ${stats(diary)}`, `  byte 25 -> marca en IndexedDB: ${stats(mark)}`);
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
  'a-atajos': shortcuts,
  'a-vuelta-atras': rewound,
  'a-premio-lleno': prizeFull,
  'a-premio-kill': prizeKill,
  'a-sin-simbolos': noSymbols,
  'a-seguir-foco': resumeOnFocus,
  'd-cadena-15': () => chain(15, ['down', 'left', 'left']),
  'd-cadena-19': () => chain(19, ['left']),
  'd-ultimo-tactil': extraTouch,
  'd-ultimo-perdiendo': extraLosing,
  'a-gap-reload': () => gap(ARCADE, 'reload'),
  'l-gap-hide': () => gap(LEAGUE, 'hide'),
  'a-gap-kill': () => gap(ARCADE, 'kill'),
  'a-kill-damage': () => killAfterChoice(ARCADE, 'damage', { speed: false }),
  'a-kill-damage-x2': () => killAfterChoice(ARCADE, 'damage'),
  'a-kill-damage-cpu6': () => killAfterChoice(ARCADE, 'damage', { speed: false, cpu: 6 }),
  'l-kill-damage': () => killAfterChoice(LEAGUE, 'damage', { speed: false }),
  'l-kill-damage-x2': () => killAfterChoice(LEAGUE, 'damage'),
  'a-kill-100': () => killAfterChoice(ARCADE, 100, { speed: false }),
  'a-kill-300': () => killAfterChoice(ARCADE, 300, { speed: false }),
  'a-kill-600': () => killAfterChoice(ARCADE, 600, { speed: false }),
  'a-kill-1000': () => killAfterChoice(ARCADE, 1000, { speed: false }),
  'l-kill-100': () => killAfterChoice(LEAGUE, 100, { speed: false }),
  'l-kill-300': () => killAfterChoice(LEAGUE, 300, { speed: false }),
  'l-kill-600': () => killAfterChoice(LEAGUE, 600, { speed: false }),
  'l-kill-1000': () => killAfterChoice(LEAGUE, 1000, { speed: false }),
  'a-kill-lost': () => killAtLost(ARCADE),
  'l-kill-lost': () => killAtLost(LEAGUE),
  'a-substitute-reload': () => substitute(ARCADE, 'reload'),
  'a-substitute-kill': () => substitute(ARCADE, 'kill'),
  'l-substitute-hide': () => substitute(LEAGUE, 'hide'),
  'l-substitute-reload': () => substitute(LEAGUE, 'reload'),
  'a-draw': () => draw(ARCADE),
  'l-draw': () => draw(LEAGUE),
};

const LOGS = [];
const openPage = h.open;
h.open = async (...args) => {
  const page = await openPage(...args);
  page.on('console', (m) => { if (m.type() === 'warn' || m.type() === 'error') LOGS.push(`${m.text().slice(0, 300)} ${m.location()?.url ?? ''}`); });
  page.on('pageerror', (e) => LOGS.push(e.message));
  return page;
};

// Las medidas van solas: no se lanzan si no se piden.
if (only.includes('coste')) CASES.coste = cost;
if (only.includes('huecos')) CASES.huecos = gaps;
for (const how of ['viejo', 'menos-activo', 'objetivo', 'nada']) {
  if (only.includes(`aserto-${how}`)) CASES[`aserto-${how}`] = () => blueCase(how);
}
const queue = Object.keys(CASES).filter((name) => !only.length || only.includes(name))
  .flatMap((name) => Array(Number(process.env.MUNDO_REPEAT || 1)).fill(name));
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
