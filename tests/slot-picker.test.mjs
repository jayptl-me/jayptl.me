import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bookHtml = fs.readFileSync(path.join(root, 'pages/book.html'), 'utf8');
const mainBody = bookHtml.slice(bookHtml.indexOf('<main'), bookHtml.indexOf('</main>') + 7);
const slotPickerSrc = fs.readFileSync(path.join(root, 'js/components/slot-picker.js'), 'utf8');

function makeIntl(timeZone) {
  function DateTimeFormat(locale, opts) {
    if (!opts) {
      const inner = new globalThis.Intl.DateTimeFormat(locale || 'en-US', { timeZone });
      return {
        format: (d) => inner.format(d),
        resolvedOptions: () => ({ ...inner.resolvedOptions(), timeZone }),
      };
    }
    return new globalThis.Intl.DateTimeFormat(locale, opts);
  }
  return { DateTimeFormat };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flush(ms = 10) {
  return new Promise((r) => setTimeout(r, ms));
}

function shown(doc, sel) {
  return [...doc.querySelectorAll(sel)].filter((n) => !n.hidden && !n.closest('[hidden]'));
}

function setup({
  url = 'https://jayptl.me/book',
  timeZone = 'America/New_York',
  apiEnabled = true,
  get = () => Promise.resolve({ slots: [] }),
  post = () => Promise.resolve({}),
  trackEvent = null,
  playSuccessSound = null,
  inkStatus = false,
} = {}) {
  const window = new Window({ url });
  window.document.body.innerHTML = mainBody;

  let registered = null;
  window.Mount = {
    register(name, def) {
      if (name === 'slot-picker') registered = def;
    },
  };
  window.SiteApi = {
    enabled: () => apiEnabled,
    get,
    post,
  };
  if (trackEvent) window.trackEvent = trackEvent;
  if (playSuccessSound) window.SoundManager = { playSuccessSound };
  if (inkStatus) {
    window.InkStatus = {
      make: () => window.document.createElement('span'),
      set: (el, state) => { el.dataset.state = state; },
    };
  }

  const fastSetTimeout = (fn) => globalThis.setTimeout(fn, 0);
  const customIntl = makeIntl(timeZone);
  new Function('window', 'document', 'history', 'Intl', 'setTimeout', slotPickerSrc)(
    window,
    window.document,
    window.history,
    customIntl,
    fastSetTimeout,
  );

  assert.ok(registered && typeof registered.mount === 'function', 'slot-picker did not register');
  const host = window.document.getElementById('bookPage');
  return {
    window,
    document: window.document,
    host,
    mount: () => registered.mount(host),
    unmount: (state) => (typeof registered.unmount === 'function' ? registered.unmount(host, state) : undefined),
    registered,
  };
}

function futureIso(daysFromNow, utcHour = 14, utcMinute = 0) {
  const d = new Date(Date.now() + daysFromNow * 86400000);
  d.setUTCHours(utcHour, utcMinute, 0, 0);
  return d.toISOString();
}

async function pickFirstSlot(doc) {
  const timeInput = doc.querySelector('.slot-times input[type="radio"]');
  assert.ok(timeInput, 'expected at least one time slot radio');
  timeInput.checked = true;
  timeInput.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));
  return timeInput.value;
}

function fillAndSubmit(doc, { name = 'Ada Lovelace', email = 'ada@example.com', note = 'Hello', company = '' } = {}) {
  const form = doc.querySelector('.book-form');
  form.elements.name.value = name;
  form.elements.email.value = email;
  form.elements.note.value = note;
  form.elements.company.value = company;
  form.dispatchEvent(new doc.defaultView.Event('submit', { bubbles: true, cancelable: true }));
}

// ---------------------------------------------------------------------------
// 1. Bug reproduction tests (Requirements 1 & 2)
// ---------------------------------------------------------------------------

test('bug 1: hashchange from confirmation screen cancel link hides .book-done and .book-lead-off and opens .book-cancel', async () => {
  const slotIso = futureIso(2, 14, 0);
  const env = setup({
    get: () => Promise.resolve({ slots: [slotIso] }),
    post: (endpoint) => {
      if (endpoint === '/v1/book') {
        return Promise.resolve({ start: slotIso, end: slotIso, cancelToken: 'tok-abc' });
      }
      return Promise.resolve({ ok: true });
    },
  });

  env.mount();
  await flush();
  await pickFirstSlot(env.document);
  fillAndSubmit(env.document);
  await flush();

  const done = env.document.querySelector('.book-done');
  const cancelView = env.document.querySelector('.book-cancel');
  assert.equal(done.hidden, false, 'confirmation screen should be visible after booking');

  const cancelLink = done.querySelector('.book-cancel-link');
  assert.equal(cancelLink.getAttribute('href'), '/book#cancel=tok-abc');

  env.window.location.hash = '#cancel=tok-abc';
  env.window.dispatchEvent(new env.window.Event('hashchange'));

  assert.equal(cancelView.hidden, false, '.book-cancel should open on hashchange');
  assert.equal(done.hidden, true, '.book-done should hide when opening .book-cancel');
  assert.equal(shown(env.document, '.book-lead-off').length, 0, '.book-lead-off should remain hidden');
});

test('bug 2: HTTP 409 preserves conflict status message while slots reload and after resolve', async () => {
  const slot1 = futureIso(2, 14, 0);
  const slot2 = futureIso(2, 15, 0);
  let getCalls = 0;
  const reloadDeferred = deferred();

  const env = setup({
    get: () => {
      getCalls += 1;
      if (getCalls === 1) return Promise.resolve({ slots: [slot1] });
      return reloadDeferred.promise;
    },
    post: () => {
      const err = new Error('slot_taken');
      err.status = 409;
      err.data = { error: 'slot_taken' };
      return Promise.reject(err);
    },
  });

  env.mount();
  await flush();
  await pickFirstSlot(env.document);
  fillAndSubmit(env.document);
  await flush();

  const status = env.document.querySelector('.book-status');
  assert.equal(getCalls, 2, 'HTTP 409 should trigger a slot reload');
  assert.equal(
    status.textContent,
    'Someone just took that slot. Pick another one.',
    '409 conflict message must stay visible while slots reload',
  );

  reloadDeferred.resolve({ slots: [slot2] });
  await flush();

  assert.equal(
    status.textContent,
    'Someone just took that slot. Pick another one.',
    '409 conflict message must stay visible after slots finish reloading',
  );
  const reloadedSlot = env.document.querySelector('.slot-times input[type="radio"]');
  assert.equal(reloadedSlot.value, slot2, 'slots should refresh after 409');
});

test('bug 3: direct /book#cancel=<token> hides .book-lead-off and guards against duplicate in-flight cancel requests', async () => {
  const cancelReq = deferred();
  const postCalls = [];

  const env = setup({
    url: 'https://jayptl.me/book#cancel=tok-direct',
    post: (endpoint, payload) => {
      postCalls.push({ endpoint, payload });
      return cancelReq.promise;
    },
  });

  env.mount();
  assert.equal(env.document.querySelector('.book-cancel').hidden, false);
  assert.equal(
    shown(env.document, '.book-lead-off').length,
    0,
    '.book-lead-off email copy must be hidden in cancelFlow()',
  );

  const btn = env.document.querySelector('.book-cancel button');
  btn.click();
  btn.click();
  await flush();

  assert.equal(postCalls.length, 1, 'duplicate click while in flight must not send a second POST /v1/cancel');
  assert.deepEqual(postCalls[0], { endpoint: '/v1/cancel', payload: { token: 'tok-direct' } });

  cancelReq.resolve({ ok: true });
  await flush();
  assert.match(env.document.querySelector('.book-cancel-msg').textContent, /Cancelled/);
  assert.equal(btn.hidden, true);
});

test('bug 4: malformed percent-encoding in #cancel= does not throw URIError and keeps page usable', async () => {
  const slotIso = futureIso(2, 14, 0);
  let getCalls = 0;

  const env = setup({
    url: 'https://jayptl.me/book#cancel=%E0%A4%A',
    get: () => {
      getCalls += 1;
      return Promise.resolve({ slots: [slotIso] });
    },
  });

  assert.doesNotThrow(() => env.mount(), 'malformed #cancel= hash must not throw URIError');
  await flush();

  assert.equal(getCalls, 1, 'page should fall back to loading open slots');
  assert.equal(env.document.querySelector('.book-on').hidden, false, 'booking UI should remain usable');
  assert.equal(env.document.querySelector('.book-cancel').hidden, true);
});

// ---------------------------------------------------------------------------
// 2. Negative control tests for every new guard (Requirement 3)
// ---------------------------------------------------------------------------

test('negative control: normal load() shows Loading open times while in flight and clears .book-status on resolve', async () => {
  const loadDeferred = deferred();
  const env = setup({
    get: () => loadDeferred.promise,
    inkStatus: true,
  });

  env.mount();
  const status = env.document.querySelector('.book-status');
  assert.match(status.textContent, /Loading open times/);

  loadDeferred.resolve({ slots: [futureIso(2, 14, 0)] });
  await flush();
  assert.equal(status.textContent, '', 'normal load() should clear .book-status after resolving');
});

test('negative control: failed POST /v1/cancel resets in-flight guard so retry sends a new request', async () => {
  let attempts = 0;
  const env = setup({
    url: 'https://jayptl.me/book#cancel=tok-retry',
    post: (endpoint) => {
      assert.equal(endpoint, '/v1/cancel');
      attempts += 1;
      if (attempts === 1) return Promise.reject(new Error('network_error'));
      return Promise.resolve({ ok: true });
    },
  });

  env.mount();
  const btn = env.document.querySelector('.book-cancel button');
  btn.click();
  await flush();

  assert.equal(attempts, 1);
  assert.match(env.document.querySelector('.book-cancel-msg').textContent, /That link did not work/);
  assert.equal(btn.hidden, false);

  btn.click();
  await flush();
  assert.equal(attempts, 2, 'retry after failed cancel should send a new request');
  assert.match(env.document.querySelector('.book-cancel-msg').textContent, /Cancelled/);
  assert.equal(btn.hidden, true);
});

test('negative control: valid percent-encoded cancel token #cancel=tok%2B1 decodes to tok+1 and opens .book-cancel', async () => {
  const postCalls = [];
  const env = setup({
    url: 'https://jayptl.me/book#cancel=tok%2B1',
    post: (endpoint, payload) => {
      postCalls.push({ endpoint, payload });
      return Promise.resolve({ ok: true });
    },
  });

  env.mount();
  assert.equal(env.document.querySelector('.book-cancel').hidden, false);

  const btn = env.document.querySelector('.book-cancel button');
  btn.click();
  await flush();

  assert.equal(postCalls.length, 1);
  assert.deepEqual(postCalls[0], { endpoint: '/v1/cancel', payload: { token: 'tok+1' } });
});

test('negative control: unmount() removes hashchange listener so later hash changes do not trigger cancelFlow()', async () => {
  const slotIso = futureIso(2, 14, 0);
  const env = setup({
    get: () => Promise.resolve({ slots: [slotIso] }),
  });

  const state = env.mount();
  await flush();
  assert.equal(typeof env.registered.unmount, 'function', 'slot-picker must register an unmount hook');

  env.unmount(state);

  env.window.location.hash = '#cancel=after-unmount';
  env.window.dispatchEvent(new env.window.Event('hashchange'));

  assert.equal(
    env.document.querySelector('.book-cancel').hidden,
    true,
    'hashchange after unmount must not open .book-cancel',
  );
});

test('negative control: repeated hashchange to cancelFlow does not stack duplicate click listeners', async () => {
  const postCalls = [];
  const env = setup({
    get: () => Promise.resolve({ slots: [futureIso(2, 14, 0)] }),
    post: (endpoint, payload) => {
      postCalls.push({ endpoint, payload });
      return Promise.resolve({ ok: true });
    },
  });

  env.mount();
  await flush();

  env.window.location.hash = '#cancel=first-tok';
  env.window.dispatchEvent(new env.window.Event('hashchange'));
  env.window.location.hash = '#cancel=second-tok';
  env.window.dispatchEvent(new env.window.Event('hashchange'));

  const btn = env.document.querySelector('.book-cancel button');
  btn.click();
  await flush();

  assert.equal(postCalls.length, 1, 'cancel button should only fire one request even after multiple cancelFlow entries');
  assert.deepEqual(postCalls[0], { endpoint: '/v1/cancel', payload: { token: 'second-tok' } });
});

// ---------------------------------------------------------------------------
// 3. Remaining interactive booking paths (Requirement 4)
// ---------------------------------------------------------------------------

test('day bucketing, disabled full days, time slot selection, and .book-picked text', async () => {
  const day2SlotA = futureIso(2, 14, 0);
  const day2SlotB = futureIso(2, 14, 30);
  const day5Slot = futureIso(5, 16, 0);

  const env = setup({
    timeZone: 'America/New_York',
    get: () => Promise.resolve({ slots: [day2SlotA, day2SlotB, day5Slot] }),
  });

  env.mount();
  await flush();

  const dayInputs = [...env.document.querySelectorAll('.slot-days input[type="radio"]')];
  const dayLabels = [...env.document.querySelectorAll('.slot-days label.day-pill')];
  assert.equal(dayInputs.length, 14, 'should render 14 day pills');

  const enabledDays = dayInputs.filter((i) => !i.disabled);
  const disabledDays = dayInputs.filter((i) => i.disabled);
  assert.equal(enabledDays.length, 2, 'only days with slots should be enabled');
  assert.equal(disabledDays.length, 12, 'days without slots should be disabled');

  const openLabels = dayLabels.map((l) => l.querySelector('.day-count').textContent);
  assert.ok(openLabels.includes('2 open'));
  assert.ok(openLabels.includes('1 open'));
  assert.ok(openLabels.includes('full'));

  // First open day is auto-selected and its 2 times are shown
  assert.equal(enabledDays[0].checked, true);
  assert.equal(env.document.querySelectorAll('.slot-times input[type="radio"]').length, 2);
  assert.equal(env.document.querySelector('.book-form').hidden, true);

  // Pick a time slot -> form reveals and .book-picked populates
  await pickFirstSlot(env.document);
  assert.equal(env.document.querySelector('.book-form').hidden, false);
  const pickedText = env.document.querySelector('.book-picked').textContent;
  assert.match(pickedText, /your time \(.+IST\)/);

  // Switching to the second open day resets chosen slot and shows 1 time
  enabledDays[1].checked = true;
  enabledDays[1].dispatchEvent(new env.window.Event('change', { bubbles: true }));
  assert.equal(env.document.querySelector('.book-form').hidden, true);
  assert.equal(env.document.querySelectorAll('.slot-times input[type="radio"]').length, 1);
});

test('empty two-week state disables all days and shows fallback email message', async () => {
  const env = setup({
    get: () => Promise.resolve({ slots: [] }),
  });

  env.mount();
  await flush();

  const dayInputs = [...env.document.querySelectorAll('.slot-days input[type="radio"]')];
  assert.equal(dayInputs.length, 14);
  assert.ok(dayInputs.every((i) => i.disabled), 'all days should be disabled when no slots are open');
  assert.match(
    env.document.querySelector('.slot-times .slot-empty').textContent,
    /Nothing open in the next two weeks\. Email hello@jayptl\.me/,
  );
});

test('timezone rendering: IST vs non-IST labels in .slot-tz and .slot-pill', async () => {
  const slotIso = futureIso(2, 14, 0);

  const istEnv = setup({
    timeZone: 'Asia/Kolkata',
    get: () => Promise.resolve({ slots: [slotIso] }),
  });
  istEnv.mount();
  await flush();

  assert.equal(istEnv.document.querySelector('.slot-tz').textContent, 'Times in IST (UTC+5:30)');
  const istPill = istEnv.document.querySelector('.slot-pill');
  assert.ok(istPill.querySelector('.slot-local'), 'IST pill should have .slot-local');
  assert.equal(istPill.querySelector('.slot-ist'), null, 'IST pill should not duplicate IST in .slot-ist');

  await pickFirstSlot(istEnv.document);
  assert.match(istEnv.document.querySelector('.book-picked').textContent, /IST$/);
  assert.doesNotMatch(istEnv.document.querySelector('.book-picked').textContent, /your time/);

  const nyEnv = setup({
    timeZone: 'America/New_York',
    get: () => Promise.resolve({ slots: [slotIso] }),
  });
  nyEnv.mount();
  await flush();

  assert.equal(
    nyEnv.document.querySelector('.slot-tz').textContent,
    'Times in your zone, America/New York, with IST alongside',
  );
  const nyPill = nyEnv.document.querySelector('.slot-pill');
  assert.ok(nyPill.querySelector('.slot-local'));
  assert.match(nyPill.querySelector('.slot-ist').textContent, /IST$/);
});

test('validation: missing fields, invalid email, aria-invalid clearing on input, and POST /v1/book payload', async () => {
  const slotIso = futureIso(2, 14, 0);
  const postCalls = [];

  const env = setup({
    get: () => Promise.resolve({ slots: [slotIso] }),
    post: (endpoint, payload) => {
      postCalls.push({ endpoint, payload });
      return Promise.resolve({ start: slotIso, end: slotIso, cancelToken: 'tok-ok' });
    },
  });

  env.mount();
  await flush();
  await pickFirstSlot(env.document);

  const status = env.document.querySelector('.book-status');
  const form = env.document.querySelector('.book-form');
  const emailInput = form.elements.email;

  // Missing name
  fillAndSubmit(env.document, { name: '  ', email: 'ada@example.com' });
  assert.equal(status.textContent, 'Add your name and email so the invite can reach you.');
  assert.equal(postCalls.length, 0);

  // Missing email
  fillAndSubmit(env.document, { name: 'Ada', email: '' });
  assert.equal(status.textContent, 'Add your name and email so the invite can reach you.');
  assert.equal(postCalls.length, 0);

  // Invalid email sets aria-invalid
  fillAndSubmit(env.document, { name: 'Ada', email: 'not-an-email' });
  assert.equal(emailInput.getAttribute('aria-invalid'), 'true');
  assert.equal(status.textContent, 'That email does not look right. Check it and book again.');
  assert.equal(postCalls.length, 0);

  // Typing clears aria-invalid
  emailInput.dispatchEvent(new env.window.Event('input', { bubbles: true }));
  assert.equal(emailInput.getAttribute('aria-invalid'), null);

  // Valid submission sends trimmed payload with slot and elapsed
  fillAndSubmit(env.document, {
    name: '  Ada Lovelace  ',
    email: '  ada@example.com ',
    note: '  Discuss project  ',
    company: 'honeypot-val',
  });
  await flush();

  assert.equal(postCalls.length, 1);
  assert.equal(postCalls[0].endpoint, '/v1/book');
  assert.equal(postCalls[0].payload.name, 'Ada Lovelace');
  assert.equal(postCalls[0].payload.email, 'ada@example.com');
  assert.equal(postCalls[0].payload.note, 'Discuss project');
  assert.equal(postCalls[0].payload.company, 'honeypot-val');
  assert.equal(postCalls[0].payload.slot, slotIso);
  assert.equal(typeof postCalls[0].payload.elapsed, 'number');
  assert.ok(postCalls[0].payload.elapsed >= 0);
});

test('confirmation rendering, generate_lead analytics, and SoundManager.playSuccessSound', async () => {
  const slotIso = futureIso(2, 14, 0);
  const events = [];
  let soundPlayed = 0;

  const env = setup({
    timeZone: 'America/New_York',
    get: () => Promise.resolve({ slots: [slotIso] }),
    post: () => Promise.resolve({ start: slotIso, end: slotIso, cancelToken: 'tok+special/1' }),
    trackEvent: (name, params) => events.push({ name, params }),
    playSuccessSound: () => { soundPlayed += 1; },
  });

  env.mount();
  await flush();
  await pickFirstSlot(env.document);
  fillAndSubmit(env.document);
  await flush();

  const done = env.document.querySelector('.book-done');
  assert.equal(done.hidden, false);
  assert.equal(env.document.querySelector('.book-on').hidden, true);
  assert.equal(env.document.querySelector('.book-form').hidden, true);
  assert.match(done.querySelector('.book-when').textContent, /your time$/);
  assert.equal(
    done.querySelector('.book-cancel-link').getAttribute('href'),
    '/book#cancel=' + encodeURIComponent('tok+special/1'),
  );
  assert.deepEqual(events, [{ name: 'generate_lead', params: { method: 'booking' } }]);
  assert.equal(soundPlayed, 1);
});

test('error mapping for too_many_upcoming, 429, 400 (with server message and email_invalid), and generic failures', async () => {
  const slotIso = futureIso(2, 14, 0);
  const cases = [
    {
      name: 'too_many_upcoming',
      err: Object.assign(new Error('too_many_upcoming'), { status: 400, data: { error: 'too_many_upcoming' } }),
      expected: 'You already have two upcoming calls. Cancel one from its invite, or email hello@jayptl.me.',
      ariaInvalid: null,
    },
    {
      name: '429 rate limit',
      err: Object.assign(new Error('rate_limited'), { status: 429, data: { error: 'rate_limited' } }),
      expected: 'Too many bookings from here today. Email hello@jayptl.me instead.',
      ariaInvalid: null,
    },
    {
      name: '400 with server message and email_invalid',
      err: Object.assign(new Error('email_invalid'), {
        status: 400,
        data: { error: 'email_invalid', message: 'Use a real email address' },
      }),
      expected: 'Use a real email address.',
      ariaInvalid: 'true',
    },
    {
      name: 'generic 500 failure',
      err: Object.assign(new Error('server_error'), { status: 500, data: {} }),
      expected: 'That did not go through. Try again, or email hello@jayptl.me.',
      ariaInvalid: null,
    },
  ];

  for (const tc of cases) {
    const env = setup({
      get: () => Promise.resolve({ slots: [slotIso] }),
      post: () => Promise.reject(tc.err),
    });

    env.mount();
    await flush();
    await pickFirstSlot(env.document);
    fillAndSubmit(env.document);
    await flush();

    assert.equal(
      env.document.querySelector('.book-status').textContent,
      tc.expected,
      `unexpected message for ${tc.name}`,
    );
    assert.equal(
      env.document.querySelector('.book-form').elements.email.getAttribute('aria-invalid'),
      tc.ariaInvalid,
      `unexpected aria-invalid for ${tc.name}`,
    );
  }
});
