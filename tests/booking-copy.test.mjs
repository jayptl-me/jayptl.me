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

test('booking: .book-picked and .book-when wrap numeric date and time tokens in .font-mono.tabular-nums', async () => {
  const slotIso = new Date(Date.now() + 2 * 86400000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const src = fs.readFileSync(path.join(root, 'js/components/slot-picker.js'), 'utf8');

  async function runScenario({ IntlOverride } = {}) {
    const window = page();
    let mount = null;
    window.Mount = { register: (name, def) => { if (name === 'slot-picker') mount = def.mount; } };
    window.SiteApi = {
      enabled: () => true,
      get: () => Promise.resolve({ slots: [slotIso] }),
      post: () => Promise.resolve({ start: slotIso, end: slotIso, cancelToken: 'tok-123' })
    };
    const fastTimeout = (fn) => setTimeout(fn, 0);
    new Function('window', 'document', 'Intl', 'setTimeout', src)(
      window,
      window.document,
      IntlOverride || globalThis.Intl,
      fastTimeout
    );
    mount(window.document.getElementById('bookPage'));
    await new Promise((r) => setTimeout(r, 20));

    const radio = window.document.querySelector('input[name="slotTime"]');
    assert.ok(radio, 'slot radio rendered');
    radio.checked = true;
    radio.dispatchEvent(new window.Event('change'));

    const picked = window.document.querySelector('.book-picked');
    const pickedSpans = [...picked.querySelectorAll('span.font-mono.tabular-nums')];
    assert.ok(pickedSpans.length >= 2, 'picked wraps numeric date and time tokens');
    for (const s of pickedSpans) {
      assert.match(s.textContent, /^\d+(?:[:.-]\d+)*$/);
    }
    const pickedTextWithoutSpans = [...picked.childNodes]
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent)
      .join('');
    assert.doesNotMatch(pickedTextWithoutSpans, /\d/, 'no bare digits remain outside mono spans in .book-picked');

    const form = window.document.querySelector('.book-form');
    form.elements.name.value = 'Ada Lovelace';
    form.elements.email.value = 'ada@example.com';
    form.dispatchEvent(new window.Event('submit', { cancelable: true }));
    await new Promise((r) => setTimeout(r, 30));

    const when = window.document.querySelector('.book-when');
    const whenSpans = [...when.querySelectorAll('span.font-mono.tabular-nums')];
    assert.ok(whenSpans.length >= 2, 'book-when wraps numeric date and time tokens');
    for (const s of whenSpans) {
      assert.match(s.textContent, /^\d+(?:[:.-]\d+)*$/);
    }
    const whenTextWithoutSpans = [...when.childNodes]
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent)
      .join('');
    assert.doesNotMatch(whenTextWithoutSpans, /\d/, 'no bare digits remain outside mono spans in .book-when');
    return { picked, when };
  }

  // Default visitor timezone (cross-zone)
  await runScenario();

  // Same-zone (Asia/Kolkata)
  const istIntl = {
    DateTimeFormat: function (locale, opts) {
      if (!locale && !opts) {
        return { resolvedOptions: () => ({ timeZone: 'Asia/Kolkata' }) };
      }
      return new Intl.DateTimeFormat(locale, opts);
    }
  };
  const sameZoneRes = await runScenario({ IntlOverride: istIntl });
  assert.match(sameZoneRes.picked.textContent, /IST$/);
  assert.doesNotMatch(sameZoneRes.picked.textContent, /your time/);

  // Intl.DateTimeFormat failure -> ISO string fallback still wraps numeric tokens
  const throwingIntl = {
    DateTimeFormat: function (locale, opts) {
      if (!locale && !opts) {
        return { resolvedOptions: () => ({ timeZone: 'UTC' }) };
      }
      if (opts && opts.hour) {
        throw new RangeError('unsupported');
      }
      return new Intl.DateTimeFormat(locale, opts);
    }
  };
  const fallbackRes = await runScenario({ IntlOverride: throwingIntl });
  assert.ok(fallbackRes.picked.textContent.includes(slotIso.slice(0, 10)));
});

test('booking: slash.css applies monospace and tabular-nums to .day-date, .day-count, and .slot-ist', () => {
  const css = fs.readFileSync(path.join(root, 'css/pages/slash.css'), 'utf8');
  assert.match(css, /\.day-name,\s*\.day-count,\s*\.slot-ist\s*\{[^}]*font-family:\s*var\(--font-mono\)/);
  assert.match(css, /\.day-count,\s*\.slot-ist\s*\{[^}]*font-variant-numeric:\s*tabular-nums/);
  assert.match(css, /\.day-date\s*\{[^}]*font-family:\s*var\(--font-mono\)[^}]*font-variant-numeric:\s*tabular-nums/);
});
