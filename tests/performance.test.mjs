import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const performanceSource = fs.readFileSync(path.join(root, 'js/performance.js'), 'utf8');

function createPerformanceEnv({ html = '', readyState = 'complete' } = {}) {
  const window = new Window({ url: 'https://jayptl.me/' });
  const document = window.document;
  document.body.innerHTML = html;

  Object.defineProperty(document, 'readyState', {
    configurable: true,
    get: () => readyState
  });

  const observers = [];
  class FakeIntersectionObserver {
    constructor(callback) {
      this.callback = callback;
      this.observed = [];
      this.unobserved = [];
      observers.push(this);
    }
    observe(el) {
      this.observed.push(el);
    }
    unobserve(el) {
      this.unobserved.push(el);
    }
    trigger(entries) {
      this.callback(entries, this);
    }
  }

  const rafQueue = [];
  const fakeRaf = (cb) => {
    rafQueue.push(cb);
    return rafQueue.length;
  };

  const scrollListeners = [];
  const origAddEventListener = window.addEventListener.bind(window);
  window.addEventListener = (type, listener, options) => {
    if (type === 'scroll') {
      scrollListeners.push({ listener, options });
    }
    return origAddEventListener(type, listener, options);
  };

  const runScript = () => {
    const fn = new Function(
      'window',
      'document',
      'IntersectionObserver',
      'requestAnimationFrame',
      performanceSource
    );
    fn(window, document, FakeIntersectionObserver, fakeRaf);
  };

  return {
    window,
    document,
    observers,
    rafQueue,
    scrollListeners,
    runScript,
    close: () => window.happyDOM.close()
  };
}

test('performance.js: setupLazyLoading swaps data-src to src, removes data-src, and unobserves intersecting images', (t) => {
  const env = createPerformanceEnv({
    html: '<img id="hero" data-src="/assets/hero.webp" alt="hero"><img id="thumb" data-src="/assets/thumb.webp" alt="thumb">'
  });
  t.after(() => env.close());

  env.runScript();

  assert.equal(env.observers.length, 1, 'one IntersectionObserver should be created');
  const observer = env.observers[0];
  const hero = env.document.getElementById('hero');
  const thumb = env.document.getElementById('thumb');
  assert.deepEqual(observer.observed, [hero, thumb]);

  observer.trigger([{ isIntersecting: true, target: hero }]);

  assert.equal(hero.getAttribute('src'), '/assets/hero.webp');
  assert.equal(hero.hasAttribute('data-src'), false, 'data-src should be removed after swap');
  assert.deepEqual(observer.unobserved, [hero], 'loaded image should be unobserved');

  // Unrelated second image remains untouched until it intersects.
  assert.equal(thumb.getAttribute('data-src'), '/assets/thumb.webp');
  assert.equal(thumb.getAttribute('src'), null);
});

test('performance.js, negative control: non-intersecting images keep data-src intact and stay observed', (t) => {
  const env = createPerformanceEnv({
    html: '<img id="offscreen" data-src="/assets/offscreen.webp" alt="offscreen">'
  });
  t.after(() => env.close());

  env.runScript();

  assert.equal(env.observers.length, 1);
  const observer = env.observers[0];
  const img = env.document.getElementById('offscreen');

  observer.trigger([{ isIntersecting: false, target: img }]);

  assert.equal(img.getAttribute('data-src'), '/assets/offscreen.webp', 'data-src must remain intact');
  assert.equal(img.getAttribute('src'), null, 'src must not be set for non-intersecting image');
  assert.deepEqual(observer.unobserved, [], 'non-intersecting image must not be unobserved');
});

test('performance.js: setupLazyLoading skips IntersectionObserver when no data-src images exist and defers init while loading', (t) => {
  const env = createPerformanceEnv({
    html: '<img id="eager" src="/assets/eager.webp" alt="eager">',
    readyState: 'loading'
  });
  t.after(() => env.close());

  env.runScript();
  assert.equal(env.scrollListeners.length, 0, 'should wait for DOMContentLoaded when readyState is loading');

  env.document.dispatchEvent(new env.window.Event('DOMContentLoaded'));
  assert.equal(env.observers.length, 0, 'no IntersectionObserver when no img[data-src] exists');
  assert.equal(env.scrollListeners.length, 1, 'scroll listener should register on DOMContentLoaded');
});

test('performance.js: optimizeScrollPerformance registers passive scroll listener and coalesces burst scrolls into one rAF', (t) => {
  const env = createPerformanceEnv();
  t.after(() => env.close());

  env.runScript();

  assert.equal(env.scrollListeners.length, 1, 'one scroll listener should be registered');
  assert.deepEqual(env.scrollListeners[0].options, { passive: true }, 'scroll listener must be passive');

  // Fire a burst of 5 scroll events before the frame runs.
  for (let i = 0; i < 5; i += 1) {
    env.window.dispatchEvent(new env.window.Event('scroll'));
  }
  assert.equal(env.rafQueue.length, 1, 'burst scroll events must coalesce into one requestAnimationFrame');

  // Flush the queued frame; ticking resets so the next scroll schedules a new rAF.
  const firstFrame = env.rafQueue.shift();
  firstFrame();

  env.window.dispatchEvent(new env.window.Event('scroll'));
  env.window.dispatchEvent(new env.window.Event('scroll'));
  assert.equal(env.rafQueue.length, 1, 'next burst after frame flush schedules exactly one new rAF');
});
