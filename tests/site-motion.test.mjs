// Unit tests for js/components/site-motion.js (window.SiteMotion):
// isReduced(), query(), subscribe(fn), legacy addListener fallback,
// error/missing matchMedia guards, and live motion:change relay integration.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const SITE_MOTION = read('js/components/site-motion.js');
const THEME_DETECTION = read('js/theme-detection.js');

function loadSiteMotion(win) {
  win.window = win;
  vm.runInNewContext(SITE_MOTION, win);
  return win.SiteMotion;
}

test('SiteMotion: isReduced() and query() read window.matchMedia safely', () => {
  let matches = false;
  const mq = {
    media: '(prefers-reduced-motion: reduce)',
    get matches() { return matches; },
    addEventListener() {},
    removeEventListener() {}
  };
  const sm = loadSiteMotion({ matchMedia: () => mq });
  assert.equal(sm.query(), mq);
  assert.equal(sm.isReduced(), false);
  matches = true;
  assert.equal(sm.isReduced(), true);
});

test('SiteMotion: missing or throwing matchMedia degrades safely to false / null / noop', () => {
  const missing = loadSiteMotion({});
  assert.equal(missing.query(), null);
  assert.equal(missing.isReduced(), false);
  const unsub1 = missing.subscribe(() => {});
  assert.equal(typeof unsub1, 'function');
  assert.doesNotThrow(() => unsub1());

  const throwing = loadSiteMotion({
    matchMedia() { throw new Error('blocked'); }
  });
  assert.equal(throwing.query(), null);
  assert.equal(throwing.isReduced(), false);
  const unsub2 = throwing.subscribe(() => {});
  assert.equal(typeof unsub2, 'function');
  assert.doesNotThrow(() => unsub2());
});

test('SiteMotion: subscribe(fn) uses addEventListener and returns an unsubscribe cleanup', () => {
  const listeners = new Set();
  const mq = {
    media: '(prefers-reduced-motion: reduce)',
    matches: false,
    addEventListener(type, fn) { if (type === 'change') listeners.add(fn); },
    removeEventListener(type, fn) { if (type === 'change') listeners.delete(fn); }
  };
  const sm = loadSiteMotion({ matchMedia: () => mq });
  const seen = [];
  const unsub = sm.subscribe((e) => seen.push(e.matches));
  assert.equal(listeners.size, 1);
  for (const fn of listeners) fn({ matches: true });
  assert.deepEqual(seen, [true]);
  unsub();
  assert.equal(listeners.size, 0);
  for (const fn of listeners) fn({ matches: false });
  assert.deepEqual(seen, [true]);
});

test('SiteMotion: subscribe(fn) falls back to legacy addListener / removeListener', () => {
  const listeners = new Set();
  const mq = {
    media: '(prefers-reduced-motion: reduce)',
    matches: false,
    addListener(fn) { listeners.add(fn); },
    removeListener(fn) { listeners.delete(fn); }
  };
  const sm = loadSiteMotion({ matchMedia: () => mq });
  const seen = [];
  const unsub = sm.subscribe((e) => seen.push(e.matches));
  assert.equal(listeners.size, 1);
  for (const fn of listeners) fn({ matches: true });
  assert.deepEqual(seen, [true]);
  unsub();
  assert.equal(listeners.size, 0);
});

test('SiteMotion: honors data-motion="reduce" and motion:change relays from theme-detection.js', () => {
  const attrs = {};
  const classes = new Set();
  const el = {
    setAttribute: (k, v) => { attrs[k] = String(v); },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    removeAttribute: (k) => { delete attrs[k]; },
    style: {},
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) }
  };
  const doc = { documentElement: el, cookie: '' };
  const winListeners = new Map();
  const win = {
    matchMedia: (q) => ({
      matches: false,
      media: q,
      addEventListener() {},
      removeEventListener() {}
    }),
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    addEventListener: (t, f) => {
      if (!winListeners.has(t)) winListeners.set(t, new Set());
      winListeners.get(t).add(f);
    },
    removeEventListener: (t, f) => winListeners.get(t)?.delete(f),
    dispatchEvent: (e) => {
      (winListeners.get(e.type) || []).forEach((f) => f(e));
      return true;
    }
  };
  win.window = win;
  win.document = doc;

  vm.runInNewContext(THEME_DETECTION, win);
  vm.runInNewContext(SITE_MOTION, win);

  assert.equal(win.SiteMotion.isReduced(), false);
  const heard = [];
  const unsub = win.SiteMotion.subscribe((e) => heard.push(e.matches));

  el.setAttribute('data-motion', 'reduce');
  win.dispatchEvent({ type: 'motion:change' });
  assert.equal(win.SiteMotion.isReduced(), true);
  assert.deepEqual(heard, [true]);

  el.removeAttribute('data-motion');
  win.dispatchEvent({ type: 'motion:change' });
  assert.equal(win.SiteMotion.isReduced(), false);
  assert.deepEqual(heard, [true, false]);

  unsub();
  el.setAttribute('data-motion', 'reduce');
  win.dispatchEvent({ type: 'motion:change' });
  assert.deepEqual(heard, [true, false]);
});

test('SiteMotion: every source HTML page loads site-motion.js before navbar.js', () => {
  const pages = ['index.html'];
  for (const dir of ['pages', 'pages/projects']) {
    for (const f of fs.readdirSync(path.join(root, dir))) {
      if (f.endsWith('.html')) pages.push(`${dir}/${f}`);
    }
  }
  assert.equal(pages.length, 19);
  for (const p of pages) {
    const html = read(p);
    const smIdx = html.indexOf('<script defer src="/js/components/site-motion.js"></script>');
    const navIdx = html.indexOf('<script defer src="/js/components/navbar.js"></script>');
    assert.ok(smIdx !== -1, `${p} must include site-motion.js`);
    assert.ok(navIdx !== -1, `${p} must include navbar.js`);
    assert.ok(smIdx < navIdx, `${p} must load site-motion.js before navbar.js`);
  }
});
