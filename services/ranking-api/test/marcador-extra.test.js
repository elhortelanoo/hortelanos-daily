// What the scoreboard screen adds to /marcador: different players of the day and the hardest day.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY, NOON, fight } from './fights.js';
import { createHarness, freezeClock } from './harness.js';

const scene = async (fn) => {
  const clock = freezeClock(NOON);
  const h = createHarness();
  try { await fn({ ...h, clock }); } finally { clock.restore(); h.close(); }
};

test('people: each player once a day, whatever dailies, modes and repeats', () => scene(async ({ call, query }) => {
  const open = (who, extra) => call('/attempt', fight(who, extra));
  await open('a', { instagram: 'ana' });
  await open('a', { instagram: 'ana' }); // repeated
  await open('a', { instagram: 'ana', game_id: 'dailyred', attempt_id: 'try-a-red-000' });
  await open('b');
  await open('b', { game_id: 'dailycintia', attempt_id: 'try-b-cin-000' });
  await open('b', { mode: 'lloron', attempt_id: 'try-b-chi-000' });
  await open('c', { game_id: 'dailysteven' });
  const [, board] = await call(`/marcador?date=${DAY}`);
  assert.equal(board.today.people, 3);
  assert.equal(board.chill.today.people, 1);
  assert.ok(!('people' in board.all_time), 'the all-time one would repeat people');
  assert.equal(query(`SELECT SUM(newcomers) AS n FROM battle_counters WHERE play_date = 'all'`)[0].n, 0);
}));

test('people: the same @ on another device is the same player', () => scene(async ({ call }) => {
  await call('/attempt', fight('old', { instagram: 'ana' }));
  const [, code] = await call('/identity/transfer/start', { device_id: fight('old').device_id });
  assert.equal((await call('/identity/transfer/claim', { device_id: fight('new').device_id, code: code.code }))[0], 200);
  assert.equal((await call('/attempt', fight('new', { instagram: 'ana', game_id: 'dailyred' })))[0], 201);
  assert.equal((await call(`/marcador?date=${DAY}`))[1].today.people, 1);
}));

test('people: Horte is not there while hidden, and is one player once visible', () => scene(async ({ call, clock }) => {
  for (const game_id of ['dailygold', 'dailyred']) {
    const extra = { game_id, attempt_id: `try-h-${game_id}` };
    await call('/attempt', fight('h', { ...extra, instagram: 'elhortelanoo' }));
    await call('/attempt/finish', fight('h', { ...extra, result: 'lost' }));
  }
  assert.equal((await call(`/marcador?date=${DAY}`))[1].today.people, 0);
  clock.set(`${DAY}T23:30:00Z`);
  const [, board] = await call(`/marcador?date=${DAY}`);
  assert.deepEqual([board.today.people, board.today.fights], [1, 2]);
}));

test('hardest day: lowest share of wins among closed days with 20 fights, without its date', () => scene(async ({ call, exec, clock }) => {
  const add = (game, date, mode, started, wins) => exec(
    `INSERT INTO battle_counters (game_id, play_date, mode, started, wins) VALUES ('${game}', '${date}', '${mode}', ${started}, ${wins})`,
  );
  const hardest = async () => (await call(`/marcador?date=${DAY}`))[1].all_time.hardest_day;
  add('dailygold', '2027-02-01', 'daily', 19, 0); // too few
  add('dailyred', '2027-02-02', 'daily', 60, 6);
  add('dailysteven', '2027-02-03', 'daily', 61, 1);
  add('dailycintia', '2027-02-04', 'lloron', 90, 0); // Chill is apart
  add('dailycintia', '2027-02-09', 'daily', 200, 0); // yesterday can still change
  add('dailycintia', 'all', 'daily', 5000, 1);
  assert.deepEqual(await hardest(), { game_id: 'dailysteven', fights: 61, players: 1 });
  // Read once a day, not at every refresh.
  exec(`UPDATE battle_counters SET wins = 50 WHERE game_id = 'dailysteven'`);
  clock.set(`${DAY}T13:00:00Z`);
  assert.equal((await hardest()).game_id, 'dailysteven');
  clock.set('2027-02-11T12:00:00Z');
  assert.deepEqual(await hardest(), { game_id: 'dailycintia', fights: 200, players: 0 });
}));

test('hardest day: null while no day has enough fights', () => scene(async ({ call }) => {
  assert.equal((await call(`/marcador?date=${DAY}`))[1].all_time.hardest_day, null);
}));
