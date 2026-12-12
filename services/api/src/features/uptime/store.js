'use strict';

/**
 * Uptime keys:
 *   up:YYYY-MM-DD  bitmap one bit per UTC minute a tick arrived
 *   up:since       string ISO time of the first tick
 *   up:last        string ISO time of the last tick
 */

const { DAY_MS } = require('../../core/redis-shapes');

function utcDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function floorMinute(ms) {
  return Math.floor(ms / 60000) * 60000;
}

function minuteOfDay(ms) {
  const d = new Date(ms);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

/**
 * The per-day bitmap ranges covering [fromMs, toMs), never before the
 * first tick. Pure: no store access.
 */
function minuteRanges(fromMs, toMs, sinceMs) {
  const start = Math.max(floorMinute(fromMs), floorMinute(sinceMs));
  const end = floorMinute(toMs);
  const ranges = [];
  for (let t = start; t < end;) {
    const dayStart = Date.parse(utcDay(t) + 'T00:00:00Z');
    const stop = Math.min(end, dayStart + DAY_MS);
    ranges.push({ key: 'up:' + utcDay(t), from: (t - dayStart) / 60000, to: (stop - dayStart) / 60000 - 1 });
    t = stop;
  }
  return ranges;
}

const possibleOf = (ranges) => ranges.reduce((s, r) => s + (r.to - r.from + 1), 0);

function createUptimeStore(redis) {
  /**
   * Heartbeats for several windows at once: every unique BITCOUNT in one
   * pipeline, one round trip however many days are asked for.
   */
  async function minutesMany(windows) {
    const groups = windows.map(([fromMs, toMs, sinceMs]) => minuteRanges(fromMs, toMs, sinceMs));
    const unique = [];
    const indexByRange = new Map();
    const groupIndices = groups.map((ranges) => ranges.map((r) => {
      const id = `${r.key}:${r.from}:${r.to}`;
      let idx = indexByRange.get(id);
      if (idx === undefined) {
        idx = unique.length;
        indexByRange.set(id, idx);
        unique.push(r);
      }
      return idx;
    }));
    const counts = unique.length ? await redis.pipeline(unique.map((r) => ['BITCOUNT', r.key, r.from, r.to, 'BIT'])) : [];
    return groups.map((ranges, g) => {
      let up = 0;
      for (const idx of groupIndices[g]) up += Number(counts[idx]) || 0;
      return { up, possible: possibleOf(ranges) };
    });
  }

  /** Heartbeats and possible minutes in [fromMs, toMs). */
  async function minutes(fromMs, toMs, sinceMs) {
    return (await minutesMany([[fromMs, toMs, sinceMs]]))[0];
  }

  return {
    /**
     * One heartbeat. With fillMinutes above 1, a beat that arrives within
     * that many minutes of the last one also marks the minutes between as
     * up, so a scheduler that beats every few minutes (the box heartbeat,
     * every 8) reads as up. A longer gap stays down.
     */
    async heartbeat(nowMs, fillMinutes = 1) {
      const nowMin = floorMinute(nowMs);
      const minutes = [nowMin];
      if (fillMinutes > 1) {
        const last = await redis.command(['GET', 'up:last']);
        const lastMin = last ? floorMinute(Date.parse(last)) : NaN;
        if (Number.isFinite(lastMin) && nowMin > lastMin && nowMin - lastMin <= fillMinutes * 60000) {
          for (let t = lastMin + 60000; t < nowMin; t += 60000) minutes.push(t);
        }
      }
      const cmds = [];
      const days = new Set();
      for (const t of minutes) {
        cmds.push(['SETBIT', 'up:' + utcDay(t), minuteOfDay(t), 1]);
        days.add('up:' + utcDay(t));
      }
      for (const key of days) cmds.push(['EXPIRE', key, 40 * 86400]);
      cmds.push(['SET', 'up:since', new Date(nowMs).toISOString(), 'NX'], ['SET', 'up:last', new Date(nowMs).toISOString()]);
      await redis.pipeline(cmds);
    },

    minutes,

    /** Uptime is the share of minutes that got a heartbeat. */
    async uptime(nowMs, fillMinutes = 1) {
      const [since, last] = await redis.pipeline([['GET', 'up:since'], ['GET', 'up:last']]);
      if (!since) return { since: null, lastTick: null, uptime24h: 0, uptime30d: 0, days: [] };
      const sinceMs = Date.parse(since);
      let end = floorMinute(nowMs) + 60000;
      // With a beat every few minutes, the minutes since the last beat are
      // not down yet: stop counting at the last beat until it is overdue.
      const lastMs = last ? Date.parse(last) : NaN;
      if (fillMinutes > 1 && Number.isFinite(lastMs) && floorMinute(nowMs) - floorMinute(lastMs) <= fillMinutes * 60000) {
        end = Math.min(end, floorMinute(lastMs) + 60000);
      }
      const ratio = (m) => (m.possible ? Math.min(1, m.up / m.possible) : 0);
      const dayStarts = [];
      for (let i = 29; i >= 0; i--) dayStarts.push(Date.parse(utcDay(nowMs - i * DAY_MS) + 'T00:00:00Z'));
      const windows = dayStarts.map((d) => [d, Math.min(d + DAY_MS, end), sinceMs]);
      windows.push([end - DAY_MS, end, sinceMs], [end - 30 * DAY_MS, end, sinceMs]);
      const results = await minutesMany(windows);
      const last30 = results.pop();
      const last24 = results.pop();
      const days = [];
      results.forEach((m, i) => {
        if (m.possible) days.push({ date: utcDay(dayStarts[i]), uptime: ratio(m) });
      });
      return {
        since,
        lastTick: last,
        uptime24h: ratio(last24),
        uptime30d: ratio(last30),
        days
      };
    }
  };
}

module.exports = { createUptimeStore, minuteRanges, utcDay, minuteOfDay, floorMinute };
