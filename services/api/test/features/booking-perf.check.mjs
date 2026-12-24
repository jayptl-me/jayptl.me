// Mandatory isolated HTTP latency smoke. The ordinary parallel suite proves
// concurrency/cache correctness with barriers, not elapsed time. This suite
// keeps the original <185, <250, <50ms wall-clock budgets: 3 fixed samples
// per scenario, every sample must pass (no filtering, retries, or subtraction).
// Untimed prewarm establishes HTTP connections, Intl/JIT and slot formatting;
// cold-cache samples explicitly expire the calendar TTL before measurement.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { availableParallelism, loadavg } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { boot, MON_0830_IST } from '../helpers/boot.mjs';

const require = createRequire(import.meta.url);
const { BUSY_TTL_MS } = require('../../src/features/booking/routes.js');
const { DAY_MS } = require('../../src/features/booking/slots.js');
const SAMPLES = 3;
const PROVIDER_DELAY_MS = 100;
const BUDGETS = { parallel: 185, burst: 250, warm: 50 };
const SINGLE = '/v1/slots?from=2026-09-28&to=2026-09-28';
const RANGE = '/v1/slots?from=2026-09-28&to=2026-09-29';

function round(ms) { return Number(ms.toFixed(2)); }

// Calibration is diagnostic, not a way to pass or skip the budget. A busy
// host can explain an inconclusive/failed observation; it cannot erase it.
async function hostObservation() {
  const timerOverruns = [];
  for (let i = 0; i < 5; i++) {
    const started = performance.now();
    await delay(10);
    timerOverruns.push(round(Math.max(0, performance.now() - started - 10)));
  }
  return {
    logicalCpus: availableParallelism(),
    loadAvg: loadavg().map(round),
    timerOverrunsMs: timerOverruns,
    maxTimerOverrunMs: Math.max(...timerOverruns)
  };
}

async function providerDelay(name, observations) {
  const start = performance.now();
  await delay(PROVIDER_DELAY_MS);
  observations.push({ name, elapsedMs: round(performance.now() - start) });
}

async function measured(fn) {
  const cpuStart = process.cpuUsage();
  const start = performance.now();
  const result = await fn();
  const elapsedMs = performance.now() - start;
  const cpu = process.cpuUsage(cpuStart);
  return { result, elapsedMs, cpuMs: round((cpu.user + cpu.system) / 1000) };
}

function budgetStats(samples, limit) {
  assert.equal(samples.length, SAMPLES, 'all fixed samples must be present');
  for (const value of samples) assert.ok(Number.isFinite(value) && value >= 0);
  const sorted = [...samples].sort((a, b) => a - b);
  return { limitMs: limit, minMs: round(sorted[0]), medianMs: round(sorted[1]), worstMs: round(sorted[2]), passed: sorted[2] < limit };
}

function enforceBudget(name, samples, limit, host, diagnostic) {
  const stats = budgetStats(samples.map(s => s.elapsedMs), limit);
  diagnostic?.(JSON.stringify({
    bookingPerf: name, host, ...stats,
    measurements: samples.map(s => ({ ...s, elapsedMs: round(s.elapsedMs) }))
  }));
  // Use unrounded actual values. The displayed median is diagnostic only.
  assert.ok(stats.passed, `${name}: worst measured latency ${stats.worstMs}ms must be < ${limit}ms; preflight max timer overrun ${host.maxTimerOverrunMs}ms`);
}

test('booking perf budget rejects one slow sample even when its median passes', () => {
  const host = { maxTimerOverrunMs: 0 };
  const sample = (elapsedMs) => ({ elapsedMs });
  assert.throws(() => enforceBudget('burst', [sample(125), sample(150), sample(251)], 250, host), /worst measured latency/);
  assert.throws(() => enforceBudget('burst', [sample(125), sample(150)], 250, host), /all fixed samples/);
  assert.throws(() => enforceBudget('warm', [sample(20), sample(30), sample(50)], 50, host), /worst measured latency/);
  assert.doesNotThrow(() => enforceBudget('parallel', [sample(125), sample(150), sample(184.99)], 185, host));
});

test('slots fetches calendar busy time and stored bookings concurrently', async (ctx) => {
  const t = await boot();
  try {
    const warm = await t.call('GET', SINGLE);
    assert.equal(warm.status, 200);
    const host = await hostObservation();
    let inFlight = 0;
    let maxInFlight = 0;
    let waits = [];
    const read = async (name, original) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        await providerDelay(name, waits);
        return await original();
      } finally { inFlight--; }
    };
    const originalBusy = t.google.busy;
    const originalCommand = t.redis.command;
    t.google.busy = (...args) => read('calendar', () => originalBusy(...args));
    t.redis.command = (args) => args[0] === 'ZRANGEBYSCORE'
      ? read('store', () => originalCommand(args))
      : originalCommand(args);

    const samples = [];
    for (let i = 0; i < SAMPLES; i++) {
      t.setNow(MON_0830_IST + (i + 1) * (BUSY_TTL_MS + 1000));
      waits = [];
      maxInFlight = 0;
      assert.equal(inFlight, 0);
      const before = t.google.busyCalls.length;
      const { result, elapsedMs, cpuMs } = await measured(() => t.call('GET', SINGLE));
      assert.equal(result.status, 200);
      assert.ok(result.body.slots.length > 0);
      assert.equal(t.google.busyCalls.length - before, 1, 'fresh calendar miss after TTL');
      assert.equal(maxInFlight, 2, 'calendar and store reads overlap in flight');
      assert.deepEqual(waits.map(w => w.name).sort(), ['calendar', 'store']);
      samples.push({ elapsedMs, cpuMs, providerWaits: waits, maxInFlight });
    }
    enforceBudget('parallel', samples, BUDGETS.parallel, host, s => ctx.diagnostic(s));
  } finally { await t.close(); }
});

function burst(t) {
  return Promise.all(Array.from({ length: 10 }, (_, i) =>
    t.call('GET', RANGE, { ip: `203.0.113.${i + 30}` })
  ));
}

function assertBurst(results) {
  assert.equal(results.length, 10);
  for (const r of results) {
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.deepEqual(r.body, results[0].body);
    assert.ok(r.body.slots.length > 0);
  }
}

test('concurrent GET /v1/slots burst coalesces into a single google.busy call', async (ctx) => {
  const t = await boot();
  try {
    // Ten real requests, the same path and same connections as the measured
    // workload. This warms the HTTP pool and Intl/JIT but not the timed cache:
    // each measured burst advances the fixed clock beyond the TTL.
    assertBurst(await burst(t));
    assert.equal(t.google.busyCalls.length, 1);
    const host = await hostObservation();
    const originalBusy = t.google.busy;
    let waits = [];
    t.google.busy = async (...args) => {
      await providerDelay('calendar', waits);
      return originalBusy(...args);
    };
    const samples = [];
    for (let i = 0; i < SAMPLES; i++) {
      t.setNow(MON_0830_IST + (i + 1) * (BUSY_TTL_MS + 1000));
      waits = [];
      const before = t.google.busyCalls.length;
      const { result, elapsedMs, cpuMs } = await measured(() => burst(t));
      assertBurst(result);
      assert.equal(t.google.busyCalls.length - before, 1, '10 concurrent requests share exactly 1 cold-cache calendar call');
      assert.equal(waits.length, 1);
      samples.push({ elapsedMs, cpuMs, providerWaits: waits, busyCalls: t.google.busyCalls.length - before });
    }
    enforceBudget('burst', samples, BUDGETS.burst, host, s => ctx.diagnostic(s));
  } finally { await t.close(); }
});

test('warm freeBusy cache serves different from/to ranges without calling google.busy again', async (ctx) => {
  const t = await boot();
  try {
    const originalBusy = t.google.busy;
    let waits = [];
    t.google.busy = async (...args) => {
      await providerDelay('calendar', waits);
      return originalBusy(...args);
    };
    const first = await t.call('GET', SINGLE);
    assert.equal(first.status, 200);
    assert.equal(t.google.busyCalls.length, 1);
    assert.equal(t.google.busyCalls[0].fromMs, MON_0830_IST - DAY_MS);
    assert.equal(t.google.busyCalls[0].toMs, MON_0830_IST + 15 * DAY_MS);
    const host = await hostObservation();
    const ranges = [
      '/v1/slots?from=2026-09-29&to=2026-09-30',
      '/v1/slots?from=2026-09-30&to=2026-10-01',
      '/v1/slots?from=2026-10-01&to=2026-10-02'
    ];
    const samples = [];
    for (const range of ranges) {
      waits = [];
      const { result, elapsedMs, cpuMs } = await measured(() => t.call('GET', range));
      assert.equal(result.status, 200);
      assert.equal(t.google.busyCalls.length, 1, 'warm request does not touch Google');
      assert.equal(waits.length, 0);
      assert.ok(result.body.slots.length > 0);
      assert.notDeepEqual(result.body.slots, first.body.slots, 'response uses requested date range');
      samples.push({ elapsedMs, cpuMs, providerWaits: waits, range });
    }
    enforceBudget('warm', samples, BUDGETS.warm, host, s => ctx.diagnostic(s));
  } finally { await t.close(); }
});
