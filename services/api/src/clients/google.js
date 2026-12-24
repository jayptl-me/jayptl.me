'use strict';

/**
 * Google Calendar over plain fetch with an OAuth refresh token (see
 * scripts/google-auth.mjs). Scopes: calendar.events and calendar.freebusy.
 *
 * Only what booking needs: free/busy for slots, create an event with the
 * guest invited, add a Meet link later, delete on cancel. Google emails
 * the guest for every change because sendUpdates=all.
 */

const { createHash } = require('node:crypto');
const { fetchWithTimeout } = require('../core/fetch');

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://www.googleapis.com/calendar/v3';
const TIMEOUT_MS = 10000;


function isRecord(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

/** Free/busy values are instants, never date-only strings or implicit local time. */
function busyInstant(value) {
  const pattern = /^\d{4}-\d{2}-\d{2}[Tt](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})$/;
  if (typeof value !== 'string' || !pattern.test(value)) return NaN;
  const date = Date.parse(value.slice(0, 10) + 'T00:00:00Z');
  if (!Number.isFinite(date) || new Date(date).toISOString().slice(0, 10) !== value.slice(0, 10)) return NaN;
  return Date.parse(value);
}

function freeBusyIntervals(data, calendarId) {
  if (!isRecord(data) || Object.hasOwn(data, 'error') || !isRecord(data.calendars) ||
    (Object.hasOwn(data, 'groups') && (!isRecord(data.groups) || Object.keys(data.groups).length))) {
    throw new Error('Google free/busy response is incomplete or ambiguous');
  }
  // We requested exactly one calendar, never a group. The literal primary
  // alias may be returned under its resolved calendar ID; explicit IDs
  // must match exactly. Do not guess from another calendar or group.
  const keys = Object.keys(data.calendars);
  if (keys.length !== 1 || !keys[0].trim() ||
    (keys[0] !== calendarId && calendarId !== 'primary')) {
    throw new Error('Google free/busy did not identify the requested calendar');
  }
  const entry = data.calendars[keys[0]];
  if (!isRecord(entry)) throw new Error('Google free/busy calendar response is incomplete');
  if (Object.hasOwn(entry, 'errors') && (!Array.isArray(entry.errors) || entry.errors.length)) {
    throw new Error('Google free/busy returned errors');
  }
  if (!Array.isArray(entry.busy)) throw new Error('Google free/busy busy intervals are missing');
  return entry.busy.map((interval) => {
    const start = busyInstant(interval && interval.start);
    const end = busyInstant(interval && interval.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      throw new Error('Google free/busy returned an invalid interval');
    }
    return { start, end };
  });
}

/** Only an actual HTTPS Google Meet joining URL is a completed handoff. */
function meetUrl(value) {
  if (typeof value !== 'string' || !value || value.trim() !== value || /\s/.test(value)) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'meet.google.com' &&
      !url.port && !url.username && !url.password && url.pathname.length > 1 ? value : '';
  } catch { return ''; }
}

function conferenceState(event, eventId) {
  if (!isRecord(event) || event.id !== eventId || event.status === 'cancelled') {
    throw new Error('Google Meet did not return the active requested event');
  }
  const conference = event.conferenceData;
  if (conference != null && !isRecord(conference)) throw new Error('Google Meet returned invalid conference data');
  const request = conference?.createRequest;
  if (request != null && !isRecord(request)) throw new Error('Google Meet returned invalid create request');
  const solutions = [conference?.conferenceSolution?.key?.type, request?.conferenceSolutionKey?.type];
  if (solutions.some(type => type !== undefined && type !== 'hangoutsMeet')) {
    throw new Error('An existing non-Meet conference will not be replaced');
  }
  const status = request?.status?.statusCode;
  if (status === 'pending') return { state: 'pending' };
  if (status === 'failure') {
    if (typeof request.requestId !== 'string' || !request.requestId) {
      throw new Error('Google Meet failed request has no identifier');
    }
    // Inconsistent returned data is not permission to replace a valid
    // conference that the owner may already have attached by hand.
    if (meetUrl(event.hangoutLink) || (Array.isArray(conference.entryPoints) &&
      conference.entryPoints.some((e) => e?.entryPointType === 'video' && meetUrl(e.uri)))) {
      throw new Error('Google Meet failure response includes an existing link');
    }
    return { state: 'failed', requestId: request.requestId };
  }
  if (status !== undefined && status !== 'success') throw new Error('Google Meet returned unknown creation status');
  const points = conference?.entryPoints;
  if (points !== undefined && !Array.isArray(points)) throw new Error('Google Meet returned invalid entry points');
  const video = (points || []).map((e) => e?.entryPointType === 'video' ? meetUrl(e.uri) : '').find(Boolean);
  const link = meetUrl(event.hangoutLink) || video;
  if (link) return { state: 'ready', link };
  if (status === 'success') throw new Error('Google Meet succeeded without a usable video link');
  // A creation request with no final status is not evidence that another
  // conference should be created. Wait for the next read.
  if (request) return { state: 'pending' };
  if (conference || event.hangoutLink) throw new Error('Google Meet existing conference is not recognised');
  return { state: 'missing' };
}

function createGoogle(config, { fetch = globalThis.fetch, now = () => Date.now() } = {}) {
  let token = null;
  let tokenExpiry = 0;
  let refreshing = null;

  /** One refresh at a time: parallel requests share the same new token. */
  function accessToken() {
    if (token && now() < tokenExpiry - 60000) return Promise.resolve(token);
    if (!refreshing) {
      refreshing = refresh().finally(() => { refreshing = null; });
    }
    return refreshing;
  }

  async function refresh() {
    const body = new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: config.refreshToken,
      grant_type: 'refresh_token'
    });
    const res = await fetchWithTimeout(fetch, TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body
    }, TIMEOUT_MS);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      throw new Error(`Google token refresh failed: ${data.error || res.status}`);
    }
    token = data.access_token;
    tokenExpiry = now() + (Number(data.expires_in) || 3600) * 1000;
    return token;
  }

  async function call(method, path, body) {
    const usedToken = await accessToken();
    const res = await fetchWithTimeout(fetch, API + path, {
      method,
      headers: {
        Authorization: `Bearer ${usedToken}`,
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    }, TIMEOUT_MS);
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && token === usedToken) {
        token = null;
        tokenExpiry = 0;
      }
      // upstreamStatus, not status: the API answers its own visitors with
      // a plain 500, never Google's code or path.
      const err = new Error(`Google ${method} ${path.split('?')[0]} failed: ${res.status}`);
      err.upstreamStatus = res.status;
      throw err;
    }
    return data;
  }

  const cal = encodeURIComponent(config.calendarId);

  return {
    /** Busy intervals [{ start, end }] in ms between two instants. */
    async busy(fromMs, toMs, timeZone) {
      const data = await call('POST', '/freeBusy', {
        timeMin: new Date(fromMs).toISOString(),
        timeMax: new Date(toMs).toISOString(),
        timeZone,
        items: [{ id: config.calendarId }]
      });
      return freeBusyIntervals(data, config.calendarId);
    },

    /**
     * Create the call without a Meet link; Google invites the guest. The
     * cancel link goes in the invite too, so closing the confirmation
     * screen never strands a guest without a way to cancel.
     */
    async createEvent({ start, end, name, email, note, timeZone, cancelUrl }) {
      const description = [
        `15 minute call booked on jayptl.me by ${name}.`,
        note ? `\nNote from ${name}:\n${note}` : '',
        '\nThe Google Meet link is added to this invite 15 minutes before the start.',
        cancelUrl ? `\nPlans changed? Cancel here: ${cancelUrl}` : ''
      ].join('\n');
      return call('POST', `/calendars/${cal}/events?sendUpdates=all`, {
        summary: `15 min with Jay Patel (${name})`,
        description,
        location: 'Google Meet link arrives 15 minutes before start',
        start: { dateTime: new Date(start).toISOString(), timeZone },
        end: { dateTime: new Date(end).toISOString(), timeZone },
        attendees: [{ email, displayName: name }],
        guestsCanInviteOthers: false,
        guestsCanSeeOtherGuests: false,
        reminders: { useDefault: true }
      });
    },

    /** Reconcile the asynchronous conference on each tick; never replay a pending creation. */
    async addMeet(eventId, requestId) {
      const eventPath = `/calendars/${cal}/events/${encodeURIComponent(eventId)}`;
      const before = conferenceState(await call('GET', eventPath), eventId);
      if (before.state === 'ready') return before.link;
      if (before.state === 'pending') return '';
      // Google ignores the previous request ID. Only an explicit terminal
      // failure permits a new ID. Derive it from the failed request so
      // identical observed state after a timeout/restart yields the same ID.
      const nextId = before.state === 'failed'
        ? createHash('sha256').update(requestId + '\0' + before.requestId).digest('hex')
        : requestId;
      const data = await call('PATCH',
        `${eventPath}?conferenceDataVersion=1&sendUpdates=all`, {
          location: '',
          conferenceData: {
            createRequest: { requestId: nextId, conferenceSolutionKey: { type: 'hangoutsMeet' } }
          }
        });
      const after = conferenceState(data, eventId);
      if (after.state === 'ready') return after.link;
      if (after.state === 'failed') throw new Error('Google Meet creation failed');
      // Pending or an event with no resulting conference yet is unresolved.
      // The next tick reads Google again, and storage remains unconfirmed.
      return '';
    },

    /**
     * Where a booked call stands on the calendar: 'gone' when the event
     * was deleted or cancelled there, 'declined' when the guest said no,
     * otherwise 'ok'.
     */
    async attendance(eventId, email) {
      let data;
      try {
        data = await call('GET', `/calendars/${cal}/events/${encodeURIComponent(eventId)}`);
      } catch (e) {
        if (e.upstreamStatus === 404 || e.upstreamStatus === 410) return 'gone';
        throw e;
      }
      if (!data || data.status === 'cancelled') return 'gone';
      const target = String(email || '').toLowerCase();
      const guest = (data.attendees || []).find((a) => String(a.email || '').toLowerCase() === target);
      return guest && guest.responseStatus === 'declined' ? 'declined' : 'ok';
    },

    /** notify: false skips the email, for a guest who already declined. */
    async deleteEvent(eventId, { notify = true } = {}) {
      try {
        await call('DELETE', `/calendars/${cal}/events/${encodeURIComponent(eventId)}?sendUpdates=${notify ? 'all' : 'none'}`);
      } catch (e) {
        // Already gone is fine.
        if (e.upstreamStatus !== 404 && e.upstreamStatus !== 410) throw e;
      }
    }
  };
}

module.exports = { createGoogle };
