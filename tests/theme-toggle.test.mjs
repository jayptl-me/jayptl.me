// Regression tests for theme startup and no-op transition guards in
// js/components/theme-toggle.js when loaded without js/main.js (subpages)
// and alongside js/main.js (homepage).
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
  'IntersectionObserver', 'MutationObserver', 'DOMParser', 'Event',
  'CustomEvent', 'MouseEvent', 'Element', 'HTMLElement', 'Node', 'Image',
  'localStorage', 'fetch', 'setTimeout', 'clearTimeout', 'setInterval',
  'clearInterval'
];

function createEnv({
  distHtml = 'dist/pages/about.html',
  url = 'https://jayptl.me/about',
  prefersDark = false,
  reducedMotion = false
} = {}) {
  const window = new Window({ url, innerWidth: 1280, innerHeight: 800 });
  const document = window.document;

  const htmlPath = path.join(root, distHtml);
  assert.ok(fs.existsSync(htmlPath), `built page missing: ${distHtml}`);
  const html = fs.readFileSync(htmlPath, 'utf8');
  document.documentElement.innerHTML = new window.DOMParser()
    .parseFromString(html, 'text/html').documentElement.innerHTML;

  let currentPrefersDark = prefersDark;
  let currentReducedMotion = reducedMotion;
  const darkListeners = [];

  window.matchMedia = (query) => {
    const isDarkQuery = query.includes('prefers-color-scheme: dark');
    const isReduceQuery = query.includes('prefers-reduced-motion: reduce');
    return {
      get matches() {
        if (isDarkQuery) return currentPrefersDark;
        if (isReduceQuery) return currentReducedMotion;
        return query.includes('pointer: fine') || query.includes('hover: hover');
      },
      media: query,
      onchange: null,
      addListener(fn) {
        if (isDarkQuery && typeof fn === 'function') darkListeners.push(fn);
      },
      removeListener() {},
      addEventListener(type, fn) {
        if (type === 'change' && isDarkQuery && typeof fn === 'function') {
          darkListeners.push(fn);
        }
      },
      removeEventListener() {},
      dispatchEvent: () => false
    };
  };

  window.setTimeout = setTimeout;
  window.clearTimeout = clearTimeout;
  window.setInterval = setInterval;
  window.clearInterval = clearInterval;
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.cancelAnimationFrame = () => {};
  window.scrollTo = () => {};

  const metrics = {
    startViewTransitionCalls: 0,
    toggleRectCalls: 0,
    transitioningAddedCount: 0,
    animateCalls: 0
  };

  let finishCurrentTransition = null;
  document.startViewTransition = (cb) => {
    metrics.startViewTransitionCalls += 1;
    if (document.documentElement.classList.contains('theme-transitioning')) {
      metrics.transitioningAddedCount += 1;
    }
    cb();
    let resolveFinished;
    const finished = new Promise((resolve) => { resolveFinished = resolve; });
    finishCurrentTransition = resolveFinished;
    return {
      ready: Promise.resolve(),
      finished
    };
  };

  document.documentElement.animate = () => {
    metrics.animateCalls += 1;
    return {};
  };

  const origRect = window.Element.prototype.getBoundingClientRect;
  window.Element.prototype.getBoundingClientRect = function (...args) {
    if (this.classList && this.classList.contains('theme-toggle')) {
      metrics.toggleRectCalls += 1;
    }
    return origRect.apply(this, args);
  };

  const args = GLOBALS.map((name) => {
    const value = window[name];
    return typeof value === 'function' && !/^[A-Z]/.test(name) ? value.bind(window) : value;
  });

  const run = (rel) => new Function(...GLOBALS, src(rel))(...args);
  run('js/components/site-motion.js');
  const ready = () => document.dispatchEvent(new window.Event('DOMContentLoaded'));
  const emitOsThemeChange = (dark) => {
    currentPrefersDark = dark;
    for (const fn of darkListeners) {
      fn({ matches: dark, media: '(prefers-color-scheme: dark)' });
    }
  };
  const setReducedMotion = (val) => { currentReducedMotion = val; };
  const finishTransition = async () => {
    if (finishCurrentTransition) {
      finishCurrentTransition();
      finishCurrentTransition = null;
    }
    await Promise.resolve();
    await Promise.resolve();
  };

  return {
    window,
    document,
    metrics,
    run,
    ready,
    emitOsThemeChange,
    setReducedMotion,
    finishTransition
  };
}

test('theme-toggle subpage startup: zero view transitions and zero forced layout calls on DOMContentLoaded', () => {
  const env = createEnv({ distHtml: 'dist/pages/about.html', prefersDark: false });

  env.run('js/theme-detection.js');
  env.run('js/components/navbar.js');
  env.run('js/components/theme-toggle.js');

  const toggleBtn = env.document.querySelector('.theme-toggle');
  assert.ok(toggleBtn, 'navbar renders .theme-toggle before theme-toggle initializes');

  let themeChangeEvents = 0;
  env.window.addEventListener('themechange', () => { themeChangeEvents += 1; });

  env.ready();

  assert.equal(env.metrics.startViewTransitionCalls, 0, 'no startViewTransition on startup');
  assert.equal(env.metrics.toggleRectCalls, 0, 'no toggleBtn.getBoundingClientRect() on startup');
  assert.equal(env.document.documentElement.classList.contains('theme-transitioning'), false, 'no theme-transitioning class on startup');
  assert.equal(env.document.documentElement.getAttribute('data-theme'), 'light');
  assert.equal(env.document.documentElement.style.colorScheme, 'light');
  assert.equal(toggleBtn.getAttribute('aria-pressed'), 'false');
  assert.ok(themeChangeEvents >= 1, 'setDOMTheme still dispatches themechange on startup');
});

test('theme-toggle fallback init: passes { animate: false } even if data-theme is unset before DOMContentLoaded', () => {
  const env = createEnv({ distHtml: 'dist/pages/about.html', prefersDark: true });

  env.run('js/components/navbar.js');
  env.run('js/components/theme-toggle.js');

  // Remove data-theme right before DOMContentLoaded so data-theme !== initial;
  // only { animate: false } on manager.applyTheme(initial, { animate: false })
  // prevents a startup view transition here.
  env.document.documentElement.removeAttribute('data-theme');
  env.ready();

  assert.equal(env.metrics.startViewTransitionCalls, 0, 'fallback startup must pass { animate: false }');
  assert.equal(env.metrics.toggleRectCalls, 0, 'fallback startup must not measure toggle button');
  assert.equal(env.document.documentElement.getAttribute('data-theme'), 'dark');
  assert.equal(env.document.documentElement.style.colorScheme, 'dark');
  assert.equal(env.document.querySelector('.theme-toggle').getAttribute('aria-pressed'), 'true');
});

test('theme-toggle no-op applyTheme: skips view transition and layout read while preserving setDOMTheme()', () => {
  const env = createEnv({ distHtml: 'dist/pages/about.html', prefersDark: false });

  env.run('js/theme-detection.js');
  env.run('js/components/navbar.js');
  env.run('js/components/theme-toggle.js');
  env.ready();

  const received = [];
  env.window.addEventListener('themechange', (e) => { received.push(e.detail.theme); });

  const current = env.window.themeManager.getCurrentTheme();
  env.window.themeManager.applyTheme(current);

  assert.equal(env.metrics.startViewTransitionCalls, 0, 'no-op applyTheme must not call startViewTransition');
  assert.equal(env.metrics.toggleRectCalls, 0, 'no-op applyTheme must not call getBoundingClientRect');
  assert.equal(env.document.documentElement.classList.contains('theme-transitioning'), false);
  assert.equal(env.document.documentElement.getAttribute('data-theme'), current);
  assert.equal(env.document.documentElement.style.colorScheme, current);
  assert.deepEqual(received, [current], 'no-op applyTheme still runs setDOMTheme and dispatches themechange');

  // Matching OS mediaQuery change also skips transition work
  env.emitOsThemeChange(false);
  assert.equal(env.metrics.startViewTransitionCalls, 0, 'no-op OS theme change must not call startViewTransition');
  assert.equal(env.metrics.toggleRectCalls, 0, 'no-op OS theme change must not call getBoundingClientRect');
});

test('theme-toggle manual click: runs view transition, updates DOM/ARIA, and persists on subpage', async () => {
  const env = createEnv({ distHtml: 'dist/pages/about.html', prefersDark: false });

  env.run('js/theme-detection.js');
  env.run('js/components/navbar.js');
  env.run('js/components/theme-toggle.js');
  env.ready();

  const toggleBtn = env.document.querySelector('.theme-toggle');
  assert.ok(toggleBtn);
  assert.equal(env.document.documentElement.getAttribute('data-theme'), 'light');

  toggleBtn.dispatchEvent(new env.window.MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    clientX: 480,
    clientY: 36
  }));

  assert.equal(env.metrics.startViewTransitionCalls, 1, 'manual click runs startViewTransition once');
  assert.equal(env.document.documentElement.getAttribute('data-theme'), 'dark');
  assert.equal(env.document.documentElement.style.colorScheme, 'dark');
  assert.equal(toggleBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(env.window.localStorage.getItem('user-theme-preference'), 'dark');
  assert.ok(env.document.cookie.includes('preferred-theme=dark'), 'persists theme cookie');
  assert.equal(env.document.documentElement.classList.contains('theme-transitioning'), true);

  await env.finishTransition();
  assert.equal(env.document.documentElement.classList.contains('theme-transitioning'), false, 'removes theme-transitioning after finish');
  assert.equal(env.metrics.animateCalls, 1, 'runs clip-path reveal animation');
});

test('theme-toggle manual click: preserves full toggle behavior on homepage with js/main.js', async () => {
  const env = createEnv({ distHtml: 'dist/index.html', url: 'https://jayptl.me/', prefersDark: false });

  env.run('js/theme-detection.js');
  env.run('js/main.js');
  env.run('js/components/navbar.js');
  env.run('js/components/theme-toggle.js');
  env.ready();

  assert.equal(env.metrics.startViewTransitionCalls, 0, 'homepage startup runs 0 view transitions');

  const toggleBtn = env.document.querySelector('.theme-toggle');
  assert.ok(toggleBtn);

  toggleBtn.dispatchEvent(new env.window.MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    clientX: 520,
    clientY: 36
  }));

  assert.equal(env.metrics.startViewTransitionCalls, 1, 'homepage click runs startViewTransition once');
  assert.equal(env.document.documentElement.getAttribute('data-theme'), 'dark');
  assert.equal(toggleBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(env.window.localStorage.getItem('user-theme-preference'), 'dark');
  assert.ok(env.document.cookie.includes('preferred-theme=dark'));

  await env.finishTransition();
  assert.equal(env.document.documentElement.classList.contains('theme-transitioning'), false);
});

test('theme-toggle OS preference change: animates real theme change when reduced motion is off and skips when on', async () => {
  const env = createEnv({ distHtml: 'dist/pages/about.html', prefersDark: false });

  env.run('js/theme-detection.js');
  env.run('js/components/navbar.js');
  env.run('js/components/theme-toggle.js');
  env.ready();

  env.emitOsThemeChange(true);
  assert.equal(env.document.documentElement.getAttribute('data-theme'), 'dark');
  assert.equal(env.metrics.startViewTransitionCalls, 1, 'real OS theme change animates when reduced motion is off');
  await env.finishTransition();

  env.setReducedMotion(true);
  env.emitOsThemeChange(false);
  assert.equal(env.document.documentElement.getAttribute('data-theme'), 'light');
  assert.equal(env.metrics.startViewTransitionCalls, 1, 'reduced motion skips startViewTransition on OS change');
});
