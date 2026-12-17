// Custom cursor coverage: every shipped HTML page must load the global
// custom cursor (JS + CSS) so no page is left with `cursor: none` and no
// replacement cursor. Runs against dist/ (built output).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const cursorSource = fs.readFileSync(path.join(root, 'js/components/custom-cursor.js'), 'utf8');

const distExists = fs.existsSync(dist);
if (!distExists) {
  console.error('dist/ not found — run `bun run build` (or `node scripts/build.js`) before tests.');
}
assert.ok(distExists, 'dist/ must exist (run the build first)');

const read = (p) => fs.readFileSync(path.join(dist, p), 'utf8');

// Every user-facing HTML page shipped to production. Preview fixtures,
// google verification file, and markdown companions are intentionally excluded.
const PAGES = [
  'index.html',
  'pages/about.html',
  'pages/resume.html',
  'pages/privacy.html',
  'pages/design-system.html',
  'pages/projects/index.html',
  'pages/projects/aviz-health.html',
  'pages/projects/swalook.html',
  'pages/projects/genuinest.html',
  'pages/projects/vini-tini.html',
  'pages/404.html',
  'pages/500.html',
];

test('custom cursor assets exist in dist', () => {
  assert.ok(
    fs.existsSync(path.join(dist, 'js/components/custom-cursor.js')),
    'dist/js/components/custom-cursor.js must exist'
  );
  assert.ok(
    fs.existsSync(path.join(dist, 'css/components/custom-cursor.css')),
    'dist/css/components/custom-cursor.css must exist'
  );
});

test('main.css wires the cursor sheet and the built css carries its rules', () => {
  // Wiring is a source fact: dist/css/main.css is flattened by
  // scripts/css-bundle.js and then minified by scripts/optimize.js, so an
  // @import line is not in the shipped file. Asserting on one here passed
  // while a path comment survived the bundler and died under cssnano.
  const source = fs.readFileSync(path.join(root, 'css/main.css'), 'utf8');
  assert.ok(
    source.includes('components/custom-cursor.css'),
    'source css/main.css must import components/custom-cursor.css'
  );
  const built = read('css/main.css');
  assert.match(built, /\.custom-cursor\b/, 'built css/main.css must contain the cursor rules');
});

test('every page wires custom-cursor.js and lazy-loads it through the built shell bundle', () => {
  // Source HTML pages keep individual <script defer> tags for local dev/tests;
  // built HTML pages load /js/shell.bundle.js, which lazy-loads
  // /js/components/custom-cursor.js on first fine-pointer mousemove.
  assert.ok(PAGES.length >= 12, 'page list must stay comprehensive');
  const bundlePath = path.join(dist, 'js/shell.bundle.js');
  assert.ok(fs.existsSync(bundlePath), 'dist/js/shell.bundle.js must exist');
  const bundle = read('js/shell.bundle.js');
  assert.match(
    bundle,
    /custom-cursor\.js/,
    'built dist/js/shell.bundle.js must carry the lazy loader for custom-cursor.js'
  );
  assert.doesNotMatch(
    bundle,
    /cursor-follower/,
    'built dist/js/shell.bundle.js must not eagerly bundle custom-cursor.js'
  );
  const cursorAsset = read('js/components/custom-cursor.js');
  assert.match(cursorAsset, /\bcustomCursor\b/, 'dist/js/components/custom-cursor.js must expose customCursor');
  assert.match(cursorAsset, /\bsetCursorState\b/, 'dist/js/components/custom-cursor.js must expose setCursorState');

  for (const page of PAGES) {
    const sourceHtml = fs.readFileSync(path.join(root, page), 'utf8');
    assert.ok(
      sourceHtml.includes('/js/components/custom-cursor.js'),
      `source ${page} must include /js/components/custom-cursor.js`
    );
    assert.ok(fs.existsSync(path.join(dist, page)), `${page} must be shipped in dist/`);
    const builtHtml = read(page);
    assert.ok(
      builtHtml.includes('/js/shell.bundle.js'),
      `built ${page} must load /js/shell.bundle.js`
    );
  }
});

function createCursorEnv(options = {}) {
  const {
    finePointer = true,
    reducedMotion = false,
    touch = false,
    maxTouchPoints = 0,
    hasRequestIdleCallback = false,
    body = [
      '<main>',
      '  <a id="nav-link" href="/projects"><span>Projects</span></a>',
      '  <button id="action-btn" type="button">Run</button>',
      '  <input id="email-input" type="email" />',
      '  <p id="plain-text">Plain copy</p>',
      '</main>'
    ].join('\n')
  } = options;

  const window = new Window({ url: 'https://jayptl.me/', innerWidth: 1280, innerHeight: 800 });
  const document = window.document;
  document.body.innerHTML = body;

  if (touch) {
    Object.defineProperty(window, 'ontouchstart', { value: () => {}, configurable: true });
  } else {
    try { delete window.ontouchstart; } catch { /* noop */ }
  }
  Object.defineProperty(window.navigator, 'maxTouchPoints', {
    value: touch ? Math.max(1, maxTouchPoints) : maxTouchPoints,
    configurable: true
  });

  window.matchMedia = (query) => {
    let matches = false;
    if (query === '(pointer: fine)') matches = finePointer;
    if (query === '(prefers-reduced-motion: reduce)') matches = reducedMotion;
    return {
      matches,
      media: query,
      addEventListener() {},
      removeEventListener() {}
    };
  };

  // Track listeners registered on window and document.
  const trackedListeners = { window: new Map(), document: new Map() };
  const wrapListenerTarget = (target, bucket) => {
    const origAdd = target.addEventListener.bind(target);
    const origRemove = target.removeEventListener.bind(target);
    target.addEventListener = (type, listener, opts) => {
      if (!bucket.has(type)) bucket.set(type, new Set());
      bucket.get(type).add(listener);
      return origAdd(type, listener, opts);
    };
    target.removeEventListener = (type, listener, opts) => {
      bucket.get(type)?.delete(listener);
      return origRemove(type, listener, opts);
    };
  };
  wrapListenerTarget(window, trackedListeners.window);
  wrapListenerTarget(document, trackedListeners.document);

  // Deterministic timers & rAF without node:test mock.timers (which hangs happy-dom).
  let nextTimerId = 1;
  const activeTimeouts = new Map();
  const clearedTimeouts = [];
  const fakeSetTimeout = (fn, delay = 0) => {
    const id = nextTimerId++;
    activeTimeouts.set(id, { id, fn, delay });
    return id;
  };
  const fakeClearTimeout = (id) => {
    if (activeTimeouts.delete(id)) {
      clearedTimeouts.push(id);
    }
  };
  window.setTimeout = fakeSetTimeout;
  window.clearTimeout = fakeClearTimeout;

  let nextIdleId = 1;
  const activeIdleCallbacks = new Map();
  const cancelledIdleCallbacks = [];
  if (hasRequestIdleCallback) {
    window.requestIdleCallback = (fn, opts) => {
      const id = nextIdleId++;
      activeIdleCallbacks.set(id, { id, fn, opts });
      return id;
    };
    window.cancelIdleCallback = (id) => {
      if (activeIdleCallbacks.delete(id)) {
        cancelledIdleCallbacks.push(id);
      }
    };
  } else {
    delete window.requestIdleCallback;
    delete window.cancelIdleCallback;
  }

  let nextRafId = 1;
  const activeRafs = new Map();
  const fakeRaf = (fn) => {
    const id = nextRafId++;
    activeRafs.set(id, fn);
    return id;
  };
  const fakeCancelRaf = (id) => {
    activeRafs.delete(id);
  };
  window.requestAnimationFrame = fakeRaf;
  window.cancelAnimationFrame = fakeCancelRaf;

  const flushRaf = () => {
    const entries = [...activeRafs.entries()];
    activeRafs.clear();
    for (const [, fn] of entries) fn(16);
  };

  const runTimeouts = (predicate = () => true) => {
    const entries = [...activeTimeouts.values()].filter(predicate);
    for (const entry of entries) {
      if (activeTimeouts.delete(entry.id)) {
        entry.fn();
      }
    }
  };

  const runIdleCallbacks = () => {
    const entries = [...activeIdleCallbacks.values()];
    activeIdleCallbacks.clear();
    for (const entry of entries) {
      entry.fn({ didTimeout: true, timeRemaining: () => 0 });
    }
  };

  const listenerCount = (targetName, type) => {
    const bucket = trackedListeners[targetName];
    if (type) return bucket.get(type)?.size || 0;
    let total = 0;
    for (const set of bucket.values()) total += set.size;
    return total;
  };

  const runner = new Function(
    'window',
    'document',
    'navigator',
    'Element',
    'Event',
    'MouseEvent',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'setTimeout',
    'clearTimeout',
    cursorSource
  );
  runner(
    window,
    document,
    window.navigator,
    window.Element,
    window.Event,
    window.MouseEvent,
    fakeRaf,
    fakeCancelRaf,
    fakeSetTimeout,
    fakeClearTimeout
  );

  const moveMouse = (clientX = 200, clientY = 150) => {
    window.dispatchEvent(new window.MouseEvent('mousemove', { clientX, clientY, bubbles: true }));
  };

  return {
    window,
    document,
    activeTimeouts,
    clearedTimeouts,
    activeIdleCallbacks,
    cancelledIdleCallbacks,
    activeRafs,
    flushRaf,
    runTimeouts,
    runIdleCallbacks,
    listenerCount,
    moveMouse
  };
}

test('custom-cursor: negative controls skip touch, coarse-pointer, and reduced-motion environments', () => {
  const cases = [
    { name: 'ontouchstart touch device', opts: { touch: true, finePointer: true, reducedMotion: false } },
    { name: 'maxTouchPoints > 0', opts: { touch: false, maxTouchPoints: 2, finePointer: true, reducedMotion: false } },
    { name: 'coarse pointer', opts: { touch: false, finePointer: false, reducedMotion: false } },
    { name: 'prefers-reduced-motion: reduce', opts: { touch: false, finePointer: true, reducedMotion: true } }
  ];

  for (const { name, opts } of cases) {
    const env = createCursorEnv(opts);
    assert.equal(env.window.customCursor, undefined, `${name} must not create window.customCursor`);
    assert.equal(env.window.setCursorState, undefined, `${name} must not expose setCursorState`);
    env.moveMouse(100, 100);
    assert.equal(env.document.querySelectorAll('.custom-cursor, .cursor-follower').length, 0, `${name} must not append cursor DOM nodes`);
    assert.equal(env.listenerCount('window'), 0, `${name} must not register window listeners`);
    assert.equal(env.listenerCount('document'), 0, `${name} must not register document listeners`);
  }
});

test('custom-cursor: setState preserves loading, disabled, error, and success classes and clears on reset', (t) => {
  const env = createCursorEnv();
  t.after(() => env.window.customCursor?.destroy());

  env.moveMouse(120, 80);
  const cursorEl = env.window.customCursor.cursor;
  assert.ok(cursorEl, 'first mousemove creates cursor element');

  for (const state of ['loading', 'disabled', 'error', 'success']) {
    env.window.setCursorState(state);
    assert.ok(
      cursorEl.classList.contains(state),
      `setCursorState('${state}') must keep '${state}' class after updateCursorClasses()`
    );
  }

  // hide() must hide the cursor while preserving the status state for show()
  env.window.setCursorState('loading');
  env.window.customCursor.hide();
  assert.ok(cursorEl.classList.contains('hidden'), 'hide() must add hidden class');
  assert.equal(cursorEl.classList.contains('loading'), false, 'hidden cursor must not carry loading class while hidden');

  env.window.customCursor.show();
  assert.equal(cursorEl.classList.contains('hidden'), false, 'show() must remove hidden class');
  assert.ok(cursorEl.classList.contains('loading'), 'show() must restore active loading state');

  // Interactive/default/empty states must clear the stored status state
  for (const resetState of ['hover', 'click', 'text', 'default', '']) {
    env.window.setCursorState('error');
    assert.ok(cursorEl.classList.contains('error'));
    env.window.setCursorState(resetState);
    assert.equal(
      cursorEl.classList.contains('error'),
      false,
      `setCursorState('${resetState}') must clear previous status state`
    );
  }
});

test('custom-cursor: destroy removes window resize listener and stops resize handling', (t) => {
  const env = createCursorEnv();
  t.after(() => env.window.customCursor?.destroy());

  env.moveMouse(100, 100);
  assert.equal(env.listenerCount('window', 'resize'), 1, 'active cursor registers one window resize listener');

  env.window.customCursor.destroy();
  assert.equal(env.listenerCount('window', 'resize'), 0, 'destroy() must remove window resize listener');
});

test('custom-cursor: destroy before first mousemove disarms onFirstMove and is idempotent', () => {
  const env = createCursorEnv();
  assert.equal(env.window.customCursor.cursor, null, 'cursor DOM is deferred before first mousemove');
  assert.equal(env.listenerCount('window', 'mousemove'), 1, 'onFirstMove listener is armed on window');

  env.window.customCursor.destroy();
  env.window.customCursor.destroy(); // idempotent second call

  assert.equal(env.listenerCount('window'), 0, 'destroy() before first move leaves zero window listeners');
  assert.equal(env.listenerCount('document'), 0, 'destroy() before first move leaves zero document listeners');

  // Subsequent mousemove must not recreate orphan cursor nodes
  env.moveMouse(320, 240);
  assert.equal(env.window.customCursor.cursor, null, 'post-teardown mousemove must not recreate cursor');
  assert.equal(env.window.customCursor.follower, null, 'post-teardown mousemove must not recreate follower');
  assert.equal(
    env.document.querySelectorAll('.custom-cursor, .cursor-follower').length,
    0,
    'post-teardown mousemove must append zero orphan cursor nodes'
  );
});

test('custom-cursor: setTimeout idle fallback is cancelled via clearTimeout on first mousemove and destroy', (t) => {
  // Case 1: first mousemove cancels the 1800ms setTimeout fallback
  const env1 = createCursorEnv({ hasRequestIdleCallback: false });
  t.after(() => env1.window.customCursor?.destroy());

  const idleTimers1 = [...env1.activeTimeouts.values()].filter((entry) => entry.delay === 1800);
  assert.equal(idleTimers1.length, 1, 'init() schedules 1800ms setTimeout idle fallback when requestIdleCallback is absent');
  const idleTimerId = idleTimers1[0].id;

  env1.moveMouse(150, 120);
  assert.equal(
    env1.activeTimeouts.has(idleTimerId),
    false,
    'first mousemove must cancel the 1800ms setTimeout idle fallback'
  );
  assert.ok(
    env1.clearedTimeouts.includes(idleTimerId),
    'first mousemove must call clearTimeout on the idle fallback timer ID'
  );

  // Case 2: destroy() before first mousemove cancels the 1800ms setTimeout fallback
  const env2 = createCursorEnv({ hasRequestIdleCallback: false });
  const idleTimers2 = [...env2.activeTimeouts.values()].filter((entry) => entry.delay === 1800);
  assert.equal(idleTimers2.length, 1);
  env2.window.customCursor.destroy();
  assert.equal(env2.activeTimeouts.has(idleTimers2[0].id), false, 'destroy() must cancel setTimeout idle fallback');

  // Case 3: requestIdleCallback is cancelled via cancelIdleCallback when present
  const env3 = createCursorEnv({ hasRequestIdleCallback: true });
  t.after(() => env3.window.customCursor?.destroy());
  assert.equal(env3.activeIdleCallbacks.size, 1, 'init() schedules requestIdleCallback when available');
  env3.moveMouse(50, 60);
  assert.equal(env3.activeIdleCallbacks.size, 0, 'first mousemove must cancel requestIdleCallback');
  assert.equal(env3.cancelledIdleCallbacks.length, 1, 'cancelIdleCallback must be invoked');

  // Case 4: idle fallback creates cursor elements (without starting rAF loop) if no mousemove happened
  const env4 = createCursorEnv({ hasRequestIdleCallback: false });
  t.after(() => env4.window.customCursor?.destroy());
  env4.runTimeouts((entry) => entry.delay === 1800);
  assert.ok(env4.window.customCursor.cursor, 'idle fallback creates cursor element when no mousemove occurs');
  assert.ok(env4.window.customCursor.follower, 'idle fallback creates follower element when no mousemove occurs');
  assert.equal(env4.window.customCursor.loopRunning, false, 'idle fallback must not start the animation loop');
});

test('custom-cursor: interactive hover, text focus, click ripple reuse, visibility, and full destroy cleanup', (t) => {
  const env = createCursorEnv();
  t.after(() => env.window.customCursor?.destroy());

  env.moveMouse(200, 150);
  const { cursor, follower } = env.window.customCursor;
  assert.ok(cursor && follower);
  assert.equal(cursor.style.getPropertyValue('--cx'), '200.0px');
  assert.equal(cursor.style.getPropertyValue('--cy'), '150.0px');

  // Interactive hover (nested child inside <a>)
  const linkSpan = env.document.querySelector('#nav-link span');
  linkSpan.dispatchEvent(new env.window.MouseEvent('mouseover', { bubbles: true }));
  env.flushRaf();
  assert.ok(cursor.classList.contains('hover'), 'hovering interactive descendant adds hover class');
  assert.ok(follower.classList.contains('hover'), 'follower mirrors hover class');

  // Plain element clears hover
  const plain = env.document.getElementById('plain-text');
  plain.dispatchEvent(new env.window.MouseEvent('mouseover', { bubbles: true }));
  env.flushRaf();
  assert.equal(cursor.classList.contains('hover'), false, 'hovering plain element clears hover class');

  // Keyboard focusin / focusout on text input toggles text mode
  const emailInput = env.document.getElementById('email-input');
  emailInput.dispatchEvent(new env.window.Event('focusin', { bubbles: true }));
  assert.ok(cursor.classList.contains('text'), 'focusin on email input enables text mode');
  emailInput.dispatchEvent(new env.window.Event('focusout', { bubbles: true }));
  assert.equal(cursor.classList.contains('text'), false, 'focusout on email input clears text mode');

  // mousedown / mouseup toggles click state
  env.document.dispatchEvent(new env.window.MouseEvent('mousedown', { bubbles: true }));
  assert.ok(cursor.classList.contains('click'), 'mousedown enables click class');
  env.document.dispatchEvent(new env.window.MouseEvent('mouseup', { bubbles: true }));
  assert.equal(cursor.classList.contains('click'), false, 'mouseup clears click class');

  // Click ripple creates and reuses a single DOM node
  env.document.dispatchEvent(new env.window.MouseEvent('click', { clientX: 45, clientY: 90, bubbles: true }));
  const firstRipple = env.document.querySelector('.cursor-ripple');
  assert.ok(firstRipple, 'click creates .cursor-ripple');
  assert.equal(firstRipple.style.getPropertyValue('--cx'), '45px');
  assert.equal(firstRipple.style.getPropertyValue('--cy'), '90px');
  assert.ok(firstRipple.classList.contains('play'));

  env.document.dispatchEvent(new env.window.MouseEvent('click', { clientX: 310, clientY: 220, bubbles: true }));
  const ripples = env.document.querySelectorAll('.cursor-ripple');
  assert.equal(ripples.length, 1, 'repeated clicks reuse a single .cursor-ripple node');
  assert.equal(ripples[0], firstRipple, 'reused ripple is the same DOM node');
  assert.equal(firstRipple.style.getPropertyValue('--cx'), '310px');
  assert.equal(firstRipple.style.getPropertyValue('--cy'), '220px');

  // Visibility toggling
  env.window.customCursor.hide();
  assert.ok(cursor.classList.contains('hidden') && follower.classList.contains('hidden'));
  env.window.customCursor.show();
  assert.equal(cursor.classList.contains('hidden'), false);
  assert.equal(follower.classList.contains('hidden'), false);

  // Full destroy removes all listeners, timers, rAF, and DOM nodes
  env.window.customCursor.destroy();
  assert.equal(env.listenerCount('window'), 0, 'destroy() removes all window listeners');
  assert.equal(env.listenerCount('document'), 0, 'destroy() removes all document listeners');
  assert.equal(env.document.querySelectorAll('.custom-cursor, .cursor-follower, .cursor-ripple').length, 0, 'destroy() removes all cursor DOM nodes');
  assert.equal(env.activeRafs.size, 0, 'destroy() cancels active rAF');
  assert.equal(env.activeTimeouts.size, 0, 'destroy() clears all pending timeouts');
});
