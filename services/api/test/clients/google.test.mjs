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
