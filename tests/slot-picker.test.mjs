import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'pages/book.html'), 'utf8');
const body = html.slice(html.indexOf('<main'), html.indexOf('</main>') + 7);
const pickerSrc = fs.readFileSync(path.join(root, 'js/components/slot-picker.js'), 'utf8');

const flush = () => new Promise((resolve) => setTimeout(resolve, 15));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function mountBook({ url = 'https://jayptl.me/book', get, post } = {}) {
  const window = new Window({ url });
  window.document.body.innerHTML = body;
  let mountFn = null;
  window.Mount = {
    register(name, def) {
      if (name === 'slot-picker') mountFn = def.mount;
    }
  };
  window.SiteApi = {
    enabled: () => true,
    get: get || (() => Promise.resolve({ slots: [] })),
    post: post || (() => Promise.resolve({}))
  };
  new Function('window', 'document', pickerSrc)(window, window.document);
  assert.ok(mountFn, 'slot-picker did not register');
  const host = window.document.getElementById('bookPage');
  mountFn(host);
  return { window, document: window.document, host };
}

function futureSlotIso(daysAhead = 1) {
  const d = new Date(Date.now() + daysAhead * 86400000);
  d.setUTCHours(10, 0, 0, 0);
  return d.toISOString();
}

test('slot-picker: shows structured skeleton while loading and reveals live picker on success', async () => {
  const pending = deferred();
  const { window, document, host } = mountBook({ get: () => pending.promise });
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
    window.close();
  }
});

test('slot-picker: failed slot fetch shows error banner with working retry and keeps email fallback visible', async () => {
  const first = deferred();
  const second = deferred();
  let calls = 0;
  const { window, document, host } = mountBook({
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
    window.close();
  }
});

test('slot-picker: empty selected day displays next-step copy with email fallback', async () => {
  const { window, host } = mountBook({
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
    window.close();
  }
});

test('slot-picker: form validation sets and clears aria-invalid on name and email and focuses first invalid field', async () => {
  let postCalls = 0;
  const { window, document, host } = mountBook({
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
    window.close();
  }
});

test('slot-picker: POST /v1/book distinguishes timeout, network, 5xx, and 4xx errors', async () => {
  let nextErr = null;
  const { window, host } = mountBook({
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
    window.close();
  }
});

test('slot-picker: POST /v1/cancel distinguishes timeout, network, 5xx, and 4xx errors', async () => {
  let nextErr = null;
  const { window, host } = mountBook({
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
    window.close();
  }
});
