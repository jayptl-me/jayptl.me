// The booking jobs the tick runs: Meet links, cleanup, calendar sync.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { boot, firstSlot, MON_0830_IST } from '../helpers/boot.mjs';

const require = createRequire(import.meta.url);
const { createStore } = require('../../src/core/store.js');
const { keyedHash } = require('../../src/core/auth.js');

const DAY = 86400000;

async function seedBooking(t, { id, start, meet = '', declined = false, onCalendar = true }) {
  const store = createStore(t.redis, { keepDays: 30 });
  const email = `${id}@example.com`;
  const eventId = 'evt-' + id;
  const b = { id, eventId, name: 'Guest ' + id, email, note: '', start, end: start + 15 * 60000, meet };
  await store.saveBooking(b, keyedHash(email, 'token-secret'));
  if (onCalendar) t.google.events.set(eventId, { ...b, id: eventId, declined });
  return b;
}

test('when Google was not ready at booking, tick adds the Meet link 15 minutes before start, once, and cleans up after 30 days', async () => {
  const t = await boot();
  t.google.setMeetPending(true);
  const slot = await firstSlot(t);
  await t.call('POST', '/v1/book', { body: { name: 'Lee', email: 'lee@example.com', slot, company: '', elapsed: 5000 } });
  const start = Date.parse(slot);
  t.setNow(start - 20 * 60000);
  let r = await t.call('POST', '/v1/tick', { token: 'tick-secret' });
  assert.equal(r.body.meetLinks, 0, 'too early');
  t.google.setMeetPending(false);
  t.setNow(start - 15 * 60000);
  r = await t.call('POST', '/v1/tick', { token: 'tick-secret' });
  assert.equal(r.body.meetLinks, 1);
  assert.match([...t.google.events.values()][0].meet, /meet\.google\.com/);
  t.setNow(start - 14 * 60000);
  r = await t.call('POST', '/v1/tick', { token: 'tick-secret' });
  assert.equal(r.body.meetLinks, 0, 'never twice');
  t.setNow(start + 31 * 86400000);
  r = await t.call('POST', '/v1/tick', { token: 'tick-secret' });
  assert.equal(r.body.cleaned, 1);
  assert.equal([...t.redis.hashes.keys()].filter((k) => k.startsWith('bk:')).length, 0, 'guest data deleted');
  await t.close();
});

test('a declined or deleted invite frees the slot on the next calendar sync', async () => {
  const t = await boot();
  const r = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-30');
  const [s1, , s2] = r.body.slots;
  await t.call('POST', '/v1/book', { body: { name: 'Dev', email: 'dev@example.com', slot: s1, company: '', elapsed: 5000 } });
  await t.call('POST', '/v1/book', { body: { name: 'Eve', email: 'eve@example.com', slot: s2, company: '', elapsed: 5000 } });
  const [first, second] = [...t.google.events.values()];
  first.declined = true;
  t.google.events.delete(second.id); // deleted by hand on the calendar
  const tick = await t.call('POST', '/v1/tick', { token: 'tick-secret' });
  assert.equal(tick.body.released, 2);
  assert.equal(t.google.events.size, 0, 'declined invite removed from the calendar too');
  const after = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-30');
  assert.ok(after.body.slots.includes(s1) && after.body.slots.includes(s2), 'both slots open again');
  await t.close();
});

test('calendar sync release invalidates a warm freeBusy cache so freed slots appear immediately', async () => {
  const t = await boot();
  const initial = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  const slot = initial.body.slots[2];
  await t.call('POST', '/v1/book', { body: { name: 'Sync', email: 'sync@example.com', slot, company: '', elapsed: 5000 } });

  // Warm the freeBusy cache while the calendar still reports the booked slot as busy.
  t.setNow(MON_0830_IST + 61000);
  t.google.setBusy([{ start: Date.parse(slot), end: Date.parse(slot) + 15 * 60000 }]);
  const before = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  assert.ok(!before.body.slots.includes(slot));
  const callsBeforeTick = t.google.busyCalls.length;

  // Guest declines on Google Calendar; tick sync releases the booking and invalidates busyCache.
  const [evt] = [...t.google.events.values()];
  evt.declined = true;
  t.google.setBusy([]);
  const tick = await t.call('POST', '/v1/tick', { token: 'tick-secret' });
  assert.equal(tick.body.released, 1);

  // Immediately within the 60s TTL, GET /v1/slots fetches fresh busy intervals and shows the freed slot.
  const after = await t.call('GET', '/v1/slots?from=2026-09-28&to=2026-09-29');
  assert.equal(after.status, 200);
  assert.equal(t.google.busyCalls.length, callsBeforeTick + 1, 'sync release invalidated freeBusy cache');
  assert.ok(after.body.slots.includes(slot), 'released slot appears immediately');
  await t.close();
});

test('cleanup also drops index entries whose booking already expired on its own', async () => {
  const t = await boot();
  const slot = await firstSlot(t);
  await t.call('POST', '/v1/book', { body: { name: 'Old', email: 'old@example.com', slot, company: '', elapsed: 5000 } });
  // The store expired the guest hash by itself (no tick ran for a month).
  for (const k of t.redis.hashes.keys()) if (k.startsWith('bk:')) t.redis.hashes.delete(k);
  t.setNow(Date.parse(slot) + 31 * 86400000);
  await t.call('POST', '/v1/tick', { token: 'tick-secret' });
  assert.equal((t.redis.zsets.get('bk:start') || new Map()).size, 0, 'no ids left behind');
  await t.close();
});

test('a booking that already has its link is left alone by the tick', async () => {
  const t = await boot();
  const slot = await firstSlot(t);
  await t.call('POST', '/v1/book', { body: { name: 'Ann', email: 'ann@example.com', slot, company: '', elapsed: 5000 } });
  t.setNow(Date.parse(slot) - 10 * 60000);
  const r = await t.call('POST', '/v1/tick', { token: 'tick-secret' });
  assert.equal(r.body.meetLinks, 0);
  await t.close();
});

test('a call that started while ticks were stopped still gets its Meet link', async () => {
  const t = await boot();
  t.google.setMeetPending(true);
  const slot = await firstSlot(t);
  await t.call('POST', '/v1/book', { body: { name: 'Late', email: 'late@example.com', slot, company: '', elapsed: 5000 } });
  t.setNow(Date.parse(slot) + 5 * 60000);
  t.google.setMeetPending(false);
  const r = await t.call('POST', '/v1/tick', { token: 'tick-secret' });
  assert.equal(r.body.meetLinks, 1);
  // Negative control: after the call has ended, nothing is added.
  t.setNow(Date.parse(slot) + 20 * 60000);
  assert.equal((await t.call('POST', '/v1/tick', { token: 'tick-secret' })).body.meetLinks, 0);
  await t.close();
});

test('sync bounds Google Calendar concurrency at 5, isolates per-booking errors, and lowers latency', async () => {
  const t = await boot();
  for (let i = 0; i < 8; i++) {
    await seedBooking(t, {
      id: 'sync-' + i,
      start: MON_0830_IST + (i + 2) * 3600000,
      declined: i === 1 || i === 2,
      onCalendar: i !== 3
    });
  }

  const delayMs = 40;
  let inFlight = 0;
  let maxInFlight = 0;
  const origAttendance = t.google.attendance;
  t.google.attendance = async (id, email) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      await new Promise((r) => setTimeout(r, delayMs));
      if (id === 'evt-sync-4') throw new Error('calendar 503');
      return await origAttendance(id, email);
    } finally {
      inFlight--;
    }
  };

  const started = performance.now();
  const tick = await t.call('POST', '/v1/tick', { token: 'tick-secret' });
  const elapsed = performance.now() - started;

  assert.equal(tick.status, 200);
  assert.equal(tick.body.released, 3, '2 declined + 1 deleted released');
  assert.equal(tick.body.errors, 1, 'one failing booking isolated');
  assert.equal(maxInFlight, 5, 'concurrency capped at 5 workers');
  assert.ok(elapsed < delayMs * 6, `expected bounded parallel latency < ${delayMs * 6}ms, got ${elapsed.toFixed(1)}ms`);
  await t.close();
});

test('addMeetLinks skips existing links, bounds concurrency at 5, isolates errors, and lowers latency', async () => {
  const t = await boot();
  for (let i = 0; i < 9; i++) {
    await seedBooking(t, {
      id: 'meet-' + i,
      start: MON_0830_IST + 5 * 60000 + i * 1000,
      meet: i === 0 ? 'https://meet.google.com/already-set' : ''
    });
  }

  const delayMs = 40;
  let inFlight = 0;
  let maxInFlight = 0;
  let finishMeetCalls = 0;
  const origFinishMeet = t.google.finishMeet;
  t.google.finishMeet = async (id, reqId) => {
    finishMeetCalls++;
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      await new Promise((r) => setTimeout(r, delayMs));
      if (id === 'evt-meet-3') throw new Error('meet api error');
      return await origFinishMeet(id, reqId);
    } finally {
      inFlight--;
    }
  };

  const started = performance.now();
  const tick = await t.call('POST', '/v1/tick', { token: 'tick-secret' });
  const elapsed = performance.now() - started;

  assert.equal(tick.status, 200);
  assert.equal(finishMeetCalls, 8, 'booking that already has a Meet link is skipped');
  assert.equal(tick.body.meetLinks, 7);
  assert.equal(tick.body.errors, 1);
  assert.equal(maxInFlight, 5, 'concurrency capped at 5 workers');
  assert.ok(elapsed < delayMs * 6, `expected bounded parallel latency < ${delayMs * 6}ms, got ${elapsed.toFixed(1)}ms`);
  await t.close();
});

test('tick runs cleanup concurrently with sync->addMeetLinks, keeps sync before addMeetLinks, and batches cleanup deletes', async () => {
  const t = await boot();
  // Upcoming bookings starting within meetLeadMinutes: one declined (must be
  // removed by sync before addMeetLinks), one ok (must get a Meet link).
  await seedBooking(t, { id: 'declined-soon', start: MON_0830_IST + 5 * 60000, declined: true });
  await seedBooking(t, { id: 'ok-soon', start: MON_0830_IST + 6 * 60000 });
  // Four expired bookings older than keepDays (30d).
  for (let i = 0; i < 4; i++) {
    await seedBooking(t, { id: 'old-' + i, start: MON_0830_IST - (31 + i) * DAY, onCalendar: false });
  }

  const delayMs = 50;
  let syncInFlight = 0;
  let syncFinishedAt = 0;
  let addMeetStartedAt = Infinity;
  let cleanupOverlappedSync = false;
  let deletePipelines = 0;
  let maxDeletesInOnePipeline = 0;

  const origAttendance = t.google.attendance;
  t.google.attendance = async (id, email) => {
    syncInFlight++;
    try {
      await new Promise((r) => setTimeout(r, delayMs));
      return await origAttendance(id, email);
    } finally {
      syncInFlight--;
      syncFinishedAt = performance.now();
    }
  };

  const origFinishMeet = t.google.finishMeet;
  t.google.finishMeet = async (id, reqId) => {
    addMeetStartedAt = Math.min(addMeetStartedAt, performance.now());
    await new Promise((r) => setTimeout(r, delayMs));
    return origFinishMeet(id, reqId);
  };

  const origCommand = t.redis.command;
  t.redis.command = async (args) => {
    if (args[0] === 'ZRANGEBYSCORE' && args[2] === 0) {
      await new Promise((r) => setTimeout(r, delayMs / 2));
      if (syncInFlight > 0) cleanupOverlappedSync = true;
      await new Promise((r) => setTimeout(r, delayMs / 2));
    }
    return origCommand(args);
  };

  const origPipeline = t.redis.pipeline;
  t.redis.pipeline = async (list) => {
    const delOld = list.filter((c) => c[0] === 'DEL' && String(c[1]).startsWith('bk:old-')).length;
    if (delOld > 0) {
      deletePipelines++;
      maxDeletesInOnePipeline = Math.max(maxDeletesInOnePipeline, delOld);
    }
    return origPipeline(list);
  };

  const started = performance.now();
  const tick = await t.call('POST', '/v1/tick', { token: 'tick-secret' });
  const elapsed = performance.now() - started;

  assert.equal(tick.status, 200);
  assert.equal(tick.body.released, 1);
  assert.equal(tick.body.meetLinks, 1, 'declined booking never gets a Meet link');
  assert.equal(tick.body.cleaned, 4);
  assert.equal(tick.body.errors, 0);
  assert.equal(cleanupOverlappedSync, true, 'cleanup ran concurrently with sync');
  assert.ok(addMeetStartedAt >= syncFinishedAt, 'addMeetLinks started only after sync finished');
  assert.equal(deletePipelines, 1, 'all expired bookings deleted in one Redis pipeline');
  assert.equal(maxDeletesInOnePipeline, 4);
  // Sequential would be ~150ms (50ms sync + 50ms addMeet + 50ms cleanup); parallel is ~100ms.
  assert.ok(elapsed < delayMs * 2.8, `expected parallel tick latency < ${delayMs * 2.8}ms, got ${elapsed.toFixed(1)}ms`);
  await t.close();
});

test('a link Google finishes a moment later is saved while the guest waits', async () => {
  const t = await boot();
  t.google.setMeetPending(true);
  let asked = 0;
  const orig = t.google.finishMeet;
  t.google.finishMeet = async (id) => { if (++asked === 2) t.google.setMeetPending(false); return orig(id); };
  const slot = await firstSlot(t);
  const r = await t.call('POST', '/v1/book', { body: { name: 'Mia', email: 'mia@example.com', slot, company: '', elapsed: 5000 } });
  assert.equal(r.status, 200);
  assert.equal(asked, 2);
  t.setNow(Date.parse(slot) - 10 * 60000);
  assert.equal((await t.call('POST', '/v1/tick', { token: 'tick-secret' })).body.meetLinks, 0, 'nothing left to do');
  await t.close();
});

test('a link that is still missing is never written down as done, and a calendar error does not lose the booking', async () => {
  const t = await boot();
  t.google.setMeetPending(true);
  const slot = await firstSlot(t);
  const orig = t.google.finishMeet;
  t.google.finishMeet = async () => { throw new Error('calendar is away'); };
  const r = await t.call('POST', '/v1/book', { body: { name: 'Noa', email: 'noa@example.com', slot, company: '', elapsed: 5000 } });
  assert.equal(r.status, 200, 'the booking stands');
  t.google.finishMeet = orig;
  t.setNow(Date.parse(slot) - 15 * 60000);
  for (let i = 0; i < 2; i++) assert.equal((await t.call('POST', '/v1/tick', { token: 'tick-secret' })).body.meetLinks, 0, 'still pending, not counted');
  t.google.setMeetPending(false);
  assert.equal((await t.call('POST', '/v1/tick', { token: 'tick-secret' })).body.meetLinks, 1, 'the next tick gets it');
  await t.close();
});

test('a calendar that hangs keeps the guest waiting three seconds at most', async () => {
  const t = await boot();
  t.google.setMeetPending(true);
  let letGo;
  t.google.finishMeet = () => new Promise((r) => { letGo = () => r(''); });
  const slot = await firstSlot(t);
  const from = performance.now();
  const r = await t.call('POST', '/v1/book', { body: { name: 'Oli', email: 'oli@example.com', slot, company: '', elapsed: 5000 } });
  assert.equal(r.status, 200);
  assert.ok(performance.now() - from < 4500);
  letGo();
  await t.close();
});
