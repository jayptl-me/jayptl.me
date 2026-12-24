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

function flush(ms = 15) {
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

function mountBook({ url = 'https://jayptl.me/book', get, post } = {}) {
  const env = setup({ url, get, post });
  const state = env.mount();
  return {
    window: env.window,
    document: env.document,
    host: env.host,
    cleanup: () => {
      env.unmount(state);
      env.window.close();
    },
  };
}

function futureSlotIso(daysAhead = 1) {
  const d = new Date(Date.now() + daysAhead * 86400000);
  d.setUTCHours(10, 0, 0, 0);
  return d.toISOString();
}

test('slot-picker: shows structured skeleton while loading and reveals live picker on success', async () => {
  const pending = deferred();
  const { document, host, cleanup } = mountBook({ get: () => pending.promise });
  try {
    const skeleton = host.querySelector('.book-skeleton');
    const off = host.querySelector('.book-off');
    const on = host.querySelector('.book-on');
    const errorBox = host.querySelector('.book-error');
    const status = host.querySelector('.book-status');

    assert.equal(skeleton.hidden, false, 'skeleton should be visible while loading');
    assert.equal(skeleton.querySelectorAll('.book-skel-day').length, 14, 'skeleton should have 14 day placeholders');
    assert.ok(skeleton.querySelectorAll('.book-skel-time').length >= 4, 'skeleton should have time placeholders');
    assert.equal(off.hidden, true, '.book-off should be hidden while loading');
    assert.equal(on.hidden, true, '.book-on should be hidden while loading');
    assert.equal(errorBox.hidden, true, '.book-error should be hidden while loading');
    assert.match(status.textContent, /Loading open times/);

    pending.resolve({ slots: [futureSlotIso(1)] });
    await flush();

    assert.equal(skeleton.hidden, true, 'skeleton should hide after slots load');
    assert.equal(on.hidden, false, '.book-on should show after slots load');
    assert.equal(off.hidden, true, '.book-off should stay hidden after slots load');
    assert.equal(document.querySelector('.book-lead-on').hidden, false, '.book-lead-on should be visible');
    assert.equal(status.textContent, '', 'loading status should clear after slots load');
  } finally {
    cleanup();
  }
});

test('slot-picker: failed slot fetch shows error banner with working retry and keeps email fallback visible', async () => {
  const first = deferred();
  const second = deferred();
  let calls = 0;
  const { document, host, cleanup } = mountBook({
    get: () => {
      calls += 1;
      return calls === 1 ? first.promise : second.promise;
    }
  });
  try {
    const skeleton = host.querySelector('.book-skeleton');
    const off = host.querySelector('.book-off');
    const on = host.querySelector('.book-on');
    const errorBox = host.querySelector('.book-error');
    const retryBtn = host.querySelector('.book-retry');
    const status = host.querySelector('.book-status');

    first.resolve(null);
    await flush();

    assert.equal(skeleton.hidden, true, 'skeleton should hide on failure');
    assert.equal(errorBox.hidden, false, 'error banner should be visible on failure');
    assert.equal(off.hidden, false, '.book-off email fallback should remain visible on failure');
    assert.equal(on.hidden, true, '.book-on should stay hidden on failure');
    assert.equal(document.querySelector('.book-lead-on').hidden, true, '.book-lead-on should stay hidden on failure');
    assert.equal(status.textContent, '', '.book-status should clear so alert is not announced twice');
    assert.match(errorBox.textContent, /hello@jayptl\.me/);

    retryBtn.click();
    assert.equal(calls, 2, 'Retry should re-trigger GET /v1/slots');
    assert.equal(skeleton.hidden, false, 'Retry should re-show skeleton');
    assert.equal(errorBox.hidden, true, 'Retry should hide error banner while in flight');
    assert.equal(off.hidden, true, 'Retry should hide .book-off while in flight');
    assert.match(status.textContent, /Retrying open times/);

    second.resolve({ slots: [futureSlotIso(1)] });
    await flush();

    assert.equal(skeleton.hidden, true, 'skeleton should hide after retry succeeds');
    assert.equal(errorBox.hidden, true, 'error banner should stay hidden after retry succeeds');
    assert.equal(on.hidden, false, '.book-on should reveal after retry succeeds');
    assert.equal(document.querySelector('.book-lead-on').hidden, false);
  } finally {
    cleanup();
  }
});

test('slot-picker: empty selected day displays next-step copy with email fallback', async () => {
  const { window, host, cleanup } = mountBook({
    get: () => Promise.resolve({ slots: [futureSlotIso(1)] })
  });
  try {
    await flush();
    const emptyDayRadio = [...host.querySelectorAll('.slot-days input[type="radio"]')].find((r) => r.disabled);
    assert.ok(emptyDayRadio, 'expected at least one full/empty day radio');
    emptyDayRadio.disabled = false;
    emptyDayRadio.dispatchEvent(new window.Event('change', { bubbles: true }));

    const emptyMsg = host.querySelector('.slot-times .slot-empty');
    assert.ok(emptyMsg, 'expected .slot-empty message');
    assert.match(emptyMsg.textContent, /another open day/i);
    assert.match(emptyMsg.textContent, /hello@jayptl\.me/);
    const mailLink = emptyMsg.querySelector('a[href^="mailto:hello@jayptl.me"]');
    assert.ok(mailLink, 'expected mailto link in empty-day guidance');
  } finally {
    cleanup();
  }
});

test('slot-picker: form validation sets and clears aria-invalid on name and email and focuses first invalid field', async () => {
  let postCalls = 0;
  const { window, document, host, cleanup } = mountBook({
    get: () => Promise.resolve({ slots: [futureSlotIso(1)] }),
    post: () => {
      postCalls += 1;
      return Promise.resolve({});
    }
  });
  try {
    await flush();
    const slotRadio = host.querySelector('.slot-times input[type="radio"]');
    slotRadio.checked = true;
    slotRadio.dispatchEvent(new window.Event('change', { bubbles: true }));

    const form = host.querySelector('.book-form');
    const nameInput = form.elements.name;
    const emailInput = form.elements.email;

    // Case 1: empty name, valid email
    nameInput.value = '';
    emailInput.value = 'visitor@example.com';
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    assert.equal(nameInput.getAttribute('aria-invalid'), 'true');
    assert.equal(emailInput.getAttribute('aria-invalid'), null);
    assert.equal(document.activeElement, nameInput);
    assert.equal(postCalls, 0);

    // Typing into name clears aria-invalid immediately
    nameInput.value = 'A';
    nameInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(nameInput.getAttribute('aria-invalid'), null);

    // Case 2: both empty -> both invalid, focuses name
    nameInput.value = '';
    emailInput.value = '';
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    assert.equal(nameInput.getAttribute('aria-invalid'), 'true');
    assert.equal(emailInput.getAttribute('aria-invalid'), 'true');
    assert.equal(document.activeElement, nameInput);

    // Case 3: valid name, malformed email -> email invalid, focuses email, clears on input
    nameInput.value = 'Ada Lovelace';
    emailInput.value = 'not-an-email';
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    assert.equal(nameInput.getAttribute('aria-invalid'), null);
    assert.equal(emailInput.getAttribute('aria-invalid'), 'true');
    assert.equal(document.activeElement, emailInput);

    emailInput.value = 'ada@example.com';
    emailInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(emailInput.getAttribute('aria-invalid'), null);
    assert.equal(postCalls, 0);
  } finally {
    cleanup();
  }
});

test('slot-picker: POST /v1/book distinguishes timeout, network, 5xx, and 4xx errors', async () => {
  let nextErr = null;
  const { window, host, cleanup } = mountBook({
    get: () => Promise.resolve({ slots: [futureSlotIso(1)] }),
    post: () => Promise.reject(nextErr)
  });
  try {
    await flush();
    const form = host.querySelector('.book-form');
    const status = host.querySelector('.book-status');

    async function submitWithError(err) {
      const slotRadio = host.querySelector('.slot-times input[type="radio"]');
      slotRadio.checked = true;
      slotRadio.dispatchEvent(new window.Event('change', { bubbles: true }));
      form.elements.name.value = 'Ada Lovelace';
      form.elements.email.value = 'ada@example.com';
      nextErr = err;
      form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
      await flush();
      return status.textContent;
    }

    const abortErr = new Error('The operation was aborted.');
    abortErr.name = 'AbortError';
    const timeoutMsg = await submitWithError(abortErr);

    const netMsg = await submitWithError(new TypeError('Failed to fetch'));

    const err500 = Object.assign(new Error('HTTP 503'), { status: 503, data: {} });
    const serverMsg = await submitWithError(err500);

    const err429 = Object.assign(new Error('HTTP 429'), { status: 429, data: {} });
    const rateMsg = await submitWithError(err429);

    const err400 = Object.assign(new Error('HTTP 400'), {
      status: 400,
      data: { error: 'email_invalid', message: 'Use a valid email address' }
    });
    const validationMsg = await submitWithError(err400);

    const err409 = Object.assign(new Error('HTTP 409'), { status: 409, data: {} });
    const conflictMsg = await submitWithError(err409);

    assert.match(timeoutMsg, /timed out/i);
    assert.match(netMsg, /connection|reach/i);
    assert.match(serverMsg, /server error/i);
    assert.match(rateMsg, /Too many bookings/i);
    assert.equal(validationMsg, 'Use a valid email address.');
    assert.match(conflictMsg, /Someone just took that slot/i);

    const unique = new Set([timeoutMsg, netMsg, serverMsg, rateMsg, validationMsg, conflictMsg]);
    assert.equal(unique.size, 6, 'all booking error classes must produce distinct messages');
  } finally {
    cleanup();
  }
});

test('slot-picker: POST /v1/cancel distinguishes timeout, network, 5xx, and 4xx errors', async () => {
  let nextErr = null;
  const { host, cleanup } = mountBook({
    url: 'https://jayptl.me/book#cancel=test-token',
    post: () => Promise.reject(nextErr)
  });
  try {
    const cancelBtn = host.querySelector('.book-cancel button');
    const msgEl = host.querySelector('.book-cancel-msg');

    async function cancelWithError(err) {
      nextErr = err;
      cancelBtn.click();
      await flush();
      return msgEl.textContent;
    }

    const abortErr = new Error('The operation was aborted.');
    abortErr.name = 'AbortError';
    const timeoutMsg = await cancelWithError(abortErr);

    const netMsg = await cancelWithError(new TypeError('Failed to fetch'));

    const err502 = Object.assign(new Error('HTTP 502'), { status: 502, data: {} });
    const serverMsg = await cancelWithError(err502);

    const err404 = Object.assign(new Error('HTTP 404'), { status: 404, data: { error: 'not_found' } });
    const invalidTokenMsg = await cancelWithError(err404);

    assert.match(timeoutMsg, /timed out/i);
    assert.match(netMsg, /connection|reach/i);
    assert.match(serverMsg, /server error/i);
    assert.match(invalidTokenMsg, /cancel link/i);

    const unique = new Set([timeoutMsg, netMsg, serverMsg, invalidTokenMsg]);
    assert.equal(unique.size, 4, 'all cancel error classes must produce distinct messages');
  } finally {
    cleanup();
  }
});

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
  assert.match(env.document.querySelector('.book-cancel-msg').textContent, /Could not reach the booking service to cancel/);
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
  assert.equal(status.textContent, 'Add your name so the invite can reach you.');
  assert.equal(postCalls.length, 0);

  // Missing email
  fillAndSubmit(env.document, { name: 'Ada', email: '' });
  assert.equal(status.textContent, 'Add your email so the invite can reach you.');
  assert.equal(postCalls.length, 0);

  // Missing both
  fillAndSubmit(env.document, { name: '', email: '' });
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
      expected: 'The booking service hit a server error. Try again shortly, or email hello@jayptl.me.',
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

// Cancellation permission and response are bound to the exact view, not a
// reusable button or token string (A -> B -> A is a different view).
function moveHash(env, hash) {
  env.window.location.hash = hash;
  env.window.dispatchEvent(new env.window.Event('hashchange'));
}
const neutralPrompt = 'Cancel your call? The invite disappears from both calendars.';
function cancelButton(env) { return env.document.querySelector('.book-cancel button'); }
function cancelMessage(env) { return env.document.querySelector('.book-cancel-msg').textContent; }

for (const [title, route, reject] of [
  ['late success A to B', ['#cancel=synthetic-B'], false],
  ['late success A to B to A', ['#cancel=synthetic-B','#cancel=synthetic-A'], false],
  ['late rejection A to B', ['#cancel=synthetic-B'], true]
]) {
  test('exact cancellation: '+title+' cannot change current prompt or URL', async () => {
    const envRequest = deferred();
    const calls = [];
    const env = setup({url:'https://jayptl.me/book?fixture=1#cancel=synthetic-A',
      post: (endpoint,body) => { calls.push({endpoint,body}); return envRequest.promise; }});
    const state=env.mount();
    try {
      cancelButton(env).click();
      await flush();
      for (const hash of route) moveHash(env,hash);
      if (reject) envRequest.reject(new Error('synthetic failure'));
      else envRequest.resolve({ok:true});
      await flush();
      assert.deepEqual(calls,[{endpoint:'/v1/cancel',body:{token:'synthetic-A'}}]);
      assert.equal(env.window.location.hash,route.at(-1));
      assert.equal(env.window.location.search,'?fixture=1');
      assert.equal(cancelMessage(env),neutralPrompt);
      assert.equal(cancelButton(env).hidden,false);
      assert.equal(cancelButton(env).disabled,false);
    } finally { env.unmount(state); env.window.happyDOM.abort(); }
  });
}

test('exact cancellation: the current view needs a fresh confirmation button, and detached button cannot post', async () => {
  const calls=[];
  const env=setup({url:'https://jayptl.me/book#cancel=synthetic-A',
    post:(endpoint,body)=>{calls.push({endpoint,body});return Promise.resolve({ok:true})}});
  const state=env.mount();
  try {
    const original=cancelButton(env);
    moveHash(env,'#cancel=synthetic-B');
    assert.notEqual(cancelButton(env),original);
    original.click();
    await flush();
    assert.equal(calls.length,0);
    cancelButton(env).click();
    await flush();
    assert.deepEqual(calls,[{endpoint:'/v1/cancel',body:{token:'synthetic-B'}}]);
    assert.match(cancelMessage(env),/^Cancelled/);
  } finally {env.unmount(state);env.window.happyDOM.abort();}
});

test('exact cancellation: malformed HTTP-success wrapper is not a receipt; retry with ok true can clear only current hash', async () => {
  let calls=0;
  const env=setup({url:'https://jayptl.me/book?fixture=1#cancel=synthetic-A',post:()=>Promise.resolve(++calls===1?{}:{ok:true})});
  const state=env.mount();
  try {
    cancelButton(env).click();await flush();
    assert.doesNotMatch(cancelMessage(env),/^Cancelled/);
    assert.equal(env.window.location.hash,'#cancel=synthetic-A');
    assert.equal(cancelButton(env).hidden,false);
    cancelButton(env).click();await flush();
    assert.match(cancelMessage(env),/^Cancelled/);
    assert.equal(env.window.location.hash,'');
    assert.equal(env.window.location.search,'?fixture=1');
  } finally {env.unmount(state);env.window.happyDOM.abort();}
});

test('exact cancellation: A to B to A remains single in-flight for A', async () => {
  const req=deferred();let calls=0;
  const env=setup({url:'https://jayptl.me/book#cancel=synthetic-A',post:()=>{calls++;return req.promise}});
  const state=env.mount();
  try {
    cancelButton(env).click();await flush();
    moveHash(env,'#cancel=synthetic-B');moveHash(env,'#cancel=synthetic-A');
    assert.equal(cancelButton(env).disabled,true);
    cancelButton(env).click();await flush();
    assert.equal(calls,1);
    req.resolve({ok:true});await flush();
    assert.equal(cancelButton(env).disabled,false);
    assert.equal(cancelMessage(env),neutralPrompt);
  }finally{env.unmount(state);env.window.happyDOM.abort();}
});

test('exact cancellation: old slot load cannot reopen slot picker over cancel view', async () => {
  const req=deferred();
  const env=setup({get:()=>req.promise});
  const state=env.mount();
  try {
    moveHash(env,'#cancel=synthetic-B');
    req.resolve({slots:[futureIso(2)]});await flush();
    assert.equal(env.document.querySelector('.book-on').hidden,true);
    assert.equal(env.document.querySelector('.book-cancel').hidden,false);
  }finally{env.unmount(state);env.window.happyDOM.abort();}
});

test('exact cancellation: leave the prompt and restore the unsent booking draft',async()=>{
  const env=setup({get:()=>Promise.resolve({slots:[futureIso(2)]})});
  const state=env.mount();
  try {
    await flush();const selected=await pickFirstSlot(env.document);
    const form=env.document.querySelector('.book-form');
    form.elements.name.value='Synthetic guest';
    form.elements.email.value='guest@example.invalid';
    form.elements.note.value='Test draft';
    moveHash(env,'#cancel=synthetic-B');moveHash(env,'');
    assert.equal(env.document.querySelector('.book-cancel').hidden,true);
    assert.equal(env.document.querySelector('.book-on').hidden,false);
    assert.equal(form.hidden,false);
    assert.equal(form.elements.name.value,'Synthetic guest');
    assert.equal(form.elements.email.value,'guest@example.invalid');
    assert.equal(form.elements.note.value,'Test draft');
    assert.equal(env.document.querySelector('.slot-times input:checked').value,selected);
  }finally{env.unmount(state);env.window.happyDOM.abort();}
});

test('exact cancellation: detached view cannot apply success to a remount, but unlocks its new button',async()=>{
  const req=deferred();let calls=0;
  const env=setup({url:'https://jayptl.me/book#cancel=synthetic-A',post:()=>{calls++;return req.promise}});
  const first=env.mount();
  cancelButton(env).click();await flush();env.unmount(first);
  const second=env.mount();
  try {
    assert.equal(cancelButton(env).disabled,true);
    req.resolve({ok:true});await flush();
    assert.equal(calls,1);
    assert.equal(cancelButton(env).disabled,false);
    assert.equal(cancelButton(env).hidden,false);
    assert.equal(cancelMessage(env),neutralPrompt);
    assert.equal(env.window.location.hash,'#cancel=synthetic-A');
  }finally{env.unmount(second);env.window.happyDOM.abort();}
});

test('exact cancellation: a booked receipt arriving during cancellation is retained for Back without replacing that prompt',async()=>{
  const req=deferred(),slot=futureIso(2);
  const env=setup({get:()=>Promise.resolve({slots:[slot]}),post:()=>req.promise});
  const state=env.mount();
  try{
    await flush();await pickFirstSlot(env.document);fillAndSubmit(env.document);
    moveHash(env,'#cancel=other-synthetic');
    req.resolve({start:slot,end:slot,cancelToken:'new-synthetic'});await flush();
    assert.equal(env.document.querySelector('.book-cancel').hidden,false);
    assert.equal(env.document.querySelector('.book-done').hidden,true);
    assert.equal(cancelMessage(env),neutralPrompt);
    moveHash(env,'');
    assert.equal(env.document.querySelector('.book-cancel').hidden,true);
    assert.equal(env.document.querySelector('.book-done').hidden,false);
    assert.equal(env.document.querySelector('.book-cancel-link').getAttribute('href'),'/book#cancel=new-synthetic');
  }finally{env.unmount(state);env.window.happyDOM.abort();}
});
