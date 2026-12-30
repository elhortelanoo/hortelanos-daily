// 200 fights sent out of order and repeated: the counters match an independent count.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fight, win } from './fights.js';
import { createHarness, freezeClock } from './harness.js';

const START = Date.parse('2027-02-10T10:00:00Z');

/** Small seeded generator (mulberry32), so a failure can be repeated. */
function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

for (const seed of [1, 20270210, 987654]) {
  test(`200 fights in any order (seed ${seed})`, async () => {
    const next = random(seed);
    const pick = (list) => list[Math.floor(next() * list.length)];
    const clock = freezeClock(new Date(START).toISOString());
    const { call, query, close } = createHarness();
    let now = START;
    try {
      // One fight per (device, daily, day, mode); about half the devices have an @.
      const fights = [];
      for (let device = 0; fights.length < 200; device += 1) {
        const handle = next() < 0.5 ? `p${device}` : null;
        for (const game_id of ['dailygold', 'dailyred']) {
          for (const play_date of ['2027-02-09', '2027-02-10']) {
            for (const mode of ['daily', 'lloron']) {
              if (fights.length < 200 && next() < 0.5) {
                fights.push({ who: `d${device}x`, handle, game_id, play_date, mode, attempt_id: `try-${fights.length}-sim` });
              }
            }
          }
        }
      }

      // The independent count.
      const rows = new Map();
      const row = (f, date) => {
        const key = `${f.game_id}|${date}|${f.mode}`;
        if (!rows.has(key)) rows.set(key, { started: 0, wins: 0, losses: 0, lefts: 0, streak: 0, best_streak: 0, best_turns: null, perfect: 0, newcomers: 0 });
        return rows.get(key);
      };
      const state = new Map(); // fight → { opened_at, result }
      let ranked = 0;
      const people = new Set(); // player, day and mode
      const close_ = (f, result, turns, alive) => {
        state.get(f).result = result;
        for (const r of [row(f, f.play_date), row(f, 'all')]) {
          if (result === 'won') {
            r.wins += 1;
            r.streak = 0;
            if (turns !== null) r.best_turns = r.best_turns === null ? turns : Math.min(r.best_turns, turns);
            if (alive === 6) r.perfect += 1;
          } else {
            r[result === 'lost' ? 'losses' : 'lefts'] += 1;
            r.streak += 1;
            r.best_streak = Math.max(r.best_streak, r.streak);
          }
        }
      };

      /** Sends one request about a fight and checks it against what must happen. */
      async function step(f, kind) {
        const extra = { game_id: f.game_id, play_date: f.play_date, attempt_id: f.attempt_id, mode: f.mode };
        const s = state.get(f);
        const turns = next() < 0.2 ? null : 1 + Math.floor(next() * 90);
        const alive = next() < 0.2 ? null : Math.floor(next() * 7);
        if (kind === 'open') {
          const [status] = await call('/attempt', fight(f.who, { ...extra, ...(f.handle && { instagram: f.handle }) }));
          if (s) assert.equal(status, 200);
          else {
            assert.equal(status, 201);
            state.set(f, { opened_at: now, result: null });
            for (const r of [row(f, f.play_date), row(f, 'all')]) r.started += 1;
            const player = `${f.who}|${f.play_date}|${f.mode}`;
            if (!people.has(player)) row(f, f.play_date).newcomers += 1;
            people.add(player);
          }
        } else if (kind === 'win') {
          const [status, body] = await call('/win', win(f.who, f.handle || 'someone', {
            ...extra, ...(turns !== null && { turns }), ...(alive !== null && { alive_count: alive }),
          }));
          if (!s) assert.equal(body.error, 'attempt_missing');
          else if (f.handle === null) {
            if (s.result === null) close_(f, 'won', turns, alive);
            assert.equal(body.error, s.result === 'won' ? 'attempt_anonymous' : 'attempt_closed');
          } else if (s.saved) assert.equal(body.already, true);
          else if (s.result !== null) assert.equal(body.error, 'attempt_closed');
          else if (now - s.opened_at < 30_000) assert.equal(body.error, 'too_soon');
          else {
            assert.equal(status, 201, JSON.stringify(body));
            close_(f, 'won', turns, alive);
            s.saved = true;
            ranked += 1;
          }
        } else {
          const result = kind === 'stray' ? 'lost' : pick(['lost', 'left', 'won']);
          const [status, body] = await call('/attempt/finish', fight(f.who, {
            ...extra, result, ...(turns !== null && { turns }), ...(alive !== null && { alive_count: alive }),
            ...(kind === 'stray' && { attempt_id: 'not-the-right-one' }),
          }));
          if (!s) assert.equal(body.error, 'attempt_missing');
          else if (kind === 'stray') assert.equal(body.error, 'already_played');
          else if (s.result !== null) assert.deepEqual([body.already, body.result], [true, s.result]);
          else if (result === 'won' && f.mode === 'daily' && f.handle) assert.equal(body.error, 'use_win');
          else {
            assert.equal(status, 200, JSON.stringify(body));
            close_(f, result, turns, alive);
          }
        }
      }

      const queue = [];
      for (const f of fights) {
        const daily = f.mode === 'daily';
        const kinds = ['open', daily ? 'win' : 'finish', 'finish'];
        if (next() < 0.5) kinds.push('open');
        if (next() < 0.5) kinds.push(daily ? 'win' : 'finish');
        if (next() < 0.3) kinds.push('finish');
        if (next() < 0.1) kinds.push('stray');
        for (const kind of kinds) queue.push([f, kind]);
      }
      // Fisher-Yates, but most fights keep their /attempt first (as a real client would).
      for (let i = queue.length - 1; i > 0; i -= 1) {
        const j = Math.floor(next() * (i + 1));
        [queue[i], queue[j]] = [queue[j], queue[i]];
      }
      queue.sort((a, b) => (a[1] === 'open' && next() < 0.8 ? -1 : 0) - (b[1] === 'open' && next() < 0.8 ? -1 : 0));
      for (const [f, kind] of queue) {
        now += Math.floor(next() * 4000);
        clock.set(new Date(now).toISOString());
        await step(f, kind);
      }

      const stored = Object.fromEntries(query('SELECT * FROM battle_counters').map(({ game_id, play_date, mode, ...c }) => [`${game_id}|${play_date}|${mode}`, c]));
      assert.deepEqual(stored, Object.fromEntries(rows));
      assert.equal(query('SELECT COUNT(*) AS n FROM daily_wins')[0].n, ranked);
      assert.equal(query('SELECT n FROM attempt_quota')[0].n, state.size);
      assert.ok(state.size > 150 && ranked > 10, `${state.size} opened, ${ranked} ranked`);

      // Three hours later every fight left open counts for the rival.
      clock.set(new Date(now + 3 * 3_600_000).toISOString());
      const [, marcador] = await call('/marcador?date=2027-02-10');
      for (const [mode, view] of [['daily', marcador], ['lloron', marcador.chill]]) {
        assert.equal(view.today.people, [...people].filter((p) => p.endsWith(`|2027-02-10|${mode}`)).length);
        for (const game of ['dailygold', 'dailyred']) {
          for (const [got, date] of [[view.games[game], '2027-02-10'], [view.all_time.games[game], 'all']]) {
            const r = rows.get(`${game}|${date}|${mode}`);
            assert.deepEqual([got.fights, got.players, got.rivals, got.fighting], [r.started, r.wins, r.started - r.wins, 0]);
          }
        }
      }
    } finally {
      clock.restore();
      close();
    }
  });
}
