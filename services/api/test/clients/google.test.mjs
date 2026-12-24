// Google Calendar client: OAuth token caching, single-flight refresh,
// 401 invalidation, free/busy, event lifecycle, and attendance matching.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createGoogle } = require('../../src/clients/google.js');

const CONFIG = {
  clientId: 'cid',
  clientSecret: 'csec',
  refreshToken: 'rtok',
  calendarId: 'jay@example.com'
};

function jsonRes(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  };
}

test('attendance matches mixed-case guest email as declined', async () => {
  const fetch = async (url) => {
    if (String(url).includes('oauth2.googleapis.com')) {
      return jsonRes(200, { access_token: 'tok-1', expires_in: 3600 });
    }
    return jsonRes(200, {
      status: 'confirmed',
      attendees: [{ email: 'Guest@Example.COM', responseStatus: 'declined' }]
    });
  };
  const google = createGoogle(CONFIG, { fetch, now: () => 1_000_000 });
  assert.equal(await google.attendance('evt-1', 'Guest@Example.COM'), 'declined');
  assert.equal(await google.attendance('evt-1', 'GUEST@example.com'), 'declined');
});

test('two HTTP 401 responses clear the cached token and trigger two token fetches', async () => {
  let tokenFetches = 0;
  const authHeaders = [];
  const fetch = async (url, opts) => {
    if (String(url).includes('oauth2.googleapis.com')) {
      tokenFetches++;
      return jsonRes(200, { access_token: `tok-${tokenFetches}`, expires_in: 3600 });
    }
    authHeaders.push(opts.headers.Authorization);
    return jsonRes(401, { error: { code: 401, message: 'Invalid Credentials' } });
  };
  const google = createGoogle(CONFIG, { fetch, now: () => 1_000_000 });

  await assert.rejects(
    google.busy(1000, 2000, 'UTC'),
    (err) => err.upstreamStatus === 401
  );
  await assert.rejects(
    google.busy(1000, 2000, 'UTC'),
    (err) => err.upstreamStatus === 401
  );

  assert.equal(tokenFetches, 2);
  assert.deepEqual(authHeaders, ['Bearer tok-1', 'Bearer tok-2']);
});

test('negative control: HTTP 404 and HTTP 500 do not clear the cached OAuth token', async () => {
  let tokenFetches = 0;
  const statuses = [404, 500, 200];
  const fetch = async (url) => {
    if (String(url).includes('oauth2.googleapis.com')) {
      tokenFetches++;
      return jsonRes(200, { access_token: `tok-${tokenFetches}`, expires_in: 3600 });
    }
    const status = statuses.shift();
    if (status === 200) return jsonRes(200, { calendars: { [CONFIG.calendarId]: { busy: [] } } });
    return jsonRes(status, { error: 'boom' });
  };
  const google = createGoogle(CONFIG, { fetch, now: () => 1_000_000 });

  assert.equal(await google.attendance('missing', 'a@b.com'), 'gone');
  await assert.rejects(google.busy(1000, 2000, 'UTC'), (err) => err.upstreamStatus === 500);
  assert.deepEqual(await google.busy(1000, 2000, 'UTC'), []);
  assert.equal(tokenFetches, 1);
});

test('single-flight OAuth refresh deduplicates parallel requests and respects expiry', async () => {
  let clock = 1_000_000;
  let tokenFetches = 0;
  let releaseToken;
  const fetch = async (url) => {
    if (String(url).includes('oauth2.googleapis.com')) {
      tokenFetches++;
      if (tokenFetches === 1) {
        await new Promise((r) => { releaseToken = r; });
      }
      return jsonRes(200, { access_token: `tok-${tokenFetches}`, expires_in: 120 });
    }
    return jsonRes(200, { calendars: { [CONFIG.calendarId]: { busy: [] } } });
  };
  const google = createGoogle(CONFIG, { fetch, now: () => clock });

  const p1 = google.busy(1000, 2000, 'UTC');
  const p2 = google.busy(1000, 2000, 'UTC');
  // Both callers wait on the same in-flight refresh.
  await new Promise((r) => setImmediate(r));
  assert.equal(tokenFetches, 1);
  releaseToken();
  await Promise.all([p1, p2]);
  assert.equal(tokenFetches, 1);

  // Within 60s before expiry (120s - 61s = 59s elapsed -> 61s remaining): still cached.
  clock += 59_000;
  await google.busy(1000, 2000, 'UTC');
  assert.equal(tokenFetches, 1);

  // At 60s remaining (expiry - 60000 === now): triggers refresh.
  clock += 1_000;
  await google.busy(1000, 2000, 'UTC');
  assert.equal(tokenFetches, 2);
});

test('401 while another refresh is already in flight does not break single-flight deduplication', async () => {
  let clock = 1_000_000;
  let tokenFetches = 0;
  let releaseSecondToken;
  let releaseFirstApi;
  let apiCalls = 0;

  const fetch = async (url, opts) => {
    if (String(url).includes('oauth2.googleapis.com')) {
      tokenFetches++;
      if (tokenFetches === 1) {
        return jsonRes(200, { access_token: 'tok-1', expires_in: 120 });
      }
      await new Promise((r) => { releaseSecondToken = r; });
      return jsonRes(200, { access_token: 'tok-2', expires_in: 3600 });
    }
    apiCalls++;
    if (apiCalls === 1) {
      await new Promise((r) => { releaseFirstApi = r; });
      return jsonRes(401, { error: 'expired' });
    }
    assert.equal(opts.headers.Authorization, 'Bearer tok-2');
    return jsonRes(200, { calendars: { [CONFIG.calendarId]: { busy: [] } } });
  };
  const google = createGoogle(CONFIG, { fetch, now: () => clock });

  // Call 1 gets tok-1 and pauses on the API response.
  const first = google.busy(1000, 2000, 'UTC');
  await new Promise((r) => setImmediate(r));
  assert.equal(tokenFetches, 1);

  // Advance clock past refresh window so call 2 starts a refresh (tok-2) in flight.
  clock += 61_000;
  const second = google.busy(1000, 2000, 'UTC');
  await new Promise((r) => setImmediate(r));
  assert.equal(tokenFetches, 2);

  // Call 1 now receives 401 while tok-2 refresh is in flight.
  releaseFirstApi();
  await assert.rejects(first, (err) => err.upstreamStatus === 401);

  // Call 3 starts while tok-2 refresh is still in flight; it must share the in-flight refresh.
  const third = google.busy(1000, 2000, 'UTC');
  await new Promise((r) => setImmediate(r));
  assert.equal(tokenFetches, 2);

  releaseSecondToken();
  await Promise.all([second, third]);
  assert.equal(tokenFetches, 2);
});

test('token refresh failure throws with upstream error or status', async () => {
  const fetchErr = async () => jsonRes(400, { error: 'invalid_grant' });
  const g1 = createGoogle(CONFIG, { fetch: fetchErr });
  await assert.rejects(g1.busy(0, 1000, 'UTC'), /Google token refresh failed: invalid_grant/);

  const fetchNoToken = async () => jsonRes(200, {});
  const g2 = createGoogle(CONFIG, { fetch: fetchNoToken });
  await assert.rejects(g2.busy(0, 1000, 'UTC'), /Google token refresh failed: 200/);
});

test('busy parses intervals, rejects wrong explicit calendar and throws on calendar errors', async () => {
  const responses = [
    jsonRes(200, {
      calendars: {
        [CONFIG.calendarId]: {
          busy: [{ start: '2026-09-28T05:00:00Z', end: '2026-09-28T05:30:00Z' }]
        }
      }
    }),
    jsonRes(200, {
      calendars: {
        other: { busy: [{ start: '2026-09-28T06:00:00Z', end: '2026-09-28T06:15:00Z' }] }
      }
    }),
    jsonRes(200, {
      calendars: {
        [CONFIG.calendarId]: { errors: [{ domain: 'global', reason: 'notFound' }] }
      }
    })
  ];
  const fetch = async (url) => {
    if (String(url).includes('oauth2.googleapis.com')) {
      return jsonRes(200, { access_token: 'tok', expires_in: 3600 });
    }
    return responses.shift();
  };
  const google = createGoogle(CONFIG, { fetch, now: () => 1_000_000 });

  assert.deepEqual(await google.busy(0, 1000, 'Asia/Kolkata'), [
    { start: Date.parse('2026-09-28T05:00:00Z'), end: Date.parse('2026-09-28T05:30:00Z') }
  ]);
  await assert.rejects(google.busy(0, 1000, 'Asia/Kolkata'), /requested calendar/);
  await assert.rejects(google.busy(0, 1000, 'Asia/Kolkata'), /Google free\/busy returned errors/);
});

test('createEvent, addMeet, attendance statuses, deleteEvent, and HTTP 204', async () => {
  const seen = [];
  const fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes('oauth2.googleapis.com')) {
      return jsonRes(200, { access_token: 'tok', expires_in: 3600 });
    }
    seen.push({ url: u, method: opts.method, headers: opts.headers, body: opts.body ? JSON.parse(opts.body) : null });
    if (opts.method === 'POST' && u.includes('/events?sendUpdates=all')) {
      return jsonRes(200, { id: 'evt-99' });
    }
    if (opts.method === 'GET' && ['evt-99', 'evt-ep', 'evt-empty'].some(id => u.endsWith('/events/' + id))) {
      return jsonRes(200, { id: u.split('/').at(-1), status: 'confirmed' });
    }
    if (opts.method === 'PATCH' && u.includes('/events/evt-99')) {
      return jsonRes(200, { id: 'evt-99', hangoutLink: 'https://meet.google.com/abc-defg-hij' });
    }
    if (opts.method === 'PATCH' && u.includes('/events/evt-ep')) {
      return jsonRes(200, {
        id: 'evt-ep', conferenceData: { entryPoints: [{ entryPointType: 'video', uri: 'https://meet.google.com/vid-only' }] }
      });
    }
    if (opts.method === 'PATCH' && u.includes('/events/evt-empty')) {
      return jsonRes(200, { id: 'evt-empty', conferenceData: { createRequest: { requestId: 'req-3', status: { statusCode: 'pending' } } } });
    }
    if (opts.method === 'GET' && u.includes('/events/evt-ok')) {
      return jsonRes(200, { status: 'confirmed', attendees: [{ email: 'g@e.com', responseStatus: 'accepted' }] });
    }
    if (opts.method === 'GET' && u.includes('/events/evt-cancelled')) {
      return jsonRes(200, { status: 'cancelled' });
    }
    if (opts.method === 'GET' && u.includes('/events/evt-410')) {
      return jsonRes(410, {});
    }
    if (opts.method === 'GET' && u.includes('/events/evt-500')) {
      return jsonRes(500, {});
    }
    if (opts.method === 'DELETE' && u.includes('/events/evt-204')) {
      return { ok: true, status: 204, json: async () => { throw new Error('should not parse 204'); } };
    }
    if (opts.method === 'DELETE' && u.includes('/events/evt-404')) {
      return jsonRes(404, {});
    }
    if (opts.method === 'DELETE' && u.includes('/events/evt-503')) {
      return jsonRes(503, {});
    }
    throw new Error(`unexpected request: ${opts.method} ${u}`);
  };
  const google = createGoogle(CONFIG, { fetch, now: () => 1_000_000 });

  const created = await google.createEvent({
    start: Date.parse('2026-09-28T05:00:00Z'),
    end: Date.parse('2026-09-28T05:15:00Z'),
    name: 'Ada',
    email: 'ada@example.com',
    note: 'Topic',
    timeZone: 'Asia/Kolkata',
    cancelUrl: 'https://jayptl.me/cancel/1'
  });
  assert.equal(created.id, 'evt-99');
  assert.equal(seen[0].headers['Content-Type'], 'application/json');
  assert.match(seen[0].body.description, /Note from Ada:\nTopic/);
  assert.match(seen[0].body.description, /Cancel here: https:\/\/jayptl\.me\/cancel\/1/);
  assert.match(seen[0].url, /calendars\/jay%40example\.com\/events\?sendUpdates=all$/);

  assert.equal(await google.addMeet('evt-99', 'req-1'), 'https://meet.google.com/abc-defg-hij');
  assert.equal(await google.addMeet('evt-ep', 'req-2'), 'https://meet.google.com/vid-only');
  assert.equal(await google.addMeet('evt-empty', 'req-3'), '');

  assert.equal(await google.attendance('evt-ok', 'g@e.com'), 'ok');
  assert.equal(await google.attendance('evt-cancelled', 'g@e.com'), 'gone');
  assert.equal(await google.attendance('evt-410', 'g@e.com'), 'gone');
  await assert.rejects(google.attendance('evt-500', 'g@e.com'), (err) => err.upstreamStatus === 500);

  // HTTP 204 returns null cleanly without calling res.json().
  await google.deleteEvent('evt-204');
  assert.match(seen[seen.length - 1].url, /sendUpdates=all$/);
  await google.deleteEvent('evt-404', { notify: false });
  assert.match(seen[seen.length - 1].url, /sendUpdates=none$/);
  await assert.rejects(google.deleteEvent('evt-503'), (err) => err.upstreamStatus === 503);
});
