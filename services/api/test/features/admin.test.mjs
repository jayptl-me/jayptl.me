// The export and the /admin page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from '../helpers/boot.mjs';

test('export needs the admin secret, not the scheduler key, and returns views and bookings', async () => {
  const t = await boot();
  await t.call('POST', '/v1/hit', { body: { path: '/about' } });
  assert.equal((await t.call('GET', '/v1/export')).status, 401);
  assert.equal((await t.call('GET', '/v1/export', { token: 'tick-secret' })).status, 401, 'the scheduler key cannot read guest data');
  const r = await t.call('GET', '/v1/export', { token: 'admin-secret' });
  assert.equal(r.status, 200);
  assert.equal(r.body.views.paths['/about'], 1);
  assert.ok(Array.isArray(r.body.bookings));
  await t.close();
});

test('admin page is served with a strict CSP and no inline script', async () => {
  const t = await boot();
  const page = await t.call('GET', '/admin');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
  assert.ok(!/<script>/.test(page.body), 'no inline scripts');
  assert.match(page.body, /noindex/);
  await t.close();
});

test('ip-check shows the owner what each address header says, behind the admin key only', async () => {
  const t = await boot();
  assert.equal((await t.call('GET', '/v1/admin/ip-check')).status, 401);
  const r = await t.call('GET', '/v1/admin/ip-check', { token: 'admin-secret', ip: '1.2.3.4, 203.0.113.7', headers: { 'CF-Connecting-IP': '198.51.100.1' } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, {
    trustEdge: false,
    forwardedHops: 1,
    used: '203.0.113.7',
    edgeHeader: '198.51.100.1',
    forwardedFor: ['1.2.3.4', '203.0.113.7']
  });
  await t.close();
});

test('export reads views, bookings and playing concurrently', async () => {
  const t = await boot();
  await t.call('POST', '/v1/hit', { body: { path: '/about' } });
  const delayMs = 80;
  let inFlight = 0;
  let maxInFlight = 0;

  const track = async (fn) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      await new Promise((r) => setTimeout(r, delayMs));
      return await fn();
    } finally {
      inFlight--;
    }
  };

  const origPipeline = t.redis.pipeline;
  t.redis.pipeline = async (list) => {
    if (list[0]?.[0] === 'HGETALL' && list[0]?.[1] === 'v:paths') return track(() => origPipeline(list));
    return origPipeline(list);
  };

  const origCommand = t.redis.command;
  t.redis.command = async (args) => {
    if (args[0] === 'ZRANGEBYSCORE' || (args[0] === 'GET' && args[1] === 'play:manual')) {
      return track(() => origCommand(args));
    }
    return origCommand(args);
  };

  const started = performance.now();
  const r = await t.call('GET', '/v1/export', { token: 'admin-secret' });
  const elapsed = performance.now() - started;

  assert.equal(r.status, 200);
  assert.equal(r.body.views.paths['/about'], 1);
  assert.ok(Array.isArray(r.body.bookings));
  assert.equal(r.body.playing, null);
  assert.equal(maxInFlight, 3, 'all three export store reads overlap in flight');
  assert.ok(elapsed < delayMs * 2.5, `expected parallel latency < ${delayMs * 2.5}ms, got ${elapsed.toFixed(1)}ms`);
  await t.close();
});
