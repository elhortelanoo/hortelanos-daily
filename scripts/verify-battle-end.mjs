#!/usr/bin/env node
/**
 * Comprueba con combates reales lo que runner/battle-end.js lee al acabar: juega el daily de cada
 * ROM de games/ pulsando botones, muestrea durante el combate gBattleResults y los PS de gParties,
 * y compara con lo que queda guardado en el historial. Perfil aislado y ninguna petición fuera de
 * localhost. Necesita Chrome y puppeteer-core (npm i --no-save puppeteer-core); no forma parte de
 * `npm test`.
 *
 *   node scripts/verify-battle-end.mjs [juego ...] [--cases natural,win,lose,half] [--times N] [--throttle N] [--slow-save MS]
 *
 * --throttle N  (con «win») frena la CPU N veces (CDP) cuando solo queda un rival: un PC muy lento. Desde ahí
 *               no se muestrea (para no competir por el saveState) y se exige que el final quede guardado.
 * --slow-save MS  lo mismo sin depender del equipo: cada saveState tarda además MS desde ese momento.
 *
 * Casos:
 *   natural  sin tocar nada: lo que salga.
 *   win      PS de los rivales a 1 en la RAM del emulador (equipos y combatientes en pista), su ataque y velocidad en pista a 1 y PS
 *            propios repuestos mientras sigan en pie: se gana aunque el robot juegue al azar.
 *   lose     PS propios a 1: se pierde.
 *   half     los tres primeros rivales a 1 PS y, cuando caigan, los propios a 1: derrota a medias.
 */

import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i < 0 ? fallback : args.splice(i, 2)[1];
};
const cases = option('--cases', 'natural,win,lose,half').split(',');
const times = Number(option('--times', '2'));
const minutes = Number(option('--minutes', '8'));
const games = args.length ? args : ['dailygold', 'dailyred', 'dailysteven', 'dailycintia'];
const FIRST = Number(option('--day', '0')); // para probar otros días
const RATIO = Number(option('--ratio', '5')); // avance rápido del emulador, solo aquí (la web va a x2)
const SHOTS = option('--shots', null); // carpeta donde dejar capturas, para depurar
const THROTTLE = Number(option('--throttle', '0'));
const SLOW_SAVE = Number(option('--slow-save', '0'));
const SLOW = THROTTLE || SLOW_SAVE;
const PORT = Number(process.env.VERIFY_PORT || 8873);
// VERIFY_ROOT: probar otra copia del repo (p. ej. un commit fijo mientras se trabaja en esta).
const ROOT = process.env.VERIFY_ROOT
  ? pathToFileURL(`${process.env.VERIFY_ROOT}/`)
  : new URL('../', import.meta.url);
const CHROME = process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((c) => existsSync(c));
if (!CHROME) { console.error('No encuentro Chrome: define CHROME_PATH.'); process.exit(2); }
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const json = (path) => JSON.parse(readFileSync(new URL(path, ROOT), 'utf8'));
// Días normales, uno distinto por combate (la semilla del daily sale de la fecha).
const DAY_ZERO = Date.UTC(2026, 10, 2, 12);
// gBattleMons (los combatientes en pista) de cada ROM publicada: no va en symbols.json. Sin esto el
// Pokémon que ya está fuera conserva sus PS y «win» puede no acabar. Antes de escribir se comprueba
// que ahí están de verdad los PS de los dos primeros (si la ROM cambia, solo se tocan los equipos).
const BATTLE_MONS = {
  e1184cbaa3aec8fd78fa7b173561a7497446ffe3587677303b4e5c3d05a374d5: 0x020004f4, // dailyred
  '938a476ea59662209e842c691c24722c2ff12f44ecf1254aade508972840624d': 0x020004f4, // dailygold
  '67ccd3a9d8999e21c074a52d648751b9ef887205caa8885d115a0d2440fef36d': 0x020004f4, // dailysteven
  '6817d23970042f3c804d1a2eeaa1b70cd53673ef3c4e5144dc94d6a94f021062': 0x020004f4, // dailycintia
};
const BATTLE_MON_BYTES = 140;
// En combate, un turno: volver a LUCHA, elegir un ataque al azar y confirmar. Cambiar de ataque es lo
// que evita quedarse para siempre con uno que no hace daño.
const MOVES = [[], ['right'], ['down'], ['down', 'right']];
const turn = () => ['up', 'left', 'a', 'up', 'left', ...MOVES[Math.floor(Math.random() * MOVES.length)], 'a', 'a', 'a'];
// Si nada cambia en un rato: relevo tras caer (bajar en el equipo), movimiento sin PP, menú abierto…
// Primero B (cierra el submenú o la ficha), luego bajar k huecos y confirmar. El cursor del equipo
// se recuerda, así que k va cambiando.
const PARTY = (k) => ['b', 'b', ...Array(k).fill('down'), 'a', 'a'];
const RESCUES = [PARTY(1), PARTY(2), PARTY(3), PARTY(4), PARTY(5)];

/** Se ejecuta en la página: localiza la RAM del emulador, escribe PS a 1 según el caso y muestrea. */
async function install({ symbols, slots, rig, battleMons, monBytes }) {
  const { unwrapSaveState } = await import('/runner/archive-party.js');
  const { readParty } = await import('/runner/battle-end.js');
  const emu = () => window.hortelano.emulator;
  // Un saveState cada vez: si el de aquí coincide con el del historial, uno de los dos se queda
  // colgado hasta un minuto (y el historial lo da por perdido).
  const raw = emu().saveState.bind(emu());
  let chain = Promise.resolve();
  emu().saveState = () => {
    const next = chain.then(async () => {
      if (window.slowSave) await new Promise((r) => { setTimeout(r, window.slowSave); });
      return raw();
    });
    chain = next.catch(() => {});
    return next;
  };
  const EWRAM = 0x02000000;
  const offset = symbols.gPlayerParty - EWRAM;
  const memory = async () => {
    const { state } = await emu().saveState();
    return unwrapSaveState(new Uint8Array(await state.arrayBuffer()));
  };
  let bases = null;
  const heap = () => emu().getEmscriptenModule().HEAPU8;
  async function locate() {
    const party = (await memory()).read(symbols.gPlayerParty, 600).slice();
    if (readParty(party).length < 6) return false;
    const h = heap();
    const found = [];
    for (let i = h.indexOf(party[0]); i !== -1; i = h.indexOf(party[0], i + 1)) {
      let same = true;
      for (let mon = 0; same && mon < 6; mon++) {
        for (let j = 0; j < 32; j++) if (h[i + mon * 100 + j] !== party[mon * 100 + j]) { same = false; break; }
      }
      if (same && i >= offset) found.push(i - offset);
    }
    bases = found.length ? found : null;
    return Boolean(bases);
  }
  // PS a 1 (solo a quien los tiene enteros: nunca se revive ni se sube a nadie).
  const weaken = (h, at) => {
    const hp = h[at + 0x56] | (h[at + 0x57] << 8);
    const max = h[at + 0x58] | (h[at + 0x59] << 8);
    if (max > 1 && max < 1000 && hp === max) { h[at + 0x56] = 1; h[at + 0x57] = 0; }
  };
  // Combatientes en pista: el desplazamiento de los PS se saca comparando con los dos primeros
  // Pokémon (enteros al empezar). Los rivales son los combatientes 1 y, en dobles, 3.
  let hpAt = null;
  let maxAt = null;
  const foes = slots.length > 1 ? [1, 3] : [1];
  const u16 = (h, at) => h[at] | (h[at + 1] << 8);
  const setOne = (h, at) => { if (u16(h, at) > 1) { h[at] = 1; h[at + 1] = 0; } };
  function winRig(h, base) {
    const own = base + offset;
    const mons = battleMons === null ? null : base + (battleMons - EWRAM);
    if (mons !== null && hpAt === null && u16(h, mons)) {
      for (let o = 30; o < 80; o += 2) {
        if (u16(h, own + 0x56) && u16(h, mons + o) === u16(h, own + 0x56)
          && u16(h, own + 600 + 0x56) && u16(h, mons + monBytes + o) === u16(h, own + 600 + 0x56)) {
          // Con los PS enteros, el segundo campo que coincide es el de los PS máximos.
          if (hpAt === null) hpAt = o; else { maxAt = o; break; }
        }
      }
    }
    for (const slot of slots) for (let i = 0; i < 6; i++) setOne(h, own + slot * 600 + i * 100 + 0x56);
    if (hpAt !== null) for (const b of foes) {
      setOne(h, mons + b * monBytes + hpAt);
      // Ataque (+2), velocidad (+6) y ataque especial (+8) a 1: sus golpes casi no hacen daño y van detrás.
      for (const at of [2, 6, 8]) setOne(h, mons + b * monBytes + at);
    }
    // Los propios, repuestos mientras sigan en pie (un golpe que los tumba de una vez, los tumba).
    for (let i = 0; i < 6; i++) {
      const at = own + i * 100;
      const hp = u16(h, at + 0x56);
      const max = u16(h, at + 0x58);
      if (hp > 0 && hp < max && max < 1000) { h[at + 0x56] = max & 0xff; h[at + 0x57] = max >> 8; }
    }
    // En pista, igual: hay que escribir en gBattleMons, que es de donde se calculan los golpes.
    if (maxAt !== null) {
      for (const b of slots.length > 1 ? [0, 2] : [0]) {
        const at = mons + b * monBytes;
        const hp = u16(h, at + hpAt);
        const max = u16(h, at + maxAt);
        if (hp > 0 && hp < max && max < 1000) { h[at + hpAt] = max & 0xff; h[at + hpAt + 1] = max >> 8; }
      }
    }
  }
  let rivalsDownSeen = 0;
  const timer = setInterval(() => {
    if (!bases || !emu() || rig === 'natural') return;
    const h = heap();
    for (const base of bases) {
      const own = base + offset;
      if (rig === 'lose' || (rig === 'half' && rivalsDownSeen >= 3)) for (let i = 0; i < 6; i++) weaken(h, own + i * 100);
      if (rig === 'win') winRig(h, base);
      // half: los tres primeros huecos con Pokémon de los equipos rivales.
      if (rig === 'half') {
        let left = 3;
        for (const slot of slots) {
          for (let i = 0; i < 6 && left > 0; i++) {
            const at = own + slot * 600 + i * 100;
            if (readParty(h.slice(at, at + 100)).length) { weaken(h, at); left -= 1; }
          }
        }
      }
    }
  }, 20);
  window.verify = {
    stop: () => clearInterval(timer),
    async sample() {
      if (!bases && !(await locate())) return null;
      const mem = await memory();
      const br = mem.read(symbols.gBattleResults, 22);
      const own = readParty(mem.read(symbols.gPlayerParty, 600));
      const parties = slots.map((s) => readParty(mem.read(symbols.gPlayerParty + s * 600, 600)));
      const rivals = [...new Map(parties.flat().sort((a, b) => b.hp - a.hp).map((m) => [`${m.personality}:${m.species}`, m])).values()];
      rivalsDownSeen = br[1];
      return {
        playerFaints: br[0],
        counter: br[1],
        turns: br[21],
        ownAlive: own.filter((m) => m.hp > 0).length,
        ownHp: own.reduce((n, m) => n + m.hp, 0),
        battlers: rig === 'win' ? hpAt !== null : undefined,
        perSlot: parties.map((p) => p.length),
        rivals: rivals.length,
        down: rivals.filter((m) => m.hp === 0).length,
        rivalHp: rivals.reduce((n, m) => n + m.hp, 0),
        detail: parties.map((p) => p.map((m) => `${m.species}:${m.personality.toString(16)}:${m.hp}/${m.max}`)),
        species: rivals.map((m) => m.species).sort((a, b) => a - b),
      };
    },
  };
}

async function fight(browser, game, rig, day) {
  const manifest = json(`games/${game}/game.manifest.json`);
  const symbols = json(`games/${game}/archive/symbols.json`);
  const slots = manifest.battle.opponentParties;
  const context = await browser.createBrowserContext();
  try {
    const page = await context.newPage();
    await page.setBypassServiceWorker(true);
    if (SHOTS) {
      page.on('pageerror', (e) => console.log('pageerror', e.message));
      page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warn' || m.type() === 'warning') console.log('console', m.text()); });
    }
    await page.setRequestInterception(true);
    page.on('request', (r) => {
      const url = new URL(r.url());
      if (url.protocol.startsWith('http') && url.hostname !== 'localhost') r.abort();
      else if (url.pathname === '/runner/game-speed.js') {
        const body = readFileSync(new URL('runner/game-speed.js', ROOT), 'utf8').replace("'2.000000'", `'${RATIO}.000000'`);
        r.respond({ contentType: 'text/javascript', body });
      } else r.continue();
    });
    await page.evaluateOnNewDocument((now) => {
      const Real = Date;
      const shift = now - Real.now();
      window.Date = class extends Real {
        constructor(...a) { if (a.length) super(...a); else super(Real.now() + shift); }
        static now() { return Real.now() + shift; }
      };
      localStorage.setItem('hortelano:speed', 'x2');
      localStorage.setItem('hortelano:ranking-ask', 'never'); // sin @: aquí no se envía nada
      localStorage.setItem('hortelano:order-tip', 'never'); // la ventana «¿Quién sale primero?» taparía el juego
    }, DAY_ZERO + day * 86400000);
    await page.goto(`http://localhost:${PORT}/runner/?game=${game}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.hortelano && !document.querySelector('#play').hidden, { timeout: 30000 })
      .catch(async (err) => {
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/${game}-fallo.png` });
        throw err;
      });
    await page.evaluate(() => document.querySelector('#play').click());
    await page.waitForFunction(() => document.querySelector('.app').dataset.state === 'playing', { timeout: 30000 });
    await wait(1500);
    await page.evaluate(install, {
      symbols, slots, rig, battleMons: BATTLE_MONS[symbols.romSha256] ?? null, monBytes: BATTLE_MON_BYTES,
    });

    const historyKey = manifest.client.statsKey.replace(/:stats$/, ':history');
    const samples = [];
    const lags = [];
    let lag = 0;
    let queue = [];
    let still = 0;
    let rescue = 0;
    let previous = '';
    const end = Date.now() + minutes * 60000;
    let throttled = false;
    for (let n = 0; Date.now() < end; n += 1) {
      const state = await page.evaluate(() => document.querySelector('.app').dataset.state);
      if (state !== 'playing') break;
      // Hasta llegar al combate, solo andar hacia arriba y hablar (lo demás desvía al personaje).
      let button = n % 4 < 2 ? 'up' : 'a';
      if (samples.length) {
        if (!queue.length && still >= 6) {
          queue = [...RESCUES[rescue % RESCUES.length]];
          rescue += 1;
          still = 0;
        }
        if (!queue.length) queue = turn();
        button = queue.shift();
      }
      await page.evaluate((b, ms) => window.hortelano.emulator?.press(b, 1, ms), button, Math.max(25, 120 / RATIO)).catch(() => {});
      await wait(Math.max(50, 240 / RATIO));
      if (n % 3 || throttled) continue;
      const t1 = Date.now();
      const s = await page.evaluate(() => (window.hortelano.emulator ? window.verify.sample() : null))
        .catch((err) => { if (SHOTS) console.log(err.message); return null; });
      if (SHOTS && Date.now() - t1 > 1500) console.log("muestra lenta", n, Date.now() - t1);
      if (SHOTS && n % 45 === 0) {
        console.log(n, JSON.stringify(s), await page.evaluate(() => window.verify.info?.()));
        await page.screenshot({ path: `${SHOTS}/${game}-${rig}-${n}.png` }).catch(() => {});
      }
      // Antes del combate los equipos rivales aún no están creados.
      if (!s || !s.rivals) continue;
      samples.push(s);
      if (SLOW && s.down >= 5) {
        if (THROTTLE) await (await page.createCDPSession()).send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
        if (SLOW_SAVE) await page.evaluate((ms) => { window.slowSave = ms; }, SLOW_SAVE);
        throttled = true;
      }
      // Solo lo que cambia cuando pasa algo de verdad en el combate.
      const now = JSON.stringify([s.ownHp, s.rivalHp, s.turns, s.counter]);
      still = now === previous ? still + 1 : 0;
      previous = now;
      if (s.down !== s.counter) lag += 1;
      else if (lag) { lags.push(lag); lag = 0; }
    }
    // Con la CPU frenada, lo que tarde en guardarse tiene margen de sobra.
    await wait(SLOW ? 8000 : 1500);
    const saved = await page.evaluate((key) => {
      window.verify.stop();
      const h = JSON.parse(localStorage.getItem(key) || 'null');
      return h && Object.values(h.days)[0];
    }, historyKey);
    const last = samples.at(-1) ?? null;
    return {
      game, rig, day,
      result: saved?.result ?? 'sin terminar',
      end: saved?.end ?? null,
      fight: saved?.fight ?? null,
      // Lo último que se vio en la RAM antes de cerrarse el combate.
      battlers: last?.battlers,
      final: saved?.final ? { turns: saved.final.turns, vivos: saved.final.hp?.filter((m) => m && m.hp > 0).length ?? null } : null,
      samples: samples.length,
      mismatches: samples.filter((s) => s.down !== s.counter).length,
      longestMismatch: Math.max(0, lag, ...lags),
      unresolved: lag,
      stuck: lag > 5 ? samples.slice(-lag - 2, samples.length - lag + 1).map((s) => ({ c: s.counter, d: s.down, t: s.turns, detail: s.detail })) : null,
      mismatchSamples: samples.filter((s) => s.down !== s.counter).slice(0, 3).map((s) => `${s.counter}/${s.down}`),
      counters: [...new Set(samples.map((s) => s.counter))],
      downs: [...new Set(samples.map((s) => s.down))],
      totals: [...new Set(samples.map((s) => `${s.rivals}=[${s.perSlot}]`))],
      species: last?.species ?? null,
      last: last && { counter: last.counter, down: last.down, turns: last.turns, ownAlive: last.ownAlive, playerFaints: last.playerFaints },
    };
  } finally {
    await context.close();
  }
}

const serve = fileURLToPath(new URL('scripts/serve.mjs', ROOT));
const server = spawn(process.execPath, [serve, String(PORT)], { stdio: 'ignore' });
await wait(700);
let bad = 0;
try {
  // Un navegador por juego, en paralelo: en uno compartido las páginas en segundo plano se frenan.
  // Tres emuladores a la vez como mucho.
  const queue = games.map((game, g) => [game, g]);
  const worker = async () => {
   for (let next = queue.shift(); next; next = queue.shift()) {
    const [game, g] = next;
    const browser = await puppeteer.launch({
      executablePath: CHROME,
      headless: 'new',
      args: [
        '--no-sandbox', '--mute-audio', '--autoplay-policy=no-user-gesture-required',
        '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost', // ni el ranking real ni nada de fuera
      ],
    });
    try {
      let day = FIRST + g * 3;
      for (const rig of cases) {
        for (let i = 0; i < times; i += 1) {
          day += 1;
          const t0 = Date.now();
          const out = await fight(browser, game, rig, day).catch((err) => ({ game, rig, day, error: err.message }));
          out.seconds = Math.round((Date.now() - t0) / 1000);
          // Bien si terminó en combate y lo guardado es lo que se veía en la RAM.
          // La última muestra puede ser de justo antes de los últimos golpes: por eso «al menos».
          const ok = SLOW
            ? out.result === 'won' && out.fight?.rivals === 6 && out.fight.turns >= 1 && out.final?.turns === out.fight.turns
            : out.end === 'battle' && out.fight && out.fight.rivals >= out.last?.counter
            && (out.result === 'won'
              ? out.fight.rivals === 6 && out.fight.turns >= 1 && out.fight.alive >= 1 && out.fight.alive <= 6
                && (out.final === null || out.final.vivos === null
                  || (out.final.vivos === out.fight.alive && out.final.turns === out.fight.turns))
              : out.fight.rivals - out.last.counter <= 1)
            && (rig !== 'win' || out.result === 'won')
            // El contador sube al acabar la animación del debilitado: unas muestras de diferencia son
            // normales (en dobles, hasta tres); lo que no puede es quedarse distinto.
            && out.unresolved <= 1 && out.longestMismatch <= 5;
          if (!ok) bad += 1;
          console.log(`${ok ? 'ok  ' : 'MAL '}${JSON.stringify(out)}`);
        }
      }
    } finally {
      await browser.close();
    }
   }
  };
  await Promise.all([worker(), worker(), worker()]);
} finally {
  server.kill();
}
process.exit(bad ? 1 : 0);
