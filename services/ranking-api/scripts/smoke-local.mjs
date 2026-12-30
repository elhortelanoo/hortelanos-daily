#!/usr/bin/env node
/**
 * Smoke test against `wrangler dev --local` (real workerd + local D1, real concurrency), which
 * the node:sqlite harness in test/ cannot give: there every batch runs one after another.
 *
 *   npm run db:migrate:local && npx wrangler dev --local --port 8799
 *   npm run smoke:local -- http://127.0.0.1:8799
 *
 * ONLY localhost: any other host is refused, so it can never write test data to production.
 * Every run uses fresh random device ids and handles, so it can be repeated on the same D1.
 * It leaves fights and one win in that local D1, and takes about half a minute.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { expectedSeed } from '../src/seed.js';

const base = new URL(process.argv[2] || 'http://127.0.0.1:8787');
if (!['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) {
  console.error(`Solo contra wrangler dev en local (localhost / 127.0.0.1). Recibido: ${base.host}`);
  process.exit(1);
}

const run = randomBytes(4).toString('hex');
const device = (name) => `smoke-${name}-${run}`;
const [ipA, ipB] = randomBytes(2);
let ipCounter = 0;
/**
 * One request; each gets its own private address (random per run) so the soft per-IP limits
 * (5 claims a minute) do not trip when the script is run several times in a row.
 */
async function call(path, body, ip = `10.${ipA}.${ipB}.${(ipCounter += 1) % 250}`) {
  const response = await fetch(new URL(path, base), {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return [response.status, json];
}

const checks = [];
async function check(name, fn) {
  try {
    await fn();
    checks.push(`ok    ${name}`);
  } catch (err) {
    checks.push(`FALLO ${name}: ${err.message}`);
  }
}

await check('/health', async () => {
  const [status, body] = await call('/health');
  assert.equal(status, 200);
  assert.equal(body.ok, true);
});

const today = new Date().toISOString().slice(0, 10);
for (const game of ['dailygold', 'dailyred', 'dailysteven', 'dailycintia']) {
  const path = `/ranking?game=${game}&date=${today}`;
  await check(path, async () => assert.equal((await call(path))[0], 200));
}
for (const path of ['/stats/today', '/stats/pokemon?game=dailygold', '/ranking/all?game=dailygold&sort=turns', '/poll/current']) {
  await check(path, async () => assert.equal((await call(path))[0], 200));
}

const handle = `smoke.${run}`;
const OLD = device('old');
let code;
await check('identity + transfer start', async () => {
  assert.equal((await call('/identity', { device_id: OLD, instagram: handle }))[0], 201);
  const [status, body] = await call('/identity/transfer/start', { device_id: OLD });
  assert.equal(status, 201, JSON.stringify(body));
  code = body.code;
});

let winner;
await check('4 PCs claim the same code at once: exactly one wins', async () => {
  const claimers = [1, 2, 3, 4].map((n) => device(`new${n}`));
  const answers = await Promise.all(claimers.map((d) => call('/identity/transfer/claim', { device_id: d, code })));
  const statuses = answers.map(([s]) => s).sort();
  assert.deepEqual(statuses, [200, 400, 400, 400], JSON.stringify(answers));
  for (const [s, body] of answers) if (s !== 200) assert.equal(body.error, 'invalid_code');
  winner = claimers[answers.findIndex(([s]) => s === 200)];
  assert.equal(answers.find(([s]) => s === 200)[1].instagram, handle);
});

await check('the winner retries (lost answer): same identity, already: true', async () => {
  const [status, body] = await call('/identity/transfer/claim', { device_id: winner, code });
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.already, true);
  assert.equal(body.instagram, handle);
});

await check('the old PC is told its @ moved', async () => {
  const [status, body] = await call('/identity', { device_id: OLD, instagram: handle });
  assert.equal(status, 409);
  assert.equal(body.error, 'identity_transferred');
});

await check('one PC sends the same claim 3 times at once: all answered 200, moved once', async () => {
  const [, started] = await call('/identity/transfer/start', { device_id: winner });
  const target = device('again');
  const answers = await Promise.all([1, 2, 3].map(() => call('/identity/transfer/claim', { device_id: target, code: started.code })));
  assert.deepEqual(answers.map(([s]) => s), [200, 200, 200], JSON.stringify(answers));
  assert.equal(answers.filter(([, b]) => b.already === true).length, 2, JSON.stringify(answers));
});

await check('no answer carries a device id', async () => {
  const [, player] = await call(`/player/${encodeURIComponent(handle)}`);
  assert.ok(!JSON.stringify(player).includes(`-${run}`));
});

/* Fights. The last check sends a real win to the LOCAL D1 (and waits the 30 s a fight needs). */
const fight = (name, extra = {}) => ({
  game_id: 'dailygold',
  play_date: today,
  seed: expectedSeed('dailygold', today),
  mode: 'daily',
  device_id: device(name),
  attempt_id: `try-${name}-${run}`,
  ...extra,
});
const lose = async (name) => {
  assert.equal((await call('/attempt', fight(name)))[0], 201);
  const [status, body] = await call('/attempt/finish', fight(name, { result: 'lost', rivals_down: 2, turns: 20 }));
  assert.equal(status, 200, JSON.stringify(body));
  return body.day;
};

await check('attempt → finish, repeated: counted once', async () => {
  const first = await lose('lose1');
  const [status, body] = await call('/attempt/finish', fight('lose1', { result: 'left' }));
  assert.equal(status, 200);
  assert.equal(body.already, true);
  assert.equal(body.result, 'lost');
  assert.deepEqual([body.day.wins, body.day.fights], [first.wins, first.fights]);
});

const champion = `smoke.w.${run}`;
let before;
await check('5 identical /attempt at once: one new, one fight', async () => {
  before = await lose('before');
  const answers = await Promise.all([1, 2, 3, 4, 5].map(() => call('/attempt', fight('champ', { instagram: champion }))));
  assert.deepEqual(answers.map(([s]) => s).sort(), [200, 200, 200, 200, 201], JSON.stringify(answers));
});

await check('attempt → win before 30 s: too_soon', async () => {
  const [status, body] = await call('/win', { ...fight('champ'), instagram: champion, turns: 33 });
  assert.equal(status, 409, JSON.stringify(body));
  assert.equal(body.error, 'too_soon');
  assert.ok(body.retry_in > 0 && body.retry_in <= 30);
});

console.log('Esperando 31 s para que el combate pueda ganarse…');
await new Promise((resolve) => setTimeout(resolve, 31_000));

await check('5 identical /win at once: one victory, one sum', async () => {
  const answers = await Promise.all([1, 2, 3, 4, 5].map(() => call('/win', { ...fight('champ'), instagram: champion, turns: 33 })));
  assert.deepEqual(answers.map(([s]) => s).sort(), [200, 200, 200, 200, 201], JSON.stringify(answers.map(([s, b]) => [s, b.error])));
  const [, board] = await call(`/ranking?game=dailygold&date=${today}`);
  assert.equal(board.entries.filter((e) => e.instagram === champion).length, 1);
  const after = await lose('after');
  // Since `before`: the win and two more fights (champ and after), exactly once each.
  assert.equal(after.wins, before.wins + 1);
  assert.equal(after.fights, before.fights + 2);
});

await check('/marcador and /horte', async () => {
  const [status, body] = await call(`/marcador?date=${today}`);
  assert.equal(status, 200, JSON.stringify(body));
  assert.ok(body.games.dailygold.players >= 1 && body.games.dailygold.rivals >= 3);
  assert.ok(!JSON.stringify(body).includes(run));
  assert.equal((await call(`/horte?game=dailygold&date=${today}`))[0], 200);
});

console.log(checks.join('\n'));
const failed = checks.filter((c) => c.startsWith('FALLO')).length;
console.log(failed ? `\n${failed} comprobación(es) fallida(s).` : '\nTodo bien.');
process.exit(failed ? 1 : 0);
