'use strict';

/**
 * Workbench keys:
 *   wb:items  hash  id -> JSON of one article or post
 *   wb:log    list  what happened, newest first, last 500
 */

const { hashToObject } = require('../../core/redis-shapes');

const LOG_KEPT = 500;
// Only writes when the stored text is still the one the caller saw.
const SWAP_LUA =
  "local v = redis.call('HGET', KEYS[1], ARGV[1])\n" +
  'if v ~= ARGV[2] then return 0 end\n' +
  "redis.call('HSET', KEYS[1], ARGV[1], ARGV[3]) return 1";
const ADD_LUA =
  "if redis.call('HLEN', KEYS[1]) >= tonumber(ARGV[3]) then return 0 end\n" +
  "return redis.call('HSETNX', KEYS[1], ARGV[1], ARGV[2])";

function createWorkbenchStore(redis) {
  return {
    async benchAll() {
      const all = hashToObject(await redis.command(['HGETALL', 'wb:items']));
      return Object.values(all || {}).map((raw) => JSON.parse(raw));
    },
    benchRaw(id) {
      return redis.command(['HGET', 'wb:items', id]);
    },
    async benchAdd(item, max) {
      return Number(await redis.command(['EVAL', ADD_LUA, 1, 'wb:items', item.id, JSON.stringify(item), max])) === 1;
    },
    async benchSwap(id, before, after) {
      return Number(await redis.command(['EVAL', SWAP_LUA, 1, 'wb:items', id, before, JSON.stringify(after)])) === 1;
    },
    benchRemove(id) {
      return redis.command(['HDEL', 'wb:items', id]);
    },
    benchNote(entry) {
      return redis.pipeline([['LPUSH', 'wb:log', JSON.stringify(entry)], ['LTRIM', 'wb:log', 0, LOG_KEPT - 1]]);
    },
    async benchLog(n = 50) {
      return (await redis.command(['LRANGE', 'wb:log', 0, n - 1])).map((raw) => JSON.parse(raw));
    }
  };
}

module.exports = { createWorkbenchStore, ADD_LUA, SWAP_LUA };
