import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHarness, freezeClock } from './harness.js';

/* scripts/admin-transfer.mjs in dry run: no PATH, a throwaway HOME and no Cloudflare token, so even
 * a broken dry run cannot reach an account. The SQL it would send runs on the in-memory database. */
const script = fileURLToPath(new URL('../scripts/admin-transfer.mjs', import.meta.url));
function admin(args) {
  const home = mkdtempSync(join(tmpdir(), 'admin-transfer-test-'));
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

test('admin code: 24 hours, one use, cancels the previous one, and moves that @ only', async () => {
  const { call, exec, query, close } = createHarness();
  const start = Date.now();
  const clock = freezeClock(new Date(start).toISOString());
  try {
    const OLD = 'lost-pc-000001';
    await call('/identity', { device_id: OLD, instagram: 'perdido' });
    await call('/identity', { device_id: 'other-pc-00001', instagram: 'ajeno' });
    const [, own] = await call('/identity/transfer/start', { device_id: OLD });

    const first = admin(['@Perdido', '--local']);
    const second = admin(['perdido']);
    assert.ok(first.run.argv.includes('--local') && second.run.argv.includes('--local'), 'local by default');
    assert.ok(!first.sql.includes(first.run.code), 'only the hash is sent');
    exec(first.sql);
    exec(second.sql);
    for (const code of [own.code, first.run.code]) {
      assert.deepEqual(await call('/identity/transfer/claim', { device_id: 'new-pc-0000001', code }), [400, { error: 'invalid_code' }]);
    }
    clock.set(new Date(start + 23.9 * 3_600_000).toISOString());
    const [status, body] = await call('/identity/transfer/claim', { device_id: 'new-pc-0000001', code: second.run.code });
    assert.deepEqual([status, body.instagram], [200, 'perdido']);
    assert.deepEqual(await call('/identity/transfer/claim', { device_id: 'late-pc-000001', code: second.run.code }), [400, { error: 'invalid_code' }]);
    assert.deepEqual(query(`SELECT device_id FROM device_identities WHERE instagram = 'ajeno'`), [{ device_id: 'other-pc-00001' }]);

    const third = admin(['ajeno']);
    exec(third.sql);
    clock.set(new Date(Date.now() + 25 * 3_600_000).toISOString());
    assert.deepEqual(await call('/identity/transfer/claim', { device_id: 'late-pc-000001', code: third.run.code }), [400, { error: 'invalid_code' }], 'expired');

    const rows = query('SELECT COUNT(*) AS n FROM identity_transfers');
    exec(admin(['nadie']).sql);
    assert.deepEqual(query('SELECT COUNT(*) AS n FROM identity_transfers'), rows, 'an unknown @ creates nothing');
  } finally {
    clock.restore();
    close();
  }
});

test('admin code: production needs a confirmation, and bad input runs nothing', () => {
  for (const args of [['perdido', '--remote'], ['perdido', '--remote', '--confirm', 'otro'], ['perdido', '--remote', '--confirm']]) {
    const refused = admin(args);
    assert.equal(refused.status, 1, args.join(' '));
    assert.match(refused.stderr, /PRODUCCIÓN/);
    assert.equal(refused.run, null);
  }
  for (const args of [[], ["a' OR '1'='1"], ['uno', 'dos'], ['uno', '--remoto'], ['uno', '--local', '--remote', '--confirm', 'uno']]) {
    const bad = admin(args);
    assert.equal(bad.status, 1, args.join(' '));
    assert.equal(bad.run, null);
  }
  const ok = admin(['perdido', '--remote', '--confirm', '@perdido']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(ok.run.argv.includes('--remote'));
});
