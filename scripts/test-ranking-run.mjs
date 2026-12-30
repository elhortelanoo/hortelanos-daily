// Las piezas sin DOM de la pantalla de juego: cuándo se pide el @, cuántas veces se pregunta «¿ya has
// jugado?», qué se hace al acabar un combate y al volver a abrir, y el texto de cada aviso.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ASK_KEY, createAskMemory, createCheckMemo, shouldAskHandle } from '../runner/ranking-gate.js';
import { createFightTracker } from '../runner/ranking-fight.js';
import { noticeText } from '../shared/attempt-notices.js';

function storage() {
  const data = new Map();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, String(v)) };
}

test('pedir el @: daily con ranking, sin @, una vez al día entre los cuatro', () => {
  const store = storage();
  const base = { date: '2026-12-30', mode: 'daily', practice: false, ranked: true, handle: '', declined: false, memory: createAskMemory(() => store) };
  assert.equal(shouldAskHandle(base), true);
  for (const off of [{ practice: true }, { mode: 'lloron' }, { ranked: false }, { handle: 'yo' }, { declined: true }]) {
    assert.equal(shouldAskHandle({ ...base, ...off }), false, JSON.stringify(off));
  }
  base.memory.shown('2026-12-30');
  assert.equal(store.data.get(ASK_KEY), '2026-12-30');
  assert.equal(shouldAskHandle({ ...base, memory: createAskMemory(() => store) }), false, 'otro daily, el mismo día');
  assert.equal(shouldAskHandle({ ...base, date: '2026-12-31' }), true);
  base.memory.never();
  assert.equal(shouldAskHandle({ ...base, date: '2026-12-31' }), false);
});

test('pedir el @ sin almacenamiento: no se repite sin recargar', () => {
  const memory = createAskMemory(() => { throw new Error('bloqueado'); });
  assert.equal(memory.due('2026-12-30'), true);
  memory.shown('2026-12-30');
  assert.equal(memory.due('2026-12-30'), false);
});

test('check: no se repite en 60 s, «ya jugado» no caduca y no espera para contestar', async () => {
  let calls = 0;
  let answer = 'ok';
  let t = 1000;
  const store = storage();
  const deps = { check: async () => { calls += 1; return answer; }, handleOf: () => 'yo', storage: store, now: () => t };
  const fight = { gameId: 'dailygold', date: '2026-12-30', mode: 'daily' };
  const memo = createCheckMemo(deps);
  const first = memo.ask(fight);
  assert.equal(memo.known(fight), null, 'aún sin respuesta');
  void memo.ask(fight);
  assert.equal(await first, 'ok');
  assert.equal(calls, 1);
  t += 59_000;
  await createCheckMemo(deps).ask(fight);
  assert.equal(calls, 1, 'tampoco al recargar');
  t += 2000;
  answer = 'already_played';
  await memo.ask(fight);
  assert.equal(calls, 2);
  t += 3600_000;
  await memo.ask(fight);
  assert.equal(calls, 2);
  assert.equal(memo.known(fight), 'already_played');
  assert.equal(await createCheckMemo({ ...deps, handleOf: () => '' }).ask(fight), 'unknown');
  assert.equal(calls, 2);
});

function fakeAttempts(log, entries = {}) {
  return {
    begin: (f) => { log.push(['begin', f.mode]); },
    mark: (f) => { log.push(['mark', f.outcome]); },
    finish: async (f) => { log.push(['finish', f.outcome, f.turns ?? null, f.team ?? null]); return {}; },
    peek: ({ date, mode }) => entries[`${date}|${mode}`] ?? null,
    settleLeft: async ({ date, mode }) => { log.push(['settleLeft', date, mode]); },
    flush: async () => { log.push(['flush']); },
  };
}

test('acabar: marca, apunta, y envía una vez con los datos', async () => {
  const log = [];
  const tracker = createFightTracker({
    attempts: fakeAttempts(log),
    gameId: 'dailygold',
    seedFor: () => 1,
    recorder: () => ({
      fightData: async () => { log.push(['fightData']); return { turns: 7, aliveCount: 2, rivals: 6 }; },
      winData: async () => ({ turns: null, aliveCount: null, rivals: null, team: [1, 2, 3, 4, 5, 6] }),
    }),
  });
  tracker.started('2026-12-30', 'daily');
  tracker.started('2026-12-30', 'daily');
  const done = tracker.ended('2026-12-30', 'daily', 'won', () => log.push(['record']));
  await tracker.ended('2026-12-30', 'daily', 'won', () => log.push(['record']));
  await done;
  assert.deepEqual(log.map((l) => l[0]), ['begin', 'mark', 'record', 'fightData', 'record', 'finish']);
  assert.deepEqual(log.at(-1), ['finish', 'won', 7, [1, 2, 3, 4, 5, 6]]);
});

test('abrir: completa lo marcado, da por abandonado lo abierto y reintenta', async () => {
  const log = [];
  const entries = {
    '2026-12-30|daily': { result: { outcome: 'won', partial: true }, done: null },
    '2026-12-30|lloron': { result: null, done: null },
    '2026-12-29|daily': { result: { outcome: 'lost' }, done: null },
    '2026-12-29|lloron': { result: null, done: {} },
  };
  const tracker = createFightTracker({ attempts: fakeAttempts(log, entries), gameId: 'dailygold', seedFor: () => 1, recorder: () => null });
  await tracker.boot('2026-12-30');
  assert.deepEqual(log, [['finish', 'won', null, null], ['settleLeft', '2026-12-30', 'lloron'], ['flush']]);
});

test('avisos: cada código visible tiene texto', () => {
  const say = (code, extra = {}) => noticeText({ code, mode: 'daily', date: '2026-12-30', ...extra })?.text ?? null;
  for (const code of ['already_played', 'attempt_missing', 'attempt_anonymous', 'attempt_closed', 'attempt_required', 'seed_mismatch', 'invalid_date', 'instagram_required', 'instagram_taken', 'handle_released', 'identity_transferred', 'rename_limit', 'handle_locked_today']) {
    const text = say(code, { outcome: 'won' });
    assert.ok(text && !text.includes('marcador.'), `${code}: ${text}`);
  }
  assert.match(say('attempt_missing', { outcome: 'lost' }), /marcador/);
  assert.match(say('already_played', { mode: 'lloron' }), /marcador/);
  assert.match(say('instagram_taken'), /Este combate cuenta sin tu @/);
  assert.match(say('rename_limit', { outcome: 'won' }), /volverá a intentar/);
  assert.equal(say('expired', { outcome: 'lost' }), null);
  assert.equal(say('resolved', { outcome: 'lost', result: { sent: true } }), null);
  assert.match(say('resolved', { outcome: 'won', result: { sent: true, ranked: true } }), /ya está en el ranking/);
  assert.equal(say('resolved', { outcome: 'won', result: { sent: false, error: 'attempt_missing' } }), null);
});
