/* scripts/admin-equipos.mjs for real, against a throwaway local D1 and a made-up bank. No Cloudflare
 * token and a throwaway HOME, so nothing here can reach an account. */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const script = join(root, 'scripts', 'admin-equipos.mjs');
const wrangler = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const FILES = [
  'rooms/red/tests/golden/red-daily.json', 'rooms/gold/tests/golden/gold-daily.json',
  'rooms/steven/_legacy/tests/golden/steven-daily.json', 'rooms/cintia/_legacy/tests/golden/cintia-daily.json',
];
// Species first, then fields the script must not care about. Unsorted on purpose.
const team = (first) => [5, 4, 3, 2, 1, 0].map((i) => [first + i, [1, 2, 3, 4], 9, 9]);

test('loads the made-up bank locally, only what changes, and compares past days', { timeout: 120_000 }, () => {
  const temp = mkdtempSync(join(tmpdir(), 'admin-equipos-test-'));
  try {
    const bank = join(temp, 'bank');
    const state = join(temp, 'state');
    const env = { ...process.env, HOME: temp, XDG_CONFIG_HOME: temp, CLOUDFLARE_API_TOKEN: '', WRANGLER_SEND_METRICS: 'false' };
    const git = (...args) => execFileSync('git', ['-C', bank, '-c', 'user.name=t', '-c', 'user.email=t@invalid', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' });
    const save = (days) => {
      for (const file of FILES) {
        mkdirSync(dirname(join(bank, file)), { recursive: true });
        writeFileSync(join(bank, file), JSON.stringify({ fechas: days.map(([fecha, first]) => ({ fecha, equipo: team(first), otro: 'x' })) }));
      }
      git('add', '.');
      git('commit', '-qm', 'bank');
    };
    mkdirSync(bank, { recursive: true });
    git('init', '-q');
    const d1 = (...args) => execFileSync(process.execPath, [wrangler, 'd1', ...args, '--local', '--persist-to', state], { cwd: root, env: { ...env, CI: '1' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    d1('migrations', 'apply', 'hortelanos-daily-ranking');
    const admin = (...args) => spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8', input: '' });
    const load = () => admin('--banco', bank, '--ref', 'HEAD', '--persist-to', state);
    const sqlFolders = () => readdirSync(tmpdir()).filter((f) => /^admin-equipos-(?!test-)/.test(f));
    const before = sqlFolders();

    save([['2020-01-01', 10], ['2020-01-02', 20]]);
    const first = load();
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /8 días en el banco, 8 filas escritas/);
    assert.doesNotMatch(first.stdout, /\[10,/, 'teams are not printed');
    assert.match(load().stdout, /0 filas escritas/);
    save([['2020-01-01', 10], ['2020-01-02', 30]]);
    assert.match(load().stdout, /4 filas escritas/);
    assert.deepEqual(sqlFolders(), before, 'the .sql is deleted');

    const file = join(temp, 'sent.sql');
    writeFileSync(file, `INSERT INTO day_teams (game_id, play_date, species, reports) VALUES
      ('dailygold', '2020-01-01', '[10,11,12,13,14,15]', 3), ('dailygold', '2020-01-01', '[1,1,1,1,1,1]', 1),
      ('dailygold', '2020-01-02', '[2,2,2,2,2,2]', 1);`);
    d1('execute', 'hortelanos-daily-ranking', '--file', file);
    const checked = admin('--comprobar', '--persist-to', state);
    assert.equal(checked.status, 0, checked.stderr);
    assert.match(checked.stdout, /cuadran 1 de 2 días pasados/);
    assert.match(checked.stdout, /dailygold 2020-01-02/);
    assert.doesNotMatch(checked.stdout, /\[\d/);

    // Broken banks stop before writing anything.
    for (const days of [[['2020-01-01', 10], ['2020-01-03', 20]], [['2020-01-01', 10], ['2020-01-01', 10]], [['2020-01-01', 2000]]]) {
      save(days);
      const bad = load();
      assert.equal(bad.status, 1);
      assert.equal(bad.stdout, '');
    }
    // Production is never touched without saying so.
    for (const args of [['--remote'], ['--remote', '--confirm', 'si']]) {
      const refused = admin('--banco', bank, '--ref', 'HEAD', ...args);
      assert.equal(refused.status, 1);
      assert.match(refused.stderr, /PRODUCCIÓN/);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
