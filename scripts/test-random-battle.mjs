// «Combate al azar» (runner/random-battle.js): las semillas y lo que se cuenta al acabar una práctica.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { configureDaily, dailySeed } from '../runner/daily.js';
import { closedSeeds, isClosedSeed } from '../runner/practice-guard.js';
import { isReservedSeed, randomSeed, savePracticeEnd, takePracticeEnd } from '../runner/random-battle.js';
import { isCintiaSpecialSeed as reservedOnServer } from '../services/ranking-api/src/seed.js';

const TIMES = 100_000;
const GAMES = ['dailygold', 'dailyred', 'dailysteven', 'dailycintia'];

// La cuenta del launcher y la del servidor, con muchas semillas (y los bordes).
for (let i = 0; i < 2_000_000; i += 1) {
  const seed = i < 1000 ? i : i < 2000 ? 0xffffffff - i + 1000 : Math.imul(i, 0x9e3779b1) >>> 0;
  assert.equal(isReservedSeed('dailycintia', seed), reservedOnServer(seed), String(seed));
}
assert.equal(isReservedSeed('dailyred', [...Array(5000).keys()].find(reservedOnServer)), false, 'solo en Cintia');

for (const id of GAMES) {
  const { client } = JSON.parse(readFileSync(new URL(`../games/${id}/game.manifest.json`, import.meta.url), 'utf8'));
  configureDaily({ statsKey: client.statsKey, seedPrefix: client.seedPrefix });
  const options = { seedFor: dailySeed, clocks: [new Date()] };
  const closed = closedSeeds(options);
  assert.ok(closed.size > 400 && isClosedSeed([...closed][0], options) && isClosedSeed([...closed].at(-1), options));
  const seen = new Set();
  for (let i = 0; i < TIMES; i += 1) {
    const seed = randomSeed({ gameId: id, closed });
    assert.ok(Number.isInteger(seed) && seed > 0 && seed <= 0xffffffff && !closed.has(seed), String(seed));
    if (id === 'dailycintia') assert.equal(reservedOnServer(seed), false, String(seed));
    seen.add(seed);
  }
  assert.ok(seen.size > TIMES - 50, 'distintas');
  // Lo que no vale se vuelve a sacar.
  const draws = [0, [...closed][0], [...closed].at(-1), ...(id === 'dailycintia' ? [[...Array(5000).keys()].find((s) => s && reservedOnServer(s))] : []), 123456];
  assert.equal(randomSeed({ gameId: id, closed, random: () => draws.shift() }), 123456);
  assert.equal(draws.length, 0);
}

// Al acabar: se lee una vez y se borra; lo de otro daily o lo roto no se enseña.
{
  const map = new Map();
  const storage = { get: (k) => map.get(k) ?? null, set: (k, v) => map.set(k, v), remove: (k) => map.delete(k) };
  for (const random of [true, false]) for (const won of [true, false]) {
    savePracticeEnd(storage, { gameId: 'dailyred', random, won });
    assert.deepEqual(takePracticeEnd(storage, 'dailyred'), { random, won });
    assert.equal(takePracticeEnd(storage, 'dailyred'), null);
  }
  savePracticeEnd(storage, { gameId: 'dailyred', random: true, won: true });
  assert.equal(takePracticeEnd(storage, 'dailygold'), null);
  assert.equal(map.size, 0);
  for (const bad of ['', 'x', 'null', '{}']) {
    map.set('hortelano:practice-end', bad);
    assert.equal(takePracticeEnd(storage, 'dailyred'), null);
    assert.equal(map.size, 0);
  }
}
console.log('random-battle: ok');
