// GET /v1/playing and the manual entry.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from '../helpers/boot.mjs';
import { fakeSteam } from '../fakes/index.mjs';

test('now playing: newest of Steam and the manual entry wins, Steam is cached', async () => {
  const steam = fakeSteam({ game: 'Hades II', now: false, at: '2026-09-27T18:00:00.000Z', recentMinutes: 300 });
  const t = await boot({ steam, steamEnv: true });
  let r = await t.call('GET', '/v1/playing');
  assert.equal(r.body.game, 'Hades II');
  assert.equal(r.body.source, 'steam');
  assert.equal((await t.call('POST', '/v1/admin/playing', { body: { game: 'Fortnite' } })).status, 401);
  const set = await t.call('POST', '/v1/admin/playing', { token: 'admin-secret', body: { game: 'Fortnite', platform: 'Epic', now: true } });
  assert.equal(set.status, 200);
  r = await t.call('GET', '/v1/playing');
  assert.equal(r.body.game, 'Fortnite', 'manual entry is newer');
  assert.equal(steam.calls, 1, 'Steam answer cached for 5 minutes');
  await t.call('DELETE', '/v1/admin/playing', { token: 'admin-secret' });
  r = await t.call('GET', '/v1/playing');
  assert.equal(r.body.game, 'Hades II');
  await t.close();
});

test('now playing: concurrent Steam misses coalesce into one fetch', async () => {
  let calls = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const steam = {
    get calls() { return calls; },
    async activity() {
      calls++;
      await gate;
      return { game: 'Hades II', now: true, at: '2026-09-27T18:00:00.000Z', recentMinutes: 300 };
    }
  };
  const t = await boot({ steam, steamEnv: true });
  let manualReads = 0;
  let allStarted;
  const started = new Promise((r) => { allStarted = r; });
  const origPipeline = t.redis.pipeline;
  t.redis.pipeline = async (list) => {
    if (list.some(args => args[0] === 'GET' && args[1] === 'play:manual') && ++manualReads === 5) allStarted();
    return origPipeline(list);
  };
  const pending = Promise.all(Array.from({ length: 5 }, () => t.call('GET', '/v1/playing')));
  await started;
  release();
  const results = await pending;
  assert.equal(steam.calls, 1, 'concurrent misses share one Steam fetch');
  for (const res of results) {
    assert.equal(res.status, 200);
    assert.equal(res.body.game, 'Hades II');
    assert.equal(res.body.source, 'steam');
  }
  await t.close();
});

test('now playing: concurrent misses recover after Steam or cache errors', async () => {
  let calls = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const steam = {
    get calls() { return calls; },
    async activity() {
      calls++;
      if (calls === 1) {
        await gate;
        throw new Error('steam down');
      }
      return { game: 'Silksong', now: true, at: '2026-09-28T03:00:00.000Z', recentMinutes: 60 };
    }
  };
  const t = await boot({ steam, steamEnv: true });
  let manualReads = 0;
  let allStarted;
  const started = new Promise((r) => { allStarted = r; });
  const origCommand = t.redis.command;
  const origPipeline = t.redis.pipeline;
  t.redis.pipeline = async (list) => {
    if (list.some(args => args[0] === 'GET' && args[1] === 'play:manual') && ++manualReads === 3) allStarted();
    return origPipeline(list);
  };
  const pending = Promise.all(Array.from({ length: 3 }, () => t.call('GET', '/v1/playing')));
  await started;
  release();
  const failed = await pending;
  assert.equal(steam.calls, 1, 'concurrent failing misses share one Steam call');
  for (const res of failed) {
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {});
  }
  assert.equal(t.redis.kv.get('play:steam'), 'null', 'Steam failure still caches null');

  // After cache expiry, a subsequent request fetches fresh and succeeds.
  t.redis.kv.delete('play:steam');
  const recovered = await t.call('GET', '/v1/playing');
  assert.equal(recovered.status, 200);
  assert.equal(recovered.body.game, 'Silksong');
  assert.equal(steam.calls, 2);

  // If writing the cache throws, inflight is still cleared for later requests.
  t.redis.kv.delete('play:steam');
  let failSetOnce = true;
  t.redis.command = async (args) => {
    if (failSetOnce && args[0] === 'SET' && args[1] === 'play:steam') {
      failSetOnce = false;
      throw new Error('redis write failed');
    }
    return origCommand(args);
  };
  const errRes = await t.call('GET', '/v1/playing');
  assert.equal(errRes.status, 500);
  const afterErr = await t.call('GET', '/v1/playing');
  assert.equal(afterErr.status, 200);
  assert.equal(afterErr.body.game, 'Silksong');
  assert.equal(steam.calls, 4);
  await t.close();
});


test('warm Steam and manual reads cost one Redis round trip with no stale cross-instance manual result', async () => {
  const steam = fakeSteam({ game: 'Old Steam game', at: '2026-09-27T18:00:00.000Z', now: false });
  const a = await boot({ steam, steamEnv: true });
  const b = await boot({ steam, steamEnv: true, redis: a.redis });
  try {
    const before = await b.call('GET', '/v1/playing');
    assert.equal(before.body.game, 'Old Steam game');
    const reads = a.redis.calls;
    assert.deepEqual((await b.call('GET', '/v1/playing')).body, before.body);
    assert.equal(a.redis.calls - reads, 1, 'paired manual/Steam cache read in one Redis round trip');
    const set = await a.call('POST', '/v1/admin/playing', { token: 'admin-secret', body: { game: 'New manual game', now: true } });
    assert.equal(set.status, 200);
    const updated = await b.call('GET', '/v1/playing');
    assert.equal(updated.body.game, 'New manual game');
    assert.equal(updated.body.source, 'manual');
    assert.equal(updated.body.now, true);
    assert.equal((await a.call('DELETE', '/v1/admin/playing', { token: 'admin-secret' })).status, 200);
    assert.deepEqual((await b.call('GET', '/v1/playing')).body, before.body);
    assert.equal(steam.calls, 1, 'existing shared Steam cache and coalescing preserved');
  } finally {
    await a.close(); await b.close();
  }
});

test('now playing: skips play:steam and Steam API when Steam is not configured', async () => {
  const steam = fakeSteam({ game: 'Hades II', now: true, at: '2026-09-27T18:00:00.000Z', recentMinutes: 300 });
  const t = await boot({ steam, steamEnv: false });
  try {
    t.redis.kv.set('play:manual', JSON.stringify({ game: 'Celeste', platform: 'Switch', at: '2026-09-28T02:00:00.000Z', now: true }));

    const seenKeys = [];
    const origCommand = t.redis.command;
    const origPipeline = t.redis.pipeline;
    t.redis.command = async (args) => {
      seenKeys.push(args.join(':'));
      return origCommand(args);
    };
    t.redis.pipeline = async (list) => {
      for (const args of list) seenKeys.push(args.join(':'));
      return origPipeline(list);
    };

    const before = t.redis.calls;
    const res = await t.call('GET', '/v1/playing');
    assert.equal(res.status, 200);
    assert.equal(res.body.game, 'Celeste');
    assert.equal(res.body.source, 'manual');
    assert.equal(t.redis.calls - before, 1);
    assert.equal(steam.calls, 0);
    assert.deepEqual(seenKeys, ['GET:play:manual']);
  } finally {
    await t.close();
  }
});
