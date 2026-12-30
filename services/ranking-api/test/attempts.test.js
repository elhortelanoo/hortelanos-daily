// Fights: /attempt, /attempt/finish, /win with a fight, identity rules, cap and cleanup (docs/MARCADOR.md).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY, NOON, counters, fight, pc, snapshot, tryId, win } from './fights.js';
import { createHarness, freezeClock } from './harness.js';

/** A harness with the clock stopped at noon of DAY; `at('12:00:40')` moves it within the day. */
async function scene(run, env = {}, start = NOON) {
  const clock = freezeClock(start);
  const harness = createHarness(env);
  const at = (time) => clock.set(time.includes('T') ? time : `${DAY}T${time}Z`);
  try {
    await run({ ...harness, clock, at });
  } finally {
    clock.restore();
    harness.close();
  }
}

const finish = (who, result, extra = {}) => fight(who, { result, ...extra });

test('/attempt: validation, one code per problem, nothing written', () => scene(async ({ call, query }) => {
  const before = snapshot(query);
  const cases = [
    [{ game_id: 'dailymax' }, 'invalid_game'],
    [{ play_date: '2027-02-01' }, 'invalid_date'],
    [{ device_id: 'short' }, 'invalid_device'],
    [{ seed: '123' }, 'seed_mismatch'],
    [{ mode: 'hard' }, 'invalid_mode'],
    [{ attempt_id: 'short' }, 'invalid_attempt'],
    [{ attempt_id: 'under_score_1' }, 'invalid_attempt'],
    [{ instagram: 'no vale!' }, 'invalid_instagram'],
  ];
  for (const [extra, error] of cases) {
    assert.deepEqual(await call('/attempt', fight('a', extra)), [400, { error }], error);
  }
  for (const [extra, error] of cases.slice(0, 7)) {
    assert.deepEqual(await call('/attempt/finish', finish('a', 'lost', extra)), [400, { error }], error);
  }
  assert.deepEqual(await call('/attempt/finish', finish('a', 'draw')), [400, { error: 'invalid_result' }]);
  assert.deepEqual(await call('/attempt', { padding: 'x'.repeat(3000) }), [400, { error: 'body_too_large' }]);
  assert.deepEqual(await call('/win', win('a', 'ana', { attempt_id: 'bad' })), [400, { error: 'invalid_attempt' }]);
  assert.deepEqual(snapshot(query), before);
}));

test('/attempt: shared secret and its own rate limit of 30 a minute', () => scene(async ({ call, DB }) => {
  assert.deepEqual(await call('/attempt', fight('a')), [401, { error: 'unauthorized' }]);
  assert.deepEqual(await call('/attempt/finish', finish('a', 'lost')), [401, { error: 'unauthorized' }]);
  const { default: worker } = await import('../src/index.js');
  const hit = async () => (await worker.fetch(new Request('https://ranking.test/attempt', {
    method: 'POST', body: '{}', headers: { 'cf-connecting-ip': '198.18.0.1' },
  }), { DB })).status;
  for (let i = 0; i < 30; i += 1) assert.equal(await hit(), 400);
  assert.equal(await hit(), 429);
}, { SUBMIT_SECRET: 's3cret' }));

test('/attempt: check writes nothing and claims no @', () => scene(async ({ call, query }) => {
  const before = snapshot(query);
  assert.deepEqual(await call('/attempt', fight('a', { check: true, instagram: 'ana' })), [200, { ok: true, check: true, instagram: 'ana' }]);
  assert.deepEqual(snapshot(query), before);

  await call('/attempt', fight('a', { instagram: 'ana' }));
  assert.deepEqual(await call('/attempt', fight('a', { check: true })), [200, { ok: true, check: true }], 'its own fight');
  assert.deepEqual(await call('/attempt', fight('a', { check: true, attempt_id: tryId('other') })), [409, { error: 'already_played' }]);
  // Someone else's @ tells nothing: only the device is looked at.
  assert.deepEqual(await call('/attempt', fight('b', { check: true, instagram: 'ana' })), [200, { ok: true, check: true, instagram: 'ana' }]);
  await call('/win', win('c', 'carla', { game_id: 'dailyred', attempt_id: undefined }));
  assert.deepEqual(await call('/attempt', fight('c', { check: true, game_id: 'dailyred' })), [409, { error: 'already_played' }]);
  assert.equal((await call('/attempt', fight('d', { check: true, game_id: 'dailyred', instagram: 'carla' })))[0], 200);
  // Its own @ does count, whatever is sent: carla's device is the only one that hears it.
  await call('/identity', { device_id: pc('e'), instagram: 'eva' });
  await call('/attempt', fight('e', { instagram: 'eva' }));
  assert.deepEqual(await call('/attempt', fight('e', { check: true, attempt_id: tryId('x'), instagram: 'otra' })), [409, { error: 'already_played' }]);
}));

test('/attempt: one fight per device and per @, repeats count once', () => scene(async ({ call, query }) => {
  assert.deepEqual(await call('/attempt', fight('a', { instagram: '@Ana' })), [201, { ok: true, already: false, ranked: true, counted: true, instagram: 'ana' }]);
  assert.deepEqual(await call('/attempt', fight('anon')), [201, { ok: true, already: false, ranked: false, counted: true }]);
  assert.deepEqual(await call('/attempt', fight('a', { instagram: 'ana' })), [200, { ok: true, already: true, ranked: true, closed: false, instagram: 'ana' }]);
  // Repeating an anonymous fight with an @ neither ranks it nor claims the @.
  assert.deepEqual(await call('/attempt', fight('anon', { instagram: 'nuevo' })), [200, { ok: true, already: true, ranked: false, closed: false }]);
  assert.equal(query(`SELECT COUNT(*) AS n FROM device_identities`)[0].n, 1);
  assert.deepEqual(await call('/attempt', fight('a', { attempt_id: tryId('a2') })), [409, { error: 'already_played' }]);
  // The same @ from another device: the identity rules answer, as in /win.
  assert.deepEqual((await call('/attempt', fight('b', { instagram: 'ana' })))[1].error, 'instagram_taken');
  assert.deepEqual(counters(query), { started: 2, wins: 0, losses: 0, lefts: 0, streak: 0, best_streak: 0, best_turns: null, perfect: 0 });
  assert.equal(counters(query, 'dailygold', 'all').started, 2);
  assert.deepEqual(query('SELECT day, n FROM attempt_quota'), [{ day: DAY, n: 2 }]);

  // A saved win blocks the daily fight of that device and @, not the Chill one.
  await call('/win', win('c', 'carla', { game_id: 'dailyred', attempt_id: undefined }));
  assert.deepEqual(await call('/attempt', fight('c', { game_id: 'dailyred' })), [409, { error: 'already_played' }]);
  assert.equal((await call('/attempt', fight('c', { game_id: 'dailyred', mode: 'lloron' })))[0], 201);
  assert.equal(counters(query, 'dailyred', DAY, 'lloron').started, 1);
}));

test('/attempt/finish: first answer wins, streaks, and impossible data becomes null', () => scene(async ({ call, query, at }) => {
  assert.deepEqual(await call('/attempt/finish', finish('a', 'lost')), [404, { error: 'attempt_missing' }]);
  for (const who of ['a', 'b', 'c', 'd']) await call('/attempt', fight(who));
  at('12:05:00');
  assert.deepEqual(await call('/attempt/finish', finish('a', 'lost', { turns: 999, rivals_down: 13, alive_count: 9 })), [200, {
    ok: true, already: false, day: { streak: 1, best_streak: 1, wins: 0, fights: 1, cut_streak: 0 },
  }]);
  assert.deepEqual(query(`SELECT turns, rivals_down, alive_count, result FROM attempts WHERE device_id = '${pc('a')}'`), [
    { turns: null, rivals_down: null, alive_count: null, result: 'lost' },
  ]);
  const before = snapshot(query);
  assert.deepEqual(await call('/attempt/finish', finish('a', 'won')), [200, {
    ok: true, already: true, result: 'lost', day: { streak: 1, best_streak: 1, wins: 0, fights: 1, cut_streak: 0 },
  }]);
  assert.deepEqual(await call('/attempt/finish', finish('a', 'lost', { attempt_id: tryId('z') })), [409, { error: 'already_played' }]);
  assert.deepEqual(snapshot(query), before);

  assert.equal((await call('/attempt/finish', finish('b', 'left', { rivals_down: 0 })))[1].day.streak, 2);
  const [, won] = await call('/attempt/finish', finish('c', 'won', { turns: 25, alive_count: 6 }));
  assert.deepEqual(won.day, { streak: 0, best_streak: 2, wins: 1, fights: 3, cut_streak: 2 });
  assert.equal((await call('/attempt/finish', finish('d', 'won', { turns: 40, alive_count: 5 })))[1].day.cut_streak, 0);
  const expected = { started: 4, wins: 2, losses: 1, lefts: 1, streak: 0, best_streak: 2, best_turns: 25, perfect: 1 };
  assert.deepEqual(counters(query), expected);
  assert.deepEqual(counters(query, 'dailygold', 'all'), expected);
  assert.equal(query('SELECT COUNT(*) AS n FROM daily_wins')[0].n, 0, 'anonymous wins never enter the ranking');

  // With an @: the daily win must go through /win; the Chill one does not.
  await call('/attempt', fight('e', { instagram: 'eva' }));
  assert.deepEqual(await call('/attempt/finish', finish('e', 'won')), [409, { error: 'use_win' }]);
  await call('/attempt', fight('e', { instagram: 'eva', mode: 'lloron' }));
  assert.equal((await call('/attempt/finish', finish('e', 'won', { mode: 'lloron' })))[1].day.wins, 1);
  assert.equal(counters(query).wins, 2);
}));

test('/win with a fight: too_soon writes nothing, then counts once', () => scene(async ({ call, query, at }) => {
  await call('/attempt', fight('x'));
  await call('/attempt/finish', finish('x', 'lost'));
  await call('/attempt', fight('a', { instagram: 'ana' }));
  at('12:00:12');
  const before = snapshot(query);
  assert.deepEqual(await call('/win', win('a', 'ana', { turns: 30 })), [409, { error: 'too_soon', retry_in: 18 }]);
  assert.deepEqual(await call('/win', win('a', 'ana', { attempt_id: tryId('z') })), [409, { error: 'already_played' }]);
  assert.deepEqual(await call('/win', win('a', 'ana', { attempt_id: undefined })), [409, { error: 'too_soon', retry_in: 18 }]);
  assert.deepEqual(await call('/win', win('b', 'beto')), [409, { error: 'attempt_missing' }]);
  assert.deepEqual(snapshot(query), before);

  at('12:00:30');
  const [status, body] = await call('/win', win('a', 'ana', { turns: 30, alive_count: 6, rivals_down: 6 }));
  assert.equal(status, 201);
  assert.equal(body.rank, 1);
  assert.deepEqual(body.day, { streak: 0, best_streak: 1, wins: 1, fights: 2, cut_streak: 1 });
  assert.deepEqual(query('SELECT verified, turns FROM daily_wins'), [{ verified: 1, turns: 30 }]);
  assert.deepEqual(query(`SELECT result, rivals_down FROM attempts WHERE device_id = '${pc('a')}'`), [{ result: 'won', rivals_down: 6 }]);

  const [again, retry] = await call('/win', win('a', 'ana'));
  assert.equal(again, 200);
  assert.equal(retry.already, true);
  assert.deepEqual(retry.day, { streak: 0, best_streak: 1, wins: 1, fights: 2, cut_streak: 0 });
  assert.equal(counters(query).wins, 1);
  assert.equal(counters(query, 'dailygold', 'all').wins, 1);
  const [, finished] = await call('/attempt/finish', finish('a', 'lost'));
  assert.equal(finished.result, 'won');
  assert.ok(!JSON.stringify([body, retry, finished]).includes('pc-a'));
}));

test('/win without attempt_id (lost by the client) is judged with the fight of the device', () => scene(async ({ call, query, at }) => {
  const lost = (who, ig) => win(who, ig, { attempt_id: undefined });
  await call('/attempt', fight('a', { instagram: 'ana' }));
  await call('/attempt', fight('b'));
  await call('/attempt', fight('c', { instagram: 'carla' }));
  await call('/attempt/finish', finish('c', 'lost'));
  at('12:00:05');
  const before = snapshot(query);
  assert.deepEqual(await call('/win', lost('a', 'ana')), [409, { error: 'too_soon', retry_in: 25 }]);
  assert.deepEqual(snapshot(query), before);
  assert.deepEqual(await call('/win', lost('c', 'carla')), [409, { error: 'attempt_closed' }]);
  const [anonymous, answer] = await call('/win', lost('b', 'beto'));
  assert.deepEqual([anonymous, answer.error, answer.day.wins], [409, 'attempt_anonymous', 1]);

  at('12:00:30');
  const [status, body] = await call('/win', lost('a', 'ana'));
  assert.equal(status, 201, JSON.stringify(body));
  assert.deepEqual(body.day, { streak: 0, best_streak: 1, wins: 2, fights: 3, cut_streak: 0 });
  assert.deepEqual(query('SELECT instagram, verified FROM daily_wins'), [{ instagram: 'ana', verified: 1 }]);
  assert.deepEqual(query(`SELECT result FROM attempts WHERE device_id = '${pc('a')}'`), [{ result: 'won' }]);
  const [again, retry] = await call('/win', lost('a', 'ana'));
  assert.deepEqual([again, retry.already, retry.day.wins], [200, true, 2]);
  assert.equal(counters(query).wins, 2);
}));

test('day.fights counts finished fights only; /marcador also counts the ones left open', () => scene(async ({ call, at }) => {
  await call('/attempt', fight('open'));
  at('15:00:00');
  await call('/attempt', fight('a'));
  assert.equal((await call('/attempt/finish', finish('a', 'lost')))[1].day.fights, 1);
  const [, marcador] = await call(`/marcador?date=${DAY}`);
  assert.equal(marcador.games.dailygold.fights, 2);
}));

test('/attempt with a stale @ keeps the registered one and renames nothing', () => scene(async ({ call, query }) => {
  // The rename went through but its answer was lost: the client still sends the old @.
  await call('/identity', { device_id: pc('a'), instagram: 'ana' });
  await call('/identity', { device_id: pc('a'), instagram: 'ana.dos' });
  const [status, body] = await call('/attempt', fight('a', { instagram: 'ana' }));
  assert.deepEqual([status, body.instagram, body.ranked], [201, 'ana.dos', true]);
  assert.deepEqual(query('SELECT instagram FROM attempts'), [{ instagram: 'ana.dos' }]);
  assert.deepEqual(query('SELECT instagram, renames_today FROM device_identities'), [{ instagram: 'ana.dos', renames_today: 1 }]);
}));

test('the @ moves to another PC mid-fight: the old one can still send its win, to the new owner', () => scene(async ({ call, query, at }) => {
  await call('/attempt', fight('old', { instagram: 'ana' }));
  const [, code] = await call('/identity/transfer/start', { device_id: pc('old') });
  await call('/identity/transfer/claim', { device_id: pc('new'), code: code.code });
  at('12:00:10');
  const before = snapshot(query);
  for (const extra of [{ attempt_id: tryId('wrong') }, { game_id: 'dailyred' }]) {
    assert.deepEqual(await call('/win', win('old', 'ana', extra)), [409, { error: 'attempt_missing' }]);
  }
  assert.deepEqual(await call('/win', win('old', 'otra')), [409, { error: 'attempt_missing' }]);
  assert.deepEqual(await call('/win', win('old', 'ana')), [409, { error: 'too_soon', retry_in: 20 }]);
  assert.deepEqual(snapshot(query), before);

  at('12:01:00');
  const identity = query('SELECT * FROM device_identities');
  const [status, body] = await call('/win', win('old', 'ana', { turns: 25 }));
  assert.equal(status, 201, JSON.stringify(body));
  assert.equal(body.rank, 1);
  assert.deepEqual(query('SELECT instagram, device_id, verified FROM daily_wins'), [{ instagram: 'ana', device_id: pc('new'), verified: 1 }]);
  assert.deepEqual(query('SELECT * FROM device_identities'), identity);
  assert.ok(!JSON.stringify(body).includes('pc-new'));
  const [again, retry] = await call('/win', win('old', 'ana'));
  assert.deepEqual([again, retry.already, retry.day.wins], [200, true, 1]);
  assert.equal(counters(query).wins, 1);
}));

test('a /win that looked for the win before it was saved is answered already, not closed', () => scene(async ({ call, at, DB }) => {
  await call('/attempt', fight('a', { instagram: 'ana' }));
  at('12:01:00');
  assert.equal((await call('/win', win('a', 'ana')))[0], 201);
  // The parallel request: its first look at daily_wins happened before that batch.
  const prepare = DB.prepare;
  let missed = false;
  DB.prepare = (sql) => {
    if (missed || !/SELECT id, instagram FROM daily_wins/.test(sql)) return prepare(sql);
    missed = true;
    return { bind: () => ({ first: () => null }) };
  };
  const [status, body] = await call('/win', win('a', 'ana'));
  DB.prepare = prepare;
  assert.ok(missed);
  assert.deepEqual([status, body.already, body.rank], [200, true, 1], JSON.stringify(body));
}));

test('/marcador reads the open fights once a minute, whatever dates are asked', () => scene(async ({ call, sqlLog, at }) => {
  await call('/attempt', fight('a'));
  sqlLog.length = 0;
  for (let d = 1; d <= 20; d += 1) {
    const [status, body] = await call(`/marcador?date=2027-02-${String(d > 11 ? d - 11 : d).padStart(2, '0')}`);
    assert.equal(status, 200);
    assert.equal(body.all_time.fighting, 1);
  }
  for (let d = 1; d <= 20; d += 1) await call(`/marcador?date=2026-12-${String(d).padStart(2, '0')}`);
  const reads = () => sqlLog.filter((sql) => /idx_attempts_open/.test(sql)).length;
  assert.equal(reads(), 1);
  assert.equal(sqlLog.filter((sql) => /FROM battle_counters/.test(sql) && /\?4/.test(sql)).length, 1, 'all-time once');
  assert.equal((await call(`/marcador?date=${DAY}`))[1].games.dailygold.fighting, 1);
  at('12:01:01');
  await call(`/marcador?date=${DAY}`);
  assert.equal(reads(), 2);
}));

test('/win: anonymous and closed fights are not ranked', () => scene(async ({ call, query, at }) => {
  await call('/attempt', fight('a'));
  const [status, body] = await call('/win', win('a', 'ana', { turns: 20 }));
  assert.equal(status, 409);
  assert.deepEqual(body, { error: 'attempt_anonymous', day: { streak: 0, best_streak: 0, wins: 1, fights: 1, cut_streak: 0 } });
  const before = snapshot(query);
  assert.equal((await call('/win', win('a', 'ana')))[1].error, 'attempt_anonymous', 'same answer on a retry');
  assert.deepEqual(snapshot(query), before);
  assert.equal(query('SELECT COUNT(*) AS n FROM daily_wins')[0].n, 0);

  for (const who of ['b', 'c']) await call('/attempt', fight(who, who === 'b' ? { instagram: 'beto' } : {}));
  for (const who of ['b', 'c']) await call('/attempt/finish', finish(who, 'lost'));
  at('12:10:00');
  const closed = snapshot(query);
  for (const who of ['b', 'c']) assert.deepEqual(await call('/win', win(who, 'beto')), [409, { error: 'attempt_closed' }]);
  assert.deepEqual(snapshot(query), closed);
}));

test('/win: the @ of the device wins over the one sent, so the win is never lost', () => scene(async ({ call, query, at }) => {
  await call('/attempt', fight('a', { instagram: 'ana' }));
  at('12:01:00');
  assert.equal((await call('/win', win('a', 'otra.cosa')))[0], 201);
  assert.deepEqual(query('SELECT instagram, verified FROM daily_wins'), [{ instagram: 'ana', verified: 1 }]);
  assert.deepEqual(query('SELECT instagram FROM device_identities'), [{ instagram: 'ana' }]);
}));

test('/win from an old launcher and REQUIRE_ATTEMPT_FROM', async () => {
  for (const env of [{}, { REQUIRE_ATTEMPT_FROM: '' }, { REQUIRE_ATTEMPT_FROM: 'pronto' }, { REQUIRE_ATTEMPT_FROM: '2027-02-11' }]) {
    await scene(async ({ call, query }) => {
      const [status, body] = await call('/win', win('a', 'ana', { attempt_id: undefined }));
      assert.equal(status, 201);
      assert.equal('day' in body, false, 'same answer as before');
      assert.deepEqual(query('SELECT verified FROM daily_wins'), [{ verified: null }]);
      assert.equal(query('SELECT COUNT(*) AS n FROM battle_counters')[0].n, 0, 'no fight, no scoreboard');
    }, env);
  }
  await scene(async ({ call, query, at }) => {
    const before = snapshot(query);
    assert.deepEqual(await call('/win', win('a', 'ana', { attempt_id: undefined })), [409, { error: 'attempt_required' }]);
    assert.deepEqual(snapshot(query), before);
    // Before that date nothing changes, and with a fight everything works.
    assert.equal((await call('/win', win('a', 'ana', { attempt_id: undefined, play_date: '2027-02-09' })))[0], 201);
    await call('/attempt', fight('b', { instagram: 'beto' }));
    at('12:01:00');
    assert.equal((await call('/win', win('b', 'beto')))[0], 201);
    // A win already saved is still answered.
    assert.equal((await call('/win', win('a', 'ana', { attempt_id: undefined, play_date: '2027-02-09' })))[1].already, true);
  }, { REQUIRE_ATTEMPT_FROM: DAY });
});

test('parallel requests: one win, one fight, one sum', () => scene(async ({ call, query, at }) => {
  const opened = await Promise.all(Array.from({ length: 5 }, () => call('/attempt', fight('a', { instagram: 'ana' }))));
  assert.deepEqual(opened.map(([s]) => s).sort(), [200, 200, 200, 200, 201]);
  const rivals = await Promise.all([1, 2, 3].map((n) => call('/attempt', fight('b', { attempt_id: tryId(`b${n}`) }))));
  assert.deepEqual(rivals.map(([s]) => s).sort(), [201, 409, 409]);
  assert.equal(counters(query).started, 2);

  at('12:01:00');
  const wins = await Promise.all(Array.from({ length: 5 }, () => call('/win', win('a', 'ana', { turns: 30 }))));
  assert.deepEqual(wins.map(([s]) => s).sort(), [200, 200, 200, 200, 201], JSON.stringify(wins));
  assert.equal(query('SELECT COUNT(*) AS n FROM daily_wins')[0].n, 1);

  const id = tryId('b1');
  const stored = query(`SELECT attempt_id FROM attempts WHERE device_id = '${pc('b')}'`)[0].attempt_id;
  const ends = await Promise.all(['lost', 'left', 'won', 'lost'].map((r) => call('/attempt/finish', finish('b', r, { attempt_id: stored || id }))));
  assert.deepEqual(ends.map(([s]) => s), [200, 200, 200, 200]);
  assert.equal(ends.filter(([, b]) => b.already === false).length, 1);
  const c = counters(query);
  assert.equal(c.wins + c.losses + c.lefts, 2);
  assert.equal(c.started, 2);

  // /win and /attempt/finish racing over one anonymous fight.
  await call('/attempt', fight('c'));
  const race = await Promise.all([call('/win', win('c', 'carla')), call('/attempt/finish', finish('c', 'lost'))]);
  assert.ok([200, 409].includes(race[0][0]) && race[1][0] === 200, JSON.stringify(race));
  const after = counters(query);
  assert.equal(after.wins + after.losses + after.lefts, 3);
  assert.equal(counters(query, 'dailygold', 'all').started, 3);
}));

test('an @ that fought today cannot be changed; setting the first one later can', () => scene(async ({ call, query, at }) => {
  await call('/identity', { device_id: pc('a'), instagram: 'ana' });
  await call('/attempt', fight('a', { instagram: 'ana', mode: 'lloron' }));
  assert.deepEqual(await call('/identity', { device_id: pc('a'), instagram: 'ana.dos' }), [409, {
    error: 'handle_locked_today', renames_today: 0, renames_left: 2, instagram: 'ana',
  }]);
  assert.equal((await call('/identity', { device_id: pc('a'), instagram: 'ana' }))[0], 200, 'the same @ again');
  // Also through /win; /attempt never renames, it answers with the @ in use.
  assert.equal((await call('/attempt', fight('a', { instagram: 'ana.dos', game_id: 'dailyred' })))[1].instagram, 'ana');
  assert.equal((await call('/win', win('a', 'ana.dos', { game_id: 'dailysteven', attempt_id: undefined })))[1].error, 'handle_locked_today');

  // Fought without @ first: the first @ is free.
  await call('/attempt', fight('b'));
  assert.equal((await call('/identity', { device_id: pc('b'), instagram: 'beto' }))[0], 201);

  // A win without a fight locks too.
  await call('/win', win('c', 'carla', { attempt_id: undefined }));
  assert.equal((await call('/identity', { device_id: pc('c'), instagram: 'carla.dos' }))[1].error, 'handle_locked_today');

  // 23:30 UTC is tomorrow in Spain: free again.
  at('23:30:00');
  assert.equal((await call('/identity', { device_id: pc('a'), instagram: 'ana.dos' }))[0], 200);
  assert.equal(query(`SELECT COUNT(*) AS n FROM attempts WHERE instagram = 'ana.dos'`)[0].n, 2);
}));

test('a rename moves the recent fights, and the pending win follows the new @', () => scene(async ({ call, query, at }) => {
  await call('/attempt', fight('a', { instagram: 'ana' }));
  at('2027-02-11T09:00:00Z');
  assert.equal((await call('/identity', { device_id: pc('a'), instagram: 'ana.dos' }))[0], 200);
  assert.deepEqual(query('SELECT instagram FROM attempts'), [{ instagram: 'ana.dos' }]);
  // The launcher still holds the old @ in the saved win.
  assert.equal((await call('/win', win('a', 'ana')))[0], 201);
  assert.deepEqual(query('SELECT instagram, play_date, verified FROM daily_wins'), [{ instagram: 'ana.dos', play_date: DAY, verified: 1 }]);
}));

test('a transfer moves the fights of that @; an anonymous one on the new PC gives way', () => scene(async ({ call, query, at }) => {
  await call('/attempt', fight('old', { instagram: 'ana' }));
  await call('/attempt', fight('old', { instagram: 'ana', game_id: 'dailyred' }));
  await call('/attempt', fight('new')); // same daily, day and mode as one of them
  await call('/attempt', fight('new', { game_id: 'dailysteven' }));
  await call('/attempt', fight('new', { mode: 'lloron' }));
  const sums = query('SELECT * FROM battle_counters');
  const [, started] = await call('/identity/transfer/start', { device_id: pc('old') });
  assert.equal((await call('/identity/transfer/claim', { device_id: pc('new'), code: started.code }))[0], 200);
  assert.deepEqual(
    query('SELECT game_id, mode, device_id, instagram FROM attempts ORDER BY game_id, mode'),
    [
      { game_id: 'dailygold', mode: 'daily', device_id: pc('new'), instagram: 'ana' },
      { game_id: 'dailygold', mode: 'lloron', device_id: pc('new'), instagram: null },
      { game_id: 'dailyred', mode: 'daily', device_id: pc('new'), instagram: 'ana' },
      { game_id: 'dailysteven', mode: 'daily', device_id: pc('new'), instagram: null },
    ],
  );
  assert.deepEqual(query('SELECT * FROM battle_counters'), sums, 'counters do not change');
  // The new PC does not know the old attempt_id.
  at('12:01:00');
  assert.equal((await call('/win', win('new', 'ana')))[1].error, 'already_played');
  assert.equal((await call('/win', win('new', 'ana', { attempt_id: tryId('old') })))[0], 201);
}));

test('a transfer with no clash, and a claim that moves nothing', () => scene(async ({ call, query }) => {
  await call('/attempt', fight('old', { instagram: 'ana' }));
  const [, started] = await call('/identity/transfer/start', { device_id: pc('old') });
  const before = query('SELECT * FROM attempts');
  assert.equal((await call('/identity/transfer/claim', { device_id: pc('new'), code: 'ZZZZZZZZZZ' }))[0], 400);
  assert.deepEqual(query('SELECT * FROM attempts'), before);
  // An anonymous fight does not stop a PC from receiving an @.
  await call('/attempt', fight('new', { game_id: 'dailyred' }));
  assert.equal((await call('/identity/transfer/claim', { device_id: pc('new'), code: started.code }))[0], 200);
  assert.deepEqual(query('SELECT COUNT(*) AS n FROM attempts'), [{ n: 2 }]);
  assert.equal((await call('/attempt', fight('new', { instagram: 'ana', attempt_id: tryId('old') })))[1].already, true);
}));

test('cap: with the day full only anonymous fights are left out', () => scene(async ({ call, query, exec, at }) => {
  exec(`INSERT INTO attempt_quota (day, n) VALUES ('${DAY}', 3999)`);
  assert.equal((await call('/attempt', fight('a')))[1].counted, true);
  const before = snapshot(query);
  assert.deepEqual(await call('/attempt', fight('b')), [200, { ok: true, ranked: false, counted: false }]);
  assert.deepEqual(snapshot(query), before);
  assert.deepEqual(await call('/attempt', fight('a')), [200, { ok: true, already: true, ranked: false, closed: false }]);
  assert.deepEqual(await call('/attempt', fight('c', { instagram: 'carla' })), [201, { ok: true, already: false, ranked: true, counted: true, instagram: 'carla' }]);
  assert.equal((await call('/win', win('d', 'dani', { attempt_id: undefined })))[0], 201);
  at('12:01:00');
  assert.equal((await call('/win', win('c', 'carla')))[0], 201);
  assert.equal(query('SELECT n FROM attempt_quota')[0].n, 4001);
}));

test('cleanup: every 25th fight deletes up to 60 old ones, never counters or wins', () => scene(async ({ call, query, exec }) => {
  const row = (date, i) => `('dailygold', '${date}', 'daily', 'old-device-${date}-${i}', 'old-attempt-${i}', NULL, 0, 't')`;
  const rows = [...Array.from({ length: 70 }, (_, i) => row('2027-02-01', i)), row('2027-02-02', 1)];
  exec(`INSERT INTO attempts (game_id, play_date, mode, device_id, attempt_id, instagram, opened_at, open_token) VALUES ${rows.join(',')}`);
  exec(`INSERT INTO battle_counters (game_id, play_date, mode, started) VALUES ('dailygold', '2027-02-01', 'daily', 70)`);
  exec(`INSERT INTO horte_days (game_id, play_date, opened_at, settled_token) VALUES ('dailygold', '2027-02-01', 0, 'x')`);
  const left = () => query(`SELECT COUNT(*) AS n FROM attempts WHERE play_date < '${DAY}'`)[0].n;
  exec(`INSERT INTO attempt_quota (day, n) VALUES ('${DAY}', 23)`);
  await call('/attempt', fight('a'));
  assert.equal(left(), 71, '24th: nothing');
  await call('/attempt', fight('b'));
  assert.equal(left(), 11, '25th: 60 gone');
  assert.equal(counters(query, 'dailygold', '2027-02-01').started, 70);
  assert.equal(query('SELECT COUNT(*) AS n FROM horte_days')[0].n, 1);
  exec(`UPDATE attempt_quota SET n = 49`);
  await call('/attempt', fight('c'));
  assert.equal(left(), 1, '2027-02-02 is 8 days old: kept');
}));
