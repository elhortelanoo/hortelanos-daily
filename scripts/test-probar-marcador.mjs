#!/usr/bin/env node
// `npm run probar:marcador`: arranca, responde, no puede salir de localhost y no cambia el repo.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CSP, GUIDE, localDate, probeSince, startProbe } from './probar-marcador.mjs';
import worker from '../services/ranking-api/src/index.js';
import { expectedSeed } from '../services/ranking-api/src/seed.js';

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; } catch (err) { failed += 1; console.error(`  FAIL ${name}`); console.error(err); }
}

const config = () => readFileSync(new URL('../shared/ranking-config.json', import.meta.url), 'utf8');
const before = config();
const probe = await startProbe({ port: 0 });
const get = (path, options) => fetch(probe.origin + path, { redirect: 'manual', ...options });
const data = async (path) => (await get(path)).json();
const today = localDate();

await test('solo escucha en 127.0.0.1 y toda la web lleva la CSP que no deja salir', async () => {
  assert.match(probe.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.match(CSP, /connect-src 'self' blob: data:;/);
  assert.doesNotMatch(CSP, /https?:|\*/);
  for (const path of ['/shell/', '/runner/', '/shell/app.js', '/shared/ranking-config.json', '/reiniciar', '/no-existe']) {
    assert.equal((await get(path)).headers.get('content-security-policy'), CSP, path);
  }
});

await test('la web recibe la API local; el fichero del repo no cambia', async () => {
  for (const path of ['/shared/ranking-config.json', '/desktop-www/shared/ranking-config.json']) {
    assert.equal((await data(path)).apiUrl, `${probe.origin}/api`, path);
  }
  assert.equal(config(), before);
});

await test('sin service worker y sin nada de fuera de la web', async () => {
  for (const path of ['/sw.js', '/services/ranking-api/wrangler.toml', '/package.json', '/dev/simulate.js', '/.git/config', '/shell/..%2f..%2fpackage.json']) {
    assert.equal((await get(path)).status, 404, path);
  }
});

await test('el atajo de la prueba se añade solo al vuelo', async () => {
  assert.match(await (await get('/runner/?game=dailygold')).text(), /dev\/probar-atajo\.js/);
  assert.equal((await get('/dev/probar-atajo.js')).status, 200);
  assert.doesNotMatch(readFileSync(new URL('../runner/index.html', import.meta.url), 'utf8'), /probar-atajo/);
});

await test('datos: cientos de combates, Chill, histórico y ranking con @ inventados', async () => {
  const board = await data(`/api/marcador?date=${today}`);
  for (const game of ['dailygold', 'dailyred', 'dailysteven', 'dailycintia']) {
    assert.ok(board.games[game].fights > 40, game);
    assert.ok(board.all_time.games[game].fights > board.games[game].fights, game);
    assert.ok(board.chill.games[game].fights > 0, game);
    const { entries } = await data(`/api/ranking?game=${game}&date=${today}`);
    assert.ok(entries.length > 0, game);
    for (const e of entries) assert.match(e.instagram, /(mentira|inventado|prueba|falso)$|^elhortelanoo$/);
  }
  assert.ok(board.today.fights > 300 && board.today.fighting > 0);
  assert.ok(board.today.people > 100 && board.today.people < board.today.fights, `${board.today.people} personas`);
});

await test('Horte: publicado en Gold, oculto en Red y sin jugar en los demás', async () => {
  const horte = (game) => data(`/api/horte?game=${game}&date=${today}`);
  const gold = await horte('dailygold');
  assert.deepEqual([gold.attempted, gold.published, gold.result], [true, true, 'won']);
  assert.deepEqual(await horte('dailyred'), { game_id: 'dailyred', play_date: today, attempted: true, published: false });
  assert.equal((await horte('dailysteven')).attempted, false);
  await get('/publicar-horte?juego=dailyred');
  assert.equal((await horte('dailyred')).published, true);
});

await test('ranking: el más rápido no es el primero, sin turnos al final, y en el histórico también', async () => {
  for (const game of ['dailygold', 'dailyred', 'dailysteven', 'dailycintia']) {
    const { entries } = await data(`/api/ranking?game=${game}&date=${today}&sort=turns`);
    assert.equal(entries[0].instagram, 'rayo.inventado', game);
    assert.equal(entries[0].first_of_day, false, game);
    assert.deepEqual([entries.at(-1).instagram, entries.at(-1).turns], ['sinturnos.de.mentira', null], game);
    const best = (await data(`/api/ranking/all?game=${game}&sort=turns`)).entries;
    assert.ok(best.some((e) => e.instagram === 'antigua.de.mentira' && e.best_turns === null), game);
    const wins = (await data(`/api/ranking/all?game=${game}`)).entries;
    assert.ok(wins.some((e) => e.wins > 1), game);
  }
});

await test('Pokédex: equipos inventados hasta ayer; lo de hoy está en la base y no sale', async () => {
  const dex = async (game) => (await get(`/api/pokedex?game=${game}`)).text();
  assert.ok(probe.db.query(`SELECT species FROM official_teams WHERE play_date = '${today}'`).length);
  const all = {};
  for (const game of ['dailygold', 'dailyred', 'dailysteven', 'dailycintia']) {
    const text = await dex(game);
    assert.doesNotMatch(text, /\b100[1-6]\b,"fights"|"species":100[1-6]\b/, game);
    all[game] = JSON.parse(text);
    assert.equal(all[game].since, probeSince(today), game);
  }
  const { dailygold: gold, dailyred: red, dailysteven: steven, dailycintia: cintia } = all;
  assert.deepEqual([gold.days, gold.days_with_team], [12, 11]);
  assert.equal(gold.species[0].species, 25);
  assert.ok(gold.fights > 200 && gold.wins > 0);
  assert.equal(red.species.find((s) => s.species === 129).fights, 7);
  assert.ok(steven.fights > 0 && steven.wins === 0 && steven.species.length > 0);
  assert.ok(cintia.fights > 0 && cintia.days_with_team === 0 && cintia.species.length === 0);
});

await test('el Worker normal, con la misma base, cuenta siempre desde el 30/12/2026', async () => {
  const response = await worker.fetch(
    new Request(`https://ranking.test/pokedex?game=dailygold&since=${probeSince(today)}`, { headers: { 'cf-connecting-ip': '198.51.100.9' } }),
    { DB: probe.db.DB },
  );
  assert.equal((await response.json()).since, '2026-12-30');
});

await test('la guía está en /ayuda y en la página de empezar de cero', async () => {
  for (const path of ['/ayuda', '/reiniciar']) {
    const html = await (await get(path)).text();
    for (const [where] of GUIDE) assert.ok(html.includes(where), `${path} ${where}`);
  }
});

await test('un combate entra por la API y /reiniciar lo borra', async () => {
  const before2 = (await data(`/api/marcador?date=${today}`)).games.dailygold.fights;
  const fight = {
    game_id: 'dailygold', play_date: today, seed: expectedSeed('dailygold', today), mode: 'daily',
    device_id: 'prueba-device-1', attempt_id: 'prueba-attempt-1', instagram: 'nadie.de.prueba',
  };
  const post = (path, body) => get(path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  assert.equal((await post('/api/attempt', fight)).status, 201);
  assert.equal((await post('/api/attempt/finish', { ...fight, result: 'lost' })).status, 200);
  assert.equal((await post('/api/attempt', { ...fight, attempt_id: 'prueba-attempt-2' })).status, 409);
  await get('/reiniciar');
  assert.equal((await data(`/api/marcador?date=${today}`)).games.dailygold.fights, before2);
});

await probe.close();
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
