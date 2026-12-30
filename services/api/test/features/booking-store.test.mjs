// The booking keys themselves: guest data expires even if the tick stops,
// and reads cost one round trip, not one per booking.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakeRedis } from '../fakes/index.mjs';

const require = createRequire(import.meta.url);
const { createStore } = require('../../src/core/store.js');
const { createRedis } = require('../../src/clients/redis.js');

const DAY = 86400000;
const START = Date.parse('2026-09-28T05:00:00Z');

function booking(i) {
  return { id: 'b' + i, eventId: 'e' + i, name: 'N' + i, email: `n${i}@example.com`, note: '', start: START + i * 3600000, end: START + i * 3600000 + 900000 };
}

test('every booking carries its own expiry, 30 days after the call', async () => {
  const redis = fakeRedis();
  const store = createStore(redis, { keepDays: 30 });
  const b = booking(0);
  await store.saveBooking(b, 'hash');
  assert.equal(redis.expiresAt.get('bk:b0'), b.end + 30 * DAY, 'deleted by the store itself if no tick ever runs');
  // Negative control: the booking is still readable now.
  assert.equal((await store.booking('b0')).email, 'n0@example.com');
});

test('reading many bookings is one round trip for the ids and one for the details', async () => {
  const redis = fakeRedis();
  const store = createStore(redis, { keepDays: 30 });
  for (let i = 0; i < 6; i++) await store.saveBooking(booking(i), 'hash');
  const before = redis.calls;
  const list = await store.bookingsBetween(0, '+inf');
  assert.equal(list.length, 6);
  assert.deepEqual(list.map((b) => b.id), ['b0', 'b1', 'b2', 'b3', 'b4', 'b5'], 'same order as before');
  assert.ok(redis.calls - before <= 2, `round trips: ${redis.calls - before}`);
  const n = redis.calls;
  assert.equal(await store.upcomingForEmail('hash', START), 6);
  assert.ok(redis.calls - n <= 2, `upcoming round trips: ${redis.calls - n}`);
});

async function meetAfterCancel(redis) {
  const store = createStore(redis, { keepDays: 30 });
  const b = { ...booking(1), start: Date.now() + DAY, end: Date.now() + DAY + 900000 };
  await store.saveBooking(b, 'hash');
  // Positive control: a booking that stands gets its link.
  assert.equal(await store.setMeet(b, 'https://meet.example/x'), true);
  assert.equal((await store.booking(b.id)).meet, 'https://meet.example/x');
  await store.deleteBooking(b, 'hash');
  assert.equal(await store.setMeet(b, 'https://meet.example/x'), false);
  assert.equal(await store.booking(b.id), null, 'a cancelled booking stays gone');
}
test('a Meet link written after a cancel does not bring the booking back', () => meetAfterCancel(fakeRedis()));
// The fake only imitates the script; this runs it for real:
//   TEST_REDIS_URL=redis://127.0.0.1:6379 node --test test/features/booking-store.test.mjs
test('the same against a real Redis', { skip: !process.env.TEST_REDIS_URL }, async () => {
  const redis = createRedis(process.env.TEST_REDIS_URL, { log: () => {} });
  try { await meetAfterCancel(redis); } finally { redis.quit(); }
});
test('deleteBookings removes many bookings in one Redis pipeline and skips empty lists', async () => {
  const redis = fakeRedis();
  const store = createStore(redis, { keepDays: 30 });
  const entries = [];
  for (let i = 0; i < 5; i++) {
    const b = booking(i);
    const emailHash = 'hash-' + i;
    await store.saveBooking(b, emailHash);
    entries.push({ booking: b, emailHash });
  }

  const beforeEmpty = redis.calls;
  await store.deleteBookings([]);
  assert.equal(redis.calls, beforeEmpty, 'empty list makes no Redis calls');

  const before = redis.calls;
  await store.deleteBookings(entries);
  assert.equal(redis.calls - before, 1, 'all deletes sent in a single pipeline');
  assert.equal((await store.bookingsBetween(0, '+inf')).length, 0);
  assert.equal([...redis.hashes.keys()].filter((k) => k.startsWith('bk:')).length, 0);
  assert.equal((redis.zsets.get('bk:start') || new Map()).size, 0);
  for (const { emailHash } of entries) {
    assert.equal((redis.sets.get('bk:email:' + emailHash) || new Set()).size, 0);
  }
});

test('bookingWindowsBetween fetches start and end via HMGET, skips expired hashes, and never issues HGETALL', async () => {
  const redis = fakeRedis();
  const store = createStore(redis, { keepDays: 30 });
  for (let i = 0; i < 4; i++) await store.saveBooking(booking(i), 'hash');
  // Simulate an expired hash whose id is still present in bk:start, plus a corrupt entry.
  redis.hashes.delete('bk:b1');
  redis.hashes.get('bk:b2').set('start', 'not-a-number');

  const commands = [];
  const origCommand = redis.command.bind(redis);
  const origPipeline = redis.pipeline.bind(redis);
  redis.command = async (args) => {
    commands.push(args);
    return origCommand(args);
  };
  redis.pipeline = async (list) => {
    commands.push(...list);
    return origPipeline(list);
  };

  const beforeEmpty = redis.calls;
  const empty = await store.bookingWindowsBetween(0, START - 1);
  assert.deepEqual(empty, []);
  assert.equal(redis.calls - beforeEmpty, 1, 'empty range skips HMGET pipeline');

  commands.length = 0;
  const before = redis.calls;
  const windows = await store.bookingWindowsBetween(START, START + 4 * 3600000);
  assert.equal(redis.calls - before, 2, 'one ZRANGEBYSCORE plus one HMGET pipeline');
  assert.deepEqual(windows, [
    { start: booking(0).start, end: booking(0).end },
    { start: booking(3).start, end: booking(3).end }
  ]);
  for (const w of windows) {
    assert.deepEqual(Object.keys(w).sort(), ['end', 'start'], 'only start and end are returned');
  }
  assert.equal(commands[0][0], 'ZRANGEBYSCORE');
  const hmgets = commands.slice(1);
  assert.equal(hmgets.length, 4);
  for (const cmd of hmgets) {
    assert.deepEqual([cmd[0], cmd[2], cmd[3]], ['HMGET', 'start', 'end']);
  }
  assert.ok(commands.every((cmd) => cmd[0] !== 'HGETALL'), 'never issues HGETALL');
});
