// Provider responses and Redis are always synthetic. Real app routes use local loopback.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { boot, MON_0830_IST } from '../helpers/boot.mjs';
import { fakeRedis } from '../fakes/redis.mjs';

const require = createRequire(import.meta.url);
const { createGoogle } = require('../../src/clients/google.js');
const { createStore } = require('../../src/core/store.js');
const { keyedHash } = require('../../src/core/auth.js');
const OWNER = 'fixture-calendar@example.invalid';
const OTHER = 'other-calendar@example.invalid';
const EMAIL = 'guest@example.invalid';
const LINK = 'https://meet.google.com/abc-defg-hij';
const EVENT = 'evt-fixture';
const BOOKING = 'fixture-booking';
const start = Date.parse('2026-09-28T05:30:00Z');
const end = start + 15 * 60000;
const conf = id => ({ clientId: 'fixture-id', clientSecret: 'fixture-secret', refreshToken: 'fixture-refresh', calendarId: id });
const json = (value, status = 200) => new Response(JSON.stringify(value), { status });
function googleFixture({ calendarId = OWNER, busy, event = { id: EVENT, status: 'confirmed', attendees: [{ email: EMAIL, responseStatus: 'accepted' }] }, patch } = {}) {
  const calls = [];
  let clock = MON_0830_IST;
  let currentEvent = event;
  let busyCount = 0;
  const client = createGoogle(conf(calendarId), {
    now: () => clock,
    fetch: async (url, options) => {
      const u = new URL(url);
      if (u.hostname === 'oauth2.googleapis.com' && u.pathname === '/token') {
        return json({ access_token: 'fixture-access', expires_in: 3600 });
      }
      assert.equal(u.hostname, 'www.googleapis.com');
      const body = options.body ? JSON.parse(options.body) : null;
      calls.push({ method: options.method, path: u.pathname, query: u.search, body });
      if (u.pathname.endsWith('/freeBusy')) {
        const data = busy ? busy(++busyCount) : { calendars: { [calendarId]: { busy: [] } } };
        return data instanceof Response ? data : json(data);
      }
      if (u.pathname.endsWith('/events/' + EVENT)) {
        if (options.method === 'GET') return json(currentEvent);
        if (options.method === 'PATCH' && body.location) {
          currentEvent = { ...currentEvent, location: body.location };
          return json(currentEvent);
        }
        if (options.method === 'PATCH') {
          const requestId = body.conferenceData.createRequest.requestId;
          if (patch) return patch({ requestId, currentEvent, setEvent(value) { currentEvent = value; } });
          currentEvent = { ...currentEvent, conferenceData: { createRequest: { requestId, status: { statusCode: 'pending' } } } };
          return json(currentEvent);
        }
      }
      if (options.method === 'POST' && u.pathname.endsWith('/events')) return json({ id: 'synthetic-event-never-created' });
      throw new Error('Unexpected synthetic Google route');
    }
  });
  return { client, calls, setClock(value) { clock = value; }, setEvent(value) { currentEvent = value; },
    getEvent() { return currentEvent; }, patches: () => calls.filter(c => c.method === 'PATCH' && c.body.conferenceData),
    mails: () => calls.filter(c => c.method === 'PATCH' && c.query.includes('sendUpdates=all')),
    reads: () => calls.filter(c => c.method === 'GET' && c.path.endsWith('/events/' + EVENT)),
    creates: () => calls.filter(c => c.method === 'POST' && c.path.endsWith('/events')) };
}
const intervals = [{ start: '2026-09-28T05:30:00Z', end: '2026-09-28T05:45:00Z' }];
const good = { busy: intervals };
const range = [MON_0830_IST, MON_0830_IST + 10 * 3600000];

for (const [label, id, key] of [
  ['explicit exact ID', OWNER, OWNER],
  ['literal primary', 'primary', 'primary'],
  ['primary resolved alias', 'primary', OWNER]
]) {
  test('freeBusy accepts ' + label, async () => {
    const g = googleFixture({ calendarId: id, busy: () => ({ calendars: { [key]: good }, groups: {} }) });
    assert.deepEqual(await g.client.busy(...range, 'Asia/Kolkata'), [{ start, end }]);
    assert.deepEqual(g.calls[0].body.items, [{ id }]);
  });
}
test('freeBusy accepts truly free calendar and valid timezone offsets', async () => {
  const free = googleFixture({ busy: () => ({ calendars: { [OWNER]: { busy: [], errors: [] } } }) });
  assert.deepEqual(await free.client.busy(...range, 'UTC'), []);
  const offset = googleFixture({ busy: () => ({ calendars: { [OWNER]: { busy: [
    { start: '2026-09-28T11:00:00+05:30', end: '2026-09-28T11:15:00+05:30' }
  ] } } }) });
  assert.deepEqual(await offset.client.busy(...range, 'UTC'), [{ start, end }]);
});

for (const [label, payload] of [
  ['non-JSON success', () => new Response('broken', { status: 200 })],
  ['missing calendars', {}], ['null body', null],
  ['wrong explicit ID', { calendars: { [OTHER]: { busy: [] } } }],
  ['multiple calendars', { calendars: { [OWNER]: { busy: [] }, [OTHER]: { busy: [] } } }],
  ['group expansion', { calendars: { [OWNER]: { busy: [] } }, groups: { [OWNER]: { calendars: [OWNER] } } }],
  ['missing busy', { calendars: { [OWNER]: {} } }],
  ['non-array busy', { calendars: { [OWNER]: { busy: {} } } }],
  ['calendar errors', { calendars: { [OWNER]: { busy: [], errors: [{ reason: 'notFound' }] } } }],
  ['malformed errors', { calendars: { [OWNER]: { busy: [], errors: {} } } }],
  ['empty malformed timestamp', { calendars: { [OWNER]: { busy: [{ start: '', end: intervals[0].end }] } } }],
  ['date-only', { calendars: { [OWNER]: { busy: [{ start: '2026-09-28', end: intervals[0].end }] } } }],
  ['implicit local time', { calendars: { [OWNER]: { busy: [{ start: '2026-09-28T05:30:00', end: intervals[0].end }] } } }],
  ['invalid normalized date', { calendars: { [OWNER]: { busy: [{ start: '2026-02-30T00:00:00Z', end: intervals[0].end }] } } }],
  ['reversed interval', { calendars: { [OWNER]: { busy: [{ start: intervals[0].end, end: intervals[0].start }] } } }],
  ['one bad interval among valid', { calendars: { [OWNER]: { busy: intervals.concat([{ start: 1234, end: intervals[0].end }]) } } }]
]) {
  test('freeBusy fails closed: ' + label, async () => {
    const g = googleFixture({ busy: () => typeof payload === 'function' ? payload() : payload });
    await assert.rejects(g.client.busy(...range, 'UTC'), /Google free\/busy/);
  });
}
test('primary cannot resolve from an ambiguous response', async () => {
  const g = googleFixture({ calendarId: 'primary', busy: () => ({ calendars: { [OWNER]: { busy: [] }, [OTHER]: { busy: [] } } }) });
  await assert.rejects(g.client.busy(...range, 'UTC'));
});

test('actual slots route does not cache an unsafe response; the next valid busy interval blocks slots', async () => {
  const g = googleFixture({ busy: n => n === 1 ? { calendars: { [OTHER]: { busy: [] } } } : { calendars: { [OWNER]: good } } });
  const app = await boot({ google: g.client });
  try {
    const url = '/v1/slots?from=2026-09-28&to=2026-09-28';
    const unsafe = await app.call('GET', url);
    assert.equal(unsafe.status, 500);
    assert.equal(unsafe.body.slots, undefined);
    const recovered = await app.call('GET', url);
    assert.equal(recovered.status, 200);
    assert.ok(recovered.body.slots.length);
    assert.ok(!recovered.body.slots.includes(new Date(start).toISOString()));
    assert.equal(g.calls.filter(c => c.path.endsWith('/freeBusy')).length, 2);
    assert.equal(g.creates().length, 0);
  } finally { await app.close(); }
});

test('actual booking rejects invalid live recheck, releases fake lock, creates no event', async () => {
  const g = googleFixture({ busy: () => ({ calendars: { [OTHER]: { busy: [] } } }) });
  const app = await boot({ google: g.client });
  try {
    const r = await app.call('POST', '/v1/book', { body: { name: 'Synthetic Guest', email: EMAIL, slot: new Date(start).toISOString(), company: '', elapsed: 5000 } });
    assert.equal(r.status, 500);
    assert.equal(g.creates().length, 0);
    const store = createStore(app.redis, { keepDays: 30 });
    assert.deepEqual(await store.bookingsBetween(0, '+inf'), []);
    assert.equal(await store.claimSlot(start, 'fixture-after-failure'), true);
    await store.releaseSlot(start);
  } finally { await app.close(); }
});

async function seed(app, meet = '') {
  const store = createStore(app.redis, { keepDays: 30 });
  const b = { id: BOOKING, eventId: EVENT, name: 'Synthetic Guest', email: EMAIL, note: '', start: MON_0830_IST + 10 * 60000, end: MON_0830_IST + 25 * 60000, meet };
  await store.saveBooking(b, keyedHash(b.email, 'token-secret'));
  return store;
}
async function tick(app, g, minute) {
  const now = MON_0830_IST + minute * 60000;
  app.setNow(now); g.setClock(now);
  const r = await app.call('POST', '/v1/tick', { token: 'tick-secret' });
  assert.equal(r.status, 200);
  return r.body;
}
function readyEvent(requestId) {
  return { id: EVENT, status: 'confirmed', attendees: [{ email: EMAIL, responseStatus: 'accepted' }],
    conferenceData: { createRequest: { requestId, status: { statusCode: 'success' } }, entryPoints: [{ entryPointType: 'video', uri: LINK }] } };
}

test('real tick polls pending read-only over several ticks, stores the eventual link once', async () => {
  const g = googleFixture();
  const app = await boot({ google: g.client });
  try {
    const store = await seed(app);
    const first = await tick(app, g, 0);
    assert.equal(first.meetLinks, 0); assert.equal(first.errors, 0);
    assert.equal((await store.booking(BOOKING)).meet, '');
    assert.equal(g.patches().length, 1);
    const requestId = g.patches()[0].body.conferenceData.createRequest.requestId;
    assert.match(g.patches()[0].query, /conferenceDataVersion=1&sendUpdates=none/);
    const readsBefore = g.reads().length;
    const second = await tick(app, g, 1);
    assert.equal(second.meetLinks, 0);
    assert.equal(g.patches().length, 1);
    assert.ok(g.reads().length > readsBefore);
    g.setEvent(readyEvent(requestId));
    const third = await tick(app, g, 2);
    assert.equal(third.meetLinks, 1);
    assert.equal((await store.booking(BOOKING)).meet, LINK);
    const after = g.reads().length;
    const fourth = await tick(app, g, 3);
    assert.equal(fourth.meetLinks, 0);
    assert.equal(g.reads().length, after);
    assert.equal(g.patches().length, 1);
    assert.equal(g.mails().length, 1, 'the guest hears of the link once');
    assert.deepEqual(g.mails()[0].body, { location: LINK });
  } finally { await app.close(); }
});

test('legacy added sentinel takes over the existing conference and tells the guest once', async () => {
  const g = googleFixture({ event: readyEvent('old-fixture') });
  const app = await boot({ google: g.client });
  try {
    const store = await seed(app, 'added');
    const r = await tick(app, g, 0);
    assert.equal(r.meetLinks, 1);
    assert.equal((await store.booking(BOOKING)).meet, LINK);
    assert.equal(g.patches().length, 0);
    assert.equal(g.mails().length, 1);
  } finally { await app.close(); }
});

test('storage rejects empty or sentinel updates and retains the unresolved value', async () => {
  const store = createStore(fakeRedis(), { keepDays: 30 });
  const booking = { id: BOOKING, eventId: EVENT, email: EMAIL, name: 'Fixture Guest', start, end, meet: '' };
  await store.saveBooking(booking, 'fixture');
  for (const link of ['', ' ', null, 'added']) await assert.rejects(store.setMeet(booking, link), /confirmed Meet link/);
  assert.equal((await store.booking(BOOKING)).meet, '');
  await store.setMeet(booking, LINK);
  assert.equal((await store.booking(BOOKING)).meet, LINK);
});

test('terminal failed request gets a distinct stable new ID; ambiguous timeout then pending is read-only', async () => {
  const failed = { id: EVENT, status: 'confirmed', conferenceData: { createRequest: {
    requestId: 'jayptl-fixture', status: { statusCode: 'failure' }, conferenceSolutionKey: { type: 'hangoutsMeet' }
  } } };
  const requestIds = [];
  const g = googleFixture({ event: failed, patch: ({ requestId, currentEvent, setEvent }) => {
    requestIds.push(requestId);
    if (requestIds.length === 1) throw new Error('synthetic lost response');
    setEvent({ ...currentEvent, conferenceData: { createRequest: { requestId, status: { statusCode: 'pending' } } } });
    throw new Error('synthetic response lost after applying');
  } });
  await assert.rejects(g.client.addMeet(EVENT, 'jayptl-fixture'));
  await assert.rejects(g.client.addMeet(EVENT, 'jayptl-fixture'));
  assert.notEqual(requestIds[0], 'jayptl-fixture');
  assert.equal(requestIds[0], requestIds[1], 'same observed failed request produces a repeat-safe new id');
  assert.equal(await g.client.addMeet(EVENT, 'jayptl-fixture'), '');
  assert.equal(g.patches().length, 2, 'no additional PATCH while pending');
  g.setEvent(readyEvent(requestIds[0]));
  assert.equal(await g.client.addMeet(EVENT, 'jayptl-fixture'), LINK);
  assert.equal(g.patches().length, 2);
});

for (const [label, event] of [
  ['wrong event ID', { id: 'different', status: 'confirmed' }],
  ['success without video URL', { id: EVENT, conferenceData: { createRequest: { requestId: 'fixture', status: { statusCode: 'success' } } } }],
  ['third-party conference', { id: EVENT, conferenceData: { conferenceSolution: { key: { type: 'addOn' } }, entryPoints: [{ entryPointType: 'video', uri: 'https://example.invalid/call' }] } }],
  ['failed third-party request', { id: EVENT, conferenceData: { createRequest: { requestId: 'other', conferenceSolutionKey: { type: 'addOn' }, status: { statusCode: 'failure' } } } }],
  ['conflicting request type', { id: EVENT, conferenceData: { conferenceSolution: { key: { type: 'hangoutsMeet' } }, createRequest: { requestId: 'other', conferenceSolutionKey: { type: 'addOn' }, status: { statusCode: 'failure' } } } }],
  ['conflicting existing conference type', { id: EVENT, conferenceData: { conferenceSolution: { key: { type: 'addOn' } }, createRequest: { requestId: 'other', conferenceSolutionKey: { type: 'hangoutsMeet' }, status: { statusCode: 'failure' } } } }],
  ['lookalike URL', { id: EVENT, hangoutLink: 'https://meet.google.com.evil.invalid/call' }]
]) {
  test('does not replace or count ' + label, async () => {
    const g = googleFixture({ event });
    await assert.rejects(g.client.addMeet(EVENT, 'fixture'));
    assert.equal(g.patches().length, 0);
  });
}

test('overlapping ticks do not issue two notifying PATCHes for one booking', async () => {
  let arrived, release;
  const firstPatch = new Promise(resolve => { arrived = resolve; });
  const patchGate = new Promise(resolve => { release = resolve; });
  const g = googleFixture({ patch: async ({ requestId, currentEvent, setEvent }) => {
    arrived();
    await patchGate;
    const event = { ...currentEvent, conferenceData: { createRequest: { requestId, status: { statusCode: 'pending' } } } };
    setEvent(event); return json(event);
  } });
  const app = await boot({ google: g.client });
  try {
    const store = await seed(app);
    const first = tick(app, g, 0);
    await firstPatch;
    const overlapping = await tick(app, g, 0);
    assert.equal(overlapping.meetLinks, 0);
    assert.equal(g.patches().length, 1);
    release();
    const r = await first;
    assert.equal(r.meetLinks, 0);
    assert.equal((await store.booking(BOOKING)).meet, '');
    g.setEvent(readyEvent('fixture-success'));
    assert.equal((await tick(app, g, 1)).meetLinks, 1);
    assert.equal((await store.booking(BOOKING)).meet, LINK);
    assert.equal(g.patches().length, 1);
  } finally { release(); await app.close(); }
});
