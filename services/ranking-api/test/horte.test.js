// Horte's daily fight: hidden until Spain's midnight (or published by hand), then added once.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { madridDate } from '../src/http.js';
import { expectedSeed } from '../src/seed.js';
import { DAY, NOON, counters, fight, pc, tryId, win } from './fights.js';
import { createHarness, freezeClock } from './harness.js';

const HORTE = 'elhortelanoo';
const YESTERDAY = '2027-02-09';
const GAMES = ['dailygold', 'dailysteven', 'dailyred', 'dailycintia'];
const finish = (who, result, extra = {}) => fight(who, { result, ...extra });

/** Every public read, as one string. */
async function everything(call) {
  const paths = ['/ranking/all', '/ranking/all?sort=turns', '/stats/today', `/stats/today?date=${DAY}`, `/marcador?date=${DAY}`];
  for (const game of GAMES) {
    paths.push(`/ranking/all?game=${game}`, `/ranking/all?game=${game}&sort=turns`, `/stats/pokemon?game=${game}`,
      `/stats/pokemon?game=${game}&date=${DAY}`, `/horte?game=${game}&date=${DAY}`, `/player/${HORTE}?game=${game}`);
    for (const date of [DAY, YESTERDAY]) paths.push(`/ranking?game=${game}&date=${date}`, `/ranking?game=${game}&date=${date}&sort=turns`);
  }
  for (const who of ['ana', 'beto', HORTE]) paths.push(`/player/${who}`);
  const out = [];
  for (const path of paths) out.push([path, await call(path)]);
  return out;
}

async function scene(run, start = NOON) {
  const clock = freezeClock(start);
  const harness = createHarness();
  const at = (time) => clock.set(time.includes('T') ? time : `${DAY}T${time}Z`);
  try {
    await run({ ...harness, clock, at });
  } finally {
    clock.restore();
    harness.close();
  }
}

test('hidden: no public answer shows him, and nobody else moves down', () => scene(async ({ call, query, at }) => {
  const team = [1, 2, 3, 4, 5, 6];
  assert.deepEqual(await call('/attempt', fight('h', { instagram: HORTE })), [201, { ok: true, already: false, ranked: true, counted: false, instagram: HORTE }]);
  assert.equal(counters(query), null);
  assert.deepEqual(query('SELECT COUNT(*) AS n FROM attempt_quota'), [{ n: 0 }]);
  assert.deepEqual(await call(`/horte?game=dailygold&date=${DAY}`), [200, { game_id: 'dailygold', play_date: DAY, attempted: false, published: false }]);
  at('12:05:00');
  const [status, mine] = await call('/win', win('h', HORTE, { turns: 10, alive_count: 6, rivals_down: 6, team }));
  assert.equal(status, 201);
  assert.equal(mine.rank, null);
  assert.equal(mine.day, null);
  assert.deepEqual(mine.entries, []);
  const [, again] = await call('/win', win('h', HORTE));
  assert.deepEqual([again.already, again.rank, again.day, again.count], [true, null, null, 0]);
  assert.equal((await call('/attempt/finish', finish('h', 'lost')))[1].day, null);
  assert.deepEqual(query('SELECT result, turns, rivals_down, alive_count, published_at, settled_token FROM horte_days'), [
    { result: 'won', turns: 10, rivals_down: 6, alive_count: 6, published_at: null, settled_token: null },
  ]);
  // His Chill fight is an ordinary one.
  assert.equal((await call('/attempt', fight('h', { instagram: HORTE, mode: 'lloron', game_id: 'dailyred' })))[1].counted, true);

  const [, only] = await call(`/stats/pokemon?game=dailygold&date=${DAY}`);
  assert.deepEqual([only.days_with_team, only.days], [0, []], 'the team only he reported does not show the day');
  // Ana wins after him and is still first, with and without a fight.
  await call('/attempt', fight('a', { instagram: 'ana' }));
  at('12:10:00');
  const [, ana] = await call('/win', win('a', 'ana', { turns: 50, team }));
  assert.equal(ana.rank, 1);
  assert.equal(ana.entries[0].first_of_day, true);
  assert.deepEqual(ana.entries.map((e) => e.instagram), ['ana']);
  assert.equal(ana.day.wins, 1);

  at('22:59:59');
  const all = await everything(call);
  for (const [path, answer] of all) {
    assert.ok(!JSON.stringify(answer).includes(HORTE) || path.startsWith(`/player/${HORTE}`), path);
    assert.ok(!/pc-h|try-h|device|attempt_id|token/.test(JSON.stringify(answer)), path);
  }
  const by = Object.fromEntries(all);
  assert.equal(by[`/player/${HORTE}`][0], 404);
  assert.equal(by['/player/ana'][1].rank, 1);
  assert.deepEqual(by[`/stats/today?date=${DAY}`][1], { play_date: DAY, games: { dailygold: 1, dailysteven: 0, dailyred: 0, dailycintia: 0 }, total_wins: 1, players: 1 });
  assert.equal(by['/ranking/all?game=dailygold'][1].first_ever.instagram, 'ana');
  assert.equal(by['/stats/pokemon?game=dailygold'][1].total_wins, 0, 'today\'s team is not given away');
  const gold = by[`/marcador?date=${DAY}`][1].games.dailygold;
  assert.deepEqual([gold.fights, gold.players, gold.rivals, gold.perfect, gold.best_turns], [1, 1, 0, 0, 50]);
  assert.deepEqual(by[`/horte?game=dailygold&date=${DAY}`][1], { game_id: 'dailygold', play_date: DAY, attempted: true, published: false });

  // Midnight in Spain (winter: 23:00 UTC).
  at('23:00:00');
  const [, horte] = await call(`/horte?game=dailygold&date=${DAY}`);
  assert.deepEqual(horte, {
    game_id: 'dailygold', play_date: DAY, attempted: true, published: true, result: 'won', rivals_down: 6, turns: 10, alive_count: 6, better: 0,
  });
  at('23:02:00');
  const [, board] = await call(`/ranking?game=dailygold&date=${DAY}`);
  assert.deepEqual(board.entries.map((e) => e.instagram), [HORTE, 'ana']);
  assert.equal((await call(`/player/${HORTE}`))[0], 200);
  assert.equal((await call('/stats/pokemon?game=dailygold'))[1].total_wins, 2);
  assert.deepEqual(query('SELECT reports FROM day_teams'), [{ reports: 1 }], 'his team was never reported');
  for (let i = 0; i < 3; i += 1) {
    at(`23:${10 + i * 2}:00`);
    const [, marcador] = await call(`/marcador?date=${DAY}`);
    assert.deepEqual([marcador.games.dailygold.players, marcador.games.dailygold.perfect, marcador.games.dailygold.best_turns], [2, 1, 10]);
  }
  assert.equal(counters(query).started, 2);
  assert.equal(counters(query, 'dailygold', 'all').started, 2);
}));

/** Ana wins; then `horte` does his thing. Returns every public answer, checks from another PC included. */
async function publicView(horte) {
  let view;
  await scene(async ({ call, at }) => {
    await call('/attempt', fight('a', { instagram: 'ana' }));
    await call('/attempt', fight('o', { game_id: 'dailyred' }));
    at('12:01:00');
    // No team of hers: a team reported by him alone would be the difference.
    await call('/win', win('a', 'ana', { turns: 50 }));
    await horte({ call, at });
    at('13:00:00');
    view = await everything(call);
    for (const game of GAMES) {
      for (const extra of [{ instagram: HORTE }, { instagram: 'ana' }, {}]) {
        const body = fight('z', { game_id: game, check: true, ...extra });
        view.push([`check ${game} ${extra.instagram}`, await call('/attempt', body)]);
      }
    }
  });
  return view;
}

test('with or without his hidden win, every public answer is the same', async () => {
  const team = [1, 2, 3, 4, 5, 6];
  const nothing = await publicView(async () => {});
  const legacy = await publicView(async ({ call }) => {
    assert.equal((await call('/win', win('h', HORTE, { attempt_id: undefined, turns: 3, alive_count: 6, team })))[0], 201);
  });
  assert.deepEqual(legacy, nothing);
  // With a fight he is known to have played (/horte), but not how it went.
  const fought = (result) => publicView(async ({ call, at }) => {
    await call('/attempt', fight('h', { instagram: HORTE }));
    at('12:05:00');
    if (result === 'won') assert.equal((await call('/win', win('h', HORTE, { turns: 3, alive_count: 6, team })))[0], 201);
    else await call('/attempt/finish', finish('h', 'lost', { rivals_down: 1 }));
  });
  assert.deepEqual(await fought('won'), await fought('lost'));
});

test('hidden day only: older wins and their badge stay, and the visible ones keep their streak', () => scene(async ({ call, exec }) => {
  const seed = (date) => expectedSeed('dailygold', date);
  exec(`INSERT INTO daily_wins (id, game_id, play_date, seed, instagram, device_id, won_at, turns) VALUES
    ('y', 'dailygold', '${YESTERDAY}', '${seed(YESTERDAY)}', '${HORTE}', '${pc('h')}', '${YESTERDAY}T10:00:00.000Z', 80);
    INSERT INTO device_identities (device_id, instagram, change_date, renames_today, updated_at)
      VALUES ('${pc('h')}', '${HORTE}', '${YESTERDAY}', 0, '${YESTERDAY}T10:00:00.000Z');`);
  // An old launcher: no fight, the win itself creates the hidden row.
  const [status, body] = await call('/win', win('h', HORTE, { attempt_id: undefined, game_id: 'dailycintia', turns: 5 }));
  assert.equal(status, 201);
  assert.equal(body.rank, null);
  assert.equal(body.day, null);
  const silent = { game_id: 'dailycintia', play_date: DAY, attempted: false, published: false };
  assert.deepEqual(await call(`/horte?game=dailycintia&date=${DAY}`), [200, silent]);
  exec(`INSERT OR IGNORE INTO event_clears (device_id, game_id, play_date, cleared_at) VALUES ('${pc('h')}', 'dailycintia', '${DAY}', 'x')`);

  const [, player] = await call(`/player/${HORTE}`);
  assert.deepEqual([player.wins, player.current_streak, player.history.length, player.badges], [1, 1, 1, []]);
  const [, old] = await call(`/ranking?game=dailygold&date=${YESTERDAY}`);
  assert.deepEqual([old.entries[0].instagram, old.entries[0].badges], [HORTE, []]);
  const [, totals] = await call('/ranking/all?sort=turns');
  assert.equal(totals.entries[0].best_turns, 80);
  const [, all] = await call('/ranking/all');
  assert.deepEqual([all.entries[0].wins, all.entries[0].current_streak], [1, 1]);

  // It never enters the scoreboard (no fight), not even once visible.
  const [, marcador] = await call(`/marcador?date=${DAY}`);
  assert.equal(marcador.all_time.fights, 0);
  exec('UPDATE horte_days SET published_at = \'x\'');
  const [, visible] = await call(`/horte?game=dailycintia&date=${DAY}`);
  assert.deepEqual([visible.attempted, visible.published, visible.result], [true, true, 'won']);
}));

test('publishing by hand: visible at once and counted once; better is stored and then frozen', () => scene(async ({ call, exec, query, at }) => {
  await call('/attempt', fight('h', { instagram: HORTE }));
  await call('/attempt/finish', finish('h', 'lost', { rivals_down: 4, turns: 50, alive_count: 0 }));
  // Better than him: a ranked winner, an anonymous winner and three defeats that went further.
  await call('/attempt', fight('a', { instagram: 'ana' }));
  for (const who of ['n', 'b', 'c', 'd', 'e', 'f', 'g']) await call('/attempt', fight(who));
  at('12:01:00');
  await call('/win', win('a', 'ana', { turns: 90 }));
  await call('/attempt/finish', finish('n', 'won'));
  await call('/attempt/finish', finish('b', 'lost', { rivals_down: 5, turns: 1 }));
  await call('/attempt/finish', finish('c', 'lost', { rivals_down: 4, turns: 60 }));
  await call('/attempt/finish', finish('d', 'lost', { rivals_down: 4, turns: 40 }));
  await call('/attempt/finish', finish('e', 'lost'));
  await call('/attempt/finish', finish('f', 'left', { rivals_down: 6 }));
  await call('/attempt/finish', finish('g', 'lost', { rivals_down: 4, turns: 50 }));

  assert.equal((await call(`/marcador?date=${DAY}`))[1].games.dailygold.fights, 8, 'his fight is not there yet');
  assert.equal((await call(`/horte?game=dailygold&date=${DAY}`))[1].better, undefined);
  exec(`UPDATE horte_days SET published_at = '${DAY}T12:01:00.000Z'`);
  at('12:03:00');
  const [, horte] = await call(`/horte?game=dailygold&date=${DAY}`);
  assert.deepEqual([horte.published, horte.result, horte.better], [true, 'lost', 5]);
  const [, marcador] = await call(`/marcador?date=${DAY}`);
  const gold = marcador.games.dailygold;
  assert.deepEqual([gold.fights, gold.players, gold.rivals, gold.losses, gold.lefts], [9, 2, 7, 6, 1]);

  // Stored for 10 minutes.
  await call('/attempt', fight('i'));
  await call('/attempt/finish', finish('i', 'won'));
  at('12:09:00');
  assert.equal((await call(`/horte?game=dailygold&date=${DAY}`))[1].better, 5);
  at('12:14:00');
  assert.equal((await call(`/horte?game=dailygold&date=${DAY}`))[1].better, 6);
  // One last count once the day is closed for good, then never again (old fights get deleted).
  at('2027-02-13T00:00:01Z');
  exec(`DELETE FROM attempts WHERE device_id = '${pc('i')}'`);
  assert.equal((await call(`/horte?game=dailygold&date=${DAY}`))[1].better, 5);
  at('2027-02-25T00:00:00Z');
  exec('DELETE FROM attempts');
  assert.equal((await call(`/horte?game=dailygold&date=${DAY}`))[1].better, 5);
  assert.equal(query('SELECT COUNT(*) AS n FROM horte_days WHERE settled_token IS NOT NULL')[0].n, 1);
  assert.equal(counters(query).losses, 6);
}));

test('when he won, only quicker wins beat him; missing data beats nobody', () => scene(async ({ call, at }) => {
  await call('/attempt', fight('h', { instagram: HORTE }));
  for (const [who, ig] of [['a', 'ana'], ['b', 'beto'], ['g', 'gina']]) await call('/attempt', fight(who, { instagram: ig }));
  for (const who of ['n', 'm', 'l']) await call('/attempt', fight(who));
  at('12:01:00');
  await call('/win', win('h', HORTE, { turns: 30 }));
  await call('/win', win('a', 'ana', { turns: 20 }));
  await call('/win', win('b', 'beto', { turns: 40 }));
  await call('/win', win('g', 'gina'));
  await call('/win', win('n', 'nadie', { turns: 25 })); // anonymous: attempt_anonymous, counts
  await call('/attempt/finish', finish('m', 'won'));
  await call('/attempt/finish', finish('l', 'lost', { rivals_down: 12, turns: 300 }));
  at('23:00:00');
  assert.equal((await call(`/horte?game=dailygold&date=${DAY}`))[1].better, 2);
}));

test('a fight he never finished: attempted after 2 h, added as started when no result can come', () => scene(async ({ call, query, at }) => {
  await call('/attempt', fight('h', { instagram: HORTE }));
  at('14:00:01');
  assert.equal((await call(`/horte?game=dailygold&date=${DAY}`))[1].attempted, true);
  at('2027-02-12T23:00:00Z');
  const [, early] = await call(`/horte?game=dailygold&date=${DAY}`);
  assert.deepEqual([early.published, early.result, early.better], [true, null, null]);
  assert.equal(counters(query), null, 'a result can still arrive');
  at('2027-02-13T00:00:01Z');
  const [, marcador] = await call(`/marcador?date=${DAY}`);
  await call(`/horte?game=dailygold&date=${DAY}`);
  assert.deepEqual([marcador.games.dailygold.fights, marcador.games.dailygold.rivals, marcador.games.dailygold.streak], [1, 1, 0]);
  assert.equal(counters(query).started, 1);
}));

test('summer time: visible at 22:00 UTC', () => scene(async ({ call, at }) => {
  const game = { play_date: '2027-07-10' };
  await call('/attempt', fight('h', { instagram: HORTE, ...game }));
  await call('/attempt/finish', finish('h', 'lost', game));
  at('2027-07-10T21:59:59Z');
  assert.equal((await call('/horte?game=dailygold&date=2027-07-10'))[1].published, false);
  at('2027-07-10T22:00:00Z');
  assert.equal((await call('/horte?game=dailygold&date=2027-07-10'))[1].published, true);
  assert.deepEqual(await call('/horte?game=x&date=2027-07-10'), [400, { error: 'invalid_game' }]);
  assert.deepEqual(await call('/horte?game=dailygold&date=2027-07-12'), [400, { error: 'invalid_date' }]);
}, '2027-07-10T10:00:00Z'));

test('the day in Spain changes at local midnight, summer and winter', () => {
  for (const [instant, day] of [
    ['2027-02-10T22:59:59Z', '2027-02-10'], ['2027-02-10T23:00:00Z', '2027-02-11'],
    ['2027-07-10T21:59:59Z', '2027-07-10'], ['2027-07-10T22:00:00Z', '2027-07-11'],
    // The nights the clocks change (last Sunday of March and of October).
    ['2027-03-27T22:59:59Z', '2027-03-27'], ['2027-03-27T23:00:00Z', '2027-03-28'],
    ['2027-03-28T21:59:59Z', '2027-03-28'], ['2027-03-28T22:00:00Z', '2027-03-29'],
    ['2027-10-30T22:00:00Z', '2027-10-31'], ['2027-10-31T22:59:59Z', '2027-10-31'],
  ]) assert.equal(madridDate(Date.parse(instant)), day, instant);
});

/* scripts/admin-publicar-horte.mjs in dry run, as in admin-transfer.test.js. */
const script = fileURLToPath(new URL('../scripts/admin-publicar-horte.mjs', import.meta.url));
function admin(args) {
  const home = mkdtempSync(join(tmpdir(), 'admin-horte-test-'));
  try {
    const result = spawnSync(process.execPath, [script, ...args], {
      env: { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, PATH: '', HORTELANOS_ADMIN_DRY_RUN: '1' },
      encoding: 'utf8', input: '', timeout: 20_000,
    });
    const line = (result.stdout || '').split('\n').find((l) => l.startsWith('DRY_RUN '));
    const run = line ? JSON.parse(line.slice(8)) : null;
    return { status: result.status, stderr: result.stderr || '', run, sql: run?.argv[run.argv.indexOf('--command') + 1] };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test("admin publish: today's row of one daily, local by default", async () => {
  const today = madridDate();
  const { call, exec, query, close } = createHarness();
  try {
    await call('/attempt', fight('h', { instagram: HORTE, play_date: today, attempt_id: tryId('h') }));
    const local = admin(['dailygold']);
    assert.equal(local.status, 0, local.stderr);
    assert.ok(local.run.argv.includes('--local') && !local.run.argv.includes('--remote'));
    exec(admin(['dailyred']).sql);
    assert.deepEqual(query('SELECT published_at FROM horte_days'), [{ published_at: null }], 'another daily');
    exec(local.sql);
    const first = query('SELECT published_at FROM horte_days')[0].published_at;
    assert.ok(first);
    exec(admin(['dailygold', '--local']).sql);
    assert.equal(query('SELECT published_at FROM horte_days')[0].published_at, first);
    assert.equal((await call(`/horte?game=dailygold&date=${today}`))[1].published, true);
  } finally {
    close();
  }
  for (const args of [[], ['nope'], ["dailygold' OR 1"], ['dailygold', 'dailyred'], ['dailygold', '--remote'], ['dailygold', '--remote', '--confirm', 'dailyred'], ['dailygold', '--local', '--remote', '--confirm', 'dailygold']]) {
    const bad = admin(args);
    assert.equal(bad.status, 1, args.join(' '));
    assert.equal(bad.run, null);
  }
  const confirmed = admin(['dailygold', '--remote', '--confirm', 'dailygold']);
  assert.equal(confirmed.status, 0, confirmed.stderr);
  assert.ok(confirmed.run.argv.includes('--remote'));
});
