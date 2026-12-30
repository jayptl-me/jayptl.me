// What is really sent to Google when somebody books, and what comes back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { createGoogle } = createRequire(import.meta.url)('../../src/clients/google.js');

const config = { clientId: 'id', clientSecret: 'secret', refreshToken: 'refresh', calendarId: 'primary' };
const booking = {
  start: Date.parse('2027-01-04T05:00:00Z'), end: Date.parse('2027-01-04T05:15:00Z'), name: 'Ann',
  email: 'ann@example.com', note: '', timeZone: 'Asia/Kolkata', cancelUrl: 'https://jayptl.me/book#cancel=x', requestId: 'jayptl-abc'
};
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

function client(event) {
  const sent = [];
  const fetch = async (url, options) => {
    if (String(url).includes('/token')) return json({ access_token: 'token', expires_in: 3600 });
    sent.push({ url: new URL(url), method: options.method, body: JSON.parse(options.body) });
    return json(event);
  };
  return { sent, google: createGoogle(config, { fetch }) };
}

test('the invite asks Google for the Meet link in the same request, and returns it', async () => {
  const { sent, google } = client({ id: 'evt1', hangoutLink: 'https://meet.google.com/abc-defg-hij' });
  const event = await google.createEvent(booking);
  assert.equal(event.id, 'evt1');
  assert.equal(event.meet, 'https://meet.google.com/abc-defg-hij');
  assert.equal(sent.length, 1, 'one request makes both');
  assert.equal(sent[0].method, 'POST');
  assert.equal(sent[0].url.searchParams.get('conferenceDataVersion'), '1');
  assert.equal(sent[0].url.searchParams.get('sendUpdates'), 'all');
  assert.deepEqual(sent[0].body.conferenceData, {
    createRequest: { requestId: 'jayptl-abc', conferenceSolutionKey: { type: 'hangoutsMeet' } }
  });
  assert.doesNotMatch(sent[0].body.description, /15 minutes before/);
});

test('when Google is still making the link, the booking stands and the link is empty', async () => {
  const { google } = client({ id: 'evt2', conferenceData: { createRequest: { status: { statusCode: 'pending' } } } });
  const event = await google.createEvent(booking);
  assert.equal(event.id, 'evt2');
  assert.equal(event.meet, '');
});

/** A calendar that answers from a list, one answer per request. */
function script(...answers) {
  const sent = [];
  const fetch = async (url, options) => {
    if (String(url).includes('/token')) return json({ access_token: 'token', expires_in: 3600 });
    sent.push({ url: new URL(url), method: options.method, body: options.body ? JSON.parse(options.body) : undefined });
    return json(answers[sent.length - 1]);
  };
  return { sent, google: createGoogle(config, { fetch }) };
}
const LINK = 'https://meet.google.com/abc-defg-hij';
const request = (statusCode) => ({ conferenceData: { createRequest: { requestId: 'jayptl-abc', status: { statusCode } } } });
const mails = (sent) => sent.filter((s) => s.url.searchParams.get('sendUpdates') === 'all').length;

test('a link in the making is left alone, and nobody gets a mail', async () => {
  const { sent, google } = script(request('pending'));
  assert.equal(await google.finishMeet('evt1'), '');
  assert.deepEqual(sent.map((s) => s.method), ['GET']);
});

test('a link that came later is sent to the guest once', async () => {
  const { sent, google } = script({ hangoutLink: LINK }, {});
  assert.equal(await google.finishMeet('evt1'), LINK);
  assert.deepEqual(sent.map((s) => s.method), ['GET', 'PATCH']);
  assert.deepEqual(sent[1].body, { location: LINK });
  assert.equal(mails(sent), 1);
});

test('a failed link is asked for again with a new id every time, without a mail', async () => {
  const ids = [];
  for (let i = 0; i < 2; i++) {
    const { sent, google } = script(request('failure'), request('pending'));
    assert.equal(await google.finishMeet('evt1'), '');
    ids.push(sent[1].body.conferenceData.createRequest.requestId);
    assert.equal(sent[1].url.searchParams.get('conferenceDataVersion'), '1');
    assert.equal(mails(sent), 0);
  }
  assert.ok(!ids.includes('jayptl-abc'));
  assert.notEqual(ids[0], ids[1]);
});

test('a new link that is ready at once also reaches the guest', async () => {
  const { sent, google } = script(request('failure'), { hangoutLink: LINK }, {});
  assert.equal(await google.finishMeet('evt1'), LINK);
  assert.equal(mails(sent), 1);
});

/** A calendar with one event, that checks If-Match the way Google documents it. */
function liveEvent(event) {
  let version = 1;
  const mails = [];
  const ids = [];
  const fetch = async (url, options) => {
    if (String(url).includes('/token')) return json({ access_token: 'token', expires_in: 3600 });
    await new Promise((r) => setTimeout(r, 5));
    if (options.method === 'PATCH') {
      if (options.headers['If-Match'] !== String(version)) return new Response('{}', { status: 412 });
      const body = JSON.parse(options.body);
      version++;
      if (body.location) event.location = body.location;
      if (body.conferenceData) {
        ids.push(body.conferenceData.createRequest.requestId);
        event.conferenceData = { createRequest: { status: { statusCode: 'pending' } } };
      }
      if (new URL(url).searchParams.get('sendUpdates') === 'all') mails.push(body);
    }
    return json({ ...event, etag: String(version) });
  };
  return { mails, ids, event, change: () => { version++; }, google: createGoogle(config, { fetch }) };
}

test('two looks at the same moment send one mail, and a later look sends none', async () => {
  const c = liveEvent({ hangoutLink: LINK });
  const got = await Promise.all([c.google.finishMeet('evt1'), c.google.finishMeet('evt1')]);
  assert.deepEqual(got.sort(), ['', LINK]);
  assert.equal(await c.google.finishMeet('evt1'), LINK, 'the loser finds it next time');
  assert.equal(c.mails.length, 1);
});

test('two looks at a failed link ask for one new link, not two', async () => {
  const c = liveEvent(request('failure'));
  await Promise.all([c.google.finishMeet('evt1'), c.google.finishMeet('evt1')]);
  assert.equal(c.ids.length, 1);
});

test('a call gone from the calendar gets neither a link nor a mail, and says so', async () => {
  const { sent, google } = script({ status: 'cancelled', hangoutLink: LINK });
  assert.equal(await google.finishMeet('evt1'), null);
  assert.deepEqual(sent.map((s) => s.method), ['GET']);
  const answer = (status) => createGoogle(config, {
    fetch: async (url) => (String(url).includes('/token') ? json({ access_token: 'token', expires_in: 3600 }) : new Response('{}', { status }))
  }).finishMeet('evt1');
  assert.equal(await answer(404), null);
  assert.equal(await answer(410), null);
  // Negative control: trouble at Google is not a deleted call.
  await assert.rejects(answer(500));
});
