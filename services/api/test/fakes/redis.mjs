// An in-memory store with the same command/pipeline shape as the real
// client, and a wire-format server around it for the client's own tests.
import net from 'node:net';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { encode, Parser, RedisError } = require('../../src/clients/redis.js');
const { SITE_HIT_LUA } = require('../../src/features/views/store.js');
const { SET_MEET_LUA } = require('../../src/features/booking/store.js');
const { ADD_LUA, SWAP_LUA, DELETE_LUA, TIDY_LUA } = require('../../src/features/workbench/store.js');

export function fakeRedis() {
  const kv = new Map();     // string values
  const hashes = new Map(); // key -> Map
  const sets = new Map();   // key -> Set
  const zsets = new Map();  // key -> Map(member -> score)
  const bits = new Map();   // key -> Set of bit offsets
  const lists = new Map();  // key -> array, newest first
  const expiresAt = new Map(); // key -> absolute ms, from PEXPIREAT (recorded, not enforced)
  let calls = 0;            // round trips: one per command() or pipeline()

  const score = (v) => (v === '+inf' ? Infinity : v === '-inf' ? -Infinity : Number(v));

  function run(args) {
    const [cmd, ...a] = args.map(String);
    switch (cmd.toUpperCase()) {
      case 'PING': return 'PONG';
      case 'AUTH': return 'OK';
      case 'GET': return kv.has(a[0]) ? kv.get(a[0]) : null;
      case 'SET': {
        const nx = a.includes('NX');
        if (nx && kv.has(a[0])) return null;
        kv.set(a[0], a[1]);
        return 'OK';
      }
      case 'INCR': {
        const n = Number(kv.get(a[0]) || 0) + 1;
        kv.set(a[0], String(n));
        return n;
      }
      case 'DEL': {
        let n = 0;
        for (const k of a) {
          for (const m of [kv, hashes, sets, zsets, bits]) if (m.delete(k)) n = 1;
        }
        return n;
      }
      case 'EXPIRE': return 1;
      case 'PEXPIREAT': expiresAt.set(a[0], Number(a[1])); return 1;
      case 'HINCRBY': {
        const h = hashes.get(a[0]) || new Map();
        const n = Number(h.get(a[1]) || 0) + Number(a[2]);
        h.set(a[1], String(n));
        hashes.set(a[0], h);
        return n;
      }
      case 'HGET': return (hashes.get(a[0]) || new Map()).get(a[1]) ?? null;
      case 'HEXISTS': return (hashes.get(a[0]) || new Map()).has(a[1]) ? 1 : 0;
      case 'HLEN': return (hashes.get(a[0]) || new Map()).size;
      case 'HSET': {
        const h = hashes.get(a[0]) || new Map();
        for (let i = 1; i < a.length; i += 2) h.set(a[i], a[i + 1]);
        hashes.set(a[0], h);
        return 1;
      }
      case 'HMGET': return a.slice(1).map((field) => (hashes.get(a[0]) || new Map()).get(field) ?? null);
      case 'HGETALL': return [...(hashes.get(a[0]) || new Map())].flat();
      case 'HDEL': return (hashes.get(a[0]) || new Map()).delete(a[1]) ? 1 : 0;
      case 'LPUSH': lists.set(a[0], [a[1], ...(lists.get(a[0]) || [])]); return lists.get(a[0]).length;
      case 'LTRIM': lists.set(a[0], (lists.get(a[0]) || []).slice(Number(a[1]), Number(a[2]) + 1)); return 'OK';
      case 'LRANGE': return (lists.get(a[0]) || []).slice(Number(a[1]), Number(a[2]) + 1);
      case 'SADD': {
        const s = sets.get(a[0]) || new Set();
        a.slice(1).forEach((m) => s.add(m));
        sets.set(a[0], s);
        return 1;
      }
      case 'SREM': (sets.get(a[0]) || new Set()).delete(a[1]); return 1;
      case 'SMEMBERS': return [...(sets.get(a[0]) || new Set())];
      case 'ZADD': {
        const z = zsets.get(a[0]) || new Map();
        z.set(a[2], Number(a[1]));
        zsets.set(a[0], z);
        return 1;
      }
      case 'ZREM': (zsets.get(a[0]) || new Map()).delete(a[1]); return 1;
      case 'ZREMRANGEBYSCORE': {
        const z = zsets.get(a[0]) || new Map();
        const lo = score(a[1]);
        const hi = score(a[2]);
        let n = 0;
        for (const [m, sc] of z) if (sc >= lo && sc <= hi) { z.delete(m); n++; }
        return n;
      }
      case 'ZRANGEBYSCORE': {
        const lo = score(a[1]);
        const hi = score(a[2]);
        return [...(zsets.get(a[0]) || new Map())]
          .filter(([, s]) => s >= lo && s <= hi)
          .sort((x, y) => x[1] - y[1])
          .map(([m]) => m);
      }
      case 'SETBIT': {
        const b = bits.get(a[0]) || new Set();
        const had = b.has(Number(a[1])) ? 1 : 0;
        if (a[2] === '1') b.add(Number(a[1])); else b.delete(Number(a[1]));
        bits.set(a[0], b);
        return had;
      }
      case 'BITCOUNT': {
        const b = bits.get(a[0]) || new Set();
        if (a.length === 1) return b.size;
        const from = Number(a[1]);
        const to = Number(a[2]);
        if (a[3] !== 'BIT') throw new Error('fake only supports BIT ranges');
        return [...b].filter((x) => x >= from && x <= to).length;
      }
      case 'EVAL': {
        const numkeys = Number(a[1]);
        if (!Number.isInteger(numkeys) || numkeys < 0) {
          throw new RedisError('ERR value is not an integer or out of range');
        }
        const keys = a.slice(2, 2 + numkeys);
        const argv = a.slice(2 + numkeys);
        // Known scripts only, by their exact text; lua.test.mjs holds these
        // imitations against a real Redis.
        if (a[0] === SITE_HIT_LUA) {
          const [siteKey, totalKey] = keys;
          const [path, maxPaths] = argv;
          const h = hashes.get(siteKey) || new Map();
          if (!h.has(path) && h.size >= Number(maxPaths)) return null;
          const views = Number(h.get(path) || 0) + 1;
          h.set(path, String(views));
          hashes.set(siteKey, h);
          const total = Number(kv.get(totalKey) || 0) + 1;
          kv.set(totalKey, String(total));
          return [views, total];
        }
        if (a[0] === SET_MEET_LUA) {
          const h = hashes.get(keys[0]);
          if (!h) return 0;
          h.set('meet', argv[0]);
          return 1;
        }
        if (a[0] === TIDY_LUA) {
          const [at, waiting, decided] = argv.map(Number), h = hashes.get(keys[0]) || new Map();
          let gone = 0;
          for (const [id, raw] of h) {
            const item = JSON.parse(raw), age = at - item.at;
            if ((item.state === 'waiting' && age >= waiting) || (item.state !== 'waiting' && item.state !== 'approved' && age > decided)) { h.delete(id); gone++; }
          }
          return gone;
        }
        if (a[0] === ADD_LUA || a[0] === SWAP_LUA || a[0] === DELETE_LUA) {
          const h = hashes.get(keys[0]) || new Map();
          const [field, x, y] = argv;
          if (a[0] === ADD_LUA) {
            if (h.size >= Number(y) || h.has(field)) return 0;
            h.set(field, x);
          } else if (a[0] === SWAP_LUA) {
            if (h.get(field) !== x) return 0;
            h.set(field, y);
          } else {
            if (h.get(field) !== x) return 0;
            h.delete(field);
          }
          hashes.set(keys[0], h);
          return 1;
        }
        throw new RedisError('ERR fake redis does not support this EVAL script');
      }
      default:
        throw new RedisError(`ERR unknown command ${cmd}`);
    }
  }

  return {
    run,
    kv, hashes, sets, zsets, bits, expiresAt,
    get calls() { return calls; },
    async command(args) { calls++; return run(args); },
    async pipeline(list) { calls++; return list.map((args) => run(args)); }
  };
}

/** A RESP server around fakeRedis, to exercise the real client's wire code. */
export function respServer(fake = fakeRedis(), { stallFirst = false } = {}) {
  const sockets = new Set();
  let connections = 0;
  const server = net.createServer((socket) => {
    sockets.add(socket);
    // stallFirst: the first connection accepts bytes and never answers,
    // like a store that hangs, so client timeouts can be tested.
    if (stallFirst && connections++ === 0) return;
    socket.on('close', () => sockets.delete(socket));
    const parser = new Parser();
    socket.on('data', (chunk) => {
      parser.feed(chunk);
      let r;
      while ((r = parser.next())) {
        let out;
        try {
          const v = fake.run(r.value);
          out = reply(v);
        } catch (e) {
          out = Buffer.from(`-${e.message}\r\n`);
        }
        socket.write(out);
      }
    });
  });
  function reply(v) {
    if (v === null) return Buffer.from('$-1\r\n');
    if (typeof v === 'number') return Buffer.from(`:${v}\r\n`);
    if (v === 'OK' || v === 'PONG') return Buffer.from(`+${v}\r\n`);
    if (Array.isArray(v)) return Buffer.concat([Buffer.from(`*${v.length}\r\n`), ...v.map(reply)]);
    return encode([v]).subarray(4); // "$len\r\nvalue\r\n" without the "*1\r\n" header
  }
  return {
    fake,
    listen: () => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port))),
    close: () => new Promise((resolve) => { sockets.forEach((s) => s.destroy()); server.close(resolve); })
  };
}
