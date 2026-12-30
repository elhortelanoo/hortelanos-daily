// GET /pokedex and scripts/admin-equipos.mjs. Every team here is made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expectedSeed } from '../src/seed.js';
import { fight, win } from './fights.js';
import { createHarness, freezeClock } from './harness.js';

const DAY = '2027-02-10';
const BEFORE = '2027-02-09';
const NEXT = '2027-02-11';
const counterRow = (date, started, wins, mode = 'daily', game = 'dailygold') =>
  `INSERT INTO battle_counters (game_id, play_date, mode, started, wins) VALUES ('${game}', '${date}', '${mode}', ${started}, ${wins});`;
const teamRow = (date, ids, game = 'dailygold') =>
  `INSERT INTO official_teams (game_id, play_date, species) VALUES ('${game}', '${date}', '[${ids.join(',')}]');`;

async function scene(start, run) {
  const clock = freezeClock(start);
  const harness = createHarness();
  try {
    await run({ ...harness, clock });
  } finally {
    clock.restore();
    harness.close();
  }
}

test('crosses the counters of past days with the loaded team; chill, old days and days without team apart', () =>
  scene('2027-02-10T12:00:00Z', async ({ call, exec }) => {
    exec([
      counterRow('2026-12-29', 1000, 1000), teamRow('2026-12-29', [99, 99, 99, 99, 99, 99]),
      counterRow('2026-12-30', 30, 3), teamRow('2026-12-30', [1, 2, 3, 4, 5, 6]),
      counterRow(BEFORE, 10, 5), teamRow(BEFORE, [1, 1, 7, 8, 9, 10]),
      counterRow(BEFORE, 500, 500, 'lloron'),
      counterRow('2027-02-08', 4, 1), // no team loaded
      counterRow(DAY, 800, 800), teamRow(DAY, [200, 201, 202, 203, 204, 205]),
      counterRow('all', 9999, 9999),
      teamRow('2027-01-15', [300, 301, 302, 303, 304, 305]), // nobody fought
    ].join('\n'));
    const [status, body] = await call('/pokedex?game=dailygold');
    assert.equal(status, 200);
    const { species, ...totals } = body;
    assert.deepEqual(totals, {
      game_id: 'dailygold', since: '2026-12-30', until: BEFORE,
      days: 3, days_with_team: 2, fights: 44, wins: 9, pokemon: 10,
    });
    assert.deepEqual(species[0], { species: 1, fights: 40, wins: 8 }, 'once per day, even if it is twice in a team');
    assert.deepEqual(species.map((s) => s.species), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 'by fights, then species');
    assert.deepEqual(species.at(-1), { species: 10, fights: 10, wins: 5 });

    const [, empty] = await call('/pokedex?game=dailyred');
    assert.deepEqual([empty.days, empty.fights, empty.pokemon, empty.species], [0, 0, 0, []]);
    assert.deepEqual(await call('/pokedex'), [400, { error: 'invalid_game' }]);
    assert.deepEqual(await call('/pokedex?game=dailymax'), [400, { error: 'invalid_game' }]);
  }));

test('the Worker always counts from 2026-12-30, whatever the request or the environment say', async () => {
  const clock = freezeClock('2027-02-10T12:00:00Z');
  const { call, exec, close } = createHarness({ POKEDEX_SINCE: '2020-01-01', SINCE: '2020-01-01' });
  try {
    exec(counterRow('2026-12-29', 50, 5) + teamRow('2026-12-29', [1, 2, 3, 4, 5, 6]));
    for (const query of ['', '&since=2020-01-01', '&desde=2020-01-01']) {
      const [, body] = await call(`/pokedex?game=dailygold${query}`);
      assert.deepEqual([body.since, body.fights, body.species], ['2026-12-30', 0, []], query);
    }
  } finally {
    clock.restore();
    close();
  }
});

test('a day appears at midnight in Spain, winter and summer, and not a second before', async () => {
  for (const [day, before, after, next] of [
    [DAY, `${DAY}T22:59:59Z`, `${DAY}T23:00:00Z`, NEXT],
    ['2027-07-10', '2027-07-10T21:59:59Z', '2027-07-10T22:00:00Z', '2027-07-11'],
  ]) {
    await scene(before, async ({ call, exec, clock }) => {
      exec(counterRow(day, 25, 5) + teamRow(day, [1, 2, 3, 4, 5, 6]));
      const [, hidden] = await call('/pokedex?game=dailygold');
      assert.deepEqual([hidden.fights, hidden.species], [0, []], before);
      clock.set(after);
      // The 10 minute cache does not outlive the day in Spain.
      const [, shown] = await call('/pokedex?game=dailygold');
      assert.deepEqual([shown.until, shown.fights, shown.pokemon], [day, 25, 6], after);
      assert.ok(next > shown.until);
    });
  }
  await scene('2026-12-30T12:00:00Z', async ({ call }) => {
    const [, first] = await call('/pokedex?game=dailygold');
    assert.deepEqual([first.since, first.until, first.species], ['2026-12-30', '2026-12-29', []]);
  });
});

test('a client cannot put a team in: a forged /win changes nothing', () =>
  scene(`${DAY}T12:00:00Z`, async ({ call, exec, query, clock }) => {
    exec(teamRow(DAY, [1, 2, 3, 4, 5, 6]));
    await call('/attempt', fight('a', { instagram: 'ana' }));
    clock.set(`${DAY}T12:05:00Z`);
    assert.equal((await call('/win', win('a', 'ana', { team: [900, 901, 902, 903, 904, 905] })))[0], 201);
    // Also for a day with no loaded team: what clients send is never used.
    assert.equal((await call('/win', win('b', 'beto', { attempt_id: undefined, game_id: 'dailyred', team: [900, 901, 902, 903, 904, 905] })))[0], 201);
    clock.set(`${NEXT}T12:00:00Z`);
    const [, gold] = await call('/pokedex?game=dailygold');
    assert.deepEqual(gold.species.map((s) => s.species), [1, 2, 3, 4, 5, 6]);
    assert.deepEqual([gold.fights, gold.wins], [1, 1]);
    const [, red] = await call('/pokedex?game=dailyred');
    assert.deepEqual(red.species, []);
    assert.deepEqual(query('SELECT COUNT(*) AS n FROM official_teams'), [{ n: 1 }], 'requests never write it');
  }));

test('no endpoint gives away the team of today or of a later day, loaded or reported', () =>
  scene(`${DAY}T12:00:00Z`, async ({ call, text, exec }) => {
    const today = [911, 912, 913, 914, 915, 916];
    const later = [921, 922, 923, 924, 925, 926];
    for (const game of ['dailygold', 'dailycintia']) {
      exec(teamRow(DAY, today, game) + teamRow(NEXT, later, game) + counterRow(DAY, 40, 4, 'daily', game));
      exec(`INSERT INTO day_teams (game_id, play_date, species, reports) VALUES
        ('${game}', '${DAY}', '[${today}]', 5), ('${game}', '${NEXT}', '[${later}]', 5);`);
    }
    await call('/win', win('a', 'ana', { attempt_id: undefined, team: today }));
    const paths = [];
    for (const game of ['dailygold', 'dailycintia']) {
      paths.push(`/pokedex?game=${game}`, `/stats/pokemon?game=${game}`, `/player/ana?game=${game}`,
        `/horte?game=${game}&date=${DAY}`, `/ranking/all?game=${game}`, `/ranking/all?game=${game}&sort=turns`);
      for (const date of [BEFORE, DAY, NEXT]) paths.push(`/stats/pokemon?game=${game}&date=${date}`, `/ranking?game=${game}&date=${date}`);
    }
    paths.push(`/marcador?date=${DAY}`, '/stats/today', '/player/ana', '/poll/current');
    for (const path of paths) {
      const [status, answer] = await text(path);
      assert.ok(status < 500, path);
      assert.doesNotMatch(answer, /\b9[12][1-6]\b/, path);
    }
  }));

test('10 minute cache per game, 5 minutes in the browser; without the table only /pokedex fails', () =>
  scene(`${DAY}T12:00:00Z`, async ({ call, raw, exec, clock }) => {
    exec(counterRow(BEFORE, 20, 2) + teamRow(BEFORE, [1, 2, 3, 4, 5, 6]));
    assert.equal((await call('/pokedex?game=dailygold'))[1].fights, 20);
    assert.equal((await raw('/pokedex?game=dailygold')).headers.get('cache-control'), 'public, max-age=300');
    exec('UPDATE battle_counters SET started = 21');
    clock.set(`${DAY}T12:09:59Z`);
    assert.equal((await call('/pokedex?game=dailygold'))[1].fights, 20);
    clock.set(`${DAY}T12:10:00Z`);
    assert.equal((await call('/pokedex?game=dailygold'))[1].fights, 21);

    exec('DROP TABLE official_teams');
    assert.deepEqual(await call('/pokedex?game=dailyred'), [503, { error: 'db_unavailable' }]);
    assert.equal((await call(`/marcador?date=${DAY}`))[0], 200);
    assert.equal((await call(`/ranking?game=dailygold&date=${DAY}`))[0], 200);
  }));

test('a Horte fight enters once it is visible, not before', () =>
  scene(`${DAY}T12:00:00Z`, async ({ call, exec, clock }) => {
    exec(teamRow(DAY, [1, 2, 3, 4, 5, 6]));
    await call('/attempt', fight('h', { instagram: 'elhortelanoo' }));
    await call('/attempt/finish', fight('h', { result: 'lost', seed: expectedSeed('dailygold', DAY) }));
    clock.set(`${NEXT}T12:00:00Z`);
    const [, body] = await call('/pokedex?game=dailygold');
    assert.deepEqual([body.fights, body.wins], [1, 0]);
  }));

test('the first of the day keeps the label on a full board sorted by turns', () =>
  scene(`${DAY}T12:00:00Z`, async ({ call, exec }) => {
    const rows = [`('w0','dailygold','${DAY}','s','slow.first','device-first-000','${DAY}T00:00:01.000Z', 200)`];
    for (let i = 1; i <= 120; i += 1) {
      rows.push(`('w${i}','dailygold','${DAY}','s','p${i}','device-n-${String(i).padStart(5, '0')}','${DAY}T01:00:${String(i % 60).padStart(2, '0')}.000Z', 20)`);
    }
    exec(`INSERT INTO daily_wins (id, game_id, play_date, seed, instagram, device_id, won_at, turns) VALUES ${rows.join(',')}`);
    const [, byTurns] = await call(`/ranking?game=dailygold&date=${DAY}&sort=turns`);
    assert.equal(byTurns.entries.length, 100);
    assert.equal(byTurns.entries.filter((e) => e.first_of_day).length, 0, 'the first winner is not in this board, nobody else gets the label');
    const [, byTime] = await call(`/ranking?game=dailygold&date=${DAY}`);
    assert.deepEqual(byTime.entries.filter((e) => e.first_of_day).map((e) => e.instagram), ['slow.first']);
  }));
