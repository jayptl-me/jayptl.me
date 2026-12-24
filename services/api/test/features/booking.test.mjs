// Slots, booking and cancelling.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { boot, firstSlot, MON_0830_IST } from '../helpers/boot.mjs';

const require = createRequire(import.meta.url);
const { candidates, openSlots, zonedDate, DAY_MS } = require('../../src/features/booking/slots.js');
const { BUSY_TTL_MS } = require('../../src/features/booking/routes.js');

test('slots respect working hours, minimum notice and busy time', async () => {
  const t = await boot();
  // Busy 11:00-12:00 IST today.
  t.google.setBusy([{ start: Date.parse('2026-09-28T05:30:00Z'), end: Date.parse('2026-09-28T06:30:00Z') }]);
  const r = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-28');
  assert.equal(r.status, 200);
  const monday = r.body.slots.filter((iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) === '2026-09-28');
  const ist = monday.map((iso) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }));
  assert.equal(ist[0], '10:30', 'two hours notice from 08:30');
  assert.ok(!ist.includes('11:00') && !ist.includes('11:45'), 'busy hour removed');
  assert.ok(!ist.includes('10:45') && !ist.includes('12:00'), '5 minute buffer around busy time');
  assert.ok(!ist.includes('13:00') && ist.includes('14:00'), 'lunch gap kept');
  assert.equal(ist[ist.length - 1], '17:45');
  await t.close();
});

test('book rejects bots, bad input and taken slots, then books and blocks the slot', async () => {
  const t = await boot();
  const slot = await firstSlot(t);
  const good = { name: 'Asha', email: 'Asha@Example.com', note: 'Flutter role', slot, company: '', elapsed: 8000 };
  assert.equal((await t.call('POST', '/v1/book', { body: { ...good, company: 'spam inc' } })).status, 400);
  assert.equal((await t.call('POST', '/v1/book', { body: { ...good, elapsed: 500 } })).status, 400);
  assert.equal((await t.call('POST', '/v1/book', { body: { ...good, email: 'nope' } })).status, 400);
  const ok = await t.call('POST', '/v1/book', { body: good });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.start, slot);
  assert.match(ok.body.cancelToken, /\./);
  const evt = [...t.google.events.values()][0];
  assert.equal(evt.email, 'asha@example.com');
  assert.equal(evt.meet, '', 'no Meet link at booking time');
  const again = await t.call('POST', '/v1/book', { body: { ...good, email: 'other@example.com' } });
  assert.equal(again.status, 409, 'our own booking blocks the slot at once');
  const slots = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  assert.ok(!slots.body.slots.includes(slot));
  await t.close();
});

test('one email can hold at most two upcoming calls', async () => {
  const t = await boot();
  const r = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-30');
  // Slots at least 30 minutes apart, since a booking and its 5 minute
  // buffer block the neighbouring slot.
  const spaced = r.body.slots.filter((iso, i) => i % 2 === 0);
  const [a, b, c] = spaced;
  const base = { name: 'Ravi', email: 'ravi@example.com', company: '', elapsed: 5000 };
  assert.equal((await t.call('POST', '/v1/book', { body: { ...base, slot: a } })).status, 200);
  assert.equal((await t.call('POST', '/v1/book', { body: { ...base, slot: b } })).status, 200);
  const third = await t.call('POST', '/v1/book', { body: { ...base, slot: c } });
  assert.equal(third.status, 429);
  assert.equal(third.body.error, 'too_many_upcoming');
  await t.close();
});

test('five bookings per address per day', async () => {
  const t = await boot();
  const r = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-10-05');
  // One slot per day, so the four-per-day cap does not interfere.
  const seen = new Set();
  const slots = r.body.slots.filter((iso) => {
    const day = new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    if (seen.has(day)) return false;
    seen.add(day);
    return true;
  });
  for (let i = 0; i < 5; i++) {
    const res = await t.call('POST', '/v1/book', { body: { name: 'N' + i, email: `p${i}@example.com`, slot: slots[i], company: '', elapsed: 5000 } });
    assert.equal(res.status, 200, 'booking ' + i);
  }
  const sixth = await t.call('POST', '/v1/book', { body: { name: 'N6', email: 'p6@example.com', slot: slots[5], company: '', elapsed: 5000 } });
  assert.equal(sixth.status, 429);
  await t.close();
});

test('cancel with the signed token removes the event and the guest data', async () => {
  const t = await boot();
  const slot = await firstSlot(t);
  const ok = await t.call('POST', '/v1/book', { body: { name: 'Mia', email: 'mia@example.com', slot, company: '', elapsed: 5000 } });
  assert.equal((await t.call('POST', '/v1/cancel', { body: { token: ok.body.cancelToken + 'x' } })).status, 400);
  const c = await t.call('POST', '/v1/cancel', { body: { token: ok.body.cancelToken } });
  assert.equal(c.status, 200);
  assert.equal(t.google.events.size, 0);
  assert.equal([...t.redis.hashes.keys()].filter((k) => k.startsWith('bk:')).length, 0);
  assert.equal((await t.call('POST', '/v1/cancel', { body: { token: ok.body.cancelToken } })).status, 404);
  await t.close();
});

test('two visitors booking the same slot at once: exactly one wins', async () => {
  const t = await boot();
  const slot = await firstSlot(t);
  t.google.setCreateDelay(80);
  const base = { slot, company: '', elapsed: 5000 };
  const [a, b] = await Promise.all([
    t.call('POST', '/v1/book', { body: { ...base, name: 'A', email: 'a@example.com' }, ip: '203.0.113.1' }),
    t.call('POST', '/v1/book', { body: { ...base, name: 'B', email: 'b@example.com' }, ip: '203.0.113.2' })
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  assert.equal(t.google.events.size, 1, 'one invite only');
  assert.equal(t.redis.kv.has('bk:lock:' + Date.parse(slot)), false, 'lock released');
  await t.close();
});

test('the cancel link travels inside the invite', async () => {
  const t = await boot();
  const slot = await firstSlot(t);
  const ok = await t.call('POST', '/v1/book', { body: { name: 'Zoe', email: 'zoe@example.com', slot, company: '', elapsed: 5000 } });
  const evt = [...t.google.events.values()][0];
  assert.equal(evt.cancelUrl, 'https://jayptl.me/book#cancel=' + encodeURIComponent(ok.body.cancelToken));
  await t.close();
});

test('if storage fails after the invite is created, the invite is removed and the visitor sees a plain error', async () => {
  const t = await boot();
  const slot = await firstSlot(t);
  const pipeline = t.redis.pipeline;
  t.redis.pipeline = async (list) => {
    if (list[0][0] === 'HSET') throw new Error('storage down');
    return pipeline(list);
  };
  const r = await t.call('POST', '/v1/book', { body: { name: 'Kai', email: 'kai@example.com', slot, company: '', elapsed: 5000 } });
  assert.equal(r.status, 500);
  assert.equal(r.body.error, 'server_error');
  assert.equal(r.body.message, 'Something went wrong');
  assert.equal(t.google.events.size, 0, 'no orphan invite left on the calendar');
  await t.close();
});

/* ---- Review 2026-11-05: input validation ------------------------------- */

test('an email too long to keep is refused, never cut into a different address', async () => {
  const t = await boot();
  const slot = await firstSlot(t);
  // Cut at 120 characters this would read "...@example.co": a stranger's domain.
  const email = 'a'.repeat(108) + '@example.com.au';
  const r = await t.call('POST', '/v1/book', { body: { name: 'Long', email, slot, company: '', elapsed: 5000 } });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'email_invalid');
  assert.equal(t.google.events.size, 0, 'no invite to a cut address');
  // Negative control: a long but complete address still books.
  const fine = 'b'.repeat(100) + '@example.com';
  assert.equal((await t.call('POST', '/v1/book', { body: { name: 'Fine', email: fine, slot, company: '', elapsed: 5000 } })).status, 200);
  await t.close();
});

test('control characters never reach the invite; the note keeps its line breaks', async () => {
  const t = await boot();
  const slot = await firstSlot(t);
  const r = await t.call('POST', '/v1/book', {
    body: { name: 'Asha\nExtra line\u0000‮', email: 'asha@example.com', note: 'line one\nline two\u0007', slot, company: '', elapsed: 5000 }
  });
  assert.equal(r.status, 200);
  const evt = [...t.google.events.values()][0];
  assert.equal(evt.name, 'Asha Extra line');
  assert.equal(evt.note, 'line one\nline two');
  await t.close();
});

test('slot ranges are clamped to the booking horizon before the calendar is asked', async () => {
  const t = await boot();
  const r = await t.call('GET', '/v1/slots?from=2000-01-01&to=2100-12-31');
  assert.equal(r.status, 200);
  const day = 86400000;
  const now = Date.parse('2026-09-28T03:00:00Z');
  for (const c of t.google.busyCalls) {
    assert.ok(c.fromMs >= now - day, 'range starts no earlier than a day back');
    assert.ok(c.toMs <= now + 15 * day, 'range ends within the 14 day horizon plus a day');
  }
  // An impossible date falls back to the defaults instead of reaching the calendar as NaN.
  const bad = await t.call('GET', '/v1/slots?from=2026-13-45&to=2026-99-99');
  assert.equal(bad.status, 200);
  assert.ok(t.google.busyCalls.every((c) => Number.isFinite(c.fromMs) && Number.isFinite(c.toMs)));
  // Negative control: a normal range still returns slots.
  assert.ok(r.body.slots.length > 0);
  await t.close();
});

test('a slot outside the bookable window is refused before any lock or calendar call', async () => {
  const t = await boot();
  const base = { name: 'Far', email: 'far@example.com', company: '', elapsed: 5000 };
  for (const slot of ['9999-01-01T04:30:00.000Z', '2001-01-01T04:30:00.000Z']) {
    const r = await t.call('POST', '/v1/book', { body: { ...base, slot } });
    assert.equal(r.status, 409, slot);
  }
  assert.equal(t.google.busyCalls.length, 0, 'the calendar was never asked');
  assert.equal([...t.redis.kv.keys()].filter((k) => k.startsWith('bk:lock:')).length, 0, 'no lock written');
  await t.close();
});

test('a global daily cap bounds the invites anyone can make the calendar send', async () => {
  const t = await boot({ env: { BOOKING_MAX_NEW_PER_DAY: '2' } });
  const r = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-10-02');
  const spaced = r.body.slots.filter((iso, i) => i % 2 === 0);
  const book = (slot, i) => t.call('POST', '/v1/book', { body: { name: 'S' + i, email: `s${i}@example.com`, slot, company: '', elapsed: 5000 }, ip: `203.0.113.${i + 10}` });
  const first = await book(spaced[0], 0);
  assert.equal(first.status, 200);
  // Book and cancel in a loop: cancelling does not give the allowance back.
  assert.equal((await t.call('POST', '/v1/cancel', { body: { token: first.body.cancelToken } })).status, 200);
  assert.equal((await book(spaced[1], 1)).status, 200);
  const third = await book(spaced[2], 2);
  assert.equal(third.status, 429);
  assert.equal(third.body.error, 'busy_today');
  assert.equal(t.google.events.size, 1, 'no third invite');
  // Negative control: a day later bookings open again.
  t.setNow(Date.parse('2026-09-29T03:00:00Z'));
  assert.equal((await book(spaced[spaced.length - 1], 3)).status, 200);
  await t.close();
});

test('the email index is keyed by a keyed hash and expires with the booking', async () => {
  const t = await boot();
  const slot = await firstSlot(t);
  await t.call('POST', '/v1/book', { body: { name: 'Hash', email: 'hash@example.com', slot, company: '', elapsed: 5000 } });
  const { createHash } = await import('node:crypto');
  const plain = 'bk:email:' + createHash('sha256').update('hash@example.com').digest('hex');
  const keys = [...t.redis.sets.keys()].filter((k) => k.startsWith('bk:email:'));
  assert.equal(keys.length, 1);
  assert.notEqual(keys[0], plain, 'not a plain hash anyone can test a list of addresses against');
  assert.equal(t.redis.expiresAt.get(keys[0]), Date.parse(slot) + 15 * 60000 + 30 * 86400000);
  await t.close();
});

test('non-working-hour and misaligned timestamps fail early without touching locks, calendar, or global quota', async () => {
  const t = await boot();
  // 12 rejected requests across 3 IPs (5+5+2) for a Sunday / misaligned timestamp
  // matching the default maxNewPerDay = 12.
  const ips = [
    ...Array(5).fill('203.0.113.1'),
    ...Array(5).fill('203.0.113.2'),
    ...Array(2).fill('203.0.113.3')
  ];
  for (let i = 0; i < ips.length; i++) {
    const r = await t.call('POST', '/v1/book', {
      body: { name: 'Test User', email: 'test@example.invalid', slot: '2026-10-04T00:00:01.000Z', company: '', elapsed: 5000 },
      ip: ips[i]
    });
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'slot_taken');
  }
  assert.equal(t.google.busyCalls.length, 0, 'non-candidate slots never query the calendar');
  assert.equal(t.google.events.size, 0, 'no calendar events created');
  assert.equal([...t.redis.kv.keys()].filter((k) => k.startsWith('bk:lock:')).length, 0, 'no slot locks written');

  // A 4th IP can still book a real open weekday slot.
  const openSlot = await firstSlot(t);
  const ok = await t.call('POST', '/v1/book', {
    body: { name: 'Valid Guest', email: 'valid@example.com', slot: openSlot, company: '', elapsed: 5000 },
    ip: '203.0.113.4'
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.start, openSlot);
  assert.match(ok.body.cancelToken, /\./);
  await t.close();
});

test('rejected bookings for already-taken slots do not consume the global daily quota', async () => {
  const t = await boot();
  const r = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  const spaced = r.body.slots.filter((_, i) => i % 2 === 0);
  const takenSlot = spaced[0];
  const openSlot = spaced[1];

  // Mark takenSlot busy on the calendar so valid candidate requests fail at open.includes(slotMs).
  t.google.setBusy([{ start: Date.parse(takenSlot), end: Date.parse(takenSlot) + 15 * 60000 }]);

  const ips = [
    ...Array(5).fill('203.0.113.11'),
    ...Array(5).fill('203.0.113.12'),
    ...Array(2).fill('203.0.113.13')
  ];
  for (let i = 0; i < ips.length; i++) {
    const res = await t.call('POST', '/v1/book', {
      body: { name: 'Retry ' + i, email: `retry${i}@example.com`, slot: takenSlot, company: '', elapsed: 5000 },
      ip: ips[i]
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error, 'slot_taken');
  }
  assert.equal(t.google.events.size, 0, 'no calendar events created for taken slot');

  // A 4th IP can still book an open slot because book-global was not consumed.
  const ok = await t.call('POST', '/v1/book', {
    body: { name: 'Real Guest', email: 'real@example.com', slot: openSlot, company: '', elapsed: 5000 },
    ip: '203.0.113.14'
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.start, openSlot);
  assert.match(ok.body.cancelToken, /\./);
  await t.close();
});

test('a lost concurrency race does not consume the global daily quota', async () => {
  const t = await boot({ env: { BOOKING_MAX_NEW_PER_DAY: '2' } });
  const r = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  const spaced = r.body.slots.filter((_, i) => i % 2 === 0);
  t.google.setCreateDelay(80);

  // Two visitors race for spaced[0]: one wins (consuming 1 of 2), one loses with 409 (consuming 0).
  const [a, b] = await Promise.all([
    t.call('POST', '/v1/book', { body: { name: 'A', email: 'a@example.com', slot: spaced[0], company: '', elapsed: 5000 }, ip: '203.0.113.21' }),
    t.call('POST', '/v1/book', { body: { name: 'B', email: 'b@example.com', slot: spaced[0], company: '', elapsed: 5000 }, ip: '203.0.113.22' })
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);

  // A 3rd visitor can still use the remaining 2nd global quota slot.
  const c = await t.call('POST', '/v1/book', {
    body: { name: 'C', email: 'c@example.com', slot: spaced[1], company: '', elapsed: 5000 },
    ip: '203.0.113.23'
  });
  assert.equal(c.status, 200);

  // Now the cap of 2 is genuinely reached; a 4th visitor gets 429 busy_today before touching the calendar.
  const busyBefore = t.google.busyCalls.length;
  const d = await t.call('POST', '/v1/book', {
    body: { name: 'D', email: 'd@example.com', slot: spaced[2], company: '', elapsed: 5000 },
    ip: '203.0.113.24'
  });
  assert.equal(d.status, 429);
  assert.equal(d.body.error, 'busy_today');
  assert.equal(t.google.busyCalls.length, busyBefore, 'early blocked check avoids querying calendar');
  await t.close();
});

// These barriers prove that both effects were started before either could
// finish. The watchdog bounds a deadlocked regression; it is not a latency
// requirement. Wall-clock requirements remain in booking-perf.check.mjs,
// called after this parallel suite by the package test entry points.
function awaitObservation(promise, description) {
  let timeout;
  const watchdog = new Promise((_, reject) => {
    timeout = setTimeout(() => reject(new Error(`did not observe ${description} before release`)), 5000);
  });
  return Promise.race([promise, watchdog]).finally(() => clearTimeout(timeout));
}

test('slots fetches calendar busy time and stored bookings concurrently', async () => {
  const t = await boot();
  const release = Promise.withResolvers();
  const bothStarted = Promise.withResolvers();
  const started = [];
  const enter = async (which) => {
    started.push(which);
    if (started.includes('calendar') && started.includes('store')) bothStarted.resolve();
    await release.promise;
  };
  let request;
  try {
    // First warm up the real path and force the next request to miss the cache.
    const warm = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-28');
    assert.equal(warm.status, 200);
    t.setNow(MON_0830_IST + BUSY_TTL_MS + 1000);
    const originalBusy = t.google.busy;
    const originalCommand = t.redis.command;
    t.google.busy = async (...args) => {
      await enter('calendar');
      return originalBusy(...args);
    };
    t.redis.command = async (args) => {
      if (args[0] === 'ZRANGEBYSCORE') await enter('store');
      return originalCommand(args);
    };

    request = t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-28');
    request.catch(() => {}); // joined during cleanup even if the watchdog fails
    await awaitObservation(bothStarted.promise, 'both calendar and store reads');
    // Neither read can finish yet: a serial implementation cannot reach this.
    assert.deepEqual([...started].sort(), ['calendar', 'store']);
    release.resolve();
    const response = await request;
    assert.equal(response.status, 200);
    assert.ok(response.body.slots.length > 0);
    assert.equal(t.google.busyCalls.length, 2, 'warmup plus exactly one fresh read');
  } finally {
    release.resolve();
    await t.close();
    if (request) await Promise.allSettled([request]);
  }
});

test('concurrent GET /v1/slots burst coalesces into a single google.busy call', async () => {
  const t = await boot();
  const release = Promise.withResolvers();
  const tenRequests = Promise.withResolvers();
  const count = 10;
  let busyStarts = 0;
  let storesStarted = 0;
  let requestsStarted = 0;
  const originalBusy = t.google.busy;
  const originalCommand = t.redis.command;
  t.google.busy = async (...args) => {
    busyStarts++;
    await release.promise;
    return originalBusy(...args);
  };
  t.redis.command = async (args) => {
    if (args[0] === 'ZRANGEBYSCORE') {
      storesStarted++;
      await release.promise;
    }
    return originalCommand(args);
  };
  t.server.on('request', (req) => {
    if (req.url?.startsWith('/v1/slots')) {
      requestsStarted++;
      if (requestsStarted === count) tenRequests.resolve();
    }
  });
  const requests = Array.from({ length: count }, (_, i) =>
    t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29', { ip: `203.0.113.${i + 30}` })
  );
  const allResponses = Promise.all(requests);
  allResponses.catch(() => {});
  try {
    // All ten independent HTTP requests reached the /v1/slots handler while
    // Google and the booking-window refresh were still unresolved. This cannot
    // pass merely because requests arrived one at a time and used a warm cache.
    await awaitObservation(tenRequests.promise, 'ten overlapping requests');
    assert.equal(requestsStarted, count);
    assert.equal(storesStarted, 1, 'exactly one booking-window store read for ten in-flight requests');
    assert.equal(busyStarts, 1, 'exactly one upstream promise for ten in-flight requests');
    release.resolve();
    const results = await allResponses;
    assert.equal(t.google.busyCalls.length, 1, 'only one real fake-calendar read completed');
    for (const response of results) {
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(response.body, results[0].body);
      assert.ok(response.body.slots.length > 0);
    }
  } finally {
    release.resolve();
    await t.close();
    await Promise.allSettled(requests);
  }
});

test('warm freeBusy cache serves different from/to ranges without calling google.busy again', async () => {
  const t = await boot();
  try {
    const first = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-28');
    assert.equal(first.status, 200);
    assert.equal(t.google.busyCalls.length, 1);
    assert.equal(t.google.busyCalls[0].fromMs, MON_0830_IST - DAY_MS);
    assert.equal(t.google.busyCalls[0].toMs, MON_0830_IST + 15 * DAY_MS);

    let unexpectedCalls = 0;
    t.google.busy = async () => {
      unexpectedCalls++;
      throw new Error('warm request must not touch upstream calendar');
    };
    const second = await t.call('GET', '/v1/slots?from=2026-09-29&to=2026-09-30');
    assert.equal(second.status, 200);
    assert.equal(unexpectedCalls, 0);
    assert.equal(t.google.busyCalls.length, 1);
    assert.ok(second.body.slots.length > 0);
    assert.notDeepEqual(second.body.slots, first.body.slots, 'response still uses caller from/to range');
  } finally {
    await t.close();
  }
});

test('freeBusy cache expires after TTL and recovers cleanly after upstream errors', async () => {
  const t = await boot();
  const first = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-28');
  assert.equal(first.status, 200);
  assert.equal(t.google.busyCalls.length, 1);

  // Within TTL: cached.
  t.setNow(MON_0830_IST + BUSY_TTL_MS - 1000);
  assert.equal((await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-28')).status, 200);
  assert.equal(t.google.busyCalls.length, 1);

  // Past TTL: upstream failure returns 500 without poisoning the cache.
  t.setNow(MON_0830_IST + BUSY_TTL_MS + 1000);
  const origBusy = t.google.busy;
  let shouldFail = true;
  t.google.busy = async (...args) => {
    if (shouldFail) {
      const err = new Error('Google POST /freeBusy failed: 503');
      err.upstreamStatus = 503;
      throw err;
    }
    return origBusy(...args);
  };

  const failed = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-28');
  assert.equal(failed.status, 500);
  assert.deepEqual([failed.body.error, failed.body.message], ['server_error', 'Something went wrong']);

  // Next request retries cleanly once upstream recovers.
  shouldFail = false;
  const recovered = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-28');
  assert.equal(recovered.status, 200);
  assert.equal(t.google.busyCalls.length, 2, 'fresh google.busy call after TTL expiry and error recovery');
  await t.close();
});

test('POST /v1/book runs a live google.busy check on warm cache and POST /v1/cancel invalidates the cache', async () => {
  const t = await boot();
  const initial = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  assert.equal(initial.status, 200);
  const [slotA, , slotB] = initial.body.slots;
  assert.equal(t.google.busyCalls.length, 1);

  // A manual calendar event added during the TTL window must still block POST /v1/book.
  t.google.setBusy([{ start: Date.parse(slotA), end: Date.parse(slotA) + 15 * 60000 }]);
  const blocked = await t.call('POST', '/v1/book', {
    body: { name: 'Blocked', email: 'blocked@example.com', slot: slotA, company: '', elapsed: 5000 }
  });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error, 'slot_taken');
  assert.equal(t.google.busyCalls.length, 2, 'POST /v1/book performed a live google.busy lookup');

  // Book slotB, then simulate Google freeBusy reflecting it and warm the read cache.
  t.google.setBusy([]);
  const booked = await t.call('POST', '/v1/book', {
    body: { name: 'Sam', email: 'sam@example.com', slot: slotB, company: '', elapsed: 5000 }
  });
  assert.equal(booked.status, 200);
  t.google.setBusy([{ start: Date.parse(slotB), end: Date.parse(slotB) + 15 * 60000 }]);
  t.setNow(MON_0830_IST + BUSY_TTL_MS + 1000);
  const warmBusy = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  assert.ok(!warmBusy.body.slots.includes(slotB));
  const callsBeforeCancel = t.google.busyCalls.length;

  // Cancel slotB: freeBusy clears on calendar and cache invalidates so slotB reappears immediately within TTL.
  t.google.setBusy([]);
  const cancelled = await t.call('POST', '/v1/cancel', { body: { token: booked.body.cancelToken } });
  assert.equal(cancelled.status, 200);
  const afterCancel = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  assert.equal(afterCancel.status, 200);
  assert.equal(t.google.busyCalls.length, callsBeforeCancel + 1, 'POST /v1/cancel invalidated freeBusy cache');
  assert.ok(afterCancel.body.slots.includes(slotB), 'cancelled slot reappears immediately');
  await t.close();
});

test('POST /v1/cancel during an in-flight freeBusy refresh prevents stale data from populating busyCache', async () => {
  const t = await boot();
  const initial = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  const slot = initial.body.slots[2];
  const booked = await t.call('POST', '/v1/book', {
    body: { name: 'Inflight', email: 'inflight@example.com', slot, company: '', elapsed: 5000 }
  });
  assert.equal(booked.status, 200);

  // Expire cache so next GET /v1/slots starts a refresh that sees slot as busy.
  t.setNow(MON_0830_IST + BUSY_TTL_MS + 1000);
  t.google.setBusy([{ start: Date.parse(slot), end: Date.parse(slot) + 15 * 60000 }]);

  let enteredBusy;
  const started = new Promise((r) => { enteredBusy = r; });
  let releaseBusy;
  const gate = new Promise((r) => { releaseBusy = r; });
  const origBusy = t.google.busy;
  let paused = false;
  t.google.busy = async (...args) => {
    if (!paused) {
      paused = true;
      const result = await origBusy(...args);
      enteredBusy();
      await gate;
      return result;
    }
    return origBusy(...args);
  };

  const staleReq = t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  await started;

  // Cancel arrives mid-refresh and invalidates the busy cache.
  t.google.setBusy([]);
  assert.equal((await t.call('POST', '/v1/cancel', { body: { token: booked.body.cancelToken } })).status, 200);

  releaseBusy();
  const stale = await staleReq;
  assert.equal(stale.status, 200);

  // Next request within TTL must not read the stale pre-cancel busy array.
  const fresh = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  assert.equal(fresh.status, 200);
  assert.ok(fresh.body.slots.includes(slot), 'stale in-flight refresh did not poison cache after cancel');
  await t.close();
});

test('GET /v1/slots coalesces booking window reads, reuses warm cache across ranges, and keeps Cache-Control: no-store', async () => {
  const t = await boot();
  const seedStore = require('../../src/core/store.js').createStore(t.redis, { keepDays: 30 });
  const bookedSlot = Date.parse('2026-09-28T05:30:00Z'); // 11:00 IST Monday
  const tuesdaySlot = Date.parse('2026-09-29T05:30:00Z'); // 11:00 IST Tuesday
  await seedStore.saveBooking({
    id: 'bk-mon', eventId: 'evt-mon', name: 'Mon', email: 'mon@example.com', note: '',
    start: bookedSlot, end: bookedSlot + 15 * 60000
  }, 'h-mon');
  await seedStore.saveBooking({
    id: 'bk-tue', eventId: 'evt-tue', name: 'Tue', email: 'tue@example.com', note: '',
    start: tuesdaySlot, end: tuesdaySlot + 15 * 60000
  }, 'h-tue');

  const commands = [];
  const origCommand = t.redis.command.bind(t.redis);
  const origPipeline = t.redis.pipeline.bind(t.redis);
  t.redis.command = async (args) => {
    commands.push(args);
    if (args[0] === 'ZRANGEBYSCORE') await new Promise((r) => setTimeout(r, 40));
    return origCommand(args);
  };
  t.redis.pipeline = async (list) => {
    commands.push(...list);
    return origPipeline(list);
  };

  const beforeBurst = t.redis.calls;
  const burst = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-28', { ip: `203.0.113.${i + 60}` })
    )
  );
  assert.equal(t.redis.calls - beforeBurst, 2, '10 concurrent requests share 1 ZRANGEBYSCORE + 1 HMGET pipeline');
  assert.ok(commands.every((c) => c[0] !== 'HGETALL'), 'GET /v1/slots never issues HGETALL');
  assert.ok(commands.some((c) => c[0] === 'HMGET'), 'GET /v1/slots reads booking windows via HMGET');
  for (const r of burst) {
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.deepEqual(r.body, burst[0].body);
    assert.ok(!r.body.slots.includes(new Date(bookedSlot).toISOString()), 'Monday booking blocks its slot');
  }

  // Different from/to range within TTL makes 0 Redis calls and still blocks Tuesday's booking.
  const beforeWarm = t.redis.calls;
  const tuesday = await t.call('GET', '/v1/slots?from=2026-09-29&to=2026-09-29');
  assert.equal(tuesday.status, 200);
  assert.equal(tuesday.headers.get('cache-control'), 'no-store');
  assert.equal(t.redis.calls - beforeWarm, 0, 'warm cache serves a different range with 0 Redis calls');
  assert.ok(!tuesday.body.slots.includes(new Date(tuesdaySlot).toISOString()), 'Tuesday booking blocks its slot');
  assert.notDeepEqual(tuesday.body.slots, burst[0].body.slots);
  await t.close();
});

test('bookingsCache expires after TTL and recovers cleanly after Redis errors', async () => {
  const t = await boot();
  assert.equal((await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-28')).status, 200);
  const callsAfterWarm = t.redis.calls;

  // Within TTL: cached.
  t.setNow(MON_0830_IST + BUSY_TTL_MS - 1000);
  assert.equal((await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-28')).status, 200);
  assert.equal(t.redis.calls, callsAfterWarm, 'no Redis call within TTL');

  // Past TTL: Redis failure returns 500 without caching the error or blocking retries.
  t.setNow(MON_0830_IST + BUSY_TTL_MS + 1000);
  const origCommand = t.redis.command.bind(t.redis);
  let shouldFail = true;
  t.redis.command = async (args) => {
    if (shouldFail && args[0] === 'ZRANGEBYSCORE') throw new Error('redis down');
    return origCommand(args);
  };

  const failed = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-28');
  assert.equal(failed.status, 500);
  assert.deepEqual([failed.body.error, failed.body.message], ['server_error', 'Something went wrong']);

  // Once Redis recovers, next request refreshes and populates cache.
  shouldFail = false;
  const recovered = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-28');
  assert.equal(recovered.status, 200);
  assert.ok(recovered.body.slots.length > 0);
  const callsAfterRecovery = t.redis.calls;
  assert.equal((await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-28')).status, 200);
  assert.equal(t.redis.calls, callsAfterRecovery, 'cache populated after recovery');
  await t.close();
});

test('POST /v1/book invalidates bookingsCache immediately and blocks stale in-flight refreshes', async () => {
  const t = await boot();
  const initial = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  const [slotA, , slotB] = initial.body.slots;

  // Immediate invalidation: booking slotA hides it on the next GET /v1/slots within TTL.
  const bookedA = await t.call('POST', '/v1/book', {
    body: { name: 'Booker', email: 'booker@example.com', slot: slotA, company: '', elapsed: 5000 }
  });
  assert.equal(bookedA.status, 200);
  const afterBook = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  assert.equal(afterBook.status, 200);
  assert.ok(!afterBook.body.slots.includes(slotA), 'newly booked slot disappears immediately within TTL');

  // Stale in-flight refresh guard: expire cache, pause refreshBookings before slotB is saved,
  // book slotB while refresh is in flight, then release the stale refresh.
  t.setNow(MON_0830_IST + BUSY_TTL_MS + 1000);
  let enteredRead;
  const started = new Promise((r) => { enteredRead = r; });
  let releaseRead;
  const gate = new Promise((r) => { releaseRead = r; });
  const origCommand = t.redis.command.bind(t.redis);
  let paused = false;
  t.redis.command = async (args) => {
    if (!paused && args[0] === 'ZRANGEBYSCORE') {
      paused = true;
      const res = await origCommand(args);
      enteredRead();
      await gate;
      return res;
    }
    return origCommand(args);
  };

  const staleReq = t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  await started;

  const bookedB = await t.call('POST', '/v1/book', {
    body: { name: 'Race', email: 'race@example.com', slot: slotB, company: '', elapsed: 5000 }
  });
  assert.equal(bookedB.status, 200);

  releaseRead();
  assert.equal((await staleReq).status, 200);

  const fresh = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  assert.equal(fresh.status, 200);
  assert.ok(!fresh.body.slots.includes(slotB), 'stale in-flight refresh did not overwrite post-book invalidation');
  await t.close();
});

test('POST /v1/cancel invalidates bookingsCache immediately and blocks stale in-flight refreshes', async () => {
  const t = await boot();
  const initial = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  const [slotA, , slotB] = initial.body.slots;

  const bookedA = await t.call('POST', '/v1/book', {
    body: { name: 'CancelA', email: 'cancela@example.com', slot: slotA, company: '', elapsed: 5000 }
  });
  const bookedB = await t.call('POST', '/v1/book', {
    body: { name: 'CancelB', email: 'cancelb@example.com', slot: slotB, company: '', elapsed: 5000 }
  });
  // Warm bookingsCache with both slots taken (Google freeBusy stays empty so only bookingsCache blocks them).
  const warm = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  assert.ok(!warm.body.slots.includes(slotA) && !warm.body.slots.includes(slotB));

  // Immediate invalidation on cancel.
  assert.equal((await t.call('POST', '/v1/cancel', { body: { token: bookedA.body.cancelToken } })).status, 200);
  const afterCancelA = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  assert.ok(afterCancelA.body.slots.includes(slotA), 'cancelled slot reappears immediately within TTL');

  // Stale in-flight refresh guard on cancel.
  t.setNow(MON_0830_IST + BUSY_TTL_MS + 1000);
  let enteredRead;
  const started = new Promise((r) => { enteredRead = r; });
  let releaseRead;
  const gate = new Promise((r) => { releaseRead = r; });
  const origCommand = t.redis.command.bind(t.redis);
  let paused = false;
  t.redis.command = async (args) => {
    if (!paused && args[0] === 'ZRANGEBYSCORE') {
      paused = true;
      const res = await origCommand(args);
      enteredRead();
      await gate;
      return res;
    }
    return origCommand(args);
  };

  const staleReq = t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  await started;

  assert.equal((await t.call('POST', '/v1/cancel', { body: { token: bookedB.body.cancelToken } })).status, 200);
  releaseRead();
  assert.equal((await staleReq).status, 200);

  const fresh = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  assert.ok(fresh.body.slots.includes(slotB), 'stale in-flight refresh did not overwrite post-cancel invalidation');
  await t.close();
});

test('calendar sync release invalidates bookingsCache immediately and blocks stale in-flight refreshes', async () => {
  const t = await boot();
  const initial = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  const [slotA, , slotB] = initial.body.slots;

  await t.call('POST', '/v1/book', {
    body: { name: 'SyncA', email: 'synca@example.com', slot: slotA, company: '', elapsed: 5000 }
  });
  await t.call('POST', '/v1/book', {
    body: { name: 'SyncB', email: 'syncb@example.com', slot: slotB, company: '', elapsed: 5000 }
  });
  const [evtA, evtB] = [...t.google.events.values()];

  // Warm bookingsCache (Google freeBusy stays empty so only bookingsCache blocks the slots).
  const warm = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  assert.ok(!warm.body.slots.includes(slotA) && !warm.body.slots.includes(slotB));

  // First sync releases evtA and invalidates bookingsCache immediately.
  evtA.declined = true;
  const tick1 = await t.call('POST', '/v1/tick', { token: 'tick-secret' });
  assert.equal(tick1.body.released, 1);
  const afterSync1 = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  assert.ok(afterSync1.body.slots.includes(slotA), 'sync-released slot reappears immediately within TTL');

  // Advance past SYNC_EVERY_MS (10 min) and BUSY_TTL_MS so both sync and cache refresh run.
  t.setNow(MON_0830_IST + 11 * 60000);
  let enteredRead;
  const started = new Promise((r) => { enteredRead = r; });
  let releaseRead;
  const gate = new Promise((r) => { releaseRead = r; });
  const origCommand = t.redis.command.bind(t.redis);
  let paused = false;
  t.redis.command = async (args) => {
    if (!paused && args[0] === 'ZRANGEBYSCORE') {
      paused = true;
      const res = await origCommand(args);
      enteredRead();
      await gate;
      return res;
    }
    return origCommand(args);
  };

  const staleReq = t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  await started;

  evtB.declined = true;
  const tick2 = await t.call('POST', '/v1/tick', { token: 'tick-secret' });
  assert.equal(tick2.body.released, 1);

  releaseRead();
  assert.equal((await staleReq).status, 200);

  const fresh = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  assert.ok(fresh.body.slots.includes(slotB), 'stale in-flight refresh did not overwrite post-sync invalidation');
  await t.close();
});

test('benchmark: 10-request burst plus 10 warm requests over 40 seeded bookings uses 2 Redis round trips and 41 commands', async () => {
  const t = await boot();
  const seedStore = require('../../src/core/store.js').createStore(t.redis, { keepDays: 30 });
  // Seed 40 bookings spread across 10 weekdays (4 per day) within the 14-day horizon.
  let seeded = 0;
  for (let day = 0; day < 14 && seeded < 40; day++) {
    const base = MON_0830_IST + day * DAY_MS + 2 * 3600000;
    const dow = new Date(base).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    for (let slot = 0; slot < 4 && seeded < 40; slot++) {
      const start = base + slot * 3600000;
      await seedStore.saveBooking({
        id: `seed-${seeded}`,
        eventId: `evt-${seeded}`,
        name: `Guest ${seeded}`,
        email: `guest${seeded}@example.com`,
        note: 'Benchmark booking',
        start,
        end: start + 15 * 60000
      }, `hash-${seeded}`);
      seeded++;
    }
  }
  assert.equal(seeded, 40);

  let totalCommands = 0;
  const origCommand = t.redis.command.bind(t.redis);
  const origPipeline = t.redis.pipeline.bind(t.redis);
  t.redis.command = async (args) => {
    totalCommands += 1;
    if (args[0] === 'ZRANGEBYSCORE') await new Promise((r) => setTimeout(r, 20));
    return origCommand(args);
  };
  t.redis.pipeline = async (list) => {
    totalCommands += list.length;
    return origPipeline(list);
  };

  const callsBefore = t.redis.calls;
  const burst = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      t.call('GET', '/v1/slots?from=2026-09-28&to=2026-10-11', { ip: `203.0.113.${i + 80}` })
    )
  );
  for (const r of burst) assert.equal(r.status, 200);

  for (let i = 0; i < 10; i++) {
    const r = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-10-11', { ip: `203.0.113.${i + 100}` });
    assert.equal(r.status, 200);
  }

  const roundTrips = t.redis.calls - callsBefore;
  assert.equal(roundTrips, 2, `expected 2 Redis round trips (down from 40), got ${roundTrips}`);
  assert.equal(totalCommands, 41, `expected 41 total Redis commands (1 ZRANGEBYSCORE + 40 HMGET, down from 820), got ${totalCommands}`);
  await t.close();
});

/* ---- slots.js unit tests ------------------------------------------------ */

test('slots handle DST spring-forward and fall-back transitions accurately', () => {
  // America/New_York spring forward: 2026-03-08 02:00 EST -> 03:00 EDT.
  const springRules = {
    timeZone: 'America/New_York',
    hours: ['01:00-04:00'],
    days: [0],
    slotMinutes: 30,
    bufferMinutes: 0,
    minNoticeMinutes: 0,
    horizonDays: 3,
    maxPerDay: 4
  };
  const springFrom = Date.parse('2026-03-08T00:00:00Z');
  const springTo = Date.parse('2026-03-09T00:00:00Z');
  const springSlots = openSlots(springRules, {
    nowMs: springFrom,
    fromMs: springFrom,
    toMs: springTo
  });
  // Sorted strictly ascending with no duplicates.
  for (let i = 1; i < springSlots.length; i++) {
    assert.ok(springSlots[i] > springSlots[i - 1], 'spring slots strictly increasing');
  }
  assert.ok(springSlots.includes(Date.parse('2026-03-08T06:00:00Z')), '01:00 EST (UTC-5)');
  assert.ok(springSlots.includes(Date.parse('2026-03-08T07:00:00Z')), '03:00 EDT (UTC-4)');
  assert.ok(springSlots.includes(Date.parse('2026-03-08T07:30:00Z')), '03:30 EDT (UTC-4)');

  // America/New_York fall back: 2026-11-01 02:00 EDT -> 01:00 EST.
  const fallRules = { ...springRules };
  const fallFrom = Date.parse('2026-11-01T00:00:00Z');
  const fallTo = Date.parse('2026-11-02T00:00:00Z');
  const fallSlots = openSlots(fallRules, {
    nowMs: fallFrom,
    fromMs: fallFrom,
    toMs: fallTo
  });
  for (let i = 1; i < fallSlots.length; i++) {
    assert.ok(fallSlots[i] > fallSlots[i - 1], 'fall slots strictly increasing');
  }
  assert.ok(fallSlots.includes(Date.parse('2026-11-01T05:00:00Z')), '01:00 EDT (UTC-4)');
  assert.ok(fallSlots.includes(Date.parse('2026-11-01T07:00:00Z')), '02:00 EST (UTC-5)');
  assert.ok(fallSlots.includes(Date.parse('2026-11-01T08:30:00Z')), '03:30 EST (UTC-5)');

  // America/Havana midnight spring-forward: 2026-03-08 00:00 CST -> 01:00 CDT.
  // A 00:00 wall-clock slot resolves to 2026-03-07 23:00 CST, so a taken cap on
  // 2026-03-07 must still apply to that shifted slot.
  const havanaRules = {
    timeZone: 'America/Havana',
    hours: ['00:00-02:00'],
    days: [0, 6],
    slotMinutes: 30,
    bufferMinutes: 0,
    minNoticeMinutes: 0,
    horizonDays: 3,
    maxPerDay: 1
  };
  const havanaFrom = Date.parse('2026-03-07T00:00:00Z');
  const havanaTo = Date.parse('2026-03-09T00:00:00Z');
  const havanaOpen = openSlots(havanaRules, {
    nowMs: havanaFrom,
    fromMs: havanaFrom,
    toMs: havanaTo,
    taken: [Date.parse('2026-03-07T12:00:00Z')]
  });
  for (const ms of havanaOpen) {
    const d = zonedDate('America/Havana', ms);
    assert.notEqual(`${d.y}-${d.m}-${d.d}`, '2026-3-7', 'capped day has no open slots even across midnight DST');
  }
  assert.ok(havanaOpen.length > 0, 'uncapped day still has open slots');
});

test('openSlots handles unsorted, overlapping, and adjacent busy intervals without mutating input', () => {
  const rules = {
    timeZone: 'UTC',
    hours: ['09:00-12:00'],
    days: [1],
    slotMinutes: 15,
    bufferMinutes: 5,
    minNoticeMinutes: 0,
    horizonDays: 2,
    maxPerDay: 20
  };
  const dayStart = Date.parse('2026-09-28T00:00:00Z');
  const busy = [
    { start: Date.parse('2026-09-28T11:05:00Z'), end: Date.parse('2026-09-28T11:30:00Z') },
    { start: Date.parse('2026-09-28T09:30:00Z'), end: Date.parse('2026-09-28T10:00:00Z') },
    { start: Date.parse('2026-09-28T09:45:00Z'), end: Date.parse('2026-09-28T10:15:00Z') },
    { start: Date.parse('2026-09-28T10:25:00Z'), end: Date.parse('2026-09-28T10:30:00Z') }
  ];
  const snapshot = busy.map((b) => ({ ...b }));
  const slots = openSlots(rules, {
    nowMs: dayStart,
    fromMs: dayStart,
    toMs: dayStart + DAY_MS,
    busy
  });
  assert.deepEqual(busy, snapshot, 'caller busy array is not mutated');
  const hhmm = slots.map((ms) => new Date(ms).toISOString().slice(11, 16));
  assert.deepEqual(hhmm, ['09:00', '10:45', '11:45']);
});

test('candidates deduplicates overlapping working hour windows in ascending order', () => {
  const rules = {
    timeZone: 'UTC',
    hours: ['10:00-11:00', '09:30-10:30', '10:00-11:00'],
    days: [1],
    slotMinutes: 30
  };
  const fromMs = Date.parse('2026-09-28T00:00:00Z');
  const toMs = fromMs + DAY_MS;
  const list = candidates(rules, fromMs, toMs);
  assert.deepEqual(
    list.map((ms) => new Date(ms).toISOString().slice(11, 16)),
    ['09:30', '10:00', '10:30']
  );
});

test('openSlots enforces maxPerDay caps including zero and negative values', () => {
  const rules = {
    timeZone: 'Asia/Kolkata',
    hours: ['10:00-12:00'],
    days: [1, 2],
    slotMinutes: 30,
    bufferMinutes: 0,
    minNoticeMinutes: 0,
    horizonDays: 3,
    maxPerDay: 2
  };
  const fromMs = Date.parse('2026-09-28T00:00:00Z');
  const toMs = fromMs + 2 * DAY_MS;

  // Zero or negative cap returns empty immediately.
  assert.deepEqual(openSlots({ ...rules, maxPerDay: 0 }, { nowMs: fromMs, fromMs, toMs }), []);
  assert.deepEqual(openSlots({ ...rules, maxPerDay: -1 }, { nowMs: fromMs, fromMs, toMs }), []);

  // Two taken bookings on Monday (2026-09-28 IST) close Monday while leaving Tuesday open.
  const open = openSlots(rules, {
    nowMs: fromMs,
    fromMs,
    toMs,
    taken: [
      Date.parse('2026-09-28T04:30:00Z'),
      Date.parse('2026-09-28T05:30:00Z')
    ]
  });
  const days = new Set(open.map((ms) => {
    const d = zonedDate('Asia/Kolkata', ms);
    return `${d.y}-${d.m}-${d.d}`;
  }));
  assert.deepEqual([...days], ['2026-9-29']);
  assert.equal(open.length, 4);
});

test('Intl.DateTimeFormat is constructed at most twice per cached timeZone', () => {
  const OrigDTF = Intl.DateTimeFormat;
  let constructed = 0;
  Intl.DateTimeFormat = new Proxy(OrigDTF, {
    construct(target, args, newTarget) {
      constructed++;
      return Reflect.construct(target, args, newTarget);
    },
    apply(target, thisArg, args) {
      constructed++;
      return Reflect.apply(target, thisArg, args);
    }
  });
  try {
    const rules = {
      timeZone: 'Pacific/Auckland',
      hours: ['09:00-12:00', '13:00-17:00'],
      days: [1, 2, 3, 4, 5],
      slotMinutes: 15,
      bufferMinutes: 5,
      minNoticeMinutes: 60,
      horizonDays: 14,
      maxPerDay: 4
    };
    const nowMs = Date.parse('2026-09-28T00:00:00Z');
    const first = openSlots(rules, {
      nowMs,
      fromMs: nowMs,
      toMs: nowMs + 14 * DAY_MS,
      taken: [nowMs + DAY_MS]
    });
    assert.ok(first.length > 0);
    assert.ok(constructed <= 2, `expected at most 2 formatters on cold cache, got ${constructed}`);

    const afterFirst = constructed;
    const second = openSlots(rules, {
      nowMs,
      fromMs: nowMs,
      toMs: nowMs + 14 * DAY_MS,
      taken: [nowMs + DAY_MS]
    });
    assert.deepEqual(second, first);
    assert.equal(constructed, afterFirst, 'subsequent calls reuse cached formatters');
  } finally {
    Intl.DateTimeFormat = OrigDTF;
  }
});
