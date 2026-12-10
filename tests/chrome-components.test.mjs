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
  'fetch', 'setTimeout', 'clearTimeout'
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

test('glide wheel: stepper release hands off on the next gesture and resets on page:ready', () => {
  const { window, document, wheel, flush } = glideEnv();
  const overlay = document.createElement('div');
  overlay.className = 'text-reveal-container';
  document.body.appendChild(overlay);
  assert.equal(wheel({ deltaY: 100 }).defaultPrevented, false);
  overlay.classList.add('released');
  flush(200, 1); // exceed GESTURE_GAP (180ms)
  assert.equal(wheel({ deltaY: 100 }).defaultPrevented, true, 'next gesture glides after stepper release');
  assert.equal(window.ScrollGlide.isGliding(), true);
  window.dispatchEvent(new window.CustomEvent('page:ready'));
  assert.equal(window.ScrollGlide.isGliding(), false);
  overlay.remove();
  const nextOverlay = document.createElement('div');
  nextOverlay.className = 'text-reveal-container';
  document.body.appendChild(nextOverlay);
  flush(200, 1);
  assert.equal(wheel({ deltaY: 100 }).defaultPrevented, false, 'new stepper after page:ready holds again');
});

test('glide wheel: lock classes stop gliding immediately even mid-gesture', () => {
  const lockCases = [
    ['body', 'no-scroll'],
    ['body', 'nav-open'],
    ['body', 'preloading'],
    ['html', 'no-scroll'],
    ['html', 'deck-open']
  ];
  for (const [host, cls] of lockCases) {
    const { window, document, wheel, flush } = glideEnv();
    assert.equal(wheel({ deltaY: 100 }).defaultPrevented, true);
    assert.equal(window.ScrollGlide.isGliding(), true);
    const el = host === 'body' ? document.body : document.documentElement;
    el.classList.add(cls);
    flush(16, 1);
    assert.equal(wheel({ deltaY: 100 }).defaultPrevented, false, `${host}.${cls} blocks mid-gesture`);
    assert.equal(window.ScrollGlide.isGliding(), false, `${host}.${cls} stops active glide`);
  }
});

test('glide wheel: inline overflow hidden locks immediately without getComputedStyle', () => {
  const { window, document, wheel, flush } = glideEnv();
  let computedCalls = 0;
  const origGetComputedStyle = window.getComputedStyle.bind(window);
  window.getComputedStyle = (el) => {
    computedCalls++;
    return origGetComputedStyle(el);
  };
  document.body.style.overflow = 'hidden';
  assert.equal(wheel({ deltaY: 100 }).defaultPrevented, false);
  assert.equal(window.ScrollGlide.isGliding(), false);
  assert.equal(computedCalls, 0, 'inline body.style.overflow avoids getComputedStyle');

  document.body.style.overflow = '';
  flush(200, 1);
  assert.equal(wheel({ deltaY: 100 }).defaultPrevented, true);
  assert.equal(window.ScrollGlide.isGliding(), true);

  computedCalls = 0;
  document.body.style.overflow = 'hidden';
  flush(16, 1);
  assert.equal(wheel({ deltaY: 100 }).defaultPrevented, false, 'mid-gesture inline lock stops glide');
  assert.equal(window.ScrollGlide.isGliding(), false);
  assert.equal(computedCalls, 0, 'mid-gesture inline lock avoids getComputedStyle');
});

test('glide wheel: nested scrollable containers stay native until boundary and refresh on disconnect', () => {
  const { window, document, flush } = glideEnv();
  document.body.innerHTML = '<main style="height:5000px"><div id="box" style="overflow-y:auto"><p id="inner">x</p></div></main>';
  const box = document.getElementById('box');
  const inner = document.getElementById('inner');
  let scrollTop = 0;
  Object.defineProperty(box, 'scrollHeight', { value: 600, configurable: true });
  Object.defineProperty(box, 'clientHeight', { value: 200, configurable: true });
  Object.defineProperty(box, 'scrollTop', { get: () => scrollTop, set: (v) => { scrollTop = v; }, configurable: true });

  const dispatchWheel = (target, deltaY) => {
    const e = new window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaMode: 0, deltaY });
    for (const key of ['ctrlKey', 'metaKey', 'shiftKey']) Object.defineProperty(e, key, { value: false });
    target.dispatchEvent(e);
    return e;
  };

  assert.equal(dispatchWheel(inner, 100).defaultPrevented, false, 'scrolls natively while box has room below');
  assert.equal(window.ScrollGlide.isGliding(), false);

  scrollTop = 400; // at bottom boundary
  flush(16, 1);
  assert.equal(dispatchWheel(inner, 100).defaultPrevented, true, 'hands off to page glide at bottom boundary');
  assert.equal(window.ScrollGlide.isGliding(), true);

  // Scrolling back up while box has room above stops glide and stays native
  flush(16, 1);
  assert.equal(dispatchWheel(inner, -100).defaultPrevented, false, 'scrolls natively upward while box has room above');
  assert.equal(window.ScrollGlide.isGliding(), false);

  // Disconnecting the cached scroller triggers a fresh lookup
  const main = document.querySelector('main');
  main.appendChild(inner);
  box.remove();
  flush(16, 1);
  assert.equal(dispatchWheel(inner, -100).defaultPrevented, true, 'disconnected scroller refreshes ancestor cache');
});

test('glide wheel: ResizeObserver updates cached max scroll and re-clamps active glide target', () => {
  const env = makeWindow();
  const { window, document, flush } = env;
  let observerCb = null;
  window.ResizeObserver = class {
    constructor(cb) { observerCb = cb; }
    observe() {}
    disconnect() {}
  };
  let docHeight = 5000;
  document.body.innerHTML = '<main style="height:5000px"><p id="t">x</p></main>';
  Object.defineProperty(document.documentElement, 'scrollHeight', { get: () => docHeight, configurable: true });
  run(window, 'js/components/scroll-glide.js');

  window.ScrollGlide.to(3000);
  assert.equal(window.ScrollGlide.isGliding(), true);
  assert.ok(observerCb, 'ResizeObserver registered on documentElement');

  docHeight = 1400; // maxScroll becomes 1400 - 800 = 600
  observerCb();
  flush(16, 90);
  assert.equal(window.scrollY, 600, 'target re-clamped to updated maxScroll');
  assert.equal(window.ScrollGlide.isGliding(), false);
});

test('glide wheel: 5-tick wheel burst over 10-level DOM makes zero getComputedStyle calls on steady-state ticks', () => {
  const env = makeWindow();
  const { window, document, flush } = env;
  let html = '<main style="height:5000px">';
  for (let i = 0; i < 10; i++) html += `<div data-depth="${i}">`;
  html += '<p id="deep">x</p>';
  for (let i = 0; i < 10; i++) html += '</div>';
  html += '</main>';
  document.body.innerHTML = html;
  Object.defineProperty(document.documentElement, 'scrollHeight', { value: 5000, configurable: true });

  let computedCalls = 0;
  const origGetComputedStyle = window.getComputedStyle.bind(window);
  window.getComputedStyle = (el) => {
    computedCalls++;
    return origGetComputedStyle(el);
  };
  run(window, 'js/components/scroll-glide.js');

  const deep = document.getElementById('deep');
  const tick = () => {
    const e = new window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaMode: 0, deltaY: 100 });
    for (const key of ['ctrlKey', 'metaKey', 'shiftKey']) Object.defineProperty(e, key, { value: false });
    deep.dispatchEvent(e);
    return e;
  };

  // First tick populates per-gesture caches
  assert.equal(tick().defaultPrevented, true);
  assert.ok(computedCalls > 0, 'first tick inspects computed styles once');

  // Steady-state ticks 2..5 must make zero getComputedStyle calls
  computedCalls = 0;
  for (let i = 0; i < 4; i++) {
    flush(16, 1);
    assert.equal(tick().defaultPrevented, true);
  }
  assert.equal(computedCalls, 0, 'steady-state wheel ticks make zero getComputedStyle calls');
});

test('glide wheel: 60-frame glide makes zero documentElement.scrollHeight reads inside animation frames', () => {
  const env = makeWindow();
  const { window, document, flush } = env;
  document.body.innerHTML = '<main style="height:5000px"><p id="t">x</p></main>';
  let scrollHeightReads = 0;
  Object.defineProperty(document.documentElement, 'scrollHeight', {
    get() {
      scrollHeightReads++;
      return 5000;
    },
    configurable: true
  });
  run(window, 'js/components/scroll-glide.js');

  const e = new window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaMode: 0, deltaY: 600 });
  for (const key of ['ctrlKey', 'metaKey', 'shiftKey']) Object.defineProperty(e, key, { value: false });
  document.getElementById('t').dispatchEvent(e);
  assert.equal(e.defaultPrevented, true);
  assert.equal(window.ScrollGlide.isGliding(), true);

  // Reset counter after glide start; all 60 animation frames should read scrollHeight 0 times
  scrollHeightReads = 0;
  flush(16, 60);
  assert.equal(scrollHeightReads, 0, 'no scrollHeight reads during 60-frame glide');
  assert.ok(window.scrollY > 550, `glided smoothly to ${window.scrollY}`);
});

/* ---- Command Deck ----------------------------------------------------- */

function deckEnv() {
  const env = makeWindow({ reduced: true });
  const { window, document } = env;
  document.body.innerHTML = '<button id="opener" data-deck-open>deck</button><main><h2 id="beyond">Beyond the Code</h2></main>';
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
