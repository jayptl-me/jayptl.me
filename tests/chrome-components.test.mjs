// Tests for the shared component contract and the global chrome added in
// phases 0 and 1: mount registry, Ink Mark, Glide Wheel, Command Deck,
// Talk Chip, Edge Blur and Control Dock.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const GLOBALS = [
  'window', 'document', 'navigator', 'location', 'history', 'performance',
  'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle',
  'IntersectionObserver', 'MutationObserver', 'DOMParser', 'CustomEvent',
  'fetch', 'setTimeout', 'clearTimeout', 'localStorage'
];

function makeWindow({ width = 1280, height = 800, reduced = false, url = 'https://jayptl.me/about' } = {}) {
  const window = new Window({ url, innerWidth: width, innerHeight: height });
  window.matchMedia = (query) => ({
    matches: query.includes('reduce') ? reduced
      : query.includes('pointer: fine') || query.includes('hover: hover'),
    media: query,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}
  });
  let now = 0;
  const frames = [];
  window.performance.now = () => now;
  window.requestAnimationFrame = (cb) => { frames.push(cb); return frames.length; };
  window.cancelAnimationFrame = () => {};
  window.setTimeout = setTimeout;
  window.clearTimeout = clearTimeout;
  window.fetch = async () => ({ ok: false, text: async () => '' });
  let scrollY = 0;
  Object.defineProperty(window, 'scrollY', { get: () => scrollY, configurable: true });
  window.scrollTo = (a, b) => {
    scrollY = typeof a === 'object' ? a.top : b;
    window.dispatchEvent(new window.Event('scroll'));
  };
  const flush = (ms = 16, count = 1) => {
    for (let i = 0; i < count; i++) {
      now += ms;
      const batch = frames.splice(0);
      batch.forEach((cb) => cb(now));
    }
  };
  return { window, document: window.document, flush, setScroll: (y) => { scrollY = y; } };
}

function run(win, rel) {
  const fn = new Function(...GLOBALS, src(rel));
  fn(...GLOBALS.map((name) => {
    const v = win[name];
    return typeof v === 'function' && !/^[A-Z]/.test(name) ? v.bind(win) : v;
  }));
}

/* ---- Mount registry --------------------------------------------------- */

test('mount: mounts a host once and unmounts it after a router swap removes it', () => {
  const { window, document } = makeWindow();
  document.body.innerHTML = '<main><div data-component="demo"></div></main>';
  run(window, 'js/components/mount.js');
  let mounts = 0;
  let unmounts = 0;
  window.Mount.register('demo', { mount: () => { mounts++; return 'state'; }, unmount: (el, s) => { assert.equal(s, 'state'); unmounts++; } });
  assert.equal(mounts, 1);
  window.Mount.scan(document);
  assert.equal(mounts, 1, 'never binds twice');
  document.body.innerHTML = '<main><div data-component="demo"></div></main>';
  window.dispatchEvent(new window.CustomEvent('page:ready'));
  assert.equal(unmounts, 1);
  assert.equal(mounts, 2);
});

test('mount: global chrome mounts once and refreshes on page:ready', () => {
  const { window } = makeWindow();
  run(window, 'js/components/mount.js');
  let mounts = 0;
  let refreshes = 0;
  window.Mount.register('chrome', { global: true, mount: () => mounts++, refresh: () => refreshes++ });
  window.dispatchEvent(new window.CustomEvent('page:ready'));
  window.dispatchEvent(new window.CustomEvent('page:ready'));
  assert.equal(mounts, 1);
  assert.equal(refreshes, 2);
});

function footerLoaderFixture({ existing = false, noObserver = false } = {}) {
  const { window, document } = makeWindow();
  document.body.innerHTML = '<footer><figure data-component="footer-landscape"></figure></footer>';
  if (existing) document.head.innerHTML = '<script defer src="/js/components/footer-landscape.js"></script>';
  const observers = [];
  window.IntersectionObserver = noObserver ? undefined : class {
    constructor(callback, options) {
      this.callback = callback;
      this.options = options;
      this.observed = [];
      this.unobserved = [];
      this.disconnected = false;
      observers.push(this);
    }
    observe(el) { this.observed.push(el); }
    unobserve(el) { this.unobserved.push(el); }
    disconnect() { this.disconnected = true; }
  };
  const injected = [];
  const append = document.head.appendChild.bind(document.head);
  document.head.appendChild = (el) => {
    if (el.tagName === 'SCRIPT') { injected.push(el); return el; }
    return append(el);
  };
  run(window, 'js/components/mount.js');
  // Real deferred shells execute before DOMContentLoaded, sometimes with
  // readyState=interactive. Dispatch the initial event explicitly.
  document.dispatchEvent(new window.Event('DOMContentLoaded'));
  return { window, document, observers, injected };
}

test('mount: footer requests only on intersection and registers exactly once', () => {
  const { window, document, observers, injected } = footerLoaderFixture();
  const host = document.querySelector('figure');
  assert.equal(observers.length, 1);
  assert.deepEqual(observers[0].observed, [host]);
  assert.equal(observers[0].options.rootMargin, '300px 0px');
  assert.equal(injected.length, 0);
  observers[0].callback([{ target: host, isIntersecting: false }]);
  assert.equal(injected.length, 0);
  observers[0].callback([{ target: host, isIntersecting: true }]);
  observers[0].callback([{ target: host, isIntersecting: true }]);
  assert.equal(injected.length, 1);
  assert.equal(injected[0].getAttribute('src'), '/js/components/footer-landscape.js');
  assert.equal(injected[0].async, false);
  let mounts = 0, unmounts = 0;
  window.Mount.register('footer-landscape', {
    mount(el) { assert.ok(el.isConnected); mounts++; return 'state'; },
    unmount(_el, state) { assert.equal(state, 'state'); unmounts++; }
  });
  injected[0].onload();
  assert.ok(observers[0].disconnected);
  window.Mount.scan(document);
  assert.equal(mounts, 1);
  document.body.innerHTML = '<footer><figure data-component="footer-landscape"></figure></footer>';
  window.dispatchEvent(new window.Event('page:ready'));
  assert.equal(mounts, 2);
  assert.equal(unmounts, 1);
  assert.equal(injected.length, 1);
});

test('mount: a stale pre-swap footer callback cannot initiate a request', () => {
  const { document, window, observers, injected } = footerLoaderFixture();
  const old = document.querySelector('figure');
  document.body.innerHTML = '<footer><figure data-component="footer-landscape"></figure></footer>';
  window.dispatchEvent(new window.Event('page:ready'));
  const current = document.querySelector('figure');
  assert.deepEqual(observers[0].unobserved, [old]);
  assert.deepEqual(observers[0].observed, [old, current]);
  observers[0].callback([{ target: old, isIntersecting: true }]);
  assert.equal(injected.length, 0);
  observers[0].callback([{ target: current, isIntersecting: true }]);
  assert.equal(injected.length, 1);
  // Swap during the in-flight load: only the newly connected host mounts.
  document.body.innerHTML = '<footer><figure data-component="footer-landscape"></figure></footer>';
  window.dispatchEvent(new window.Event('page:ready'));
  const latest = document.querySelector('figure');
  observers[0].callback([{ target: latest, isIntersecting: true }]);
  assert.equal(injected.length, 1);
  const mounted = [];
  window.Mount.register('footer-landscape', { mount(el) { mounted.push(el); } });
  assert.deepEqual(mounted, [latest]);
});

test('mount: failed footer request keeps fallback and can be retried', () => {
  const { document, observers, injected } = footerLoaderFixture();
  const host = document.querySelector('figure');
  observers[0].callback([{ target: host, isIntersecting: true }]);
  injected[0].onerror();
  assert.equal(injected.length, 1);
  observers[0].callback([{ target: host, isIntersecting: false }]);
  observers[0].callback([{ target: host, isIntersecting: true }]);
  assert.equal(injected.length, 2);
  // A load event without registration is also treated as a failed module.
  injected[1].onload();
  observers[0].callback([{ target: host, isIntersecting: true }]);
  assert.equal(injected.length, 3);
});

test('mount: existing source tag is not injected twice; no observer falls back eagerly', () => {
  const withSource = footerLoaderFixture({ existing: true });
  const sourceHost = withSource.document.querySelector('figure');
  withSource.observers[0].callback([{ target: sourceHost, isIntersecting: true }]);
  assert.equal(withSource.injected.length, 0);
  const fallback = footerLoaderFixture({ noObserver: true });
  assert.equal(fallback.injected.length, 1);
  assert.equal(fallback.injected[0].getAttribute('src'), '/js/components/footer-landscape.js');
});

test('mount: registerLazy skips injection when already registered, validates same-origin src, retries on error, and supports custom rootMargin', () => {
  const { window, document } = makeWindow();
  document.body.innerHTML = '<div data-component="already"></div><div data-component="retryable"></div>';

  const observers = [];
  window.IntersectionObserver = class {
    constructor(callback, options) {
      this.callback = callback;
      this.options = options;
      this.observed = [];
      observers.push(this);
    }
    observe(el) { this.observed.push(el); }
    unobserve() {}
    disconnect() {}
  };

  const injected = [];
  const origAppend = document.head.appendChild.bind(document.head);
  document.head.appendChild = (node) => {
    if (node && node.tagName === 'SCRIPT') {
      injected.push(node);
      return node;
    }
    return origAppend(node);
  };

  run(window, 'js/components/mount.js');

  // Already-registered component skips lazy registration and injection.
  let alreadyMounts = 0;
  window.Mount.register('already', { mount: () => { alreadyMounts++; } });
  window.Mount.registerLazy('already', '/js/components/already.js');
  assert.equal(alreadyMounts, 1);
  assert.equal(observers.length, 0, 'already-registered component must not create lazy observer');

  // Non-same-origin URLs are rejected.
  window.Mount.registerLazy('evil-abs', 'https://evil.example/x.js');
  window.Mount.registerLazy('evil-proto', '//evil.example/x.js');
  window.Mount.registerLazy('evil-rel', 'js/components/x.js');
  assert.equal(observers.length, 0, 'non-same-origin paths must be rejected');

  // Custom rootMargin and network error retry cleanup.
  window.Mount.registerLazy('retryable', '/js/components/retryable.js', { rootMargin: '120px 0px' });
  assert.equal(observers.length, 1);
  assert.equal(observers[0].options.rootMargin, '120px 0px');
  const retryHost = document.querySelector('[data-component="retryable"]');
  observers[0].callback([{ isIntersecting: true, target: retryHost }]);
  assert.equal(injected.length, 1);
  injected[0].onerror();
  observers[0].callback([{ isIntersecting: true, target: retryHost }]);
  assert.equal(injected.length, 2, 'subsequent intersection must retry after network error');
});

/* ---- Ink Mark --------------------------------------------------------- */

test('ink mark: every mark renders an aria-hidden, draw-ready svg with its default placement', () => {
  const { window, document } = makeWindow({ reduced: true });
  run(window, 'js/components/mount.js');
  const names = ['squiggle', 'marker', 'scribble-out', 'loop-arrow', 'heart', 'check', 'box', 'brace', 'burst', 'zigzag', 'here', 'margin'];
  document.body.innerHTML = names.map((n) => `<span data-ink="${n}">${n === 'zigzag' ? '' : 'word'}</span>`).join('');
  run(window, 'js/components/ink-mark.js');
  assert.deepEqual(window.InkMark.marks.sort(), names.slice().sort());
  document.querySelectorAll('[data-ink]').forEach((el) => {
    const svg = el.querySelector('svg.ink-svg.doodle-draw');
    assert.ok(svg, `${el.dataset.ink} has an svg`);
    assert.equal(svg.getAttribute('aria-hidden'), 'true');
    svg.querySelectorAll('path').forEach((p) => assert.equal(p.getAttribute('pathLength'), '1'));
    assert.ok(svg.classList.contains('is-drawn'), 'reduced motion draws at once');
  });
  assert.ok(document.querySelector('[data-ink="squiggle"]').classList.contains('ink--under'));
  assert.ok(document.querySelector('[data-ink="marker"]').classList.contains('ink--behind'));
  assert.ok(document.querySelector('[data-ink="zigzag"]').classList.contains('ink--block'));
  assert.ok(document.querySelector('[data-ink="heart"]').classList.contains('ink--solo'));
});

test('ink mark: a stretched mark scales its path to the host box, so its one-dash draw covers the whole line', () => {
  // A non-scaling stroke inside preserveAspectRatio="none" lays the dash out in
  // screen space, so a pathLength of 1 drew only part of a stretched line.
  const { window, document } = makeWindow({ reduced: true });
  window.SVGElement.prototype.getBoundingClientRect = function () {
    return { width: 240, height: 12, top: 0, left: 0, right: 240, bottom: 12 };
  };
  run(window, 'js/components/mount.js');
  document.body.innerHTML = '<span data-ink="squiggle">ships</span><span data-ink="heart"></span>';
  run(window, 'js/components/ink-mark.js');
  const svg = document.querySelector('[data-ink="squiggle"] svg');
  assert.equal(svg.getAttribute('preserveAspectRatio'), null);
  assert.equal(svg.getAttribute('viewBox'), '0 0 240.0 12.0');
  const path = svg.querySelector('path');
  assert.equal(path.getAttribute('vector-effect'), null);
  assert.ok(path.getAttribute('d').startsWith('M6.0 7.0 C18.0 2.0'), path.getAttribute('d').slice(0, 30));
  // Solo marks are redrawn too, scaled evenly and centred, so w is the line in
  // screen px (one pen, D-74): 240x12 fits the 24x22 heart at 12/22, from x 113.5.
  const heart = document.querySelector('[data-ink="heart"] svg');
  assert.equal(heart.getAttribute('viewBox'), '0 0 240.0 12.0');
  assert.ok(heart.querySelector('path').getAttribute('d').startsWith('M120.0 10.9 C116.7 8.2'), heart.querySelector('path').getAttribute('d').slice(0, 30));
});

test('ink mark: an empty host renders solo and hides itself from assistive tech', () => {
  const { window, document } = makeWindow({ reduced: true });
  run(window, 'js/components/mount.js');
  document.body.innerHTML = '<p>made with <span data-ink="heart"></span></p>';
  run(window, 'js/components/ink-mark.js');
  const host = document.querySelector('[data-ink]');
  assert.ok(host.classList.contains('ink--solo'));
  assert.equal(host.getAttribute('aria-hidden'), 'true');
});

test('ink mark: sprite asset and every inline sprite copy carry all 12 marks', () => {
  const ids = ['squiggle', 'marker', 'scribble-out', 'loop-arrow', 'heart', 'check', 'box', 'brace', 'burst', 'zigzag', 'here', 'margin'];
  for (const file of ['assets/doodle-sprite.svg', 'index.html', 'pages/about.html', 'pages/404.html', 'pages/500.html', 'pages/design-system.html']) {
    const text = src(file);
    for (const id of ids) assert.ok(text.includes(`id="d-${id}"`), `${file} has d-${id}`);
  }
});

/* ---- Glide Wheel ------------------------------------------------------ */

function glideEnv(opts) {
  const env = makeWindow(opts);
  const { window, document } = env;
  document.body.innerHTML = '<main style="height:5000px"><p id="t">x</p></main>';
  Object.defineProperty(document.documentElement, 'scrollHeight', { value: 5000, configurable: true });
  run(window, 'js/components/scroll-glide.js');
  const wheel = (init) => {
    const e = new window.WheelEvent('wheel', Object.assign({ bubbles: true, cancelable: true, deltaMode: 0 }, init));
    // The test DOM drops modifier keys from WheelEvent init, so set them here.
    for (const key of ['ctrlKey', 'metaKey', 'shiftKey']) {
      Object.defineProperty(e, key, { value: Boolean(init[key]) });
    }
    document.getElementById('t').dispatchEvent(e);
    return e;
  };
  return Object.assign(env, { wheel });
}

test('glide wheel: a mouse notch is taken over and settles on target in about a second', () => {
  const { window, wheel, flush } = glideEnv();
  const e = wheel({ deltaY: 100 });
  assert.equal(e.defaultPrevented, true);
  assert.equal(window.ScrollGlide.isGliding(), true);
  flush(16, 20); // ~320ms
  assert.ok(window.scrollY > 70 && window.scrollY < 100, `mid glide at ${window.scrollY}`);
  flush(16, 50); // ~1.1s total
  assert.equal(window.scrollY, 100);
  assert.equal(window.ScrollGlide.isGliding(), false);
});

test('glide wheel: trackpad-like deltas stay native', () => {
  const { window, wheel } = glideEnv();
  assert.equal(wheel({ deltaY: 3.5 }).defaultPrevented, false);
  assert.equal(wheel({ deltaY: 120, deltaX: 2 }).defaultPrevented, false);
  assert.equal(window.ScrollGlide.isGliding(), false);
});

test('glide wheel: line-mode wheels glide, pinch-zoom does not', () => {
  const { wheel } = glideEnv();
  assert.equal(wheel({ deltaY: 3, deltaMode: 1 }).defaultPrevented, true);
  const { wheel: wheel2 } = glideEnv();
  assert.equal(wheel2({ deltaY: 100, ctrlKey: true }).defaultPrevented, false);
});

test('glide wheel: stays out while the stepper holds the page', () => {
  const { window, document, wheel } = glideEnv();
  const overlay = document.createElement('div');
  overlay.className = 'text-reveal-container';
  document.body.appendChild(overlay);
  assert.equal(wheel({ deltaY: 100 }).defaultPrevented, false);
  overlay.classList.add('released');
  assert.equal(wheel({ deltaY: 100 }).defaultPrevented, false, 'same gesture keeps its first decision');
  assert.equal(window.ScrollGlide.isGliding(), false);
});

test('glide wheel: off with reduced motion', () => {
  const { window, wheel } = glideEnv({ reduced: true });
  assert.equal(wheel({ deltaY: 100 }).defaultPrevented, false);
  assert.equal(window.ScrollGlide.isGliding(), false);
});

/* ---- Command Deck ----------------------------------------------------- */

function deckEnv() {
  const env = makeWindow({ reduced: true });
  const { window, document } = env;
  document.body.innerHTML = '<button id="opener" data-deck-open>deck</button><main><h2 id="beyond">Beyond the Code</h2></main>';
  run(window, 'js/components/dialog-focus.js');
  run(window, 'js/components/command-deck.js');
  return env;
}

test('command deck: opens from a [data-deck-open] control, locks the page, lists pages and sections', () => {
  const { window, document } = deckEnv();
  const opener = document.getElementById('opener');
  opener.focus();
  opener.click();
  const deck = document.getElementById('commandDeck');
  assert.equal(deck.hidden, false);
  assert.ok(document.documentElement.classList.contains('deck-open'));
  assert.equal(document.activeElement.id, 'deckInput');
  const labels = Array.from(document.querySelectorAll('.deck-row-label')).map((n) => n.textContent);
  assert.ok(labels.includes('Resume'));
  assert.ok(labels.includes('Beyond the Code'));
  assert.ok(document.querySelector('.deck-here'), 'marks the current page');
  window.CommandDeck.close(false);
});

test('command deck fix: reopened during its 140ms close, it is visible, not stuck closing', () => {
  const env = makeWindow();
  const { window, document } = env;
  document.body.innerHTML = '<button id="opener" data-deck-open>deck</button><main></main>';
  run(window, 'js/components/command-deck.js');
  window.CommandDeck.open();
  window.CommandDeck.close(false);
  const deck = document.getElementById('commandDeck');
  assert.ok(deck.classList.contains('is-closing'), 'close did not start its exit');
  window.CommandDeck.open();
  assert.equal(deck.hidden, false);
  assert.equal(deck.classList.contains('is-closing'), false, 'the reopened deck kept is-closing and stays invisible');
});

test('command deck: filters, moves with arrows, and Escape restores focus', () => {
  const { window, document } = deckEnv();
  const opener = document.getElementById('opener');
  opener.focus();
  window.CommandDeck.open('email');
  const rows = document.querySelectorAll('.deck-row');
  assert.equal(rows[0].querySelector('.deck-row-label').textContent, 'Copy email');
  const input = document.getElementById('deckInput');
  input.value = 'resume';
  input.dispatchEvent(new window.Event('input'));
  const first = document.querySelector('.deck-row.is-active');
  input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  assert.notEqual(document.querySelector('.deck-row.is-active'), first);
  assert.equal(input.getAttribute('aria-activedescendant'), document.querySelector('.deck-row.is-active').id);
  input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(document.documentElement.classList.contains('deck-open'), false);
  assert.equal(document.activeElement, opener);
});

test('command deck: Cmd K and Ctrl K toggle it', () => {
  const { window, document } = deckEnv();
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));
  assert.ok(document.documentElement.classList.contains('deck-open'));
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
  assert.equal(document.documentElement.classList.contains('deck-open'), false);
});

test('command deck: Cmd K does nothing while the preloader holds the page', () => {
  const { window, document } = deckEnv();
  document.documentElement.classList.add('pl-on');
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));
  assert.equal(document.documentElement.classList.contains('deck-open'), false, 'nothing opens behind the cover');
  document.documentElement.classList.remove('pl-on');
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));
  assert.ok(document.documentElement.classList.contains('deck-open'), 'after the lift it works');
});

/* ---- Talk Chip -------------------------------------------------------- */

test('talk chip: copy button writes the address and shows the hand note', async () => {
  const { window, document } = makeWindow();
  let copied = null;
  Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async (t) => { copied = t; } }, configurable: true });
  document.body.innerHTML = '<div class="talk-chip"><a class="talk-chip-book" href="/book">Book 15 min</a><button class="talk-chip-copy" type="button" data-copy="hello@jayptl.me">Copy email</button></div>';
  run(window, 'js/components/talk-chip.js');
  document.querySelector('.talk-chip-copy').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(copied, 'hello@jayptl.me');
  assert.ok(document.querySelector('.talk-chip-note.is-shown'));
  assert.match(document.getElementById('talkChipLive').textContent, /Copied hello@jayptl\.me/);
});

/* ---- Edge Blur and Control Dock --------------------------------------- */

test('edge blur: one static band of five layers, away while the stepper holds the page', () => {
  const { window, document, flush } = makeWindow();
  document.body.innerHTML = '<div class="text-reveal-container"></div><main></main>';
  Object.defineProperty(document.documentElement, 'scrollHeight', { value: 4000, configurable: true });
  run(window, 'js/components/mount.js');
  run(window, 'js/components/edge-blur.js');
  const band = document.querySelector('.edge-blur');
  assert.equal(band.querySelectorAll('.edge-blur-layer').length, 5);
  assert.equal(band.getAttribute('aria-hidden'), 'true');
  flush();
  assert.ok(band.classList.contains('is-away'));
  document.querySelector('.text-reveal-container').classList.add('released');
  window.dispatchEvent(new window.Event('scroll'));
  flush();
  assert.equal(band.classList.contains('is-away'), false);
});

test('control dock: hidden and inert until the page scrolls one screen', () => {
  const { window, document, flush } = makeWindow();
  document.body.innerHTML = '<main></main>';
  Object.defineProperty(document.documentElement, 'scrollHeight', { value: 4000, configurable: true });
  run(window, 'js/components/mount.js');
  run(window, 'js/components/control-dock.js');
  const dock = document.querySelector('.control-dock');
  flush();
  assert.equal(dock.classList.contains('is-shown'), false);
  assert.ok(dock.hasAttribute('inert'));
  window.scrollTo(0, 900);
  flush();
  assert.ok(dock.classList.contains('is-shown'));
  assert.equal(dock.hasAttribute('inert'), false);
  assert.ok(dock.querySelector('[data-deck-open]'), 'dock opens the deck');
});

test('command deck: a mistyped 404 path still finds the page', () => {
  const { window, document } = deckEnv();
  window.CommandDeck.open('aviz healthh');
  assert.equal(document.querySelector('.deck-row .deck-row-label').textContent, 'Aviz Health');
  window.CommandDeck.close(true);
});

/* ---- DialogFocus, Command Deck & Consent Settings accessibility ------- */

test('dialog focus: captures opener, traps Tab/Shift+Tab across visible enabled controls, handles Escape, leaves Enter/Space unhandled', () => {
  const { window, document } = makeWindow();
  document.body.innerHTML = [
    '<button id="trigger" type="button">Open</button>',
    '<div id="modal" role="dialog" aria-modal="true">',
    '  <button id="first" type="button">First</button>',
    '  <button id="disabledBtn" type="button" disabled>Disabled</button>',
    '  <button id="hiddenBtn" type="button" hidden>Hidden</button>',
    '  <button id="displayNoneBtn" type="button" style="display:none">None</button>',
    '  <span id="negTab" tabindex="-1">Skip</span>',
    '  <a id="last" href="/privacy">Last</a>',
    '</div>'
  ].join('');
  run(window, 'js/components/dialog-focus.js');

  const trigger = document.getElementById('trigger');
  const modal = document.getElementById('modal');
  const first = document.getElementById('first');
  const last = document.getElementById('last');
  let closed = 0;

  trigger.focus();
  window.DialogFocus.activate(modal, { onClose: () => { closed++; }, initialFocus: first });
  assert.equal(document.activeElement, first);

  // Shift+Tab on first wraps to last (skipping disabled, hidden, display:none, tabindex=-1)
  const shiftTab = new window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
  first.dispatchEvent(shiftTab);
  assert.equal(shiftTab.defaultPrevented, true);
  assert.equal(document.activeElement, last);

  // Tab on last wraps to first
  const tab = new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  last.dispatchEvent(tab);
  assert.equal(tab.defaultPrevented, true);
  assert.equal(document.activeElement, first);

  // Enter and Space are left unhandled so native controls activate normally
  const enterEvt = new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  first.dispatchEvent(enterEvt);
  assert.equal(enterEvt.defaultPrevented, false);

  const spaceEvt = new window.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
  first.dispatchEvent(spaceEvt);
  assert.equal(spaceEvt.defaultPrevented, false);

  // Escape calls onClose
  const escEvt = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  first.dispatchEvent(escEvt);
  assert.equal(escEvt.defaultPrevented, true);
  assert.equal(closed, 1);

  // deactivate(true) restores focus to opener
  window.DialogFocus.deactivate(true);
  assert.equal(document.activeElement, trigger);

  // deactivate(false) skips focus restore
  first.focus();
  window.DialogFocus.activate(modal, { onClose: () => { closed++; } });
  last.focus();
  window.DialogFocus.deactivate(false);
  assert.equal(document.activeElement, last);

  // disconnected opener does not throw or steal focus
  const ephemeral = document.createElement('button');
  document.body.appendChild(ephemeral);
  ephemeral.focus();
  window.DialogFocus.activate(modal);
  ephemeral.remove();
  assert.doesNotThrow(() => window.DialogFocus.deactivate(true));
});

test('command deck: Enter on .deck-esc does not navigate and closes returning focus; Enter on #deckInput runs active item without restoring focus', async () => {
  const { window, document } = deckEnv();
  let navigatedTo = null;
  window.PageRouter = {
    handles: () => true,
    navigate: (href) => { navigatedTo = href; }
  };

  const opener = document.getElementById('opener');
  opener.focus();
  opener.click();

  const input = document.getElementById('deckInput');
  const escBtn = document.querySelector('.deck-esc');
  assert.equal(document.activeElement, input);

  // .deck-esc accessible name starts with visible "Esc" text and includes close context (WCAG 2.5.3)
  assert.equal(escBtn.hasAttribute('aria-label'), false, '.deck-esc must not override visible text with aria-label');
  assert.equal(escBtn.getAttribute('aria-keyshortcuts'), 'Escape', '.deck-esc must declare aria-keyshortcuts="Escape"');
  const escSrOnly = escBtn.querySelector('.sr-only');
  assert.ok(escSrOnly, '.deck-esc must provide .sr-only context');
  const escAccessibleName = escBtn.textContent.replace(/\s+/g, ' ').trim();
  assert.ok(escAccessibleName.startsWith('Esc'), '.deck-esc accessible name must start with "Esc"');
  assert.ok(escAccessibleName.includes('close command deck'), '.deck-esc accessible name must include "close command deck"');
  assert.equal(escAccessibleName, 'Esc, close command deck');

  // Shift+Tab from input wraps to .deck-esc; Tab from .deck-esc wraps back to input
  input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
  assert.equal(document.activeElement, escBtn);
  escBtn.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  assert.equal(document.activeElement, input);

  // Focus .deck-esc and press Enter: CommandDeck must NOT intercept Enter or navigate
  escBtn.focus();
  const enterOnEsc = new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  escBtn.dispatchEvent(enterOnEsc);
  assert.equal(enterOnEsc.defaultPrevented, false, 'Enter on .deck-esc must not be intercepted');
  // Native button activation triggers click on .deck-esc
  escBtn.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(document.documentElement.classList.contains('deck-open'), false);
  assert.equal(navigatedTo, null, 'pressing Enter on .deck-esc must not navigate');
  assert.equal(document.activeElement, opener, 'closing via .deck-esc restores focus to opener');

  // Reopen, focus #deckInput, press Enter: runs active option and skips opener focus restore
  opener.click();
  input.value = 'projects';
  input.dispatchEvent(new window.Event('input'));
  input.focus();
  const enterOnInput = new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  input.dispatchEvent(enterOnInput);
  assert.equal(enterOnInput.defaultPrevented, true);
  assert.notEqual(document.activeElement, opener, 'run(active) calls deactivate(false) so opener focus is not restored');
  await new Promise((r) => setTimeout(r, 10));
  assert.match(String(navigatedTo), /\/projects$/);
});

test('consent settings dialog: sets type=button on close, traps focus, and returns focus to #privacySettingsBtn on Escape, close button, and overlay click', async () => {
  const { window, document } = makeWindow({ url: 'https://jayptl.me/privacy' });
  document.body.innerHTML = '<button id="privacySettingsBtn" type="button">Privacy Settings</button>';
  run(window, 'js/components/dialog-focus.js');
  run(window, 'js/components/consent-banner.js');

  const trigger = document.getElementById('privacySettingsBtn');

  // 1. Open and close via Escape
  trigger.focus();
  window.consentBanner.showConsentSettings();
  let dialog = document.getElementById('consent-settings-dialog');
  assert.ok(dialog);
  const closeBtn = dialog.querySelector('.consent-settings-dialog-close');
  assert.equal(closeBtn.getAttribute('type'), 'button');
  const privacyLink = dialog.querySelector('a[href="/privacy"]');

  // Tab trap inside consent dialog
  closeBtn.focus();
  closeBtn.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
  assert.equal(document.activeElement, privacyLink);
  privacyLink.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  assert.equal(document.activeElement, closeBtn);

  // Escape closes and returns focus to trigger
  closeBtn.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(document.getElementById('consent-settings-dialog'), null);
  assert.equal(document.activeElement, trigger);

  // 2. Open and close via close button click
  trigger.focus();
  window.consentBanner.showConsentSettings();
  dialog = document.getElementById('consent-settings-dialog');
  dialog.querySelector('.consent-settings-dialog-close').click();
  assert.equal(document.getElementById('consent-settings-dialog'), null);
  assert.equal(document.activeElement, trigger);

  // 3. Open and close via overlay click
  trigger.focus();
  window.consentBanner.showConsentSettings();
  dialog = document.getElementById('consent-settings-dialog');
  dialog.querySelector('.consent-settings-dialog-overlay').click();
  assert.equal(document.getElementById('consent-settings-dialog'), null);
  assert.equal(document.activeElement, trigger);
});

test('consent settings dialog: reopening while open or closing within 100ms does not leak listeners or focus a detached node', async () => {
  const { window, document } = makeWindow({ url: 'https://jayptl.me/privacy' });
  document.body.innerHTML = '<button id="privacySettingsBtn" type="button">Privacy Settings</button>';
  run(window, 'js/components/dialog-focus.js');
  run(window, 'js/components/consent-banner.js');

  const trigger = document.getElementById('privacySettingsBtn');
  trigger.focus();

  // Open, then immediately reopen while open
  window.consentBanner.showConsentSettings();
  const firstDialog = document.getElementById('consent-settings-dialog');
  window.consentBanner.showConsentSettings();
  const secondDialog = document.getElementById('consent-settings-dialog');
  assert.notEqual(secondDialog, firstDialog);
  // One permanent document keydown listener serves the whole DialogFocus
  // stack; reopening must neither add listeners nor stack a stale entry.
  assert.equal(window.DialogFocus.isActive(secondDialog), true, 'new dialog is the active top after reopen');
  assert.equal(window.DialogFocus.isActive(firstDialog), false, 'replaced dialog released its trap entry');

  // Close within 100ms (before the 100ms focus timer fires)
  window.consentBanner.closeSettingsDialog();
  assert.equal(window.DialogFocus.isActive(secondDialog), false, 'close releases the dialog trap entry');
  assert.equal(document.activeElement, trigger, 'focus returns to original trigger even after reopen');

  // Wait past 100ms to confirm no stale timer moves focus into a detached node
  await new Promise((r) => setTimeout(r, 130));
  assert.equal(document.activeElement, trigger);
  assert.equal(document.activeElement.isConnected, true);
});

test('dialog focus: stacked dialogs trap independently and a lower close never disarms the survivor', () => {
  const { window, document } = makeWindow();
  document.body.innerHTML = [
    '<button id="triggerA" type="button">A</button>',
    '<button id="triggerB" type="button">B</button>',
    '<div id="lower" role="dialog" aria-modal="true">',
    '  <button id="lowerFirst" type="button">Lower first</button>',
    '  <button id="lowerLast" type="button">Lower last</button>',
    '</div>',
    '<div id="upper" role="dialog" aria-modal="true">',
    '  <button id="upperFirst" type="button">Upper first</button>',
    '  <button id="upperLast" type="button">Upper last</button>',
    '</div>'
  ].join('');
  run(window, 'js/components/dialog-focus.js');

  const triggerA = document.getElementById('triggerA');
  const triggerB = document.getElementById('triggerB');
  const lower = document.getElementById('lower');
  const upper = document.getElementById('upper');
  const lowerFirst = document.getElementById('lowerFirst');
  const lowerLast = document.getElementById('lowerLast');
  const upperFirst = document.getElementById('upperFirst');
  const upperLast = document.getElementById('upperLast');

  triggerA.focus();
  window.DialogFocus.activate(lower, { initialFocus: lowerFirst });
  triggerB.focus();
  window.DialogFocus.activate(upper, { initialFocus: upperFirst });
  assert.equal(window.DialogFocus.isActive(upper), true);

  // Closing the LOWER dialog while the upper is open must not disarm the
  // upper trap or move focus to the lower opener.
  window.DialogFocus.deactivate(true, lower);
  assert.equal(document.activeElement, upperFirst);

  // The upper dialog still traps: Tab on its last wraps to its first.
  upperLast.focus();
  const tab = new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  upperLast.dispatchEvent(tab);
  assert.equal(tab.defaultPrevented, true);
  assert.equal(document.activeElement, upperFirst);

  // Only the top dialog answers Escape.
  let upperClosed = 0;
  window.DialogFocus.activate(upper, { onClose: () => { upperClosed++; } });
  const esc = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  upperFirst.dispatchEvent(esc);
  assert.equal(upperClosed, 1);

  // Closing the top restores focus to ITS opener.
  window.DialogFocus.deactivate(true, upper);
  assert.equal(document.activeElement, triggerB);
  assert.equal(window.DialogFocus.isActive(upper), false);
});

test('dialogs: degrade safely without throwing when window.DialogFocus is absent', () => {
  const { window, document } = makeWindow({ reduced: true });
  document.body.innerHTML = '<button id="opener" data-deck-open>deck</button><button id="privacySettingsBtn" type="button">Privacy</button><main></main>';
  run(window, 'js/components/command-deck.js');
  run(window, 'js/components/consent-banner.js');

  assert.equal(window.DialogFocus, undefined);
  window.CommandDeck.open();
  const deckInput = document.getElementById('deckInput');
  assert.ok(deckInput, 'deck input built without DialogFocus');
  assert.equal(document.activeElement, deckInput, 'fallback focuses the deck input');
  deckInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(document.getElementById('opener').getAttribute('aria-expanded'), 'false', 'fallback Escape closes the deck');

  window.consentBanner.showConsentSettings();
  const dialog = document.getElementById('consent-settings-dialog');
  assert.ok(dialog, 'consent dialog built without DialogFocus');
  dialog.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(document.getElementById('consent-settings-dialog'), null, 'fallback Escape closes the consent dialog');
});

test('consent settings dialog: focus timer does not steal focus when a second dialog opens within 100ms', async () => {
  const { window, document } = makeWindow({ url: 'https://jayptl.me/privacy' });
  document.body.innerHTML = '<button id="privacySettingsBtn" type="button">Privacy Settings</button><button id="deckBtn" data-deck-open type="button">Deck</button>';
  run(window, 'js/components/dialog-focus.js');
  run(window, 'js/components/command-deck.js');
  run(window, 'js/components/consent-banner.js');

  window.consentBanner.showConsentSettings();
  const dialog = document.getElementById('consent-settings-dialog');
  assert.ok(dialog);

  // A second dialog opens inside the 100ms window and takes focus.
  window.CommandDeck.open();
  const deckInput = document.getElementById('deckInput');
  assert.ok(deckInput);
  assert.equal(document.activeElement, deckInput);

  await new Promise((r) => setTimeout(r, 160));
  assert.equal(document.activeElement, deckInput, 'consent timer must not steal focus from the deck');
  assert.notEqual(document.activeElement, dialog.querySelector('.consent-switch'));
});

test('dialog focus: all 19 HTML pages load dialog-focus.js with defer before consent-banner.js and command-deck.js', () => {
  const pages = ['index.html'];
  for (const dir of ['pages', 'pages/projects']) {
    for (const f of fs.readdirSync(path.join(root, dir))) {
      if (f.endsWith('.html')) pages.push(`${dir}/${f}`);
    }
  }
  assert.equal(pages.length, 19);
  for (const file of pages) {
    const html = src(file);
    const dfIdx = html.indexOf('<script defer src="/js/components/dialog-focus.js"></script>');
    const cbIdx = html.indexOf('<script defer src="/js/components/consent-banner.js"></script>');
    const cdIdx = html.indexOf('<script defer src="/js/components/command-deck.js"></script>');
    assert.ok(dfIdx !== -1, `${file} must load /js/components/dialog-focus.js with defer`);
    assert.ok(dfIdx < cbIdx, `${file} must load dialog-focus.js before consent-banner.js`);
    assert.ok(dfIdx < cdIdx, `${file} must load dialog-focus.js before command-deck.js`);
  }
});


test('command deck: opening over audio closes its popover before capturing opener focus', (t) => {
  const { window, document } = makeWindow({ reduced: true });
  Object.defineProperty(document, 'readyState', { get: () => 'complete', configurable: true });
  document.body.innerHTML = '<nav id="glassNav"><div class="nav-controls"><button class="theme-toggle">Theme</button></div></nav><main><h1>About</h1></main>';
  run(window, 'js/components/dialog-focus.js');
  run(window, 'js/components/audio-toggle.js');
  run(window, 'js/components/command-deck.js');
  const audio = document.getElementById('audioPanel'), opener = document.getElementById('audioToggle');
  t.after(() => {
    window.CommandDeck.close(false);
    window.DialogFocus.deactivate(false, audio);
    window.close();
  });
  opener.focus();
  opener.click();
  assert.equal(audio.hidden, false);
  assert.equal(document.activeElement.id, 'audioMasterSwitch');
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
  const deck = document.querySelector('#commandDeck');
  assert.equal(deck.hidden, false);
  assert.equal(audio.hidden, true, 'the old portal cannot cover the new modal');
  assert.equal(opener.getAttribute('aria-expanded'), 'false');
  assert.equal(document.activeElement.id, 'deckInput');
  window.CommandDeck.close(false);
  assert.equal(document.activeElement, opener, 'closing deck returns focus to the sound trigger, not hidden content');
});
