import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const transitionSrc = fs.readFileSync(path.join(root, 'js/components/page-transition.js'), 'utf8');

function setup(options = {}) {
  const window = new Window({
    url: options.url || 'https://jayptl.me/about',
    settings: {
      navigation: {
        disableMainFrameNavigation: true,
        disableChildFrameNavigation: true,
        disableFallbackToSetURL: true
      }
    }
  });
  const document = window.document;
  document.body.innerHTML = options.bodyHtml != null
    ? options.bodyHtml
    : '<div id="ptVeil" class="pt-veil"></div><main><section>One</section><section>Two</section><a id="homeLink" href="/">Home</a><a id="otherLink" href="/projects">Projects</a></main><footer class="site-footer">Footer</footer>';

  const assigned = [];
  const locationProxy = new Proxy(window.location, {
    get(target, prop) {
      if (prop === 'assign') return (url) => { assigned.push(url); };
      const value = Reflect.get(target, prop);
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });

  const reducedMotion = Boolean(options.reducedMotion);
  window.matchMedia = (query) => ({
    matches: reducedMotion && query === '(prefers-reduced-motion: reduce)',
    media: query
  });

  if (options.pixelSwap) window.PixelSwap = options.pixelSwap;
  if (options.pageRouter) window.PageRouter = options.pageRouter;

  let readyState = options.readyState || 'complete';
  const documentProxy = options.readyState
    ? new Proxy(document, {
        get(target, prop) {
          if (prop === 'readyState') return readyState;
          const value = Reflect.get(target, prop);
          return typeof value === 'function' ? value.bind(target) : value;
        }
      })
    : document;

  const timers = new Map();
  let nextTimerId = 1;
  const setTimeoutStub = options.manualTimers
    ? (fn, ms) => {
        const id = nextTimerId++;
        timers.set(id, { fn, ms });
        return id;
      }
    : (options.setTimeout || setTimeout);
  const clearTimeoutStub = options.manualTimers
    ? (id) => { timers.delete(id); }
    : (options.clearTimeout || clearTimeout);

  const windowProxy = new Proxy(window, {
    get(target, prop) {
      if (prop === 'location') return locationProxy;
      const value = Reflect.get(target, prop);
      return typeof value === 'function' ? value.bind(target) : value;
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    }
  });

  const run = new Function('window', 'document', 'setTimeout', 'clearTimeout', transitionSrc);
  run(windowProxy, documentProxy, setTimeoutStub, clearTimeoutStub);

  return {
    window,
    document,
    assigned,
    timers,
    flushTimers: () => {
      const pending = Array.from(timers.entries());
      timers.clear();
      for (const [, entry] of pending) entry.fn();
    },
    setReadyState: (state) => { readyState = state; }
  };
}

// ---------------------------------------------------------------------------
// Bug 5 + negative control: bfcache pageshow resets navigating, cancels timers,
// and removes #ptVeil
// ---------------------------------------------------------------------------

test('transition bug 5: pageshow cancels exit timers, removes #ptVeil, and resets navigating so future clicks intercept', () => {
  const reveals = [];
  const { window, document, assigned, timers, flushTimers } = setup({
    manualTimers: true,
    pixelSwap: {
      dissolve: (_veil, opts) => opts.onComplete(),
      reveal: (_veil, opts) => { reveals.push(opts); }
    },
    pageRouter: {
      handles: (anchor) => anchor.getAttribute('href') !== '/'
    }
  });

  // First click on / (not handled by PageRouter -> handled by page-transition veil exit)
  const homeLink = document.getElementById('homeLink');
  const firstClick = new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  homeLink.dispatchEvent(firstClick);

  assert.equal(firstClick.defaultPrevented, true, 'first click must be intercepted');
  assert.equal(document.documentElement.classList.contains('pt-exiting'), true);
  assert.equal(document.documentElement.classList.contains('pt-covering'), true);
  assert.ok(document.getElementById('ptVeil'), 'exit veil must be present');
  assert.equal(reveals.length, 1);
  assert.ok(timers.size > 0, 'exit navigation timers should be scheduled');

  // Visitor returns via bfcache (pageshow fires)
  window.dispatchEvent(new window.Event('pageshow'));

  assert.equal(document.documentElement.classList.contains('pt-exiting'), false);
  assert.equal(document.documentElement.classList.contains('pt-covering'), false);
  assert.equal(Boolean(document.getElementById('ptVeil')), false, 'pageshow must remove #ptVeil');

  // Flushing any leftover timers or stale reveal callback must not navigate
  flushTimers();
  reveals[0].onComplete();
  assert.deepEqual(assigned, [], 'pending exit timers/callbacks must be cancelled on pageshow');

  // Subsequent click after bfcache restore must intercept normally
  const secondClick = new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  homeLink.dispatchEvent(secondClick);
  assert.equal(secondClick.defaultPrevented, true, 'click after pageshow must be intercepted');
  assert.equal(reveals.length, 2, 'second click must trigger a fresh reveal');
});

test('transition bug 5 negative control: second click during active exit before pageshow is still blocked', () => {
  const reveals = [];
  const { window, document } = setup({
    manualTimers: true,
    pixelSwap: {
      dissolve: (_veil, opts) => opts.onComplete(),
      reveal: (_veil, opts) => { reveals.push(opts); }
    },
    pageRouter: {
      handles: () => false
    }
  });

  const homeLink = document.getElementById('homeLink');
  const otherLink = document.getElementById('otherLink');

  const first = new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  homeLink.dispatchEvent(first);
  assert.equal(first.defaultPrevented, true);
  assert.equal(reveals.length, 1);

  const second = new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  otherLink.dispatchEvent(second);
  assert.equal(second.defaultPrevented, true, 'second fallback click must suppress native navigation');
  assert.equal(reveals.length, 1, 'must not trigger a second veil reveal');
});

// ---------------------------------------------------------------------------
// Core path coverage: revealEntry()
// ---------------------------------------------------------------------------

test('transition: revealEntry() marks items, dissolves veil via PixelSwap, stages pt-in, and cleans up on settle', () => {
  let dissolveOpts = null;
  const { document, flushTimers } = setup({
    manualTimers: true,
    pixelSwap: {
      dissolve: (_veil, opts) => { dissolveOpts = opts; }
    }
  });

  assert.ok(dissolveOpts, 'PixelSwap.dissolve must be invoked');
  assert.equal(dissolveOpts.pattern, 'center');
  assert.equal(document.documentElement.classList.contains('pt-entering'), true);
  assert.equal(document.documentElement.classList.contains('pt-uncovering'), true);

  const items = Array.from(document.querySelectorAll('.pt-item'));
  assert.equal(items.length, 5); // 2 sections + 2 anchors inside main + footer
  assert.equal(items[0].style.getPropertyValue('--pt-index'), '0');

  dissolveOpts.onComplete();
  assert.equal(document.getElementById('ptVeil'), null);
  assert.equal(document.documentElement.classList.contains('pt-entered'), true);
  assert.equal(document.documentElement.classList.contains('pt-uncovering'), false);

  flushTimers();
  assert.equal(items.every((el) => el.classList.contains('pt-in')), true);
});

test('transition: revealEntry() caps staged items at 24 and settles immediately when PixelSwap is missing or throws', () => {
  const manySections = Array.from({ length: 30 }, (_, i) => `<section>Item ${i}</section>`).join('');
  const { document } = setup({
    manualTimers: true,
    bodyHtml: `<div id="ptVeil"></div><main>${manySections}</main><footer class="site-footer">Footer</footer>`,
    pixelSwap: {
      dissolve: () => { throw new Error('boom'); }
    }
  });

  const items = document.querySelectorAll('.pt-item');
  assert.equal(items.length, 24, 'staged items must be capped at 24');
  assert.equal(document.querySelectorAll('.pt-in').length, 24);
  assert.equal(document.getElementById('ptVeil'), null);
  assert.equal(document.documentElement.classList.contains('pt-entered'), true);
});

test('transition: reduced-motion skips dissolve and disables exit interception', () => {
  let dissolveCalled = false;
  const { window, document } = setup({
    manualTimers: true,
    reducedMotion: true,
    pixelSwap: {
      dissolve: () => { dissolveCalled = true; },
      reveal: () => { throw new Error('must not reveal under reduced motion'); }
    }
  });

  assert.equal(dissolveCalled, false);
  assert.equal(document.documentElement.classList.contains('pt-entered'), true);
  assert.equal(document.getElementById('ptVeil'), null);

  const click = new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  document.getElementById('homeLink').dispatchEvent(click);
  assert.equal(click.defaultPrevented, false);
});

test('transition: homepage guard skips uncover choreography when #preloader or .text-reveal-container is present', () => {
  let dissolveCalled = false;
  const { document } = setup({
    manualTimers: true,
    bodyHtml: '<div id="ptVeil"></div><div id="preloader"></div><main><section>Hero</section></main>',
    pixelSwap: {
      dissolve: () => { dissolveCalled = true; }
    }
  });

  assert.equal(dissolveCalled, false);
  assert.equal(document.documentElement.classList.contains('pt-entered'), true);
  assert.equal(document.documentElement.classList.contains('pt-uncovering'), false);
  assert.equal(document.querySelectorAll('.pt-item').length, 0);
});

// ---------------------------------------------------------------------------
// Core path coverage: shouldIntercept(), bindExit(), PageRouter delegation
// ---------------------------------------------------------------------------

test('transition: shouldIntercept() and bindExit() ignore external, special, hash, and modified clicks', () => {
  const { window, document, assigned, flushTimers } = setup({
    url: 'https://jayptl.me/about?tab=1',
    manualTimers: true,
    bodyHtml:
      '<main>' +
      '<a id="ext" href="https://example.com/page">Ext</a>' +
      '<a id="blank" href="/projects" target="_blank">Blank</a>' +
      '<a id="dl" href="/file.zip" download>DL</a>' +
      '<a id="relExt" href="/projects" rel="external">RelExt</a>' +
      '<a id="hash" href="#bio">Hash</a>' +
      '<a id="sameHash" href="/about?tab=1#bio">SameHash</a>' +
      '<a id="ok" href="/projects">OK</a>' +
      '</main>'
  });

  for (const id of ['ext', 'blank', 'dl', 'relExt', 'hash', 'sameHash']) {
    const ev = new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    document.getElementById(id).dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, false, `${id} should not be intercepted`);
  }

  // Modifier keys and non-primary button on an otherwise valid link
  const okLink = document.getElementById('ok');
  for (const init of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
    const ev = new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
    okLink.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, false);
  }

  flushTimers();
  assert.deepEqual(assigned, []);
});

test('transition: bindExit() delegates to PageRouter.handles() and falls back when handles() is false or throws', () => {
  const { window, document, assigned, flushTimers } = setup({
    manualTimers: true,
    bodyHtml: '<main><a id="routed" href="/projects">Projects</a><a id="home" href="/">Home</a></main>',
    pageRouter: {
      handles: (anchor) => {
        if (anchor.id === 'routed') return true;
        throw new Error('router error');
      }
    }
  });

  const routedClick = new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  document.getElementById('routed').dispatchEvent(routedClick);
  assert.equal(routedClick.defaultPrevented, false, 'PageRouter-owned link must not be intercepted by page-transition');

  const homeClick = new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  document.getElementById('home').dispatchEvent(homeClick);
  assert.equal(homeClick.defaultPrevented, true, 'link should fall through to veil exit when handles() throws');

  flushTimers();
  assert.deepEqual(assigned, ['https://jayptl.me/']);
});

test('transition: initializes on DOMContentLoaded when document.readyState is loading', () => {
  const { window, document, setReadyState } = setup({
    manualTimers: true,
    readyState: 'loading'
  });

  assert.equal(document.documentElement.classList.contains('pt-entered'), false);
  setReadyState('interactive');
  document.dispatchEvent(new window.Event('DOMContentLoaded'));
  assert.equal(document.documentElement.classList.contains('pt-entered'), true);
});

test('transition: delayed direct-entry veil callback cannot clear a router-owned fresh cover', () => {
  let finishEntry;
  const { window, document, flushTimers } = setup({
    manualTimers: true,
    pixelSwap: { dissolve: (_veil, opts) => { finishEntry = opts.onComplete; } }
  });
  assert.equal(typeof finishEntry, 'function');
  window.dispatchEvent(new window.CustomEvent('page:router-start'));
  const old = document.getElementById('ptVeil');
  if (old) old.remove();
  const newVeil = document.createElement('div');
  newVeil.id = 'ptVeil';
  document.body.appendChild(newVeil);
  document.documentElement.classList.add('pt-covering');
  finishEntry();
  flushTimers();
  assert.equal(document.getElementById('ptVeil'), newVeil);
  assert.equal(document.documentElement.classList.contains('pt-covering'), true);
});

test('transition: same-document Back before a full-load cover settles cancels stale exit', () => {
  let finish;
  const { window, document, assigned, flushTimers } = setup({
    manualTimers:true,
    pixelSwap: { dissolve: (_veil, opts) => opts.onComplete(), reveal: (_veil, opts) => { finish = opts.onComplete; } },
    pageRouter: { handles: () => false }
  });
  document.getElementById('homeLink').dispatchEvent(new window.MouseEvent('click',{bubbles:true,cancelable:true,button:0}));
  window.dispatchEvent(new window.PopStateEvent('popstate'));
  finish();
  flushTimers();
  assert.deepEqual(assigned, []);
  assert.equal(document.getElementById('ptVeil'), null);
  assert.equal(document.documentElement.classList.contains('pt-covering'), false);
});
