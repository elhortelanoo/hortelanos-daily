import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dailySeedFor } from '../../../shared/daily-seed.js';
import { createHarness, freezeClock } from './harness.js';

const goldWin = (date, device, instagram, extra = {}) => ({
  game_id: 'dailygold',
  play_date: date,
  seed: dailySeedFor('dailyoro:', date),
  device_id: device,
  instagram,
  ...extra,
});

test('4.1/4.2: speed metrics are optional, validated, never overwritten, and sortable', async () => {
  const clock = freezeClock('2027-02-10T10:00:00Z');
  const { call, close } = createHarness();
  try {
    const date = '2027-02-10';
    // Ana wins first (with data), Beto sends impossible values, Carla sends nothing.
    assert.equal((await call('/win', goldWin(date, 'device-ana-0001', 'ana', { turns: 42, alive_count: 3 })))[0], 201);
    clock.set('2027-02-10T10:01:00Z');
    const [betoStatus] = await call('/win', goldWin(date, 'device-beto-001', 'beto', { turns: 999, alive_count: 9 }));
    assert.equal(betoStatus, 201, 'an impossible metric never costs the win');
    clock.set('2027-02-10T10:02:00Z');
    assert.equal((await call('/win', goldWin(date, 'device-carla-01', 'carla', { turns: 'abc' })))[0], 201);

    // A retry fills an empty metric in, but never rewrites one already stored.
    const [retry, retryBody] = await call('/win', goldWin(date, 'device-carla-01', 'carla', { turns: 10, alive_count: 6 }));
    assert.equal(retry, 200);
    assert.equal(retryBody.already, true);
    await call('/win', goldWin(date, 'device-carla-01', 'carla', { turns: 5 }));
    await call('/win', goldWin(date, 'device-ana-0001', 'ana', { turns: 1 }));

    const [, byTime] = await call(`/ranking?game=dailygold&date=${date}`);
    assert.equal(byTime.sort, 'time');
    assert.deepEqual(
      byTime.entries.map((e) => [e.instagram, e.turns, e.alive_count, e.has_metrics, e.first_of_day]),
      [
        ['ana', 42, 3, true, true],
        ['beto', null, null, false, false],
        ['carla', 10, 6, true, false],
      ],
    );

    const [, byTurns] = await call(`/ranking?game=dailygold&date=${date}&sort=turns`);
    assert.deepEqual(byTurns.entries.map((e) => [e.rank, e.instagram]), [[1, 'carla'], [2, 'ana'], [3, 'beto']]);
    assert.equal(byTurns.entries.find((e) => e.first_of_day).instagram, 'ana', 'first winner is marked in any order');

    assert.deepEqual(await call(`/ranking?game=dailygold&date=${date}&sort=fast`), [400, { error: 'invalid_sort' }]);
    assert.deepEqual(await call('/ranking/all?sort=fast'), [400, { error: 'invalid_sort' }]);

    const [, best] = await call('/ranking/all?game=dailygold&sort=turns');
    assert.deepEqual(best.entries.map((e) => [e.instagram, e.best_turns, e.best_play_date]), [['carla', 10, date], ['ana', 42, date], ['beto', null, null]], 'no turns: last, with no figure');
    assert.deepEqual(best.first_ever, { instagram: 'ana', play_date: date, won_at: '2027-02-10T10:00:00.000Z' });
    const [, allGames] = await call('/ranking/all');
    assert.equal(allGames.first_ever, undefined, 'first_ever only for one ROM');
  } finally {
    clock.restore();
    close();
  }
});

test('4.3: a transfer code moves the @ (wins, badge, photo, rename budget) to a new PC once', async () => {
  // 2027-01-01 is a Daily Cintia event day, so the old PC also has the event badge.
  const clock = freezeClock('2027-01-01T12:00:00Z');
  const { call, raw, query, close } = createHarness();
  const bodies = [];
  const post = async (path, body) => {
    const result = await call(path, body);
    bodies.push(result[1]);
    return result;
  };
  try {
    const date = '2027-01-01';
    const OLD = 'old-pc-0000001';
    const NEW = 'new-pc-0000001';
    const jpeg = Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex').toString('base64');

    // Old PC: first @, one rename (budget 1 left today), a Cintia event win and a photo.
    assert.equal((await post('/identity', { device_id: OLD, instagram: 'mover.first' }))[0], 201);
    assert.equal((await post('/identity', { device_id: OLD, instagram: 'mover' }))[0], 200);
    const cintia = { game_id: 'dailycintia', play_date: date, seed: dailySeedFor('dailycintia:', date), device_id: OLD, instagram: 'mover' };
    assert.equal((await post('/win', cintia))[1].event_cleared, true);
    assert.equal((await post('/avatar', { device_id: OLD, image: `data:image/jpeg;base64,${jpeg}` }))[0], 200);

    assert.deepEqual(await post('/identity/transfer/start', { device_id: 'nobody-pc-0001' }), [409, { error: 'identity_required' }]);
    const [, first] = await post('/identity/transfer/start', { device_id: OLD });
    const [started, second] = await post('/identity/transfer/start', { device_id: OLD });
    assert.equal(started, 201);
    assert.match(second.code, /^[0-9A-HJKMNP-TV-Z]{10}$/);
    assert.equal(second.expires_at, '2027-01-01T12:10:00.000Z');
    assert.equal(second.instagram, 'mover');
    const stored = query('SELECT code_hash FROM identity_transfers').map((r) => r.code_hash);
    assert.ok(stored.every((h) => /^[0-9a-f]{64}$/.test(h)), 'only SHA-256 hashes are stored');
    assert.ok(!stored.includes(second.code), 'the code is never stored in clear');

    // A PC that already has its own wins cannot receive an identity.
    await post('/win', goldWin(date, 'busy-pc-000001', 'busy'));
    assert.deepEqual(await post('/identity/transfer/claim', { device_id: 'busy-pc-000001', code: second.code }), [409, { error: 'device_in_use' }]);
    // Malformed, unknown and replaced codes all get the same answer.
    for (const code of ['nope', 'ZZZZZZZZZZ', first.code]) {
      assert.deepEqual(await post('/identity/transfer/claim', { device_id: NEW, code }), [400, { error: 'invalid_code' }], code);
    }

    // Typed by a person: lower case, with a dash.
    const typed = `${second.code.slice(0, 5)}-${second.code.slice(5)}`.toLowerCase();
    const [claimed, claim] = await post('/identity/transfer/claim', { device_id: NEW, code: typed });
    assert.equal(claimed, 200);
    assert.deepEqual(claim, { ok: true, instagram: 'mover', renames_today: 1, renames_left: 1 });
    assert.deepEqual(await post('/identity/transfer/claim', { device_id: 'third-pc-00001', code: second.code }), [400, { error: 'invalid_code' }], 'one use only');

    // Everything followed the @.
    assert.deepEqual(query(`SELECT DISTINCT device_id FROM daily_wins WHERE instagram = 'mover'`), [{ device_id: NEW }]);
    assert.deepEqual(query(`SELECT device_id FROM event_clears`), [{ device_id: NEW }]);
    const [, player] = await call('/player/mover');
    assert.equal(player.wins, 1);
    assert.deepEqual(player.badges, ['cintia-event']);
    assert.equal((await raw('/avatar/mover')).status, 200);

    // The old PC is told its @ moved away, wherever it uses it.
    assert.deepEqual(await post('/win', cintia), [409, { error: 'identity_transferred', instagram: 'mover' }]);
    assert.equal((await post('/win', goldWin(date, OLD, 'mover')))[1].error, 'identity_transferred');
    assert.deepEqual((await post('/identity', { device_id: OLD, instagram: 'mover' }))[1].error, 'identity_transferred');

    // The rename budget travelled with the identity: one more rename today, then the limit.
    // (23:30 UTC: same budget day, but already tomorrow in Spain, so the @ is no longer locked.)
    clock.set('2027-01-01T23:30:00Z');
    assert.equal((await post('/identity', { device_id: NEW, instagram: 'mover.new' }))[0], 200);
    assert.equal((await post('/identity', { device_id: NEW, instagram: 'mover.newer' }))[1].error, 'rename_limit');

    // An expired code does nothing.
    const [, late] = await post('/identity/transfer/start', { device_id: NEW });
    clock.set('2027-01-01T23:41:00Z');
    assert.deepEqual(await post('/identity/transfer/claim', { device_id: 'late-pc-000001', code: late.code }), [400, { error: 'invalid_code' }]);

    // A rename between start and claim voids the code, and nothing moves.
    assert.equal((await post('/identity', { device_id: 'rename-pc-0001', instagram: 'r.one' }))[0], 201);
    const [, beforeRename] = await post('/identity/transfer/start', { device_id: 'rename-pc-0001' });
    assert.equal((await post('/identity', { device_id: 'rename-pc-0001', instagram: 'r.two' }))[0], 200);
    assert.deepEqual(await post('/identity/transfer/claim', { device_id: 'late-pc-000001', code: beforeRename.code }), [400, { error: 'invalid_code' }]);
    assert.deepEqual(query(`SELECT device_id FROM device_identities WHERE instagram = 'r.two'`), [{ device_id: 'rename-pc-0001' }]);

    // No answer ever carries a device id.
    const all = JSON.stringify(bodies);
    for (const id of [OLD, NEW, 'busy-pc-000001', 'rename-pc-0001']) assert.ok(!all.includes(id), id);
  } finally {
    clock.restore();
    close();
  }
});

test('4.4: the day team is stored once per day; stats use the majority team weighted by wins', async () => {
  const clock = freezeClock('2027-02-10T10:00:00Z');
  const { call, exec, query, close } = createHarness();
  try {
    const date = '2027-02-10';
    const team = [6, 3, 9, 150, 25, 1];
    const forged = [1, 2, 3, 4, 5, 6];
    assert.equal((await call('/win', goldWin(date, 'device-t-00001', 't.one', { team })))[0], 201);
    assert.equal((await call('/win', goldWin(date, 'device-t-00002', 't.two', { team: [...team].reverse() })))[0], 201);
    assert.equal((await call('/win', goldWin(date, 'device-t-00003', 't.three', { team: forged })))[0], 201);
    // Invalid teams are ignored, not rejected: wrong size, out of range, not numbers.
    assert.equal((await call('/win', goldWin(date, 'device-t-00004', 't.four', { team: [...team, 7] })))[0], 201);
    assert.equal((await call('/win', goldWin(date, 'device-t-00005', 't.five', { team: [1573, 1, 2, 3, 4, 5] })))[0], 201);
    assert.equal((await call('/win', goldWin(date, 'device-t-00006', 't.six', { team: ['6', 3, 9, 150, 25, 1] })))[0], 201);
    // A retry does not report again.
    assert.equal((await call('/win', goldWin(date, 'device-t-00001', 't.one', { team })))[0], 200);

    assert.deepEqual(
      query(`SELECT species, reports FROM day_teams ORDER BY reports DESC`),
      [{ species: '[1,3,6,9,25,150]', reports: 2 }, { species: '[1,2,3,4,5,6]', reports: 1 }],
    );

    // An older day (two wins) with another team.
    exec(`INSERT INTO day_teams (game_id, play_date, species, reports) VALUES ('dailygold','2027-02-09','[1,7,8,9,10,11]',1)`);
    exec(`INSERT INTO daily_wins (id, game_id, play_date, seed, instagram, device_id, won_at) VALUES
      ('p1','dailygold','2027-02-09','x','old.a','device-old-0001','2027-02-09T10:00:00Z'),
      ('p2','dailygold','2027-02-09','x','old.b','device-old-0002','2027-02-09T11:00:00Z')`);

    // While the day is not over in Spain its team is not given away.
    for (const hidden of [date, '2027-02-11']) {
      const [, now] = await call(`/stats/pokemon?game=dailygold&date=${hidden}`);
      assert.deepEqual([now.days_with_team, now.total_wins, now.species, now.days], [0, 0, [], []], hidden);
    }
    assert.equal((await call('/stats/pokemon?game=dailygold'))[1].days_with_team, 1);
    clock.set('2027-02-11T10:00:00Z');

    const [, day] = await call(`/stats/pokemon?game=dailygold&date=${date}`);
    assert.deepEqual(day.days, [{ play_date: date, team: [1, 3, 6, 9, 25, 150], wins: 6 }], 'every win of the day counts, majority team');
    const [, allTime] = await call('/stats/pokemon?game=dailygold');
    assert.equal(allTime.days_with_team, 2);
    assert.equal(allTime.total_wins, 8);
    assert.equal(allTime.days, undefined);
    assert.deepEqual(allTime.species.slice(0, 2), [{ species: 1, wins: 8, days: 2 }, { species: 9, wins: 8, days: 2 }]);
    assert.deepEqual(allTime.species.find((s) => s.species === 7), { species: 7, wins: 2, days: 1 });
    assert.equal(allTime.species.some((s) => s.species === 2), false, 'the forged minority team is not counted');

    assert.deepEqual(await call('/stats/pokemon'), [400, { error: 'invalid_game' }]);
    clock.set('2027-02-10T10:00:00Z');
    const [, today] = await call('/stats/today');
    assert.deepEqual(today, {
      play_date: date,
      games: { dailygold: 6, dailysteven: 0, dailyred: 0, dailycintia: 0 },
      total_wins: 6,
      players: 6,
    });
  } finally {
    clock.restore();
    close();
  }
});

test('4.5: one vote per registered device, only while the poll is open', async () => {
  const clock = freezeClock('2027-02-10T10:00:00Z');
  const { call, exec, close } = createHarness();
  try {
    assert.deepEqual(await call('/poll/current'), [200, { poll: null }]);
    exec(`INSERT INTO polls (id, question, options, opens_at, closes_at) VALUES
      ('jefe-daily-5', '¿Quién es el jefe del daily 5?', '["Lance","Clair","Red"]', '2027-02-01T00:00:00Z', '2027-02-15T00:00:00Z')`);

    const [, current] = await call('/poll/current');
    assert.equal(current.poll.open, true);
    assert.deepEqual(current.poll.options.map((o) => o.label), ['Lance', 'Clair', 'Red']);

    const vote = (device, option_index, poll_id = 'jefe-daily-5') => call('/vote', { poll_id, option_index, device_id: device });
    assert.deepEqual(await vote('voter-pc-00001', 1), [409, { error: 'identity_required' }]);
    await call('/identity', { device_id: 'voter-pc-00001', instagram: 'voter' });
    for (const bad of [3, -1, 1.5, '1']) assert.deepEqual(await vote('voter-pc-00001', bad), [400, { error: 'invalid_option' }], String(bad));
    assert.deepEqual(await vote('voter-pc-00001', 0, 'no-such-poll'), [404, { error: 'poll_not_found' }]);

    const [voted, body] = await vote('voter-pc-00001', 1);
    assert.equal(voted, 201);
    assert.equal(body.my_vote, 1);
    assert.deepEqual(body.poll.options.map((o) => o.votes), [0, 1, 0]);
    const [again, againBody] = await vote('voter-pc-00001', 2);
    assert.equal(again, 409);
    assert.equal(againBody.error, 'already_voted');
    assert.equal(againBody.my_vote, 1);
    assert.equal(againBody.poll.total, 1);

    // Closes on its own; the last closed poll still shows its results.
    clock.set('2027-02-15T00:00:00Z');
    await call('/identity', { device_id: 'voter-pc-00002', instagram: 'late.voter' });
    assert.deepEqual(await vote('voter-pc-00002', 0), [409, { error: 'poll_closed' }]);
    const [, closed] = await call('/poll/current');
    assert.equal(closed.poll.open, false);
    assert.equal(closed.poll.total, 1);
    assert.ok(!JSON.stringify(closed).includes('voter-pc'), 'no device id in public answers');
  } finally {
    clock.restore();
    close();
  }
});

test('4.6: rival_variant is optional, checked per ROM, never overwritten, hidden on event days and never returned', async () => {
  const clock = freezeClock('2027-02-10T10:00:00Z');
  const { call, query, close } = createHarness();
  const bodies = [];
  const post = async (path, body) => {
    const result = await call(path, body);
    bodies.push(result[1]);
    return result;
  };
  const win = (game, prefix, date, device, instagram, extra = {}) => ({
    game_id: game,
    play_date: date,
    seed: dailySeedFor(prefix, date),
    device_id: device,
    instagram,
    ...extra,
  });
  const stored = () => Object.fromEntries(
    query('SELECT instagram, rival_variant FROM daily_wins ORDER BY instagram').map((r) => [r.instagram, r.rival_variant]),
  );
  try {
    const date = '2027-02-10';
    const steven = (device, ig, extra) => win('dailysteven', 'dailysteven:', date, device, ig, extra);
    const cintia = (device, ig, extra) => win('dailycintia', 'dailycintia:', date, device, ig, extra);

    // Valid ids are kept (case and spaces forgiven); anything else is NULL and the win still counts.
    for (const [body, label] of [
      [steven('device-rv-0001', 'rv.steven', { rival_variant: 'aura' }), 'steven aura'],
      [steven('device-rv-0002', 'rv.blasco', { rival_variant: ' BLASCO ' }), 'steven blasco'],
      [cintia('device-rv-0003', 'rv.cintia', { rival_variant: 'pt' }), 'cintia pt'],
      [cintia('device-rv-0004', 'rv.wrong', { rival_variant: 'aura' }), 'a Steven id on Cintia'],
      [cintia('device-rv-0005', 'rv.secret', { rival_variant: 'ev' }), 'ev is never stored'],
      [cintia('device-rv-0006', 'rv.number', { rival_variant: 7 }), 'not a string'],
      [cintia('device-rv-0007', 'rv.none'), 'missing'],
      [goldWin(date, 'device-rv-0008', 'rv.gold', { rival_variant: 'dp' }), 'Gold has no variants'],
      [win('dailyred', 'dailyred:', date, 'device-rv-0009', 'rv.red', { rival_variant: 'new' }), 'Red has no variants'],
    ]) {
      assert.equal((await post('/win', body))[0], 201, label);
    }

    // A retry fills an empty variant in, but never rewrites one already stored.
    assert.equal((await post('/win', cintia('device-rv-0007', 'rv.none', { rival_variant: 'new' })))[0], 200);
    assert.equal((await post('/win', cintia('device-rv-0003', 'rv.cintia', { rival_variant: 'dp' })))[0], 200);
    assert.equal((await post('/win', steven('device-rv-0001', 'rv.steven', { rival_variant: 'blasco' })))[0], 200);

    assert.deepEqual(stored(), {
      'rv.blasco': 'blasco',
      'rv.cintia': 'pt',
      'rv.gold': null,
      'rv.none': 'new',
      'rv.number': null,
      'rv.red': null,
      'rv.secret': null,
      'rv.steven': 'aura',
      'rv.wrong': null,
    });

    for (const path of [
      `/ranking?game=dailycintia&date=${date}`,
      `/ranking?game=dailysteven&date=${date}&sort=turns`,
      '/player/rv.cintia?game=dailycintia',
      `/stats/today?date=${date}`,
    ]) {
      const [status, body] = await call(path);
      assert.equal(status, 200, path);
      bodies.push(body);
    }

    // Daily Cintia event day (2027-01-01): nothing is stored, whatever the client says, and the
    // badge still comes from the seed alone.
    clock.set('2027-01-01T12:00:00Z');
    const eventDay = '2027-01-01';
    const ev = (device, ig, variant) => win('dailycintia', 'dailycintia:', eventDay, device, ig, { rival_variant: variant });
    const [evStatus, evBody] = await post('/win', ev('device-ev-0001', 'ev.one', 'ev'));
    assert.equal(evStatus, 201);
    assert.equal(evBody.event_cleared, true);
    assert.equal((await post('/win', ev('device-ev-0002', 'ev.two', 'dp')))[0], 201);
    assert.equal((await post('/win', ev('device-ev-0001', 'ev.one', 'pt')))[0], 200, 'a retry cannot fill it in either');
    assert.deepEqual(
      query(`SELECT rival_variant FROM daily_wins WHERE play_date = '${eventDay}'`),
      [{ rival_variant: null }, { rival_variant: null }],
    );

    // No public answer carries the field or its ids.
    for (const path of [
      `/ranking?game=dailycintia&date=${eventDay}`,
      '/ranking/all',
      '/ranking/all?game=dailycintia',
      '/ranking/all?game=dailycintia&sort=turns',
      '/player/ev.one',
      `/stats/today?date=${eventDay}`,
      '/stats/pokemon?game=dailycintia',
    ]) {
      const [status, body] = await call(path);
      assert.equal(status, 200, path);
      bodies.push(body);
    }
    const [, player] = await call('/player/ev.one');
    assert.deepEqual(player.badges, ['cintia-event']);
    const all = JSON.stringify(bodies);
    assert.ok(!all.includes('rival_variant'), 'the field is never returned');
    for (const id of ['ev', 'dp', 'pt', 'new', 'aura', 'blasco']) assert.ok(!all.includes(`"${id}"`), id);
  } finally {
    clock.restore();
    close();
  }
});
