// The booking page promises only what a visitor can do now: email while live
// booking is off (the default), picking a slot once open times load (audit
// 2026-11-07: every "Book 15 min" led to "Pick a slot", then "opens soon").
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'pages/book.html'), 'utf8');
const body = html.slice(html.indexOf('<main'), html.indexOf('</main>') + 7);

function page() {
  const window = new Window({ url: 'https://jayptl.me/book' });
  window.document.body.innerHTML = body;
  return window;
}
const shown = (doc, sel) => [...doc.querySelectorAll(sel)].filter((n) => !n.hidden && !n.closest('[hidden]'));
const shownText = (doc) => shown(doc, '.page-hero-lead, section').map((n) => n.textContent).join(' ');

test('booking: with live booking off, nothing visible asks the visitor to pick a slot', () => {
  const { document } = page();
  assert.doesNotMatch(shownText(document), /Pick a slot/i);
  assert.match(shownText(document), /hello@jayptl\.me/);
});

test('booking: once open times load, the page switches to the slot promise', async () => {
  const window = page();
  let mount = null;
  window.Mount = { register: (name, def) => { if (name === 'slot-picker') mount = def.mount; } };
  window.SiteApi = { enabled: () => true, get: () => Promise.resolve({ slots: [] }), post: () => Promise.resolve(null) };
  const src = fs.readFileSync(path.join(root, 'js/components/slot-picker.js'), 'utf8');
  new Function('window', 'document', src)(window, window.document);
  assert.ok(mount, 'slot-picker did not register');
  mount(window.document.getElementById('bookPage'));
  await new Promise((r) => setTimeout(r, 20));
  const text = shown(window.document, '.page-hero-lead').map((n) => n.textContent).join(' ');
  assert.match(text, /Pick a slot/);
  assert.equal(shown(window.document, '.book-lead-off').length, 0, 'the email promise still shows beside the slots');
});

async function mountWithSlots(postImpl = () => Promise.resolve({ start: new Date(Date.now() + 86400000).toISOString(), cancelToken: 'tok' })) {
  const window = page();
  let mount = null;
  const day1 = new Date(Date.now() + 86400000);
  const day2 = new Date(Date.now() + 2 * 86400000);
  window.Mount = { register: (name, def) => { if (name === 'slot-picker') mount = def.mount; } };
  window.SiteApi = {
    enabled: () => true,
    get: () => Promise.resolve({ slots: [day1.toISOString(), day2.toISOString()] }),
    post: postImpl
  };
  const src = fs.readFileSync(path.join(root, 'js/components/slot-picker.js'), 'utf8');
  new Function('window', 'document', src)(window, window.document);
  mount(window.document.getElementById('bookPage'));
  await new Promise((r) => setTimeout(r, 20));
  const timeRadio = window.document.querySelector('input[name="slotTime"]');
  assert.ok(timeRadio, 'expected at least one time radio');
  timeRadio.checked = true;
  timeRadio.dispatchEvent(new window.Event('change', { bubbles: true }));
  return window;
}

test('booking: .book-status has id="bookStatus" with status live region attributes', () => {
  const { document } = page();
  const status = document.querySelector('.book-status');
  assert.ok(status);
  assert.equal(status.id, 'bookStatus');
  assert.equal(status.getAttribute('role'), 'status');
  assert.equal(status.getAttribute('aria-live'), 'polite');
});

test('booking: empty and invalid submits set aria-invalid and aria-describedby and clear per field on input', async () => {
  const window = await mountWithSlots();
  const { document } = window;
  const form = document.querySelector('.book-form');
  const nameInput = form.elements.name;
  const emailInput = form.elements.email;

  // Empty submit marks both required fields invalid and links them to #bookStatus, focusing name
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  assert.equal(nameInput.getAttribute('aria-invalid'), 'true');
  assert.equal(nameInput.getAttribute('aria-describedby'), 'bookStatus');
  assert.equal(emailInput.getAttribute('aria-invalid'), 'true');
  assert.equal(emailInput.getAttribute('aria-describedby'), 'bookStatus');
  assert.equal(document.activeElement, nameInput);

  // Typing into name clears only name, preserving email error attributes
  nameInput.value = 'Ada';
  nameInput.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.equal(nameInput.getAttribute('aria-invalid'), null);
  assert.equal(nameInput.getAttribute('aria-describedby'), null);
  assert.equal(emailInput.getAttribute('aria-invalid'), 'true');
  assert.equal(emailInput.getAttribute('aria-describedby'), 'bookStatus');

  // Typing into email clears email
  emailInput.value = 'not-an-email';
  emailInput.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.equal(emailInput.getAttribute('aria-invalid'), null);
  assert.equal(emailInput.getAttribute('aria-describedby'), null);

  // Submitting malformed email marks only email and focuses it
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  assert.equal(nameInput.getAttribute('aria-invalid'), null);
  assert.equal(nameInput.getAttribute('aria-describedby'), null);
  assert.equal(emailInput.getAttribute('aria-invalid'), 'true');
  assert.equal(emailInput.getAttribute('aria-describedby'), 'bookStatus');
  assert.equal(document.activeElement, emailInput);
});

test('booking: server email_invalid error sets aria-invalid and aria-describedby on email', async () => {
  const err = Object.assign(new Error('email_invalid'), {
    status: 400,
    data: { error: 'email_invalid', message: 'Check that email address' }
  });
  const window = await mountWithSlots(() => Promise.reject(err));
  const form = window.document.querySelector('.book-form');
  form.elements.name.value = 'Ada';
  form.elements.email.value = 'ada@example.com';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(form.elements.email.getAttribute('aria-invalid'), 'true');
  assert.equal(form.elements.email.getAttribute('aria-describedby'), 'bookStatus');
});

test('booking: switching days clears aria-invalid and aria-describedby on name and email', async () => {
  const window = await mountWithSlots();
  const { document } = window;
  const form = document.querySelector('.book-form');
  const nameInput = form.elements.name;
  const emailInput = form.elements.email;

  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  assert.equal(nameInput.getAttribute('aria-invalid'), 'true');
  assert.equal(emailInput.getAttribute('aria-invalid'), 'true');

  const dayRadios = [...document.querySelectorAll('input[name="slotDay"]:not(:disabled)')];
  assert.ok(dayRadios.length >= 2, 'expected at least two enabled day radios');
  dayRadios[1].checked = true;
  dayRadios[1].dispatchEvent(new window.Event('change', { bubbles: true }));

  assert.equal(nameInput.getAttribute('aria-invalid'), null);
  assert.equal(nameInput.getAttribute('aria-describedby'), null);
  assert.equal(emailInput.getAttribute('aria-invalid'), null);
  assert.equal(emailInput.getAttribute('aria-describedby'), null);
});

test('booking: input and textarea borders use --theme-text-muted for >= 3:1 contrast', () => {
  const css = fs.readFileSync(path.join(root, 'css/pages/slash.css'), 'utf8');
  const match = /\.book-label\s+input,\s*\.book-label\s+textarea\s*\{([^}]*)\}/.exec(css);
  assert.ok(match, 'expected .book-label input, .book-label textarea rule in css/pages/slash.css');
  assert.match(match[1], /border:\s*1px\s+solid\s+var\(--theme-text-muted\)/);
});
