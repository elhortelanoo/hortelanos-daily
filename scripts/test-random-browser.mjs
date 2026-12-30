// «Combate al azar» y «Luchar» en Chrome real, en los cuatro dailies. El resultado se escribe donde lo escribe la
// ROM, para no jugar un combate entero en cada caso; con --real se juegan de verdad (uno ganado y uno perdido).
// Nada sale de este PC. SHOTS=<carpeta>: capturas.
//   npm run test:random-browser [-- juego …] [--real] [--memoria]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import {
  GAMES, TODAY, atTitle, fight, forceResult, launch, locate, manifestOf, openGame, playing, press, savedState, wait,
} from './lib-random-browser.mjs';

const args = process.argv.slice(2);
const real = args.includes('--real');
const memory = args.includes('--memoria');
const games = args.filter((a) => GAMES.includes(a));
const PORT = Number(process.env.RANDOM_TEST_PORT || 8820);
const { SHOTS } = process.env;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const world = await launch(PORT);
let ok = 0;
let failed = 0;

async function test(name, fn) {
  const pages = [];
  const t0 = Date.now();
  try {
    await fn(async (...a) => { const p = await openGame(world, ...a); pages.push(p); return p; });
    for (const p of pages) assert.deepEqual(p.errors.filter((e) => !/AudioContext|unwind/.test(e)), [], 'errores en la página');
    ok += 1;
    console.log(`  ok  ${name} (${Math.round((Date.now() - t0) / 1000)} s)`);
  } catch (err) {
    failed += 1;
    console.error(`  FALLO ${name}\n   ${err.message}`);
  } finally { await Promise.all(pages.map((p) => p.ctx.close().catch(() => {}))); }
}

const seen = (page) => page.evaluate(() => {
  const on = (id) => document.getElementById(id).getClientRects().length > 0;
  return {
    end: on('practice-end') ? document.getElementById('practice-end-text').textContent : null,
    again: on('random-again'), back: on('practice-back'), play: on('play'), more: on('random-more'), resume: on('resume'), result: on('played'),
    seed: new URL(location.href).searchParams.get('seed'), note: sessionStorage.getItem('hortelano:practice-end'),
  };
});
const boss = (game) => manifestOf(game).client.bossLabel;
/** De pulsar a estar otra vez en la portada. Devuelve la semilla. */
async function round(page, button, won) {
  await press(page, button);
  await playing(page);
  assert.deepEqual(await page.evaluate(() => ['random-fight', 'random-more', 'random-again'].map((i) => document.getElementById(i).disabled)), [true, true, true]);
  const seed = await locate(page);
  await page.evaluate(() => { window.vieja = true; });
  await forceResult(page, won);
  await page.waitForFunction(() => !window.vieja, { timeout: 20000 });
  await atTitle(page);
  return seed;
}
/** Lo guardado, sin lo que no es de ningún combate: ROM ya descargada, nombres y qué Pokémon salen en la hoguera. */
async function kept(page) {
  const { local, db } = await savedState(page);
  const out = { ...db };
  for (const [k, v] of Object.entries(local)) if (!/downloaded|:names:|:campamento:/.test(k)) out[k] = v;
  return out;
}
function same(after, before) {
  const keys = [...new Set([...Object.keys(after), ...Object.keys(before)])];
  const changed = keys.filter((k) => JSON.stringify(after[k]) !== JSON.stringify(before[k]));
  assert.deepEqual(changed.map((k) => `${k}: ${String(JSON.stringify(before[k])).slice(0, 200)} → ${String(JSON.stringify(after[k])).slice(0, 200)}`), [], 'lo guardado ha cambiado');
}
const statsOf = (won) => ({
  wins: won ? 5 : 4, losses: won ? 2 : 3, winStreak: won ? 1 : 0, dayStreak: 3, lastPlayed: TODAY, lastResult: won ? 'won' : 'lost', pending: null,
});

/** Empieza el daily, espera a que se guarde el combate y vuelve a la portada: «Tienes un combate a medias». */
async function leaveHalf(page) {
  await press(page, 'play');
  await playing(page);
  await locate(page);
  const has = async () => Object.entries((await savedState(page)).db).some(([k, v]) => /fight/i.test(k) && v[1].length > 0);
  for (let n = 0; n < 900; n += 1) {
    if (n % 12 === 11 && await has()) break;
    const fighting = await page.evaluate(() => window.live.inBattle());
    await page.evaluate((b) => window.hortelano.emulator?.press(b, 1, 25), fighting || n % 4 > 1 ? 'a' : 'up');
    await wait(60);
  }
  assert.ok(await has(), 'el combate a medias se ha guardado');
  await page.reload({ waitUntil: 'load' });
  await atTitle(page);
  await wait(500);
  assert.equal((await seen(page)).resume, true, 'la portada ofrece seguirlo');
}

async function checkGame(game) {
  const key = manifestOf(game).client.statsKey;
  const handle = { 'hortelano:player:instagram': 'prueba_local' };
  const days = {
    'sin jugar': {}, ganado: { [key]: JSON.stringify(statsOf(true)) }, perdido: { [key]: JSON.stringify(statsOf(false)) }, 'a medias': {},
  };
  await Promise.all(Object.entries(days).map(([day, stored]) => test(`${game}, daily ${day}: ganar, perder y salir a mitad`, async (go) => {
    const page = await go(game, { ratio: 6, stored: { ...handle, ...stored } });
    if (day === 'a medias') await leaveHalf(page);
    await wait(500);
    const done = day === 'ganado' || day === 'perdido';
    const first = await seen(page);
    assert.deepEqual([first.end, first.more, first.play, first.resume], [null, done, day === 'sin jugar', day === 'a medias']);
    const before = await kept(page);
    const asked = page.outside.length;
    const seeds = [await round(page, done ? 'random-more' : 'random-fight', true)];
    assert.deepEqual(await seen(page), { end: `¡Has ganado a ${boss(game)}!`, again: true, back: true, play: false, more: false, resume: false, result: false, seed: null, note: null });
    seeds.push(await round(page, 'random-again', false));
    assert.equal((await seen(page)).end, `${boss(game)} te ha ganado.`);
    // Salir a mitad: ni aviso ni derrota.
    await press(page, 'random-again');
    await playing(page);
    seeds.push(await locate(page));
    assert.equal((await seen(page)).seed, null, 'la semilla no se escribe en la dirección');
    await page.evaluate(() => document.getElementById('back-menu').click());
    assert.equal(await page.evaluate(() => document.getElementById('exit-dialog')?.open ?? false).catch(() => false), false);
    await page.waitForFunction(() => location.pathname.startsWith('/shell'), { timeout: 20000 });
    assert.deepEqual(page.outside.slice(asked).filter((u) => /\/(win|attempt|fight|start|result)/.test(u)), [], 'nada enviado');
    await page.goto(`${world.base}/runner/?game=${game}`, { waitUntil: 'load' });
    await atTitle(page);
    await wait(500);
    assert.equal(new Set(seeds).size, 3);
    const last = await seen(page);
    assert.deepEqual([last.end, last.more, last.play, last.resume], [null, done, day === 'sin jugar', day === 'a medias']);
    same(await kept(page), before);
  })));

  await test(`${game}: durante el combate y al volver, ninguna petición fuera`, async (go) => {
    const page = await go(game, { ratio: 6, stored: { ...handle, [key]: JSON.stringify(statsOf(true)) } });
    await wait(1500);
    const asked = page.outside.length;
    await round(page, 'random-more', true);
    await wait(1500);
    assert.deepEqual(page.outside.slice(asked), []);
    await press(page, 'practice-back');
    const s = await seen(page);
    assert.deepEqual([s.end, s.result, s.more], [null, true, true]);
  });

  await test(`${game}: «Luchar» y ?seed= acaban en «Volver al daily»; sin sessionStorage, en la portada`, async (go) => {
    const page = await go(game, { ratio: 6 });
    const before = await kept(page);
    await press(page, 'archive-preview');
    await page.waitForFunction(() => !document.getElementById('archive-fight').disabled, { timeout: 60000 });
    await press(page, 'archive-fight');
    await playing(page);
    const seed = await locate(page);
    assert.equal((await seen(page)).seed, String(seed));
    await forceResult(page, false);
    await page.waitForFunction(() => !window.live, { timeout: 20000 });
    await atTitle(page);
    assert.deepEqual(await seen(page), { end: `${boss(game)} te ha ganado.`, again: false, back: true, play: false, more: false, resume: false, result: false, seed: null, note: null });
    await press(page, 'practice-back');
    assert.equal((await seen(page)).play, true);
    await page.goto(`${world.base}/runner/?game=${game}&seed=${seed}`, { waitUntil: 'load' });
    await atTitle(page);
    await round(page, 'play', true);
    assert.deepEqual([(await seen(page)).end, (await seen(page)).again], [`¡Has ganado a ${boss(game)}!`, false]);
    const after = await kept(page);
    for (const k of Object.keys(after)) if (/archive|summary/i.test(k)) delete after[k]; // el equipo visto con «Ver equipo»
    same(after, before);
    // Sin sessionStorage.
    await page.evaluateOnNewDocument(() => { Object.defineProperty(window, 'sessionStorage', { get() { throw new Error('no'); } }); });
    await page.reload({ waitUntil: 'load' });
    await atTitle(page);
    await press(page, 'random-fight');
    await playing(page);
    await locate(page);
    await forceResult(page, true);
    await page.waitForFunction(() => !window.live, { timeout: 20000 });
    await atTitle(page);
    assert.deepEqual(await page.evaluate(() => [document.getElementById('practice-end').hidden, document.getElementById('play').hidden]), [true, false]);
  });
}

/** Memoria (MB) del proceso que pinta la página. */
async function megabytes(page) {
  const cdp = await world.browser.target().createCDPSession();
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
  await cdp.detach();
  void page;
  const ids = processInfo.filter((p) => p.type === 'renderer').map((p) => p.id);
  const out = process.platform === 'win32'
    ? execFileSync('powershell', ['-NoProfile', '-c', `(Get-Process -Id ${ids.join()} -ErrorAction SilentlyContinue).PrivateMemorySize64`])
    : execFileSync('ps', ['-o', 'rss=', '-p', ids.join()]);
  const unit = process.platform === 'win32' ? 1048576 : 1024;
  return Math.round(Math.max(...String(out).trim().split(/\s+/).map(Number)) / unit);
}

/** Diez combates en la misma pestaña. `reload: false`: como sería sin recargar, para comparar. */
async function ten(go, game, reload) {
  const edit = reload ? {} : { '/runner/app.js': (s) => s.replace('  stopEmulator();\n  location.reload();', "  stopEmulator();\n  renderTitle();\n  setState('title');\n  window.vieja = false; window.live = null;") };
  const page = await go(game, { ratio: 6, edit });
  const used = [];
  const seeds = new Set();
  const teams = new Set();
  const { gPlayerParty } = JSON.parse(await (await fetch(`${world.base}/games/${game}/archive/symbols.json`)).text());
  for (let i = 0; i < 10; i += 1) {
    await press(page, 'random-fight');
    await playing(page);
    seeds.add(await locate(page));
    // El equipo lo crea la ROM un momento después de arrancar.
    const team = await page.waitForFunction((at) => { const p = window.live.read(at, 600); return p[500] || p[501] ? [...p].filter((_, k) => k % 100 < 4).join() : null; }, { timeout: 30000 }, gPlayerParty);
    teams.add(await team.jsonValue());
    await wait(1000);
    used.push(await megabytes(page));
    await page.evaluate(() => { window.vieja = true; });
    await forceResult(page, i % 2 === 0);
    await page.waitForFunction(() => !window.vieja, { timeout: 20000 });
    await atTitle(page);
  }
  console.log(`  memoria jugando, ${reload ? 'recargando' : 'SIN recargar'} (MB): ${used.join(' ')}`);
  assert.deepEqual([seeds.size, teams.size], [10, 10], 'equipos distintos');
  return used;
}

/** Móvil: un toque empieza el siguiente a pantalla completa y, tras varios combates, «atrás» sale de una vez. */
const phone = { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
async function onPhone(go) {
  const page = await go('dailyred', { ratio: 6, view: phone });
  const start = await page.evaluate(() => history.length);
  for (let i = 0; i < 3; i += 1) {
    await page.evaluate((id) => document.getElementById(id).scrollIntoView({ block: 'center' }), i ? 'random-again' : 'random-fight');
    await wait(200);
    await (await page.$(i ? '#random-again' : '#random-fight')).tap();
    await playing(page);
    assert.equal(await page.evaluate(() => Boolean(document.fullscreenElement) || document.getElementById('console').classList.contains('is-fs')), true, 'pantalla completa');
    assert.equal(await page.evaluate(() => navigator.userActivation.hasBeenActive), true, 'con pulsación: puede sonar');
    await locate(page);
    await page.evaluate(() => { window.vieja = true; });
    await forceResult(page, true);
    await page.waitForFunction(() => !window.vieja, { timeout: 20000 });
    await atTitle(page);
  }
  assert.ok(await page.evaluate(() => history.length) <= start + 1, 'no se apilan entradas de «atrás»');
  await page.evaluate(() => history.back());
  await page.waitForFunction(() => !location.pathname.startsWith('/runner'), { timeout: 5000 });
}

async function shots() {
  const sizes = { 360: { ...phone, width: 360, height: 740 }, 390: phone, 1440: { width: 1440, height: 900 } };
  await Promise.all(Object.entries(sizes).map(async ([w, view]) => {
    for (const lang of ['es', 'en']) {
      await test(`capturas ${w} ${lang}`, async (go) => {
        const page = await go('dailysteven', { ratio: 6, view, lang, stored: { [manifestOf('dailysteven').client.statsKey]: JSON.stringify(statsOf(true)) } });
        const shot = async (name, id) => {
          if (id) await page.evaluate((i) => document.getElementById(i).scrollIntoView({ block: 'center' }), id);
          else await page.evaluate(() => scrollTo(0, 0));
          await wait(400);
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no se sale a lo ancho');
          await page.screenshot({ path: `${SHOTS}/${w}-${lang}-${name}.png` });
        };
        await shot('1-daily-terminado');
        await shot('2-equipos-pasados', 'random-fight');
        await round(page, 'random-more', true);
        await shot('3-ganar');
        await round(page, 'random-again', false);
        await shot('4-perder');
        await page.evaluate((o) => sessionStorage.setItem('hortelano:practice-end', JSON.stringify(o)), { gameId: 'dailysteven', kind: 'archive', won: true });
        await page.reload({ waitUntil: 'load' });
        await atTitle(page);
        await shot('5-tras-luchar');
      });
    }
  }));
}

try {
  if (memory) {
    await test('diez combates seguidos: equipos distintos y la memoria no sube', async (go) => {
      const used = await ten(go, 'dailyred', true);
      assert.ok(Math.max(...used.slice(5)) < Math.max(...used.slice(0, 5)) * 1.25, used.join());
    });
    if (process.env.COMPARAR) await test('y sin recargar (comparación)', (go) => ten(go, 'dailyred', false));
  } else if (SHOTS) await shots();
  else if (real) {
    await Promise.all((games.length ? games : GAMES).flatMap((game) => [true, false].map((won) => test(`${game}: combate real, ${won ? 'ganar' : 'perder'}`, async (go) => {
      const page = await go(game, { ratio: 6 });
      const before = await kept(page);
      await press(page, 'random-fight');
      await playing(page);
      assert.equal(await fight(page, game, won, { ratio: 6, minutes: 4 }), true, 'el combate acaba');
      await atTitle(page);
      assert.equal((await seen(page)).end, won ? `¡Has ganado a ${boss(game)}!` : `${boss(game)} te ha ganado.`);
      same(await kept(page), before);
      assert.deepEqual(page.outside, []);
    }))));
  } else {
    await test('móvil: toque, pantalla completa y «atrás»', onPhone);
    await Promise.all((games.length ? games : GAMES).map(checkGame));
  }
} finally {
  await world.close();
}
console.log(`\n${ok} bien, ${failed} mal`);
process.exit(failed ? 1 : 0);
