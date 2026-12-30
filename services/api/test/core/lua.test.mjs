// The scripts that run inside Redis. The fake only imitates them, so the same
// checks run against a real, empty Redis when there is one (CI has one):
//   TEST_REDIS_URL=redis://127.0.0.1:6379 node --test test/core/lua.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakeRedis } from '../fakes/index.mjs';

const require = createRequire(import.meta.url);
const { createStore } = require('../../src/core/store.js');
const { createRedis } = require('../../src/clients/redis.js');

const CHECKS = {
  async 'a link written after a cancel does not bring the booking back'(store) {
    const start = Date.now() + 86400000;
    const b = { id: 'b1', eventId: 'e1', name: 'N', email: 'n@example.com', note: '', start, end: start + 900000 };
    await store.saveBooking(b, 'hash');
    assert.equal(await store.setMeet(b, 'https://meet.example/x'), true);
    assert.equal((await store.booking('b1')).meet, 'https://meet.example/x');
    await store.deleteBooking(b, 'hash');
    assert.equal(await store.setMeet(b, 'https://meet.example/x'), false);
    assert.equal(await store.booking('b1'), null);
  },
  async 'a site counts its paths up to the limit, and known paths beyond it'(store) {
    assert.deepEqual(await store.siteHit('notes', '/a', 2), { views: 1, total: 1 });
    assert.deepEqual(await store.siteHit('notes', '/b', 2), { views: 1, total: 2 });
    assert.equal(await store.siteHit('notes', '/c', 2), null, 'a third path is refused');
    assert.deepEqual(await store.siteHit('notes', '/a', 2), { views: 2, total: 3 }, 'and was not counted');
  },
  async 'twenty hits at once never pass the limit'(store) {
    const got = await Promise.all(Array.from({ length: 20 }, (_, i) => store.siteHit('rush', '/' + i, 5)));
    assert.equal(got.filter(Boolean).length, 5);
    assert.equal(Math.max(...got.filter(Boolean).map((g) => g.total)), 5);
  },
  async 'the workbench takes an id once and stops at its limit'(store) {
    assert.equal(await store.benchAdd({ id: 'one', text: 'first' }, 2), true);
    assert.equal(await store.benchAdd({ id: 'one', text: 'other' }, 2), false, 'an id is never overwritten');
    assert.equal(await store.benchAdd({ id: 'two' }, 2), true);
    assert.equal(await store.benchAdd({ id: 'three' }, 2), false);
    assert.equal(JSON.parse(await store.benchRaw('one')).text, 'first');
  },
  async 'only the text that was seen can be replaced, and only once'(store) {
    await store.benchAdd({ id: 'swap', text: 'seen' }, 99);
    const seen = await store.benchRaw('swap');
    const tries = await Promise.all([1, 2, 3].map((n) => store.benchSwap('swap', seen, { id: 'swap', text: 'yes ' + n })));
    assert.equal(tries.filter(Boolean).length, 1);
    assert.equal(await store.benchSwap('swap', seen, { id: 'swap', text: 'late' }), false);
    assert.equal(await store.benchSwap('missing', '', { id: 'missing' }), false, 'nothing appears from nowhere');
    assert.equal(await store.benchRaw('missing'), null);
  },
  async 'the owner deletes only the exact text that was read'(store) {
    await store.benchAdd({ id: 'gone', state: 'waiting', at: 0 }, 9);
    const raw = await store.benchRaw('gone');
    assert.equal(await store.benchDelete('gone', raw + ' '), false);
    assert.ok(await store.benchRaw('gone'));
    assert.equal(await store.benchDelete('gone', raw), true);
    assert.equal(await store.benchDelete('gone', raw), false);
    assert.equal(await store.benchRaw('gone'), null);
  },
  async 'waiting work expires without touching approved work'(store) {
    await store.benchAdd({ id: 'old', state: 'waiting', at: 0 }, 2);
    await store.benchAdd({ id: 'keep', state: 'approved', at: 0 }, 2);
    assert.equal(await store.benchTidy(7 * 86400000, 7 * 86400000, 60 * 86400000), 1);
    assert.equal(await store.benchRaw('old'), null);
    assert.ok(await store.benchRaw('keep'));
  }
};

for (const [name, check] of Object.entries(CHECKS)) test(name, () => check(createStore(fakeRedis())));

test('the same scripts in a real Redis', { skip: !process.env.TEST_REDIS_URL }, async (t) => {
  const redis = createRedis(process.env.TEST_REDIS_URL, { log: () => {} });
  try {
    assert.equal(await redis.command(['DBSIZE']), 0, 'only ever run against an empty Redis');
    for (const [name, check] of Object.entries(CHECKS)) {
      await t.test(name, async () => {
        try { await check(createStore(redis)); } finally { await redis.command(['FLUSHDB']); }
      });
    }
  } finally { await redis.quit(); }
});
