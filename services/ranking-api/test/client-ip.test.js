// clientIp: the forwarding Worker of the Cloudflare handover (docs/TRASPASO-CLOUDFLARE.md).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clientIp } from '../src/client-ip.js';

const req = (headers) => new Request('https://ranking.test/health', { headers });
const SECRET = 'a'.repeat(64);

test('clientIp: without PROXY_SECRET only cf-connecting-ip counts', () => {
  const r = req({ 'cf-connecting-ip': '203.0.113.1', 'x-hortelano-proxy': SECRET, 'x-hortelano-client-ip': '198.51.100.9' });
  assert.equal(clientIp(r, {}), '203.0.113.1');
  assert.equal(clientIp(r, undefined), '203.0.113.1');
  assert.equal(clientIp(req({ 'x-forwarded-for': '198.51.100.2, 10.0.0.1' }), {}), '198.51.100.2');
  assert.equal(clientIp(req({}), {}), 'unknown');
});

test('clientIp: the forwarded IP is trusted only with the right secret', () => {
  const env = { PROXY_SECRET: SECRET };
  const proxied = req({ 'cf-connecting-ip': '203.0.113.1', 'x-hortelano-proxy': SECRET, 'x-hortelano-client-ip': '198.51.100.9' });
  assert.equal(clientIp(proxied, env), '198.51.100.9');
  // Wrong secret, missing secret or empty forwarded IP: back to cf-connecting-ip.
  const wrong = req({ 'cf-connecting-ip': '203.0.113.1', 'x-hortelano-proxy': 'b'.repeat(64), 'x-hortelano-client-ip': '198.51.100.9' });
  assert.equal(clientIp(wrong, env), '203.0.113.1');
  const short = req({ 'cf-connecting-ip': '203.0.113.1', 'x-hortelano-proxy': 'a', 'x-hortelano-client-ip': '198.51.100.9' });
  assert.equal(clientIp(short, env), '203.0.113.1');
  const noSecret = req({ 'cf-connecting-ip': '203.0.113.1', 'x-hortelano-client-ip': '198.51.100.9' });
  assert.equal(clientIp(noSecret, env), '203.0.113.1');
  const empty = req({ 'cf-connecting-ip': '203.0.113.1', 'x-hortelano-proxy': SECRET, 'x-hortelano-client-ip': ' ' });
  assert.equal(clientIp(empty, env), '203.0.113.1');
});
