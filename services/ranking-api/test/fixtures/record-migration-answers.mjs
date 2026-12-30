/**
 * Records what the PREVIOUS Worker (the one in production before migration 0011) answers over
 * migration-cases.mjs, into migration-answers.json. Run it from services/ranking-api:
 *
 *   node test/fixtures/record-migration-answers.mjs [git-ref]     # default: origin/web
 *
 * The committed fixture was recorded from commit 360fa74. CI has no origin/web, so the test reads
 * the file instead of running git.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHarness, freezeClock } from '../harness.js';
import { NOW, dataSql, requests } from './migration-cases.mjs';

const ref = process.argv[2] || 'origin/web';
const temp = mkdtempSync(join(tmpdir(), 'ranking-previous-'));
try {
  for (const file of ['index.js', 'seed.js', 'client-ip.js', 'streaks.js']) {
    const source = execFileSync('git', ['show', `${ref}:services/ranking-api/src/${file}`], { encoding: 'utf8' });
    writeFileSync(join(temp, file), source);
  }
  writeFileSync(join(temp, 'package.json'), '{"type":"module"}');
  const { default: worker } = await import(pathToFileURL(join(temp, 'index.js')).href);
  const clock = freezeClock(NOW);
  const { exec, text, close } = createHarness({}, { upTo: 10, worker });
  exec(dataSql());
  const answers = {};
  for (const path of requests()) answers[path] = await text(path);
  close();
  clock.restore();
  const commit = execFileSync('git', ['rev-parse', '--short', ref], { encoding: 'utf8' }).trim();
  const lines = Object.entries(answers).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  writeFileSync(fileURLToPath(new URL('./migration-answers.json', import.meta.url)), `{\n${lines.join(',\n')}\n}\n`);
  console.log(`${lines.length} respuestas grabadas de ${ref} (${commit}).`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
