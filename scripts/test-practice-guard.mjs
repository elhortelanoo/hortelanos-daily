// Qué días se pueden practicar (runner/practice-guard.js), en los cuatro dailies.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addDays, configureDaily, dailySeed } from '../runner/daily.js';
import { DAYS_AHEAD, createPracticeGuard, firstClosedDay, isClosedSeed, isDevServer, madridDay, serverClock } from '../runner/practice-guard.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log('  ok ', name); };
const at = (h, m = 0) => new Date(2027, 2, 10, h, m, 30); // hora local del aparato
const never = async () => false;

for (const id of ['dailygold', 'dailyred', 'dailysteven', 'dailycintia']) {
  const { client } = JSON.parse(read(`games/${id}/game.manifest.json`));
  configureDaily({ statsKey: client.statsKey, seedPrefix: client.seedPrefix });
  await test(`${id}: hoy y los próximos ${DAYS_AHEAD} días, no; los pasados, sí`, async () => {
    const now = at(12);
    const guard = createPracticeGuard({ seedFor: dailySeed, dev: never, clock: async () => now, now: () => now });
    for (const n of [0, 1, 2, 30, 365, DAYS_AHEAD]) assert.equal(await guard.allows(dailySeed(addDays('2027-03-10', n))), false, `+${n}`);
    for (const n of [1, 2, 30, 100]) assert.equal(await guard.allows(dailySeed(addDays('2027-03-10', -n))), true, `-${n}`);
    assert.equal(await guard.allows(12345), true);
  });
  await test(`${id}: medianoche, con la página abierta`, async () => {
    let now = at(23, 59);
    const guard = createPracticeGuard({ seedFor: dailySeed, dev: never, clock: async () => null, now: () => now });
    const [today, tomorrow] = [dailySeed('2027-03-10'), dailySeed('2027-03-11')];
    assert.deepEqual([await guard.allows(today), await guard.allows(tomorrow)], [false, false]);
    now = new Date(2027, 2, 11, 0, 0, 5);
    assert.equal(await guard.allows(tomorrow), false);
    const closed = firstClosedDay(now); // en España ya ha cambiado de día solo si el aparato no va por delante
    assert.equal(await guard.allows(today), closed === '2027-03-11');
  });
  await test(`${id}: con la hora del aparato cambiada manda también la del servidor`, async () => {
    const real = at(12);
    const seed = dailySeed('2027-03-10');
    for (const days of [-3, 5, 60]) {
      const device = new Date(real.getTime() + days * 86400000);
      const guard = createPracticeGuard({ seedFor: dailySeed, dev: never, clock: async () => real, now: () => device });
      assert.equal(await guard.allows(seed), false, `${days} días`);
    }
  });
}

await test('día de España: justo antes y después de su medianoche, en invierno y en verano', () => {
  assert.equal(madridDay(new Date('2027-01-10T22:59:59Z')), '2027-01-10');
  assert.equal(madridDay(new Date('2027-01-10T23:00:00Z')), '2027-01-11');
  assert.equal(madridDay(new Date('2027-07-10T21:59:59Z')), '2027-07-10');
  assert.equal(madridDay(new Date('2027-07-10T22:00:00Z')), '2027-07-11');
  assert.equal(isClosedSeed(dailySeed(madridDay(at(12))), { seedFor: dailySeed, clocks: [at(12)] }), true);
});

await test('desarrollo: hace falta la respuesta de scripts/serve.mjs, no basta con localhost', async () => {
  const says = (status, body) => async () => new Response(body, { status });
  assert.equal(await isDevServer({ hostname: 'localhost', request: says(200, '{"dev":true}') }), true);
  assert.equal(await isDevServer({ hostname: '127.0.0.1', request: says(404, 'Not found') }), false); // la app de escritorio
  assert.equal(await isDevServer({ hostname: '127.0.0.1', request: says(200, '<html>') }), false);
  assert.equal(await isDevServer({ hostname: 'localhost', request: async () => { throw new TypeError('sin red'); } }), false);
  assert.equal(await isDevServer({ hostname: 'example.com', request: says(200, '{"dev":true}') }), false);
  for (const f of ['src-tauri/src/server.rs', 'scripts/probar-marcador.mjs', 'scripts/prepare-desktop-www.mjs']) assert.ok(!read(f).includes('__dev'), f);
});

await test('hora del servidor: la cabecera Date, o nada', async () => {
  const date = 'Wed, 10 Mar 2027 11:00:00 GMT';
  assert.equal((await serverClock({ url: '/', request: async () => new Response(null, { headers: { date } }) })).toUTCString(), date);
  assert.equal(await serverClock({ url: '/', request: async () => new Response(null) }), null);
  assert.equal(await serverClock({ url: '/', request: async () => { throw new TypeError('sin red'); } }), null);
});

await test('el juego lo comprueba al abrir, al empezar y antes de enseñar un equipo pasado', () => {
  const app = read('runner/app.js');
  assert.equal(app.match(/practiceGuard\.allows\(/g).length, 3);
  assert.match(app, /const found = practiceSeed \? null : toResume/);
});
console.log(`practice-guard: ${passed} pruebas bien.`);
