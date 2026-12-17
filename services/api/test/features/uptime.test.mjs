// The heartbeat and GET /v1/status.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, MON_0830_IST } from '../helpers/boot.mjs';

test('tick needs the secret, and uptime is the share of minutes with a heartbeat', async () => {
  const t = await boot();
  assert.equal((await t.call('POST', '/v1/tick')).status, 401);
  assert.equal((await t.call('POST', '/v1/tick', { token: 'wrong' })).status, 401);
  // 10 minutes, 8 of them ticked.
  for (let m = 0; m < 10; m++) {
    t.setNow(MON_0830_IST + m * 60000);
    if (m !== 3 && m !== 6) assert.equal((await t.call('POST', '/v1/tick', { token: 'tick-secret' })).status, 200);
  }
  const s = await t.call('GET', '/v1/status');
  assert.equal(s.body.ok, true);
  assert.equal(s.body.redis, true);
  assert.equal(Math.round(s.body.uptime24h * 100), 80);
  assert.equal(s.body.days.length, 1);
  assert.equal(s.body.days[0].date, '2026-09-28');
  await t.close();
});

test('a status read is a few round trips, not one per day', async () => {
  const t = await boot();
  // Ticking for 40 days already.
  t.redis.kv.set('up:since', new Date(Date.parse('2026-08-19T00:00:00Z')).toISOString());
  await t.call('POST', '/v1/tick', { token: 'tick-secret' });
  const before = t.redis.calls;
  const s = await t.call('GET', '/v1/status');
  assert.equal(s.status, 200);
  assert.equal(s.body.days.length, 30);
  assert.ok(t.redis.calls - before <= 3, `round trips: ${t.redis.calls - before}`);
  await t.close();
});

test('with TICK_FILL_MINUTES, a beat every 8 minutes counts the minutes between as up, and a long gap as down', async () => {
  const t = await boot({ env: { TICK_FILL_MINUTES: '10' } });
  // Beats at 0, 8, 16, 24 (the box heartbeat), then nothing until 50, then 58.
  for (const m of [0, 8, 16, 24, 50, 58]) {
    t.setNow(MON_0830_IST + m * 60000);
    assert.equal((await t.call('POST', '/v1/tick', { token: 'tick-secret' })).status, 200);
  }
  const s = await t.call('GET', '/v1/status');
  // Minutes 0..58 since the first beat: 59 possible; 25..49 (25 minutes) were a 26 minute gap, so down.
  assert.equal(Math.round(s.body.uptime24h * 1000), Math.round((59 - 25) / 59 * 1000));
  await t.close();
});

test('without TICK_FILL_MINUTES, only the minute of each beat counts (negative control)', async () => {
  const t = await boot();
  for (const m of [0, 8, 16]) {
    t.setNow(MON_0830_IST + m * 60000);
    await t.call('POST', '/v1/tick', { token: 'tick-secret' });
  }
  const s = await t.call('GET', '/v1/status');
  assert.equal(Math.round(s.body.uptime24h * 1000), Math.round(3 / 17 * 1000));
  await t.close();
});

test('a filled gap that crosses midnight lands in both days', async () => {
  const t = await boot({ env: { TICK_FILL_MINUTES: '10' } });
  const midnight = Date.parse('2026-09-29T00:00:00Z');
  for (const ms of [midnight - 4 * 60000, midnight + 4 * 60000]) {
    t.setNow(ms);
    await t.call('POST', '/v1/tick', { token: 'tick-secret' });
  }
  const s = await t.call('GET', '/v1/status');
  assert.deepEqual(s.body.days.map((d) => [d.date, d.uptime]), [['2026-09-28', 1], ['2026-09-29', 1]]);
  await t.close();
});

test('with TICK_FILL_MINUTES, minutes since the last beat are not counted down before the next beat is due', async () => {
  const t = await boot({ env: { TICK_FILL_MINUTES: '10' } });
  for (const m of [0, 8]) {
    t.setNow(MON_0830_IST + m * 60000);
    await t.call('POST', '/v1/tick', { token: 'tick-secret' });
  }
  t.setNow(MON_0830_IST + 14 * 60000);
  const s = await t.call('GET', '/v1/status');
  assert.equal(s.body.uptime24h, 1);
  // Negative control: past the allowance the silence counts as down.
  t.setNow(MON_0830_IST + 30 * 60000);
  const late = await t.call('GET', '/v1/status');
  assert.ok(late.body.uptime24h < 1);
  await t.close();
});

test('concurrent status misses coalesce within 2 Redis round trips', async () => {
  const t = await boot();
  t.redis.kv.set('up:since', new Date(Date.parse('2026-08-19T00:00:00Z')).toISOString());
  await t.call('POST', '/v1/tick', { token: 'tick-secret' });

  let refreshStarted;
  const started = new Promise((r) => { refreshStarted = r; });
  let releaseRefresh;
  const refreshGate = new Promise((r) => { releaseRefresh = r; });
  const origPipeline = t.redis.pipeline;
  let paused = false;
  t.redis.pipeline = async (list) => {
    if (!paused) {
      paused = true;
      refreshStarted();
      await refreshGate;
    }
    return origPipeline(list);
  };

  const before = t.redis.calls;
  const pending = Promise.all(Array.from({ length: 5 }, () => t.call('GET', '/v1/status')));
  await started;
  await new Promise((r) => setTimeout(r, 20));
  releaseRefresh();
  const results = await pending;

  for (const s of results) {
    assert.equal(s.status, 200);
    assert.equal(s.body.ok, true);
    assert.equal(s.body.days.length, 30);
  }
  assert.ok(t.redis.calls - before <= 2, `round trips: ${t.redis.calls - before}`);
  await t.close();
});

test('status deduplicates BITCOUNT ranges to at most 32 commands with no standalone PING at midday and UTC midnight', async () => {
  for (const iso of ['2026-09-28T12:30:00Z', '2026-09-29T00:00:00Z']) {
    const nowMs = Date.parse(iso);
    const t = await boot({ now: nowMs });
    t.redis.kv.set('up:since', new Date(Date.parse('2026-08-19T00:00:00Z')).toISOString());
    // Mark a few beats across today and yesterday so ratios are non-trivial and verified.
    t.setNow(nowMs - 60000);
    await t.call('POST', '/v1/tick', { token: 'tick-secret' });
    t.setNow(nowMs);
    await t.call('POST', '/v1/tick', { token: 'tick-secret' });

    const pingCalls = [];
    const bitcounts = [];
    const origCommand = t.redis.command;
    const origPipeline = t.redis.pipeline;
    t.redis.command = async (args) => {
      if (String(args[0]).toUpperCase() === 'PING') pingCalls.push(args);
      return origCommand(args);
    };
    t.redis.pipeline = async (list) => {
      for (const cmd of list) {
        if (String(cmd[0]).toUpperCase() === 'PING') pingCalls.push(cmd);
        if (String(cmd[0]).toUpperCase() === 'BITCOUNT') bitcounts.push(cmd.join(':'));
      }
      return origPipeline(list);
    };

    const before = t.redis.calls;
    const s = await t.call('GET', '/v1/status');
    const roundTrips = t.redis.calls - before;

    assert.equal(s.status, 200);
    assert.equal(s.body.ok, true);
    assert.equal(s.body.redis, true);
    assert.equal(s.body.days.length, 30);
    assert.equal(pingCalls.length, 0, `unexpected PING at ${iso}`);
    assert.equal(roundTrips, 2, `round trips at ${iso}: ${roundTrips}`);
    assert.ok(bitcounts.length <= 32, `BITCOUNT commands at ${iso}: ${bitcounts.length}`);
    assert.equal(new Set(bitcounts).size, bitcounts.length, `duplicate BITCOUNT ranges at ${iso}`);
    assert.ok(s.body.uptime24h > 0 && s.body.uptime30d > 0);
    await t.close();
  }
});

test('status with empty up:since completes in 1 Redis round trip without PING', async () => {
  const t = await boot();
  const pingCalls = [];
  const origCommand = t.redis.command;
  t.redis.command = async (args) => {
    if (String(args[0]).toUpperCase() === 'PING') pingCalls.push(args);
    return origCommand(args);
  };

  const before = t.redis.calls;
  const s = await t.call('GET', '/v1/status');
  assert.equal(s.status, 200);
  assert.deepEqual(s.body, {
    ok: true,
    redis: true,
    lastTick: null,
    uptime24h: 0,
    uptime30d: 0,
    days: []
  });
  assert.equal(pingCalls.length, 0);
  assert.equal(t.redis.calls - before, 1);
  await t.close();
});

test('status returns degraded HTTP 200 payload when Redis pipeline rejects', async () => {
  const t = await boot();
  t.redis.pipeline = async () => {
    throw new Error('redis unreachable');
  };

  const s = await t.call('GET', '/v1/status');
  assert.equal(s.status, 200);
  assert.deepEqual(s.body, {
    ok: false,
    redis: false,
    lastTick: null,
    uptime24h: 0,
    uptime30d: 0,
    days: []
  });
  await t.close();
});

test('a tick during an in-flight status refresh prevents stale data from populating statusCache', async () => {
  const t = await boot();
  const t0 = MON_0830_IST;
  const t1 = MON_0830_IST + 60000;
  t.setNow(t0);
  await t.call('POST', '/v1/tick', { token: 'tick-secret' });

  let midRefresh;
  const entered = new Promise((r) => { midRefresh = r; });
  let releaseRefresh;
  const gate = new Promise((r) => { releaseRefresh = r; });
  const origPipeline = t.redis.pipeline;
  let paused = false;
  t.redis.pipeline = async (list) => {
    // Pause after GET up:since / up:last has already captured t0, right before BITCOUNT.
    if (!paused && list[0] && list[0][0] === 'BITCOUNT') {
      paused = true;
      midRefresh();
      await gate;
    }
    return origPipeline(list);
  };

  const staleReq = t.call('GET', '/v1/status');
  await entered;

  // Tick arrives mid-refresh and invalidates the status cache.
  t.setNow(t1);
  assert.equal((await t.call('POST', '/v1/tick', { token: 'tick-secret' })).status, 200);

  // Release the pre-tick refresh; it resolves for its caller without writing stale data to statusCache.
  releaseRefresh();
  const stale = await staleReq;
  assert.equal(stale.status, 200);
  assert.equal(stale.body.lastTick, new Date(t0).toISOString());

  // Immediately requesting status again (still within the 30s TTL) returns the post-tick data.
  const fresh = await t.call('GET', '/v1/status');
  assert.equal(fresh.status, 200);
  assert.equal(fresh.body.lastTick, new Date(t1).toISOString());
  await t.close();
});
