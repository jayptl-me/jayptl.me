// Server bootstrap: module import isolation, unavailable Proxy guard,
// graceful shutdown (keep-alive + awaited redis.quit + timeout), and signal wiring.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

test('negative control: importing server.js does not bind a port or attach process signal handlers', () => {
  const beforeSigterm = process.listenerCount('SIGTERM');
  const beforeSigint = process.listenerCount('SIGINT');
  const beforeRej = process.listenerCount('unhandledRejection');
  const beforeExc = process.listenerCount('uncaughtException');

  const mod = require('../../src/core/server.js');
  assert.equal(typeof mod.createServer, 'function');
  assert.equal(typeof mod.startServer, 'function');

  assert.equal(process.listenerCount('SIGTERM'), beforeSigterm);
  assert.equal(process.listenerCount('SIGINT'), beforeSigint);
  assert.equal(process.listenerCount('unhandledRejection'), beforeRej);
  assert.equal(process.listenerCount('uncaughtException'), beforeExc);
});

test('remote storage requires TLS, with a loopback exception for development and tests', () => {
  const { createServer } = require('../../src/core/server.js');
  const boot = (url) => createServer({
    env: { PORT: '0', REDIS_URL: url }, log: () => {},
    createRedis: () => ({ quit: async () => {} }), createStore: () => ({})
  });
  assert.throws(() => boot('redis://redis.example.com:6379'), /REDIS_URL.*rediss:\/\//);
  assert.throws(() => boot('REDIS://redis.example.com:6379'), /rediss:\/\//);
  assert.throws(() => boot('rediss://me:hunter2-secret@bad host'), (e) => /not a valid address/.test(e.message) && !require('node:util').inspect(e).includes('hunter2'));
  for (const url of ['rediss://redis.example.com:6379', 'redis://127.0.0.1:6379', 'redis://localhost:6379', 'redis://[::1]:6379']) {
    assert.doesNotThrow(() => boot(url), url);
  }
});

test('startup refuses equal secrets and names only the settings, never their value', () => {
  const { createServer } = require('../../src/core/server.js');
  const names = ['TICK_SECRET', 'ADMIN_SECRET', 'TOKEN_SECRET', 'HIT_SECRET', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REFRESH_TOKEN', 'STEAM_API_KEY', 'DRAFT_SECRET', 'PUBLISH_SECRET'];
  const value = 'zQ9v-duplicate-test-value-42';
  let clients = 0;
  for (const other of names.slice(1)) {
    assert.throws(() => createServer({
      env: { PORT: '0', REDIS_URL: 'rediss://redis.example.com', TICK_SECRET: value, [other]: value },
      log: () => {}, createRedis: () => { clients++; return { quit: async () => {} }; }, createStore: () => ({})
    }), (error) => {
      assert.ok(error.message.includes('TICK_SECRET') && error.message.includes(other));
      assert.ok(!error.message.includes(value) && !error.message.includes(value.slice(0, 12)));
      return true;
    }, other);
  }
  assert.equal(clients, 0, 'a duplicate is refused before opening the store');
});

test('unavailable Proxy returns undefined for then and rejects method calls with status 503', async () => {
  const { unavailable } = require('../../src/core/server.js');

  assert.equal(unavailable.then, undefined);
  assert.equal(await Promise.resolve(unavailable), unavailable);

  // Negative control: calling an actual method rejects with 503 not_configured.
  await assert.rejects(
    unavailable.activity(),
    (err) => err.status === 503 && err.code === 'not_configured' && err.message === 'not configured'
  );
  await assert.rejects(
    unavailable.busy(),
    (err) => err.status === 503 && err.code === 'not_configured'
  );
});

test('shutdown awaits redis.quit() and closes idle keep-alive connections before exiting', async () => {
  const { createServer } = require('../../src/core/server.js');
  const events = [];
  let releaseQuit;
  const fakeRedis = {
    quit() {
      events.push('quit:start');
      return new Promise((resolve) => {
        releaseQuit = () => {
          events.push('quit:done');
          resolve();
        };
      });
    }
  };

  let exitCode = null;
  let onExit;
  const exited = new Promise((r) => { onExit = r; });

  const { server, shutdown } = createServer({
    env: { PORT: '0', REDIS_URL: 'redis://127.0.0.1:6379' },
    log: () => {},
    createRedis: () => fakeRedis,
    createStore: () => ({}),
    exit: (code) => {
      events.push(`exit:${code}`);
      exitCode = code;
      onExit(code);
    },
    shutdownTimeoutMs: 5000
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();

  // Open a keep-alive HTTP connection so server.close() would stall unless idle connections are closed.
  const agent = new http.Agent({ keepAlive: true });
  await new Promise((resolve, reject) => {
    const req = http.get({ hostname: '127.0.0.1', port, path: '/health', agent }, (res) => {
      res.resume();
      res.on('end', resolve);
    });
    req.on('error', reject);
  });

  try {
    const done = shutdown();
    // However long the machine takes to close the server, up to 4 seconds.
    for (let i = 0; i < 400 && !events.length; i++) await new Promise((r) => setTimeout(r, 10));

    assert.deepEqual(events, ['quit:start'], 'must not exit before redis.quit() resolves');
    assert.equal(exitCode, null);

    releaseQuit();
    await Promise.all([done, exited]);
    assert.deepEqual(events, ['quit:start', 'quit:done', 'exit:0']);
    assert.equal(exitCode, 0);
  } finally {
    agent.destroy();
  }
});

test('a server that cannot be closed is not reported as a clean stop', async () => {
  const { createServer } = require('../../src/core/server.js');
  const logs = [];
  const exits = [];
  let quits = 0;
  const { shutdown } = createServer({
    env: { PORT: '0', REDIS_URL: 'redis://127.0.0.1:6379' },
    log: (...args) => logs.push(args.join(' ')),
    createRedis: () => ({ quit: async () => { quits++; } }),
    createStore: () => ({}),
    exit: (code) => exits.push(code)
  });
  await shutdown(); // never listened, so close reports an error
  assert.deepEqual(exits, [1]);
  assert.equal(quits, 1, 'the store is still closed');
  assert.ok(logs.some((l) => l.includes('server close failed')));
});

test('shutdown handles redis.quit() rejection cleanly without unhandled rejection', async () => {
  const { createServer } = require('../../src/core/server.js');
  const logs = [];
  const exits = [];
  const fakeRedis = {
    quit: () => Promise.reject(new Error('socket already closed'))
  };

  const { server, shutdown } = createServer({
    env: { PORT: '0', REDIS_URL: 'redis://127.0.0.1:6379' },
    log: (...args) => logs.push(args.join(' ')),
    createRedis: () => fakeRedis,
    createStore: () => ({}),
    exit: (code) => exits.push(code),
    shutdownTimeoutMs: 5000
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  await shutdown();
  assert.deepEqual(exits, [0]);
  assert.ok(logs.some((l) => l.includes('socket already closed')));
});

test('shutdown enforces safety timeout when redis.quit() hangs', async () => {
  const { createServer } = require('../../src/core/server.js');
  const exits = [];
  const fakeRedis = {
    quit: () => new Promise(() => {}) // never resolves
  };

  const { server, shutdown } = createServer({
    env: { PORT: '0', REDIS_URL: 'redis://127.0.0.1:6379' },
    log: () => {},
    createRedis: () => fakeRedis,
    createStore: () => ({}),
    exit: (code) => exits.push(code),
    shutdownTimeoutMs: 50
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  // Hold the event loop open like a hung TCP socket would so the unreffed safety timer can fire.
  const hold = setTimeout(() => {}, 1000);
  try {
    await shutdown();
    assert.deepEqual(exits, [0]);
  } finally {
    clearTimeout(hold);
  }
});

test('createServer wires configured clients and startServer attaches process handlers', async () => {
  const { startServer, unavailable } = require('../../src/core/server.js');
  const proc = new EventEmitter();
  const exits = [];
  const logs = [];
  const wired = {};

  const instance = startServer({
    env: {
      PORT: '0',
      REDIS_URL: 'redis://127.0.0.1:6379',
      TOKEN_SECRET: 'tok',
      GOOGLE_CLIENT_ID: 'cid',
      GOOGLE_CLIENT_SECRET: 'csec',
      GOOGLE_REFRESH_TOKEN: 'rtok',
      STEAM_API_KEY: 'skey',
      STEAM_ID: '12345'
    },
    proc,
    log: (...args) => logs.push(args.join(' ')),
    exit: (code) => exits.push(code),
    createRedis: () => ({ quit: async () => {} }),
    createStore: () => ({ kind: 'store' }),
    createGoogle: () => ({ kind: 'google' }),
    createSteam: () => ({ kind: 'steam' }),
    createApp: (deps) => {
      Object.assign(wired, deps);
      return (_req, res) => { res.statusCode = 200; res.end('ok'); };
    }
  });

  await new Promise((r) => {
    if (instance.server.listening) r();
    else instance.server.once('listening', r);
  });

  assert.equal(wired.store.kind, 'store');
  assert.equal(wired.google.kind, 'google');
  assert.equal(wired.steam.kind, 'steam');
  assert.notEqual(wired.google, unavailable);

  proc.emit('unhandledRejection', new Error('boom-rej'));
  assert.ok(logs.some((l) => l.includes('unhandled rejection') && l.includes('boom-rej')));

  proc.emit('uncaughtException', new Error('boom-exc'));
  assert.ok(logs.some((l) => l.includes('uncaught exception') && l.includes('boom-exc')));
  assert.deepEqual(exits, [1]);

  proc.emit('SIGTERM');
  await instance.shutdown();
  assert.deepEqual(exits, [1, 0]);
});
