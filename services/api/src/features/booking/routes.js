'use strict';

/**
 * GET /v1/slots, POST /v1/book, POST /v1/cancel, and the booking jobs the
 * tick runs (calendar sync, Meet links, 30 day cleanup).
 */

const crypto = require('node:crypto');
const { HttpError } = require('../../core/errors');
const { readJson } = require('../../core/http');
const { sign, verify, keyedHash } = require('../../core/auth');
const { openSlots, candidates } = require('./slots');

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;
const MIN_FILL_MS = 3000;
const MAX_EMAIL = 120;
const DAY_MS = 86400000;
// Characters that never belong in an invite: control codes and the
// invisible marks that reverse or reorder text on screen. Joiners used by
// Indic and other scripts are kept.
// HIDDEN_CTRL_RE is exactly Cc except tab and LF: [^\P{Cc}\t\n] matches a
// character that is not-not-a-control (i.e. a control) and is neither tab
// nor LF, which is \u0000-\u0008, \u000b-\u001f, \u007f-\u009f and nothing
// else. HIDDEN_MARK_RE keeps the explicit bidi and separator marks, which
// no Unicode property expresses without also taking the kept joiners.
const HIDDEN_CTRL_RE = /[^\P{Cc}\t\n]/gu;
const HIDDEN_MARK_RE = /[\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/** One line of plain text: every hidden or line-breaking character becomes a space. */
function cleanLine(value, max) {
  return String(value || '').replace(/[\r\n\t]/g, ' ').replace(HIDDEN_CTRL_RE, ' ').replace(HIDDEN_MARK_RE, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** A short note: line breaks kept, everything else hidden dropped. */
function cleanNote(value, max) {
  return String(value || '').replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(HIDDEN_CTRL_RE, '').replace(HIDDEN_MARK_RE, '').trim().slice(0, max);
}

function parseDay(text, suffix) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text || '')) return NaN;
  return Date.parse(text + suffix);
}
// How often the tick asks the calendar about upcoming calls (declines,
// events deleted by hand). Cheap: one read per upcoming call.
const SYNC_EVERY_MS = 10 * 60000;
const BUSY_TTL_MS = 60 * 1000;
const JOB_CONCURRENCY = 5;
// The pause between looks for a missing Meet link doubles up to this.
const MEET_RETRY_MAX_MS = 10 * 60000;

async function runConcurrent(items, limit, fn) {
  if (!items.length) return;
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}

function createBooking(ctx) {
  const { config, store, google, now, log, need, limit, allow, ipOf } = ctx;
  let lastSync = 0;
  let busyCache = { at: 0, value: null };
  let busyInflight = null;
  let busyGeneration = 0;
  const meetInFlight = new Set();
  let chaseTimer = null;
  let chasing = false;
  const emailKey = (email) => keyedHash(email, config.tokenSecret);

  function invalidateBusyCache() {
    busyCache = { at: 0, value: null };
    busyGeneration++;
    busyInflight = null;
  }

  async function refreshBusy(gen) {
    const t = now();
    const value = await google.busy(
      t - DAY_MS,
      t + (config.booking.horizonDays + 1) * DAY_MS,
      config.booking.timeZone
    );
    if (gen === busyGeneration) busyCache = { at: now(), value };
    return value;
  }

  function cachedBusy() {
    if (busyCache.value !== null && now() - busyCache.at < BUSY_TTL_MS) {
      return Promise.resolve(busyCache.value);
    }
    if (!busyInflight) {
      const gen = busyGeneration;
      const p = refreshBusy(gen).finally(() => {
        if (busyInflight === p) busyInflight = null;
      });
      busyInflight = p;
    }
    return busyInflight;
  }

  /**
   * The visitor's from and to days, widened a day each way for zones
   * ahead of and behind UTC, then clamped to what can be booked at all, so
   * the calendar is never asked about years nobody can book.
   */
  function slotRange(query) {
    const t = now();
    const today = new Date(t).toISOString().slice(0, 10);
    let fromMs = parseDay(query.get('from'), 'T00:00:00Z');
    if (!Number.isFinite(fromMs)) fromMs = Date.parse(today + 'T00:00:00Z');
    let toMs = parseDay(query.get('to'), 'T23:59:59Z');
    toMs = Number.isFinite(toMs) ? toMs + DAY_MS : t + config.booking.horizonDays * DAY_MS;
    fromMs = Math.max(fromMs - DAY_MS, t - DAY_MS);
    toMs = Math.min(toMs, t + (config.booking.horizonDays + 1) * DAY_MS);
    return { fromMs, toMs };
  }

  /** A slot start that the rules could ever offer right now. */
  function bookable(slotMs) {
    const t = now();
    const earliest = t + config.booking.minNoticeMinutes * 60000;
    const latest = t + config.booking.horizonDays * DAY_MS;
    if (slotMs < earliest || slotMs >= latest) return false;
    return candidates(config.booking, slotMs, slotMs + 1).includes(slotMs);
  }

  async function computeSlots(fromMs, toMs, { live = false } = {}) {
    const rules = config.booking;
    const [busy, ours] = await Promise.all([
      live ? google.busy(fromMs, toMs, rules.timeZone) : cachedBusy(),
      store.bookingWindowsBetween(fromMs - DAY_MS, toMs + DAY_MS)
    ]);
    // Our own bookings block their slots at once, even before the
    // calendar's free/busy reflects the new event.
    return openSlots(rules, {
      nowMs: now(), fromMs, toMs,
      busy: busy.concat(ours.map((b) => ({ start: b.start, end: b.end }))),
      taken: ours.map((b) => b.start)
    });
  }

  /** A guest who declines, or a call deleted from the calendar by hand, frees the slot and drops the guest data. */
  async function sync(t, result) {
    if (t - lastSync < SYNC_EVERY_MS) return;
    lastSync = t;
    const releasedBefore = result.released;
    const upcoming = await store.bookingsBetween(t, t + config.booking.horizonDays * 86400000);
    await runConcurrent(upcoming, JOB_CONCURRENCY, async (b) => {
      try {
        const state = await google.attendance(b.eventId, b.email);
        if (state === 'ok') return;
        if (state === 'declined') await google.deleteEvent(b.eventId, { notify: false });
        await store.deleteBooking(b, emailKey(b.email));
        result.released++;
      } catch (e) {
        log('calendar sync failed', b.id, e.message);
        result.errors++;
      }
    });
    if (result.released > releasedBefore) invalidateBusyCache();
  }

  /**
   * The link is made with the booking. This is for the bookings Google had
   * not finished: every call that is not over yet and has no link. Returns
   * how many still have none.
   */
  async function addMeetLinks(t, result) {
    const len = config.booking.slotMinutes * 60000;
    const open = await store.bookingsBetween(t - len + 1, t + (config.booking.horizonDays + 1) * DAY_MS);
    // Old versions persisted 'added' even when Google had not produced a URL.
    const pending = open.filter((b) => !b.meet || b.meet === 'added');
    let left = pending.length;
    await runConcurrent(pending, JOB_CONCURRENCY, async (b) => {
      if (meetInFlight.has(b.id)) return;
      meetInFlight.add(b.id);
      try {
        // A previous tick or cancellation may have changed this booking
        // since the index read. Avoid repeating its write from stale data.
        const current = await store.booking(b.id);
        if (!current || current.eventId !== b.eventId || (current.meet && current.meet !== 'added')) { left--; return; }
        const link = await google.addMeet(b.eventId, 'jayptl-' + b.id);
        if (link === null) {
          // Deleted from the calendar by hand: nothing left to wait for.
          await store.deleteBooking(b, emailKey(b.email));
          invalidateBusyCache();
          result.released++;
          left--;
          return;
        }
        if (!link) return; // still being made: the next look asks again
        if (await store.setMeet(b, link)) result.meetLinks++;
        left--;
      } catch (e) {
        log('meet link failed', b.id, e.message);
        result.errors++;
      } finally {
        meetInFlight.delete(b.id);
      }
    });
    return left;
  }

  /**
   * Look for missing links until there are none, with longer and longer
   * pauses. Started by a booking without a link and by every server start,
   * so it needs no outside scheduler and survives a restart. Idle when
   * nothing is missing.
   */
  function chaseLinks(wait = config.booking.meetRetryMs) {
    clearTimeout(chaseTimer);
    chaseTimer = setTimeout(async () => {
      chaseTimer = null;
      // One look at a time: a booking made during a slow one waits its turn.
      if (chasing) return chaseLinks(wait);
      chasing = true;
      const left = await addMeetLinks(now(), { meetLinks: 0, released: 0, errors: 0 }).catch((e) => {
        log('meet link check failed', e.message);
        return 1;
      });
      chasing = false;
      // A booking made meanwhile has already set an earlier look.
      if (left && !chaseTimer) chaseLinks(Math.min(wait * 2, MEET_RETRY_MAX_MS));
    }, wait);
    chaseTimer.unref();
  }

  /** Guest data is deleted keepDays after the call. */
  async function cleanup(t, result) {
    const cutoff = t - config.booking.keepDays * DAY_MS;
    const old = await store.bookingsBetween(0, cutoff);
    if (old.length) {
      await store.deleteBookings(old.map((b) => ({ booking: b, emailHash: emailKey(b.email) })));
      result.cleaned += old.length;
    }
    // Bookings the store already expired on its own leave only their id
    // in the start index; drop those too.
    await store.dropIndexBefore(cutoff);
  }

  return {
    jobs: { sync, addMeetLinks, chaseLinks, cleanup },

    routes: {
      'GET /v1/slots': async (req, url) => {
        need('booking', 'Booking');
        limit(req, 'slots', 30, 60000);
        const { fromMs, toMs } = slotRange(url.searchParams);
        const slots = toMs > fromMs ? await computeSlots(fromMs, toMs) : [];
        return {
          timeZone: config.booking.timeZone,
          slotMinutes: config.booking.slotMinutes,
          slots: slots.map((ms) => new Date(ms).toISOString())
        };
      },

      'POST /v1/book': async (req) => {
        need('booking', 'Booking');
        limit(req, 'book-burst', 10, 3600000);
        const body = await readJson(req);
        // Bots fill every field and submit instantly; people do neither.
        if (body.company) throw new HttpError(400, 'rejected', 'Booking rejected');
        if (!(Number(body.elapsed) >= MIN_FILL_MS)) throw new HttpError(400, 'too_fast', 'Take a second, then try again');
        const name = cleanLine(body.name, 80);
        // An address is never cut: a cut address is someone else's.
        const email = String(body.email || '').trim().toLowerCase();
        const note = cleanNote(body.note, 500);
        const slotMs = Date.parse(body.slot);
        if (!name) throw new HttpError(400, 'name_required', 'Name is required');
        if (email.length > MAX_EMAIL || !EMAIL_RE.test(email)) throw new HttpError(400, 'email_invalid', 'That email does not look right');
        if (!Number.isFinite(slotMs)) throw new HttpError(400, 'slot_invalid', 'Pick a time first');
        // Outside the window or not a working-hours slot: answer before any
        // rate limit, lock, or calendar call.
        if (!bookable(slotMs)) throw new HttpError(409, 'slot_taken', 'That time is no longer free');
        if (!allow('book-day', ipOf(req), 5, 86400000)) throw new HttpError(429, 'rate_limited', 'Too many bookings from here today');
        const emailHash = emailKey(email);
        if ((await store.upcomingForEmail(emailHash, now())) >= 2) {
          throw new HttpError(429, 'too_many_upcoming', 'You already have two upcoming calls');
        }
        // Fail fast when the daily global cap is already full, without
        // taking a lock or querying the calendar.
        if (allow.blocked('book-global', 'all', config.booking.maxNewPerDay)) {
          throw new HttpError(429, 'busy_today', 'Booking is paused for today, please email instead');
        }
        const len = config.booking.slotMinutes * 60000;
        const id = crypto.randomBytes(9).toString('base64url');
        if (!(await store.claimSlot(slotMs, id))) throw new HttpError(409, 'slot_taken', 'That time is no longer free');
        try {
          // Re-check the calendar right now; the slot may have gone.
          const open = await computeSlots(slotMs - 3600000, slotMs + 3600000, { live: true });
          if (!open.includes(slotMs)) throw new HttpError(409, 'slot_taken', 'That time is no longer free');
          // Everyone together: each booking makes the calendar email someone.
          // Cancelling does not give the allowance back. Count only once the
          // slot is claimed and confirmed open.
          if (!allow('book-global', 'all', config.booking.maxNewPerDay, DAY_MS)) {
            throw new HttpError(429, 'busy_today', 'Booking is paused for today, please email instead');
          }
          const cancelToken = sign(id, config.tokenSecret);
          const event = await google.createEvent({
            start: slotMs, end: slotMs + len, name, email, note, timeZone: config.booking.timeZone,
            cancelUrl: `${config.siteUrl}/book#cancel=${encodeURIComponent(cancelToken)}`,
            requestId: 'jayptl-' + id
          });
          try {
            await store.saveBooking({ id, eventId: event.id, name, email, note, start: slotMs, end: slotMs + len, meet: event.meet }, emailHash);
          } catch (e) {
            // Never leave an invite on the calendar that storage does not
            // know about: it could not be cancelled or cleaned up later.
            await google.deleteEvent(event.id).catch((err) => log('orphan event cleanup failed', err.message));
            throw e;
          }
          // The guest never waits for a late link; it follows by mail.
          if (!event.meet) chaseLinks();
          return {
            start: new Date(slotMs).toISOString(),
            end: new Date(slotMs + len).toISOString(),
            cancelToken
          };
        } finally {
          await store.releaseSlot(slotMs).catch(() => {});
        }
      },

      'POST /v1/cancel': async (req) => {
        need('booking', 'Booking');
        limit(req, 'cancel', 20, 3600000);
        const body = await readJson(req);
        const id = verify(body.token, config.tokenSecret);
        if (!id) throw new HttpError(400, 'bad_token', 'That cancel link is not valid');
        const b = await store.booking(id);
        if (!b) throw new HttpError(404, 'not_found', 'Already cancelled, or already past');
        await google.deleteEvent(b.eventId);
        await store.deleteBooking(b, emailKey(b.email));
        invalidateBusyCache();
        return { ok: true };
      }
    }
  };
}

module.exports = { createBooking, cleanLine, cleanNote, EMAIL_RE, MIN_FILL_MS, SYNC_EVERY_MS, BUSY_TTL_MS };
