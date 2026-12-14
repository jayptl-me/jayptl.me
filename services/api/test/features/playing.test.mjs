// GET /v1/playing and the manual entry.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, MON_0830_IST } from '../helpers/boot.mjs';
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
  let steamEntered;
  const started = new Promise((r) => { steamEntered = r; });
  const steam = {
    get calls() { return calls; },
    async activity() {
      calls++;
      steamEntered();
      await gate;
      return { game: 'Hades II', now: true, at: '2026-09-27T18:00:00.000Z', recentMinutes: 300 };
    }
  };
  const t = await boot({ steam, steamEnv: true });
  const before = t.redis.calls;
  const pending = Promise.all(Array.from({ length: 5 }, () => t.call('GET', '/v1/playing')));
  await started;
  await new Promise((r) => setTimeout(r, 20));
  release();
  const results = await pending;
  assert.equal(steam.calls, 1, 'concurrent misses share one Steam fetch');
  assert.equal(t.redis.calls - before, 2, 'one pipelined read plus one play:steam SET');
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
  let steamEntered;
  const started = new Promise((r) => { steamEntered = r; });
  const steam = {
    get calls() { return calls; },
    async activity() {
      calls++;
      if (calls === 1) {
        steamEntered();
        await gate;
        throw new Error('steam down');
      }
      return { game: 'Silksong', now: true, at: '2026-09-28T03:00:00.000Z', recentMinutes: 60 };
    }
  };
  const t = await boot({ steam, steamEnv: true });
  const origCommand = t.redis.command;
  const pending = Promise.all(Array.from({ length: 3 }, () => t.call('GET', '/v1/playing')));
  await started;
  await new Promise((r) => setTimeout(r, 20));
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
  t.setNow(MON_0830_IST + 60000);
  const recovered = await t.call('GET', '/v1/playing');
  assert.equal(recovered.status, 200);
  assert.equal(recovered.body.game, 'Silksong');
  assert.equal(steam.calls, 2);

  // If writing the cache throws, inflight is still cleared for later requests.
  t.redis.kv.delete('play:steam');
  t.setNow(MON_0830_IST + 120000);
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

test('now playing: cold read with warm play:steam uses 1 pipelined round trip and warm repeats use 0', async () => {
  const steam = fakeSteam({ game: 'Hades II', now: false, at: '2026-09-27T18:00:00.000Z', recentMinutes: 300 });
  const t = await boot({ steam, steamEnv: true });
  t.redis.kv.set('play:steam', JSON.stringify({ game: 'Hades II', now: false, at: '2026-09-27T18:00:00.000Z', recentMinutes: 300 }));

  const beforeCold = t.redis.calls;
  const cold = await t.call('GET', '/v1/playing');
  assert.equal(cold.status, 200);
  assert.equal(cold.body.game, 'Hades II');
  assert.equal(cold.body.source, 'steam');
  assert.equal(t.redis.calls - beforeCold, 1, 'cold read with warm play:steam uses 1 pipelined round trip');
  assert.equal(steam.calls, 0);

  // Within the 60-second TTL, repeat reads use 0 Redis round trips.
  t.setNow(MON_0830_IST + 59999);
  const beforeWarm = t.redis.calls;
  const warm = await t.call('GET', '/v1/playing');
  assert.equal(warm.status, 200);
  assert.deepEqual(warm.body, cold.body);
  assert.equal(t.redis.calls - beforeWarm, 0, 'warm repeat within 60s uses 0 Redis round trips');

  // After 60 seconds, the in-memory cache expires and refreshes in 1 pipelined round trip.
  t.setNow(MON_0830_IST + 60000);
  const beforeExpired = t.redis.calls;
  const expired = await t.call('GET', '/v1/playing');
  assert.equal(expired.status, 200);
  assert.equal(expired.body.game, 'Hades II');
  assert.equal(t.redis.calls - beforeExpired, 1, 'expired read refreshes in 1 pipelined round trip');
  await t.close();
});

test('now playing: skips play:steam and Steam API when Steam is not configured', async () => {
  const steam = fakeSteam({ game: 'Hades II', now: true, at: '2026-09-27T18:00:00.000Z', recentMinutes: 300 });
  const t = await boot({ steam, steamEnv: false });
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

  const beforeCold = t.redis.calls;
  const cold = await t.call('GET', '/v1/playing');
  assert.equal(cold.status, 200);
  assert.equal(cold.body.game, 'Celeste');
  assert.equal(cold.body.source, 'manual');
  assert.equal(t.redis.calls - beforeCold, 1);
  assert.equal(steam.calls, 0);
  assert.deepEqual(seenKeys, ['GET:play:manual']);

  const beforeWarm = t.redis.calls;
  const warm = await t.call('GET', '/v1/playing');
  assert.equal(warm.status, 200);
  assert.equal(warm.body.game, 'Celeste');
  assert.equal(t.redis.calls - beforeWarm, 0);
  await t.close();
});

test('now playing: POST and DELETE /v1/admin/playing invalidate cache immediately, including mid-refresh', async () => {
  const steam = fakeSteam({ game: 'Hades II', now: false, at: '2026-09-27T18:00:00.000Z', recentMinutes: 300 });
  const t = await boot({ steam, steamEnv: true });
  t.redis.kv.set('play:steam', JSON.stringify({ game: 'Hades II', now: false, at: '2026-09-27T18:00:00.000Z', recentMinutes: 300 }));

  // Pause the first cold refresh right after the pipeline reads the pre-admin state.
  let enteredRefresh;
  const entered = new Promise((r) => { enteredRefresh = r; });
  let releaseRefresh;
  const gate = new Promise((r) => { releaseRefresh = r; });
  const origPipeline = t.redis.pipeline;
  let paused = false;
  t.redis.pipeline = async (list) => {
    const res = await origPipeline(list);
    if (!paused) {
      paused = true;
      enteredRefresh();
      await gate;
    }
    return res;
  };

  const staleReq = t.call('GET', '/v1/playing');
  await entered;

  // Admin posts a manual override while the older refresh is still in flight.
  const posted = await t.call('POST', '/v1/admin/playing', {
    token: 'admin-secret',
    body: { game: 'Balatro', platform: 'Steam Deck', now: true }
  });
  assert.equal(posted.status, 200);

  // Release the older refresh; it answers its caller without poisoning the cache.
  releaseRefresh();
  const stale = await staleReq;
  assert.equal(stale.status, 200);
  assert.equal(stale.body.game, 'Hades II');

  // Immediate read (within 60s TTL) sees the new manual override.
  const afterPost = await t.call('GET', '/v1/playing');
  assert.equal(afterPost.status, 200);
  assert.equal(afterPost.body.game, 'Balatro');
  assert.equal(afterPost.body.source, 'manual');

  // Repeat read within 60s is served from memory (0 Redis round trips).
  const beforeWarm = t.redis.calls;
  const warmPost = await t.call('GET', '/v1/playing');
  assert.equal(warmPost.body.game, 'Balatro');
  assert.equal(t.redis.calls - beforeWarm, 0);

  // DELETE /v1/admin/playing invalidates the warm cache immediately.
  const deleted = await t.call('DELETE', '/v1/admin/playing', { token: 'admin-secret' });
  assert.equal(deleted.status, 200);
  const afterDelete = await t.call('GET', '/v1/playing');
  assert.equal(afterDelete.status, 200);
  assert.equal(afterDelete.body.game, 'Hades II');
  assert.equal(afterDelete.body.source, 'steam');
  await t.close();
});

test('now playing: failed Redis write during cold refresh clears inflight, returns 500, and lets next request succeed', async () => {
  const steam = fakeSteam({ game: 'Silksong', now: true, at: '2026-09-28T03:00:00.000Z', recentMinutes: 60 });
  const t = await boot({ steam, steamEnv: true });
  const origCommand = t.redis.command;
  let failOnce = true;
  t.redis.command = async (args) => {
    if (failOnce && args[0] === 'SET' && args[1] === 'play:steam') {
      failOnce = false;
      throw new Error('redis write failed');
    }
    return origCommand(args);
  };

  const errRes = await t.call('GET', '/v1/playing');
  assert.equal(errRes.status, 500);

  // Immediately retrying (without advancing clock) succeeds and caches the result.
  const okRes = await t.call('GET', '/v1/playing');
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.game, 'Silksong');
  assert.equal(okRes.body.source, 'steam');
  assert.equal(steam.calls, 2);

  // Subsequent warm read hits memory cache (0 Redis round trips).
  const beforeWarm = t.redis.calls;
  const warmRes = await t.call('GET', '/v1/playing');
  assert.equal(warmRes.status, 200);
  assert.equal(warmRes.body.game, 'Silksong');
  assert.equal(t.redis.calls - beforeWarm, 0);
  await t.close();
});
