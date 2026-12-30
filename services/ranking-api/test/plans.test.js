// Every new query reads through a key or an index (rows read is what Workers Free counts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY, NOON, fight, pc, win } from './fights.js';
import { createHarness, freezeClock } from './harness.js';

test('fights, scoreboard, Horte, rename, transfer and cleanup never read a whole table', async () => {
  const clock = freezeClock(NOON);
  const { call, exec, plan, sqlLog, close } = createHarness();
  try {
    await call('/identity', { device_id: pc('r'), instagram: 'renamer' });
    sqlLog.length = 0;
    exec(`INSERT INTO attempt_quota (day, n) VALUES ('${DAY}', 24)`);
    await call('/attempt', fight('h', { instagram: 'elhortelanoo' }));
    await call('/attempt', fight('a', { instagram: 'ana' }));
    await call('/attempt', fight('b'));
    await call('/attempt', fight('b', { check: true, attempt_id: 'try-other-000', device_id: pc('z'), instagram: 'ana' }));
    await call('/attempt/finish', fight('b', { result: 'lost' }));
    await call('/attempt/finish', fight('h', { result: 'lost' }));
    clock.set(`${DAY}T12:01:00Z`);
    await call('/win', win('a', 'ana', { turns: 30 }));
    await call('/win', win('a', 'ana'));
    await call(`/ranking?game=dailygold&date=${DAY}`);
    await call('/identity', { device_id: pc('r'), instagram: 'renamed' });
    const [, code] = await call('/identity/transfer/start', { device_id: pc('r') });
    assert.equal((await call('/identity/transfer/claim', { device_id: pc('new'), code: code.code }))[0], 200);
    await call('/win', win('gone', 'ana', { attempt_id: 'try-gone-0000' }));
    await call(`/marcador?date=${DAY}`);
    clock.set(`${DAY}T23:30:00Z`);
    assert.equal((await call(`/horte?game=dailygold&date=${DAY}`))[1].published, true);

    const fresh = /\b(attempts|attempt_quota|battle_counters|horte_days)\b/;
    const checked = [...new Set(sqlLog)].filter((sql) => fresh.test(sql));
    for (const wanted of [/DELETE FROM attempts WHERE \(game_id/, /UPDATE OR IGNORE attempts INDEXED BY uq_attempts_instagram SET instagram/,
      /UPDATE OR IGNORE attempts SET device_id/, /FROM attempts INDEXED BY uq_attempts_instagram/,
      /INSERT INTO battle_counters/, /SELECT COUNT\(\*\) AS n FROM attempts/, /UPDATE horte_days SET settled_token/, /AND instagram = \?3 AND attempt_id = \?4/]) {
      assert.ok(checked.some((sql) => wanted.test(sql)), `captured: ${wanted}`);
    }
    for (const sql of checked) {
      const detail = plan(sql).join(' ; ');
      assert.doesNotMatch(detail, /SCAN (?!CONSTANT)/, `${sql}\n→ ${detail}`);
    }
    const rename = checked.find((sql) => /SET instagram = \?1/.test(sql) && /attempts/.test(sql));
    assert.match(plan(rename).join(' ; '), /uq_attempts_instagram \(.*instagram=\?\)/);
    const pending = checked.find((sql) => /FROM horte_days INDEXED BY idx_horte_unsettled/.test(sql));
    assert.match(plan(pending).join(' ; '), /SEARCH horte_days USING (COVERING )?INDEX idx_horte_unsettled \(play_date<\?\)/);
    const open = checked.find((sql) => /GROUP BY play_date, game_id, mode/.test(sql));
    assert.match(plan(open).join(' ; '), /SEARCH attempts USING (COVERING )?INDEX idx_attempts_open \(opened_at>\?\)/);
  } finally {
    clock.restore();
    close();
  }
});
