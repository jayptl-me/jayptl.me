'use strict';

/** GET /v1/status: storage reachable, last tick, uptime 24h and 30d, one bar per day. */

const STATUS_TTL_MS = 30 * 1000;

function createUptime(ctx) {
  const { store, now, need } = ctx;
  let statusCache = { at: 0, value: null };
  let inflight = null;
  let generation = 0;

  async function refresh(gen) {
    let redisOk = false;
    try {
      redisOk = (await store.ping()) === 'PONG';
    } catch {
      redisOk = false;
    }
    const up = redisOk ? await store.uptime(now(), ctx.config.tickFillMinutes) : { lastTick: null, uptime24h: 0, uptime30d: 0, days: [] };
    const value = {
      ok: redisOk,
      redis: redisOk,
      lastTick: up.lastTick,
      uptime24h: up.uptime24h,
      uptime30d: up.uptime30d,
      days: up.days
    };
    if (gen === generation) statusCache = { at: now(), value };
    return value;
  }

  return {
    /** The tick calls this so a fresh heartbeat shows at once. */
    invalidate() {
      statusCache.at = 0;
      generation++;
      inflight = null;
    },

    routes: {
      'GET /v1/status': async () => {
        need('redis', 'Storage');
        if (now() - statusCache.at < STATUS_TTL_MS && statusCache.value) return statusCache.value;
        if (!inflight) {
          const gen = generation;
          const p = refresh(gen).finally(() => {
            if (inflight === p) inflight = null;
          });
          inflight = p;
        }
        return inflight;
      }
    }
  };
}

module.exports = { createUptime };
