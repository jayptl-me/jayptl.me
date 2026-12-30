// The hand-written Redis client over a real socket: encoding, parsing,
// pipelining, errors, and AUTH on connect.
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createRequire } from 'node:module';
import { respServer } from '../fakes/index.mjs';

const require = createRequire(import.meta.url);
const { createRedis, encode, Parser, RedisError, parseUrl } = require('../../src/clients/redis.js');

test('encode and parse round-trip every reply type', () => {
  assert.equal(encode(['SET', 'k', 'héllo']).toString('utf8'), '*3\r\n$3\r\nSET\r\n$1\r\nk\r\n$6\r\nhéllo\r\n');
  const p = new Parser();
  p.feed(Buffer.from('+OK\r\n:42\r\n$-1\r\n*2\r\n$1\r\na\r\n$2\r\nb'));
  assert.equal(p.next().value, 'OK');
  assert.equal(p.next().value, 42);
  assert.equal(p.next().value, null);
  assert.equal(p.next(), undefined, 'incomplete array waits for more bytes');
  p.feed(Buffer.from('c\r\n-ERR nope\r\n'));
  assert.deepEqual(p.next().value, ['a', 'bc']);
  assert.match(p.next().value.message, /nope/);
});

test('parseUrl takes the brackets off an IPv6 address', () => {
  assert.equal(parseUrl('redis://[::1]:6379').host, '::1');
});

test('parseUrl reads TLS, auth and db from the URL', () => {
  assert.deepEqual(parseUrl('rediss://default:p%40ss@redis-1.cloud:12345/2'), {
    tls: true, host: 'redis-1.cloud', port: 12345, username: 'default', password: 'p@ss', db: 2
  });
  assert.throws(() => parseUrl('http://x'));
});

test('client talks to a RESP server: commands, pipelines, errors', async () => {
  const srv = respServer();
  const port = await srv.listen();
  const redis = createRedis(`redis://default:secret@127.0.0.1:${port}`);
  assert.equal(await redis.command(['PING']), 'PONG');
  assert.equal(await redis.command(['SET', 'a', 'x'.repeat(5000)]), 'OK');
  assert.equal((await redis.command(['GET', 'a'])).length, 5000);
  assert.deepEqual(await redis.pipeline([['INCR', 'n'], ['INCR', 'n'], ['HSET', 'h', 'f', 'v'], ['HGETALL', 'h']]),
    [1, 2, 1, ['f', 'v']]);
  await assert.rejects(redis.command(['NOPE']), /unknown command/);
  assert.equal(await redis.command(['GET', 'missing']), null, 'still in sync after an error');
  await redis.quit();
  await srv.close();
});

test('a command that timed out is never sent later, after a reconnect', async () => {
  const srv = respServer(undefined, { stallFirst: true });
  const port = await srv.listen();
  const redis = createRedis(`redis://default:secret@127.0.0.1:${port}`, { timeoutMs: 150 });
  try {
    await assert.rejects(redis.command(['INCR', 'n']), /timeout/);
    // Give a reconnect every chance to replay it.
    await new Promise((r) => setTimeout(r, 900));
    assert.equal(srv.fake.kv.get('n'), undefined, 'the caller was told it failed, so it must not run');
    // Negative control: a new command on a fresh connection works.
    assert.equal(await redis.command(['INCR', 'm']), 1);
  } finally {
    await redis.quit();
    await srv.close();
  }
});

test('encode handles Buffer inputs without corrupting binary bytes', () => {
  const bin = Buffer.from([0x00, 0x0d, 0x0a, 0x80, 0xff, 0xf0, 0x9f, 0x9a, 0x80]);
  const encoded = encode(['SET', 'bin', bin]);
  const expected = Buffer.concat([
    Buffer.from('*3\r\n$3\r\nSET\r\n$3\r\nbin\r\n$9\r\n', 'ascii'),
    bin,
    Buffer.from('\r\n', 'ascii')
  ]);
  assert.deepEqual(encoded, expected);
});

test('pipeline coalesces all commands into one socket.write call', async () => {
  const srv = respServer();
  const port = await srv.listen();
  const origWrite = net.Socket.prototype.write;
  let clientWrites = 0;
  let tracking = false;
  net.Socket.prototype.write = function (...args) {
    if (tracking && this.remotePort === port) clientWrites++;
    return origWrite.apply(this, args);
  };
  const redis = createRedis(`redis://default:secret@127.0.0.1:${port}`);
  try {
    assert.equal(await redis.command(['PING']), 'PONG');
    tracking = true;
    assert.deepEqual(await redis.pipeline([]), []);
    assert.equal(clientWrites, 0, 'empty pipeline does not write to socket');

    const cmds = Array.from({ length: 20 }, (_, i) => ['INCR', `k:${i % 4}`]);
    const res = await redis.pipeline(cmds);
    tracking = false;
    assert.equal(clientWrites, 1, 'all pipelined commands flush in one socket.write');
    assert.equal(res.length, 20);
    assert.deepEqual(res.slice(0, 4), [1, 1, 1, 1]);
    assert.deepEqual(res.slice(16), [5, 5, 5, 5]);
  } finally {
    net.Socket.prototype.write = origWrite;
    await redis.quit();
    await srv.close();
  }
});

test('queued commands flush in a single socket.write on connect and enforce MAX_WAITING', async () => {
  const srv = respServer();
  const port = await srv.listen();
  const origWrite = net.Socket.prototype.write;
  let clientWrites = 0;
  net.Socket.prototype.write = function (...args) {
    if (this.remotePort === port) clientWrites++;
    return origWrite.apply(this, args);
  };
  // No password/db so onConnect only flushes waiting commands.
  const redis = createRedis(`redis://127.0.0.1:${port}`);
  try {
    const oversized = Array.from({ length: 501 }, () => ['PING']);
    await assert.rejects(redis.pipeline(oversized), (err) => err instanceof RedisError && /unavailable/i.test(err.message));

    const p1 = redis.command(['INCR', 'c']);
    const p2 = redis.pipeline([['INCR', 'c'], ['INCR', 'c'], ['GET', 'c']]);
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1, 1);
    assert.deepEqual(r2, [2, 3, '3']);
    assert.equal(clientWrites, 1, 'all waiting commands flush in one socket.write on connect');
  } finally {
    net.Socket.prototype.write = origWrite;
    await redis.quit();
    await srv.close();
  }
});

test('Parser handles split CRLF, multibyte UTF-8 boundaries, nested arrays, nulls, and unknown types', () => {
  const emoji = 'héllo 🚀 日本語';
  const emojiLen = Buffer.byteLength(emoji, 'utf8');
  const payload = Buffer.concat([
    Buffer.from('+simple\rwith-cr\r\n', 'utf8'),
    Buffer.from(`$${emojiLen}\r\n${emoji}\r\n`, 'utf8'),
    Buffer.from('$0\r\n\r\n', 'utf8'),
    Buffer.from('$-1\r\n', 'utf8'),
    Buffer.from('*-1\r\n', 'utf8'),
    Buffer.from('*0\r\n', 'utf8'),
    Buffer.from('*3\r\n*2\r\n:1\r\n$2\r\nhi\r\n*1\r\n*1\r\n+deep\r\n$-1\r\n', 'utf8'),
    Buffer.from('-ERR boom\r\n', 'utf8')
  ]);

  // Feed 1 byte at a time to exercise every split CRLF and multibyte UTF-8 boundary.
  const p = new Parser();
  const out = [];
  for (let i = 0; i < payload.length; i++) {
    p.feed(payload.subarray(i, i + 1));
    let r;
    while ((r = p.next())) out.push(r.value);
  }
  assert.equal(out.length, 8);
  assert.equal(out[0], 'simple\rwith-cr');
  assert.equal(out[1], emoji);
  assert.equal(out[2], '');
  assert.equal(out[3], null);
  assert.equal(out[4], null);
  assert.deepEqual(out[5], []);
  assert.deepEqual(out[6], [[1, 'hi'], [['deep']], null]);
  assert.ok(out[7] instanceof RedisError);
  assert.equal(out[7].message, 'ERR boom');

  // Unknown RESP type byte throws RedisError.
  const bad = new Parser();
  bad.feed(Buffer.from('!invalid\r\n'));
  assert.throws(() => bad.next(), (err) => err instanceof RedisError && /Unknown RESP type byte/.test(err.message));
});

test('parser.reset() clears queued chunks and partial array state after disconnect', async () => {
  // Unit test on Parser.reset() directly.
  const p = new Parser();
  p.feed(Buffer.from('*2\r\n$3\r\nabc\r\n$4\r\nde'));
  assert.equal(p.next(), undefined);
  p.reset();
  p.feed(Buffer.from('+PONG\r\n'));
  assert.equal(p.next().value, 'PONG');
  assert.equal(p.next(), undefined);

  // Integration test: server drops connection mid-array, client resets parser and recovers cleanly.
  let conn = 0;
  const server = net.createServer((socket) => {
    const id = conn++;
    const sp = new Parser();
    socket.on('data', (chunk) => {
      sp.feed(chunk);
      let r;
      while ((r = sp.next())) {
        if (id === 0) {
          // Send half an array reply and drop the socket.
          socket.write('*2\r\n$3\r\nfoo\r\n$5\r\nba');
          socket.destroy();
          return;
        }
        socket.write('+PONG\r\n');
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const redis = createRedis(`redis://127.0.0.1:${port}`);
  try {
    await assert.rejects(redis.command(['LRANGE', 'k', '0', '-1']), /connection closed/);
    assert.equal(await redis.command(['PING']), 'PONG');
  } finally {
    await redis.quit();
    await new Promise((resolve) => server.close(resolve));
  }
});
