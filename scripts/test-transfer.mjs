// Pasar el @ con un código: el cliente (shared/ranking-client.js) contra el Worker de verdad, en memoria.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const fakeStorage = () => {
  const map = new Map();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k), key: (i) => [...map.keys()][i] ?? null, get length() { return map.size; } };
};
// Cada «sitio» es un navegador: su propio localStorage, y por tanto su propio device_id.
const enter = (site) => { globalThis.localStorage = site; globalThis.sessionStorage = fakeStorage(); };
enter(fakeStorage());
const { createHarness } = await import('../services/ranking-api/test/harness.js');
const server = createHarness();
globalThis.fetch = async (url, options = {}) => {
  const { pathname, search } = new URL(url);
  if (pathname.endsWith('ranking-config.json')) return Response.json({ apiUrl: 'https://ranking.test', games: ['dailygold'] });
  const [status, body] = await server.call(pathname + search, options.body ? JSON.parse(options.body) : undefined);
  return Response.json(body, { status });
};
const client = await import('../shared/ranking-client.js');
const { countdownText, prettyCode } = await import('../shell/transfer-ui.js');

test('ida y vuelta: el sitio antiguo se queda sin el @ y puede traerlo de vuelta', async () => {
  const before = fakeStorage();
  const after = fakeStorage();
  enter(before);
  client.saveInstagram('viajero');
  assert.equal((await client.setIdentity()).ok, true);
  const started = await client.startTransfer();
  assert.equal(started.instagram, 'viajero');
  enter(after);
  assert.deepEqual(await client.claimTransfer(prettyCode(started.code).toLowerCase()), { ok: true, instagram: 'viajero' });
  assert.equal(client.loadInstagram(), 'viajero');
  enter(before);
  assert.equal(client.loadInstagram(), 'viajero', 'aún no se ha enterado');
  assert.equal((await client.setIdentity()).error, 'identity_transferred');
  assert.equal(client.loadInstagram(), '');
  assert.equal(client.takeInstagramMoved(), 'viajero');
  assert.equal(client.takeInstagramMoved(), '', 'se cuenta una vez');
  enter(after);
  const back = await client.startTransfer();
  enter(before);
  assert.equal((await client.claimTransfer(back.code)).instagram, 'viajero');
});

test('errores: sin @, tres códigos al día, sitio ocupado y código inventado', async () => {
  enter(fakeStorage());
  assert.equal((await client.startTransfer()).error, 'identity_required');
  assert.equal((await client.claimTransfer('ZZZZZZZZZZ')).error, 'invalid_code');
  await client.setIdentity({ instagram: 'limite' });
  let last;
  for (let i = 0; i < 3; i += 1) last = await client.startTransfer();
  assert.equal((await client.startTransfer()).error, 'transfer_limit');
  enter(fakeStorage());
  await client.setIdentity({ instagram: 'ocupado' });
  client.saveInstagram('ocupado');
  assert.equal((await client.claimTransfer(last.code)).error, 'device_in_use');
  assert.equal(client.loadInstagram(), 'ocupado');
});

test('cada error tiene su propio texto', () => {
  const errors = ['device_in_use', 'invalid_code', 'transfer_limit', 'identity_required', 'identity_transferred', 'rate_limited', 'network', 'db_unavailable'];
  assert.equal(new Set(errors.map(client.transferErrorMessage)).size, errors.length);
  assert.match(client.identityErrorMessage('identity_transferred'), /se pasó a otro navegador/);
});

test('el código escrito a mano y la cuenta atrás', () => {
  assert.equal(client.normalizeTransferCode(' q5ytp-mqpc3 '), 'Q5YTPMQPC3');
  assert.equal(client.normalizeTransferCode('oil00-00000'), '0110000000');
  for (const bad of ['', 'Q5YTP', 'Q5YTPMQPC33', 'Q5YTPMQPCU']) assert.equal(client.normalizeTransferCode(bad), null);
  assert.deepEqual([600_000, 61_000, 9_001, 0, -5].map(countdownText), ['10:00', '1:01', '0:10', '0:00', '0:00']);
});
