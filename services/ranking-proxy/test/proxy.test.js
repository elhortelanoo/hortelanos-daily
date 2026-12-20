import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import proxy from '../src/index.js';

const env = { TARGET: 'https://new.example.workers.dev', PROXY_SECRET: 's'.repeat(64) };
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function capture() {
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), init });
    return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return seen;
}

test('GET keeps path and query, and signs the player IP', async () => {
  const seen = capture();
  const res = await proxy.fetch(new Request('https://old.example.workers.dev/ranking?game=dailygold&date=2027-01-01', {
    headers: { 'cf-connecting-ip': '203.0.113.5', origin: 'tauri://localhost', 'x-hortelano-client-ip': '6.6.6.6' },
  }), env);
  assert.equal(res.status, 200);
  assert.equal(seen[0].url, 'https://new.example.workers.dev/ranking?game=dailygold&date=2027-01-01');
  const h = seen[0].init.headers;
  assert.equal(h.get('x-hortelano-client-ip'), '203.0.113.5');
  assert.equal(h.get('x-hortelano-proxy'), env.PROXY_SECRET);
  assert.equal(h.get('origin'), 'tauri://localhost');
  assert.equal(h.get('host'), null);
  assert.equal(seen[0].init.body, undefined);
});

test('POST forwards the body', async () => {
  const seen = capture();
  await proxy.fetch(new Request('https://old.example.workers.dev/win', {
    method: 'POST', body: '{"a":1}', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.5' },
  }), env);
  assert.equal(seen[0].init.method, 'POST');
  assert.equal(await new Response(seen[0].init.body).text(), '{"a":1}');
});

test('without TARGET or PROXY_SECRET it answers 503 and forwards nothing', async () => {
  const seen = capture();
  const res = await proxy.fetch(new Request('https://old.example.workers.dev/health'), { TARGET: env.TARGET });
  assert.equal(res.status, 503);
  assert.equal(seen.length, 0);
});
