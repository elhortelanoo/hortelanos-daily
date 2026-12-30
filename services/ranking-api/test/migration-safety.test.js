import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { NOW, dataSql, requests } from './fixtures/migration-cases.mjs';
import { createHarness, freezeClock } from './harness.js';

/* Migration 0011 over data written by the previous Worker: no stored win changes, and every ranking
 * answer stays byte for byte what that Worker gave (fixtures/record-migration-answers.mjs). */
const expected = JSON.parse(readFileSync(new URL('./fixtures/migration-answers.json', import.meta.url), 'utf8'));
const COLUMNS = 'id, game_id, play_date, seed, instagram, device_id, won_at, alive_count, turns, rival_variant';

test('0011 keeps every win and every ranking answer as it was', async () => {
  const clock = freezeClock(NOW);
  const { exec, query, text, migrate, close } = createHarness({}, { upTo: 10 });
  try {
    exec(dataSql());
    const tables = ['daily_wins', 'device_identities', 'released_handles', 'event_clears', 'device_avatars', 'votes', 'day_teams'];
    const dump = () => tables.map((t) => query(`SELECT ${t === 'daily_wins' ? COLUMNS : '*'} FROM ${t} ORDER BY rowid`));
    const before = dump();
    assert.ok(before[0].length > 50);
    assert.ok(before[0].some((w) => w.turns === null) && before[0].some((w) => w.turns !== null));
    assert.ok(before[0].some((w) => w.instagram === 'elhortelanoo' && w.play_date === NOW.slice(0, 10)));

    migrate();
    assert.deepEqual(dump(), before);
    assert.deepEqual(query('SELECT COUNT(*) AS n FROM daily_wins WHERE verified IS NOT NULL'), [{ n: 0 }]);

    assert.deepEqual(Object.keys(expected), requests(), 'fixture out of date: record it again');
    for (const path of requests()) assert.deepEqual(await text(path), expected[path], path);
    // Old wins of @elhortelanoo have no horte_days row: today's stays on the board.
    assert.ok(expected[`/ranking?game=dailygold&date=${NOW.slice(0, 10)}&sort=time`][1].includes('elhortelanoo'));
    assert.deepEqual(dump(), before, 'reading the rankings writes nothing');
  } finally {
    clock.restore();
    close();
  }
});
