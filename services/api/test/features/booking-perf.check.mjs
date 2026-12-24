// Isolated wall-clock performance smoke. This file is deliberately not included
// in the parallel *.test.mjs glob. Both package test entry points invoke it
// in a separate Node process after the functional suite; it is not optional.
// Keep these original thresholds independent from the deterministic behavior
// tests, so scheduler contention cannot mask what either check actually proves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { boot, MON_0830_IST } from '../helpers/boot.mjs';

const require = createRequire(import.meta.url);
const { BUSY_TTL_MS } = require('../../src/features/booking/routes.js');
const { DAY_MS } = require('../../src/features/booking/slots.js');

test('slots fetches calendar busy time and stored bookings concurrently', async () => {
  const t = await boot();
  // Warm up Intl/slot formatting before timing, then advance past the freeBusy TTL so the timed call is a cache miss.
  await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-28');
  t.setNow(MON_0830_IST + BUSY_TTL_MS + 1000);
  const delayMs = 100;
  let inFlight = 0;
  let maxInFlight = 0;

  const origBusy = t.google.busy;
  t.google.busy = async (...args) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      await new Promise((r) => setTimeout(r, delayMs));
      return await origBusy(...args);
    } finally {
      inFlight--;
    }
  };

  const origCommand = t.redis.command;
  t.redis.command = async (args) => {
    if (args[0] === 'ZRANGEBYSCORE') {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        await new Promise((r) => setTimeout(r, delayMs));
        return await origCommand(args);
      } finally {
        inFlight--;
      }
    }
    return origCommand(args);
  };

  const started = performance.now();
  const r = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-28');
  const elapsed = performance.now() - started;

  assert.equal(r.status, 200);
  assert.ok(r.body.slots.length > 0);
  assert.equal(maxInFlight, 2, 'google.busy and store.bookingsBetween overlap in flight');
  assert.ok(elapsed < delayMs * 1.85, `expected parallel latency < ${delayMs * 1.85}ms, got ${elapsed.toFixed(1)}ms`);
  await t.close();
});

test('concurrent GET /v1/slots burst coalesces into a single google.busy call', async () => {
  const t = await boot();
  const delayMs = 100;
  const origBusy = t.google.busy;
  t.google.busy = async (...args) => {
    await new Promise((r) => setTimeout(r, delayMs));
    return origBusy(...args);
  };

  const started = performance.now();
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29', { ip: `203.0.113.${i + 30}` })
    )
  );
  const elapsed = performance.now() - started;

  assert.equal(t.google.busyCalls.length, 1, '10 concurrent requests share 1 google.busy call');
  for (const r of results) {
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.deepEqual(r.body, results[0].body);
  }
  assert.ok(elapsed < delayMs * 2.5, `expected burst latency near one upstream delay (< ${delayMs * 2.5}ms), got ${elapsed.toFixed(1)}ms`);
  await t.close();
});

test('warm freeBusy cache serves different from/to ranges without calling google.busy again', async () => {
  const t = await boot();
  const delayMs = 100;
  const origBusy = t.google.busy;
  t.google.busy = async (...args) => {
    await new Promise((r) => setTimeout(r, delayMs));
    return origBusy(...args);
  };

  const first = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-28');
  assert.equal(first.status, 200);
  assert.equal(t.google.busyCalls.length, 1);
  assert.equal(t.google.busyCalls[0].fromMs, MON_0830_IST - DAY_MS);
  assert.equal(t.google.busyCalls[0].toMs, MON_0830_IST + 15 * DAY_MS);

  const started = performance.now();
  const second = await t.call('GET', '/v1/slots?from=2026-09-29&to=2026-09-30');
  const elapsed = performance.now() - started;

  assert.equal(second.status, 200);
  assert.equal(t.google.busyCalls.length, 1, 'second request within TTL makes 0 google.busy calls');
  assert.ok(elapsed < delayMs * 0.5, `expected warm cache hit without google.busy delay (< ${delayMs * 0.5}ms), got ${elapsed.toFixed(1)}ms`);
  assert.ok(second.body.slots.length > 0);
  assert.notDeepEqual(second.body.slots, first.body.slots, 'response still uses caller from/to range');
  await t.close();
});
