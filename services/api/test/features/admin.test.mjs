// The export and the /admin page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, MON_0830_IST } from '../helpers/boot.mjs';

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
  assert.ok(!/<script\s*>/i.test(page.body), 'no inline scripts');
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

test('admin static assets /admin.js and /admin.css return 200 with expected content types', async () => {
  const t = await boot();
  const js = await t.call('GET', '/admin.js');
  assert.equal(js.status, 200);
  assert.equal(js.headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.ok(typeof js.body === 'string' && js.body.length > 0);

  const css = await t.call('GET', '/admin.css');
  assert.equal(css.status, 200);
  assert.equal(css.headers.get('content-type'), 'text/css; charset=utf-8');
  assert.ok(typeof css.body === 'string' && css.body.length > 0);
  await t.close();
});

test('POST /v1/admin/playing rejects wrong secret and missing/blank game without mutating play:manual', async () => {
  const t = await boot();
  const seeded = await t.call('POST', '/v1/admin/playing', {
    token: 'admin-secret',
    body: { game: 'Hollow Knight', platform: 'Steam', now: true }
  });
  assert.equal(seeded.status, 200);
  const before = t.redis.kv.get('play:manual');
  assert.ok(before, 'play:manual is stored');

  // Negative control: wrong secret returns 401 and leaves play:manual unchanged.
  const wrongSecret = await t.call('POST', '/v1/admin/playing', {
    token: 'wrong-secret',
    body: { game: 'Celeste' }
  });
  assert.equal(wrongSecret.status, 401);
  assert.equal(t.redis.kv.get('play:manual'), before);

  // Negative controls: missing, empty, and whitespace-only game return 400 game_required and leave play:manual unchanged.
  for (const body of [{}, { game: '' }, { game: '   \t\n  ' }]) {
    const res = await t.call('POST', '/v1/admin/playing', { token: 'admin-secret', body });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'game_required');
    assert.equal(t.redis.kv.get('play:manual'), before);
  }
  await t.close();
});

test('POST /v1/admin/playing normalizes timestamps, clamps fields, and coerces now to boolean', async () => {
  const t = await boot();
  const clockIso = new Date(MON_0830_IST).toISOString();

  // Valid ISO timestamp with offset is normalized to UTC ISO; fields are trimmed and clamped; now coerced to boolean.
  const longGame = `  ${'G'.repeat(95)}  `;
  const longPlatform = `  ${'P'.repeat(55)}  `;
  const custom = await t.call('POST', '/v1/admin/playing', {
    token: 'admin-secret',
    body: {
      game: longGame,
      platform: longPlatform,
      at: '2026-09-27T12:00:00+02:00',
      now: 1
    }
  });
  assert.equal(custom.status, 200);
  assert.deepEqual(custom.body, {
    game: 'G'.repeat(80),
    platform: 'P'.repeat(40),
    at: '2026-09-27T10:00:00.000Z',
    now: true
  });
  assert.deepEqual(JSON.parse(t.redis.kv.get('play:manual')), custom.body);

  // Exactly at the limit nothing is cut; one more character is.
  for (const over of [0, 1]) {
    const edge = await t.call('POST', '/v1/admin/playing', {
      token: 'admin-secret',
      body: { game: 'g'.repeat(80) + 'X'.repeat(over), platform: 'p'.repeat(40) + 'X'.repeat(over) }
    });
    assert.equal(edge.body.game, 'g'.repeat(80));
    assert.equal(edge.body.platform, 'p'.repeat(40));
  }

  // Invalid at falls back to the injected clock; missing platform defaults to empty string; falsy now coerces to false.
  const invalidAt = await t.call('POST', '/v1/admin/playing', {
    token: 'admin-secret',
    body: { game: 'Balatro', at: 'not-a-valid-date', now: 0 }
  });
  assert.equal(invalidAt.status, 200);
  assert.deepEqual(invalidAt.body, {
    game: 'Balatro',
    platform: '',
    at: clockIso,
    now: false
  });

  // Missing at also falls back to the injected clock.
  const missingAt = await t.call('POST', '/v1/admin/playing', {
    token: 'admin-secret',
    body: { game: 'Factorio', platform: 'Steam' }
  });
  assert.equal(missingAt.status, 200);
  assert.deepEqual(missingAt.body, {
    game: 'Factorio',
    platform: 'Steam',
    at: clockIso,
    now: false
  });
  await t.close();
});

test('DELETE /v1/admin/playing rejects missing and wrong secrets without clearing play:manual', async () => {
  const t = await boot();
  await t.call('POST', '/v1/admin/playing', {
    token: 'admin-secret',
    body: { game: 'Hades', platform: 'Steam', now: true }
  });
  const before = t.redis.kv.get('play:manual');
  assert.ok(before, 'play:manual is populated');

  assert.equal((await t.call('DELETE', '/v1/admin/playing')).status, 401);
  assert.equal(t.redis.kv.get('play:manual'), before);

  assert.equal((await t.call('DELETE', '/v1/admin/playing', { token: 'wrong-secret' })).status, 401);
  assert.equal(t.redis.kv.get('play:manual'), before);

  const cleared = await t.call('DELETE', '/v1/admin/playing', { token: 'admin-secret' });
  assert.equal(cleared.status, 200);
  assert.deepEqual(cleared.body, { ok: true });
  assert.equal(t.redis.kv.get('play:manual'), undefined);
  await t.close();
});

test('GET /v1/admin/ip-check rejects wrong secret and returns null edgeHeader without CF-Connecting-IP', async () => {
  const t = await boot();
  assert.equal((await t.call('GET', '/v1/admin/ip-check', { token: 'wrong-secret' })).status, 401);

  const r = await t.call('GET', '/v1/admin/ip-check', {
    token: 'admin-secret',
    ip: '198.51.100.9'
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, {
    trustEdge: false,
    forwardedHops: 1,
    used: '198.51.100.9',
    edgeHeader: null,
    forwardedFor: ['198.51.100.9']
  });
  await t.close();
});

test('admin routes return 503 not_configured before 401 checks when ADMIN_SECRET is empty', async () => {
  const t = await boot({ env: { ADMIN_SECRET: '' } });
  const cases = [
    ['GET', '/v1/export', undefined],
    ['POST', '/v1/admin/playing', { game: 'Hades' }],
    ['GET', '/v1/admin/ip-check', undefined],
    ['DELETE', '/v1/admin/playing', undefined]
  ];
  for (const [method, path, body] of cases) {
    const noToken = await t.call(method, path, body ? { body } : {});
    assert.equal(noToken.status, 503, `${method} ${path} without token should return 503`);
    assert.equal(noToken.body.error, 'not_configured');

    const withToken = await t.call(method, path, { token: 'admin-secret', ...(body ? { body } : {}) });
    assert.equal(withToken.status, 503, `${method} ${path} with token should return 503`);
    assert.equal(withToken.body.error, 'not_configured');
  }
  await t.close();
});
