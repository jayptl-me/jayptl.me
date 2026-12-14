'use strict';

/**
 * Open booking slots: working windows in the booking time zone, minus
 * busy calendar time (plus a buffer), minus minimum notice, capped per
 * day. Pure functions, so they are easy to test.
 */

const DAY_MS = 86400000;
const MAX_FORMATTERS = 64;
const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const offsetFormatters = new Map();
const dateFormatters = new Map();

function offsetFormatter(timeZone) {
  let fmt = offsetFormatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
    if (offsetFormatters.size >= MAX_FORMATTERS) {
      offsetFormatters.delete(offsetFormatters.keys().next().value);
    }
    offsetFormatters.set(timeZone, fmt);
  }
  return fmt;
}

function dateFormatter(timeZone) {
  let fmt = dateFormatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short'
    });
    if (dateFormatters.size >= MAX_FORMATTERS) {
      dateFormatters.delete(dateFormatters.keys().next().value);
    }
    dateFormatters.set(timeZone, fmt);
  }
  return fmt;
}

/** Offset of a time zone from UTC at a given instant, in minutes. */
function zoneOffset(timeZone, atMs) {
  let year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0;
  for (const p of offsetFormatter(timeZone).formatToParts(atMs)) {
    switch (p.type) {
      case 'year': year = Number(p.value); break;
      case 'month': month = Number(p.value); break;
      case 'day': day = Number(p.value); break;
      case 'hour': hour = Number(p.value); break;
      case 'minute': minute = Number(p.value); break;
      case 'second': second = Number(p.value); break;
    }
  }
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  return Math.round((asUtc - atMs) / 60000);
}

/** UTC ms for a wall-clock time in a zone. */
function zonedToUtc(timeZone, y, m, d, hh, mm) {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const first = guess - zoneOffset(timeZone, guess) * 60000;
  // Second pass settles DST edges.
  return guess - zoneOffset(timeZone, first) * 60000;
}

/** Wall-clock calendar date { y, m, d, weekday } of an instant in a zone. */
function zonedDate(timeZone, atMs) {
  let y = 0, m = 0, d = 0, weekday = 0;
  for (const p of dateFormatter(timeZone).formatToParts(atMs)) {
    switch (p.type) {
      case 'year': y = Number(p.value); break;
      case 'month': m = Number(p.value); break;
      case 'day': d = Number(p.value); break;
      case 'weekday': weekday = WEEKDAYS[p.value]; break;
    }
  }
  return { y, m, d, weekday };
}

function dayKey(timeZone, atMs) {
  const { y, m, d } = zonedDate(timeZone, atMs);
  return `${y}-${m}-${d}`;
}

function parseWindow(text) {
  const m = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!m) throw new Error(`Bad BOOKING_HOURS window: ${text}`);
  return { from: Number(m[1]) * 60 + Number(m[2]), to: Number(m[3]) * 60 + Number(m[4]) };
}

function collectCandidates(rules, fromMs, toMs, dayKeys) {
  const windows = rules.hours.map(parseWindow);
  const step = rules.slotMinutes;
  let minStart = Infinity;
  let maxStart = -Infinity;
  for (const w of windows) {
    if (w.from + step <= w.to) {
      if (w.from < minStart) minStart = w.from;
      const last = w.from + Math.floor((w.to - step - w.from) / step) * step;
      if (last > maxStart) maxStart = last;
    }
  }
  if (minStart > maxStart) return [];

  const seen = new Set();
  for (let t = fromMs - DAY_MS; t <= toMs + DAY_MS; t += DAY_MS) {
    const { y, m, d, weekday } = zonedDate(rules.timeZone, t);
    if (!rules.days.includes(weekday)) continue;
    const dateStr = dayKeys ? `${y}-${m}-${d}` : '';
    const dayUtc = Date.UTC(y, m - 1, d);
    // Probe 14h before earliest slot and 12h after latest slot to cover all
    // IANA UTC offsets (UTC-12 to UTC+14). When both match, no transition
    // occurs across any guess or shifted instant for this day.
    const offLo = zoneOffset(rules.timeZone, dayUtc + minStart * 60000 - 14 * 3600000);
    const offHi = zoneOffset(rules.timeZone, dayUtc + maxStart * 60000 + 12 * 3600000);
    if (offLo === offHi) {
      const offMs = offLo * 60000;
      for (const w of windows) {
        for (let min = w.from; min + step <= w.to; min += step) {
          const start = dayUtc + min * 60000 - offMs;
          if (start >= fromMs && start < toMs && !seen.has(start)) {
            seen.add(start);
            if (dayKeys) {
              const hh = Math.floor(min / 60);
              dayKeys.set(start, (hh >= 0 && hh < 24) ? dateStr : dayKey(rules.timeZone, start));
            }
          }
        }
      }
    } else {
      for (const w of windows) {
        for (let min = w.from; min + step <= w.to; min += step) {
          const hh = Math.floor(min / 60);
          const mm = min % 60;
          if (dayKeys) {
            const guess = Date.UTC(y, m - 1, d, hh, mm);
            const off1 = zoneOffset(rules.timeZone, guess);
            const first = guess - off1 * 60000;
            const off2 = zoneOffset(rules.timeZone, first);
            const start = guess - off2 * 60000;
            if (start >= fromMs && start < toMs && !seen.has(start)) {
              seen.add(start);
              dayKeys.set(start, (off1 === off2 && hh >= 0 && hh < 24) ? dateStr : dayKey(rules.timeZone, start));
            }
          } else {
            const start = zonedToUtc(rules.timeZone, y, m, d, hh, mm);
            if (start >= fromMs && start < toMs) seen.add(start);
          }
        }
      }
    }
  }
  return [...seen].sort((a, b) => a - b);
}

/**
 * Every candidate slot start (ms) between fromMs and toMs, before any
 * calendar check.
 */
function candidates(rules, fromMs, toMs) {
  return collectCandidates(rules, fromMs, toMs, null);
}

function mergeBusy(busy, buf) {
  if (busy.length === 0) return [];
  const expanded = busy.map((b) => ({ start: b.start - buf, end: b.end + buf }));
  expanded.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged = [expanded[0]];
  for (let i = 1; i < expanded.length; i++) {
    const cur = expanded[i];
    const last = merged[merged.length - 1];
    if (cur.start <= last.end) {
      if (cur.end > last.end) last.end = cur.end;
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

/**
 * Open slots. busy: [{ start, end }] from the calendar; taken: starts of
 * our own bookings (already in busy once Google has them, but counted
 * here too for the per-day cap).
 */
function openSlots(rules, { nowMs, fromMs, toMs, busy = [], taken = [] }) {
  const earliest = nowMs + rules.minNoticeMinutes * 60000;
  const latest = nowMs + rules.horizonDays * DAY_MS;
  const from = Math.max(fromMs, earliest);
  const to = Math.min(toMs, latest);
  if (to <= from || rules.maxPerDay <= 0) return [];
  const len = rules.slotMinutes * 60000;
  const buf = rules.bufferMinutes * 60000;
  const perDay = new Map();
  for (const t of taken) {
    const key = dayKey(rules.timeZone, t);
    perDay.set(key, (perDay.get(key) || 0) + 1);
  }
  const dayKeys = perDay.size > 0 ? new Map() : null;
  const slots = collectCandidates(rules, from, to, dayKeys);
  const merged = mergeBusy(busy, buf);
  const out = [];
  let bi = 0;
  for (const start of slots) {
    const end = start + len;
    while (bi < merged.length && merged[bi].end <= start) bi++;
    if (bi < merged.length && merged[bi].start < end) continue;
    if (dayKeys && (perDay.get(dayKeys.get(start)) || 0) >= rules.maxPerDay) continue;
    out.push(start);
  }
  return out;
}

module.exports = { zoneOffset, zonedToUtc, zonedDate, candidates, openSlots, DAY_MS };
