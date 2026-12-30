'use strict';

/**
 * A small Redis client over one TCP or TLS connection, speaking the RESP2
 * wire format by hand, so the API needs no packages.
 *
 * - redis://  plain TCP, rediss:// TLS (Redis Cloud gives you either).
 * - Username and password from the URL are sent with AUTH on connect.
 * - One connection, reused; commands queue while it (re)connects, which
 *   keeps the free plan's 30-connection cap far away.
 * - Replies come back in order, so a FIFO of pending promises matches
 *   each reply to its command.
 *
 * Usage:
 *   const redis = createRedis(process.env.REDIS_URL);
 *   await redis.command(['SET', 'k', 'v']);
 *   await redis.pipeline([['INCR', 'a'], ['GET', 'b']]);
 */

const net = require('node:net');
const tls = require('node:tls');

const COMMAND_TIMEOUT_MS = 5000;
const MAX_BACKOFF_MS = 10000;
// While Redis is down, commands wait for the reconnect. Past this many,
// fail fast instead of holding memory for a queue that may never drain.
const MAX_WAITING = 500;

const CRLF = Buffer.from('\r\n');
const CR_BUF = Buffer.from('\r');
const STATE_TYPE = 0;
const STATE_LINE = 1;
const STATE_BULK = 2;

class RedisError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RedisError';
  }
}

/** Encode one command as a RESP array of bulk strings. */
function encode(args) {
  const parts = [Buffer.from(`*${args.length}\r\n`, 'ascii')];
  let total = parts[0].length;
  for (const a of args) {
    const body = Buffer.isBuffer(a) ? a : Buffer.from(String(a), 'utf8');
    const head = Buffer.from(`$${body.length}\r\n`, 'ascii');
    parts.push(head, body, CRLF);
    total += head.length + body.length + 2;
  }
  return Buffer.concat(parts, total);
}

/**
 * Streaming RESP parser. feed() queues chunks without copying; next()
 * resumes incrementally from the last unread byte and returns one parsed
 * reply, or undefined if the queued bytes do not hold a complete one yet.
 */
class Parser {
  constructor() {
    this.reset();
  }

  reset() {
    this.chunks = [];
    this.head = 0;
    this.offset = 0;
    this.length = 0;
    this.state = STATE_TYPE;
    this.type = 0;
    this.lineChunks = [];
    this.sawCR = false;
    this.bulkLen = 0;
    this.stack = [];
  }

  feed(chunk) {
    if (!chunk || !chunk.length) return;
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    this.chunks.push(buf);
    this.length += buf.length;
  }

  advance(n) {
    this.length -= n;
    let rem = n;
    while (rem > 0) {
      const chunk = this.chunks[this.head];
      const avail = chunk.length - this.offset;
      if (rem < avail) {
        this.offset += rem;
        return;
      }
      rem -= avail;
      this.head++;
      this.offset = 0;
    }
    if (this.head === this.chunks.length) {
      this.chunks.length = 0;
      this.head = 0;
    } else if (this.head > 64) {
      this.chunks = this.chunks.slice(this.head);
      this.head = 0;
    }
  }

  readUtf8(n) {
    if (n === 0) return '';
    const first = this.chunks[this.head];
    if (this.offset + n <= first.length) {
      const str = first.toString('utf8', this.offset, this.offset + n);
      this.advance(n);
      return str;
    }
    const out = Buffer.allocUnsafe(n);
    let written = 0;
    while (written < n) {
      const chunk = this.chunks[this.head];
      const take = Math.min(n - written, chunk.length - this.offset);
      chunk.copy(out, written, this.offset, this.offset + take);
      written += take;
      this.advance(take);
    }
    return out.toString('utf8');
  }

  readLine() {
    while (this.length > 0) {
      const chunk = this.chunks[this.head];
      if (this.sawCR) {
        this.sawCR = false;
        if (chunk[this.offset] === 0x0a) {
          this.advance(1);
          const text = this.lineChunks.length === 0
            ? ''
            : this.lineChunks.length === 1
              ? this.lineChunks[0].toString('utf8')
              : Buffer.concat(this.lineChunks).toString('utf8');
          this.lineChunks.length = 0;
          return text;
        }
        this.lineChunks.push(CR_BUF);
      }

      let searchFrom = this.offset;
      while (searchFrom < chunk.length) {
        const idx = chunk.indexOf(0x0d, searchFrom);
        if (idx === -1) {
          this.lineChunks.push(chunk.subarray(this.offset));
          this.advance(chunk.length - this.offset);
          break;
        }
        if (idx + 1 === chunk.length) {
          if (idx > this.offset) this.lineChunks.push(chunk.subarray(this.offset, idx));
          this.sawCR = true;
          this.advance(chunk.length - this.offset);
          break;
        }
        if (chunk[idx + 1] === 0x0a) {
          let text;
          if (this.lineChunks.length === 0) {
            text = chunk.toString('utf8', this.offset, idx);
          } else {
            if (idx > this.offset) this.lineChunks.push(chunk.subarray(this.offset, idx));
            text = Buffer.concat(this.lineChunks).toString('utf8');
            this.lineChunks.length = 0;
          }
          this.advance(idx - this.offset + 2);
          return text;
        }
        searchFrom = idx + 1;
      }
    }
    return null;
  }

  next() {
    for (;;) {
      let hasValue = false;
      let val;

      if (this.state === STATE_TYPE) {
        if (this.length === 0) return undefined;
        const b = this.chunks[this.head][this.offset];
        this.advance(1);
        if (b !== 0x2b && b !== 0x2d && b !== 0x3a && b !== 0x24 && b !== 0x2a) {
          throw new RedisError(`Unknown RESP type byte ${String.fromCharCode(b)}`);
        }
        this.type = b;
        this.state = STATE_LINE;
      }

      if (this.state === STATE_LINE) {
        const text = this.readLine();
        if (text === null) return undefined;
        switch (this.type) {
          case 0x2b: // +
            val = text;
            hasValue = true;
            this.state = STATE_TYPE;
            break;
          case 0x2d: // -
            val = new RedisError(text);
            hasValue = true;
            this.state = STATE_TYPE;
            break;
          case 0x3a: // :
            val = Number(text);
            hasValue = true;
            this.state = STATE_TYPE;
            break;
          case 0x24: { // $
            const len = Number(text);
            if (len === -1) {
              val = null;
              hasValue = true;
              this.state = STATE_TYPE;
            } else {
              this.bulkLen = len;
              this.state = STATE_BULK;
            }
            break;
          }
          case 0x2a: { // *
            const count = Number(text);
            if (count === -1) {
              val = null;
              hasValue = true;
              this.state = STATE_TYPE;
            } else if (count === 0) {
              val = [];
              hasValue = true;
              this.state = STATE_TYPE;
            } else {
              this.stack.push({ items: new Array(count), index: 0, count });
              this.state = STATE_TYPE;
            }
            break;
          }
        }
      }

      if (this.state === STATE_BULK) {
        if (this.length < this.bulkLen + 2) return undefined;
        val = this.readUtf8(this.bulkLen);
        this.advance(2);
        hasValue = true;
        this.state = STATE_TYPE;
      }

      if (hasValue) {
        while (this.stack.length > 0) {
          const frame = this.stack[this.stack.length - 1];
          frame.items[frame.index++] = val;
          if (frame.index < frame.count) {
            hasValue = false;
            break;
          }
          this.stack.pop();
          val = frame.items;
        }
        if (hasValue) return { value: val };
      }
    }
  }
}

function parseUrl(url) {
  const u = new URL(url);
  if (u.protocol !== 'redis:' && u.protocol !== 'rediss:') {
    throw new Error('REDIS_URL must start with redis:// or rediss://');
  }
  return {
    tls: u.protocol === 'rediss:',
    host: u.hostname.replace(/^\[|\]$/g, ''), // [::1] is written with brackets, but dialled without
    port: Number(u.port || 6379),
    username: decodeURIComponent(u.username || ''),
    password: decodeURIComponent(u.password || ''),
    db: u.pathname && u.pathname.length > 1 ? Number(u.pathname.slice(1)) : 0
  };
}

function createRedis(url, { log = () => {}, timeoutMs = COMMAND_TIMEOUT_MS } = {}) {
  const opts = parseUrl(url);
  let socket = null;
  let ready = false;
  let connecting = null;
  let closed = false;
  let backoff = 250;
  const parser = new Parser();
  const pending = []; // { resolve, reject, timer }
  const waiting = []; // buffered writes while not ready

  function failAll(err) {
    while (pending.length) {
      const p = pending.shift();
      clearTimeout(p.timer);
      p.reject(err);
    }
  }

  function onData(chunk) {
    parser.feed(chunk);
    for (;;) {
      let r;
      try {
        r = parser.next();
      } catch (e) {
        socket.destroy(e);
        return;
      }
      if (!r) return;
      const p = pending.shift();
      if (!p) continue;
      clearTimeout(p.timer);
      if (r.value instanceof RedisError) p.reject(r.value);
      else p.resolve(r.value);
    }
  }

  function createEntry(cmdName) {
    let entry;
    const promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        // The caller is told this failed, so it must never be sent later:
        // take it out of the queue that a reconnect would replay.
        const queued = waiting.findIndex((w) => w.entry === entry);
        if (queued !== -1) waiting.splice(queued, 1);
        reject(new RedisError(`Redis timeout on ${cmdName}`));
        // A lost reply desynchronizes the stream: start over cleanly. A
        // command that was only queued was never sent, so the connection
        // (or a reconnect still in progress) is left alone.
        if (queued === -1 && socket) socket.destroy();
      }, timeoutMs);
      entry = { resolve, reject, timer };
    });
    return { entry, promise };
  }

  function send(args, { raw = false } = {}) {
    if (!ready && !raw && waiting.length >= MAX_WAITING) {
      return Promise.reject(new RedisError('Redis unavailable'));
    }
    const { entry, promise } = createEntry(args[0]);
    const bytes = encode(args);
    if (ready || raw) {
      pending.push(entry);
      socket.write(bytes);
    } else {
      waiting.push({ entry, bytes });
      connect();
    }
    return promise;
  }

  function connect() {
    if (connecting || ready || closed) return connecting;
    connecting = new Promise((resolve) => {
      const onConnect = async () => {
        try {
          if (opts.password) {
            const authArgs = opts.username ? ['AUTH', opts.username, opts.password] : ['AUTH', opts.password];
            await send(authArgs, { raw: true });
          }
          if (opts.db) await send(['SELECT', opts.db], { raw: true });
          ready = true;
          backoff = 250;
          if (waiting.length) {
            const frames = [];
            let total = 0;
            while (waiting.length) {
              const w = waiting.shift();
              pending.push(w.entry);
              frames.push(w.bytes);
              total += w.bytes.length;
            }
            socket.write(frames.length === 1 ? frames[0] : Buffer.concat(frames, total));
          }
        } catch (e) {
          log('redis auth failed', e.message);
          socket.destroy(e);
        }
        connecting = null;
        resolve();
      };
      socket = opts.tls
        ? tls.connect({ host: opts.host, port: opts.port, servername: opts.host }, onConnect)
        : net.connect({ host: opts.host, port: opts.port }, onConnect);
      socket.setNoDelay(true);
      socket.setKeepAlive(true, 30000);
      socket.on('data', onData);
      socket.on('error', (e) => log('redis socket error', e.message));
      socket.on('close', () => {
        ready = false;
        connecting = null;
        parser.reset();
        failAll(new RedisError('Redis connection closed'));
        if (closed) return;
        if (waiting.length) {
          const wait = backoff;
          backoff = Math.min(MAX_BACKOFF_MS, backoff * 2);
          setTimeout(connect, wait);
        }
      });
    });
    return connecting;
  }

  return {
    command(args) {
      return send(args);
    },
    async pipeline(list) {
      if (!list.length) return [];
      if (!ready && waiting.length + list.length > MAX_WAITING) {
        throw new RedisError('Redis unavailable');
      }
      const frames = new Array(list.length);
      const entries = new Array(list.length);
      const promises = new Array(list.length);
      let total = 0;
      for (let i = 0; i < list.length; i++) {
        const args = list[i];
        const bytes = encode(args);
        const { entry, promise } = createEntry(args[0]);
        frames[i] = bytes;
        entries[i] = entry;
        promises[i] = promise;
        total += bytes.length;
      }
      if (ready) {
        for (let i = 0; i < entries.length; i++) pending.push(entries[i]);
        socket.write(frames.length === 1 ? frames[0] : Buffer.concat(frames, total));
      } else {
        for (let i = 0; i < entries.length; i++) waiting.push({ entry: entries[i], bytes: frames[i] });
        connect();
      }
      return Promise.all(promises);
    },
    async quit() {
      closed = true;
      if (socket) socket.end();
    }
  };
}

module.exports = { createRedis, encode, Parser, RedisError, parseUrl };
