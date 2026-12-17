import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const routerSrc = fs.readFileSync(path.join(root, 'js/components/page-router.js'), 'utf8');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function htmlResponse(html, { ok = true, status = 200, contentType = 'text/html; charset=utf-8' } = {}) {
  return {
    ok,
    status,
    headers: {
      get: (name) => (String(name).toLowerCase() === 'content-type' ? contentType : null)
    },
    text: async () => html
  };
}

function setup(options = {}) {
  const window = new Window({
    url: options.url || 'https://jayptl.me/projects',
    settings: {
      navigation: {
        disableMainFrameNavigation: true,
        disableChildFrameNavigation: true,
        disableFallbackToSetURL: true
      }
    }
  });
  const document = window.document;
  if (options.headHtml != null) document.head.innerHTML = options.headHtml;
  document.body.innerHTML = options.bodyHtml != null ? options.bodyHtml : '<main><h1>Projects</h1></main>';
  if (options.bodyClass) document.body.setAttribute('class', options.bodyClass);
  if (options.bodyTransition) document.body.setAttribute('data-transition', options.bodyTransition);

  const assigned = [];
  let reloaded = 0;
  const locationProxy = new Proxy(window.location, {
    get(target, prop) {
      if (prop === 'assign') return (url) => { assigned.push(url); };
      if (prop === 'reload') return () => { reloaded += 1; };
      const value = Reflect.get(target, prop);
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });

  const scrolls = [];
  window.scrollTo = (x, y) => { scrolls.push([x, y]); };

  const reducedMotion = Boolean(options.reducedMotion);
  window.matchMedia = (query) => ({
    matches: reducedMotion && query === '(prefers-reduced-motion: reduce)',
    media: query
  });

  if (options.pixelSwap) window.PixelSwap = options.pixelSwap;
  if (options.startViewTransition) document.startViewTransition = options.startViewTransition;

  const fetchCalls = [];
  const fetchStub = options.fetch || (async (url, init) => {
    fetchCalls.push({ url, init });
    return htmlResponse('<html><head><title>Default</title></head><body><main><h1>Default</h1></main></body></html>');
  });

  const wrappedFetch = async (url, init) => {
    fetchCalls.push({ url, init });
    return fetchStub(url, init);
  };

  const navigatorStub = options.navigator || window.navigator;
  const setTimeoutStub = options.setTimeout || setTimeout;
  const clearTimeoutStub = options.clearTimeout || clearTimeout;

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

  const run = new Function(
    'window',
    'document',
    'DOMParser',
    'fetch',
    'navigator',
    'history',
    'CustomEvent',
    'AbortController',
    'setTimeout',
    'clearTimeout',
    routerSrc
  );
  run(
    windowProxy,
    document,
    window.DOMParser,
    wrappedFetch,
    navigatorStub,
    window.history,
    window.CustomEvent,
    options.AbortController || window.AbortController || globalThis.AbortController,
    setTimeoutStub,
    clearTimeoutStub
  );

  return {
    window,
    document,
    assigned,
    getReloaded: () => reloaded,
    scrolls,
    fetchCalls
  };
}

// ---------------------------------------------------------------------------
// Bug 1 + negative control: deep-link hash preserved on router fallback
// ---------------------------------------------------------------------------

test('router bug 1: fallback reload preserves URL hash fragment after fetch error', async () => {
  const { window, assigned } = setup({
    url: 'https://jayptl.me/projects',
    reducedMotion: true,
    fetch: async () => htmlResponse('Server error', { ok: false, status: 500 })
  });

  const ok = await window.PageRouter.navigate('/privacy#booking', { push: true });
  assert.equal(ok, false);
  assert.deepEqual(assigned, ['https://jayptl.me/privacy#booking']);
});

test('router bug 1 negative control: fallback reload without hash has no trailing #', async () => {
  const { window, assigned } = setup({
    url: 'https://jayptl.me/projects',
    reducedMotion: true,
    fetch: async () => htmlResponse('Server error', { ok: false, status: 500 })
  });

  const ok = await window.PageRouter.navigate('/privacy', { push: true });
  assert.equal(ok, false);
  assert.deepEqual(assigned, ['https://jayptl.me/privacy']);
});

// ---------------------------------------------------------------------------
// Bug 2 + negative control: popstate supersedes in-flight navigation
// ---------------------------------------------------------------------------

test('router bug 2: popstate during an in-flight navigation supersedes stale fetch and renders active location', async () => {
  const aboutDeferred = deferred();
  const projectsDeferred = deferred();
  const signals = new Map();

  const { window, document, assigned } = setup({
    url: 'https://jayptl.me/projects',
    reducedMotion: true,
    bodyHtml: '<main><h1>Initial Projects</h1></main>',
    fetch: (url, init) => {
      signals.set(url, init && init.signal);
      if (url.endsWith('/about')) return aboutDeferred.promise;
      if (url.endsWith('/projects')) return projectsDeferred.promise;
      throw new Error('Unexpected fetch: ' + url);
    }
  });

  const firstNav = window.PageRouter.navigate('/about', { push: true });

  // Visitor presses Back to /projects while /about is still in flight.
  window.dispatchEvent(new window.PopStateEvent('popstate', { state: { router: true, y: 120 } }));

  // Stale /about resolves first, then /projects resolves.
  aboutDeferred.resolve(htmlResponse('<html><head><title>About</title></head><body><main><h1>About</h1></main></body></html>'));
  projectsDeferred.resolve(htmlResponse('<html><head><title>Projects</title></head><body><main><h1>Projects Restored</h1></main></body></html>'));

  const firstResult = await firstNav;
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(firstResult, false, 'superseded navigation must resolve false');
  assert.equal(signals.get('https://jayptl.me/about')?.aborted, true, 'stale fetch signal should be aborted');
  assert.equal(document.querySelector('main h1').textContent, 'Projects Restored');
  assert.equal(window.location.pathname, '/projects');
  assert.deepEqual(assigned, [], 'aborted stale navigation must not trigger fallback assign');
});

test('router bug 2 negative control: duplicate click during in-flight navigation does not start parallel swaps', async () => {
  const aboutDeferred = deferred();
  const { window, document, fetchCalls } = setup({
    url: 'https://jayptl.me/projects',
    reducedMotion: true,
    bodyHtml: '<main><a id="a1" href="/about">About</a><a id="a2" href="/contact">Contact</a></main>',
    fetch: () => aboutDeferred.promise
  });

  document.getElementById('a1').dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  document.getElementById('a2').dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));

  assert.equal(fetchCalls.length, 1, 'second click while navigating must not start a parallel fetch');
  assert.equal(fetchCalls[0].url, 'https://jayptl.me/about');

  aboutDeferred.resolve(htmlResponse('<html><head><title>About</title></head><body><main><h1>About</h1></main></body></html>'));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(document.querySelector('main h1').textContent, 'About');
});

// ---------------------------------------------------------------------------
// Bug 3 + negative control: same-document hash popstate skips refetch
// ---------------------------------------------------------------------------

test('router bug 3: same-document hash popstate skips refetch and preserves unsaved form input', async () => {
  const { window, document, fetchCalls } = setup({
    url: 'https://jayptl.me/about#bio',
    reducedMotion: true,
    bodyHtml: '<main><h1>About</h1><input id="note" value="" /></main>',
    fetch: async () => htmlResponse('<html><head><title>About</title></head><body><main><h1>Refetched</h1></main></body></html>')
  });

  const input = document.getElementById('note');
  input.value = 'unsaved draft';

  // Simulate browser Back from /about#bio to /about (same pathname and search).
  window.history.replaceState(null, '', '/about');
  window.dispatchEvent(new window.PopStateEvent('popstate', { state: null }));
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(fetchCalls.length, 0, 'hash-only popstate must not refetch');
  assert.equal(document.getElementById('note').value, 'unsaved draft');
});

test('router bug 3 negative control: popstate to different pathname or search still fetches and swaps main', async () => {
  const { window, document, fetchCalls } = setup({
    url: 'https://jayptl.me/about',
    reducedMotion: true,
    bodyHtml: '<main><h1>About</h1></main>',
    fetch: async (url) => {
      if (url.includes('?tab=2')) {
        return htmlResponse('<html><head><title>About Tab 2</title></head><body><main><h1>About Tab 2</h1></main></body></html>');
      }
      return htmlResponse('<html><head><title>Projects</title></head><body><main><h1>Projects</h1></main></body></html>');
    }
  });

  window.history.replaceState({ router: true, y: 40 }, '', '/about?tab=2');
  window.dispatchEvent(new window.PopStateEvent('popstate', { state: { router: true, y: 40 } }));
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(fetchCalls.length, 1);
  assert.equal(document.querySelector('main h1').textContent, 'About Tab 2');

  window.history.replaceState({ router: true, y: 0 }, '', '/projects');
  window.dispatchEvent(new window.PopStateEvent('popstate', { state: { router: true, y: 0 } }));
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(fetchCalls.length, 2);
  assert.equal(document.querySelector('main h1').textContent, 'Projects');
});

// ---------------------------------------------------------------------------
// Bug 4 + negative control: swapBody clears stale class and data-transition
// ---------------------------------------------------------------------------

test('router bug 4: swapBody clears stale body class and data-transition when destination omits them', () => {
  const { window, document } = setup({
    bodyClass: 'case-study custom-theme',
    bodyTransition: 'veil'
  });

  const parsed = new window.DOMParser().parseFromString(
    '<html><body><main><h1>Default Page</h1></main></body></html>',
    'text/html'
  );
  assert.equal(window.PageRouter.swapBody(parsed, true), true);
  assert.equal(document.body.getAttribute('class'), null);
  assert.equal(document.body.getAttribute('data-transition'), null);
});

test('router bug 4 negative control: swapBody applies destination class and data-transition while stripping transient classes', () => {
  const { window, document } = setup({
    bodyClass: 'old-class',
    bodyTransition: 'old-transition'
  });

  const parsed = new window.DOMParser().parseFromString(
    '<html><body class="case-study preloading no-scroll nav-open" data-transition="morph"><main><h1>Case Study</h1></main></body></html>',
    'text/html'
  );
  assert.equal(window.PageRouter.swapBody(parsed, true), true);
  assert.equal(document.body.classList.contains('case-study'), true);
  assert.equal(document.body.classList.contains('preloading'), false);
  assert.equal(document.body.classList.contains('no-scroll'), false);
  assert.equal(document.body.classList.contains('nav-open'), false);
  assert.equal(document.body.getAttribute('data-transition'), 'morph');
});

// ---------------------------------------------------------------------------
// Core path coverage: handles()
// ---------------------------------------------------------------------------

test('router: handles() filters links accurately', () => {
  const { window, document } = setup({ url: 'https://jayptl.me/projects?filter=all' });

  function makeAnchor(attrs) {
    const a = document.createElement('a');
    for (const [k, v] of Object.entries(attrs)) {
      if (v === '') a.setAttribute(k, '');
      else a.setAttribute(k, v);
    }
    return a;
  }

  assert.equal(window.PageRouter.handles(null), false);
  assert.equal(window.PageRouter.handles(makeAnchor({})), false);
  assert.equal(window.PageRouter.handles(makeAnchor({ href: '/about' })), true);
  assert.equal(window.PageRouter.handles(makeAnchor({ href: '/about', target: '_blank' })), false);
  assert.equal(window.PageRouter.handles(makeAnchor({ href: '/about', download: '' })), false);
  assert.equal(window.PageRouter.handles(makeAnchor({ href: 'https://example.com/about' })), false);
  assert.equal(window.PageRouter.handles(makeAnchor({ href: '#section' })), false);
  assert.equal(window.PageRouter.handles(makeAnchor({ href: 'mailto:hi@jayptl.me' })), false);
  assert.equal(window.PageRouter.handles(makeAnchor({ href: 'tel:+15551234' })), false);
  assert.equal(window.PageRouter.handles(makeAnchor({ href: 'sms:+15551234' })), false);
  assert.equal(window.PageRouter.handles(makeAnchor({ href: '/projects?filter=all#top' })), false);
  assert.equal(window.PageRouter.handles(makeAnchor({ href: '/' })), false);
  assert.equal(window.PageRouter.handles(makeAnchor({ href: '///' })), false);
});

// ---------------------------------------------------------------------------
// Core path coverage: fetchDocument cache, TTL, eviction, timeout, non-HTML
// ---------------------------------------------------------------------------

test('router: fetchDocument caches within TTL, refetches after TTL expiry, and evicts oldest past limit', async () => {
  const originalNow = Date.now;
  let now = 100000;
  Date.now = () => now;
  try {
    const { window, fetchCalls } = setup({
      url: 'https://jayptl.me/projects',
      reducedMotion: true,
      fetch: async (url) => htmlResponse(`<html><head><title>${url}</title></head><body><main><h1>${url}</h1></main></body></html>`)
    });

    await window.PageRouter.navigate('/page-1', { push: true });
    assert.equal(fetchCalls.length, 1);

    // Within 60s TTL -> cache hit
    now += 30000;
    await window.PageRouter.navigate('/page-1', { push: true });
    assert.equal(fetchCalls.length, 1, 'should reuse cached document within TTL');

    // Past 60s TTL -> refetches
    now += 61000;
    await window.PageRouter.navigate('/page-1', { push: true });
    assert.equal(fetchCalls.length, 2, 'should refetch after TTL expiry');

    // Fill cache beyond CACHE_LIMIT (8) so /page-1 gets evicted
    for (let i = 2; i <= 10; i++) {
      await window.PageRouter.navigate(`/page-${i}`, { push: true });
    }
    const callsBefore = fetchCalls.length;
    await window.PageRouter.navigate('/page-1', { push: true });
    assert.equal(fetchCalls.length, callsBefore + 1, 'evicted entry must be refetched');
  } finally {
    Date.now = originalNow;
  }
});

test('router: fetchDocument rejects non-HTML content-type and falls back to location.assign', async () => {
  const { window, assigned } = setup({
    url: 'https://jayptl.me/projects',
    reducedMotion: true,
    fetch: async () => htmlResponse('%PDF-1.7', { ok: true, status: 200, contentType: 'application/pdf' })
  });

  const ok = await window.PageRouter.navigate('/resume.pdf', { push: true });
  assert.equal(ok, false);
  assert.deepEqual(assigned, ['https://jayptl.me/resume.pdf']);
});

test('router: fetchDocument timeout aborts fetch and falls back to location.assign', async () => {
  let aborted = false;
  const { window, assigned } = setup({
    url: 'https://jayptl.me/projects',
    reducedMotion: true,
    setTimeout: (fn, ms) => setTimeout(fn, ms >= 8000 ? 10 : ms),
    fetch: (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        aborted = true;
        reject(new Error('Aborted'));
      });
    })
  });

  const ok = await window.PageRouter.navigate('/slow#sec', { push: true });
  assert.equal(ok, false);
  assert.equal(aborted, true, 'timeout must abort the fetch controller');
  assert.deepEqual(assigned, ['https://jayptl.me/slow#sec']);
});

// ---------------------------------------------------------------------------
// Core path coverage: navigate() happy path, syncHead(), focusContent(),
// reinitComponents(), trackPageView(), deep-link scroll, error fallbacks
// ---------------------------------------------------------------------------

test('router: navigate() syncs head, swaps main/footer, focuses heading, announces live region, and reinits components', async () => {
  const headHtml =
    '<title>Projects</title>' +
    '<link rel="canonical" href="https://jayptl.me/projects">' +
    '<meta name="description" content="Old desc">' +
    '<meta property="og:url" content="https://jayptl.me/projects">' +
    '<meta property="og:title" content="Old OG">' +
    '<meta property="og:description" content="Old OG desc">' +
    '<link rel="alternate" type="text/markdown" href="/projects.md">' +
    '<script type="application/ld+json">{"@type":"CollectionPage"}</script>';

  const destHtml =
    '<html><head>' +
    '<title>About Jay</title>' +
    '<link rel="canonical" href="https://jayptl.me/about">' +
    '<meta name="description" content="New desc">' +
    '<meta property="og:url" content="https://jayptl.me/about">' +
    '<meta property="og:title" content="About OG">' +
    '<meta property="og:description" content="About OG desc">' +
    '<link rel="alternate" type="text/markdown" href="/about.md">' +
    '<script type="application/ld+json">{"@type":"ProfilePage"}</script>' +
    '</head><body>' +
    '<main><h1 id="bio">About Heading</h1></main>' +
    '<footer class="site-footer">New Footer</footer>' +
    '</body></html>';

  const { window, document, scrolls } = setup({
    url: 'https://jayptl.me/projects',
    reducedMotion: true,
    headHtml,
    bodyHtml: '<nav id="glassNav"></nav><main><h1>Projects</h1></main><footer>Old Footer</footer>',
    fetch: async () => htmlResponse(destHtml)
  });

  const calls = [];
  window.SplitText = { init: () => calls.push('SplitText') };
  window.ParticleText = { init: () => calls.push('ParticleText') };
  window.Doodle = { init: () => calls.push('Doodle') };
  window.ProjectsFilter = { init: () => calls.push('ProjectsFilter') };
  window.FeaturedWorkRefresh = () => calls.push('FeaturedWorkRefresh');
  window.ScrollStackRefresh = () => calls.push('ScrollStackRefresh');
  window.setNavbarAccessibility = (_nav, visible) => calls.push(`nav:${visible}`);
  window.analyticsManager = { trackPageView: (u) => calls.push(`pv:${u}`) };

  const events = [];
  window.addEventListener('page:transition-start', () => events.push('start'));
  window.addEventListener('page:ready', (e) => events.push(`ready:${e.detail.url}`));

  let scrolledIntoView = false;
  const origImport = document.importNode.bind(document);
  document.importNode = (node, deep) => {
    const imported = origImport(node, deep);
    const bio = imported.querySelector && imported.querySelector('#bio');
    if (bio) bio.scrollIntoView = () => { scrolledIntoView = true; };
    return imported;
  };

  const ok = await window.PageRouter.navigate('/about#bio', { push: true });
  assert.equal(ok, true);
  assert.equal(document.title, 'About Jay');
  assert.equal(document.head.querySelector('link[rel="canonical"]').getAttribute('href'), 'https://jayptl.me/about');
  assert.equal(document.head.querySelector('meta[name="description"]').getAttribute('content'), 'New desc');
  assert.equal(document.head.querySelector('meta[property="og:url"]').getAttribute('content'), 'https://jayptl.me/about');
  assert.equal(document.head.querySelector('meta[property="og:title"]').getAttribute('content'), 'About OG');
  assert.equal(document.head.querySelector('meta[property="og:description"]').getAttribute('content'), 'About OG desc');
  assert.equal(document.head.querySelector('link[rel="alternate"][type="text/markdown"]').getAttribute('href'), '/about.md');
  const ldScripts = document.head.querySelectorAll('script[type="application/ld+json"]');
  assert.equal(ldScripts.length, 1);
  assert.equal(ldScripts[0].textContent, '{"@type":"ProfilePage"}');

  assert.equal(document.querySelector('body > footer').textContent, 'New Footer');
  assert.equal(document.querySelector('main h1').getAttribute('tabindex'), '-1');
  assert.equal(document.getElementById('routerLive').textContent, 'Loaded: About Jay');
  assert.equal(window.location.href, 'https://jayptl.me/about#bio');
  assert.deepEqual(scrolls[0], [0, 0]);
  assert.equal(scrolledIntoView, true, 'deep-link hash target should scrollIntoView');
  assert.deepEqual(events, ['start', 'ready:https://jayptl.me/about']);
  assert.deepEqual(calls, [
    'SplitText',
    'ParticleText',
    'Doodle',
    'ProjectsFilter',
    'FeaturedWorkRefresh',
    'ScrollStackRefresh',
    'nav:true',
    'pv:https://jayptl.me/about'
  ]);
});

test('router: syncHead adds and removes markdown alternate link and focusContent falls back to main when no heading', async () => {
  const { window, document } = setup({
    url: 'https://jayptl.me/projects',
    reducedMotion: true,
    headHtml: '<title>Projects</title>',
    fetch: async (url) => {
      if (url.endsWith('/with-md')) {
        return htmlResponse('<html><head><title>With MD</title><link rel="alternate" type="text/markdown" href="/with.md"></head><body><main><p>No heading</p></main></body></html>');
      }
      return htmlResponse('<html><head><title>No MD</title></head><body><main><p>Still no heading</p></main></body></html>');
    }
  });

  await window.PageRouter.navigate('/with-md', { push: true });
  assert.equal(document.head.querySelector('link[rel="alternate"][type="text/markdown"]').getAttribute('href'), '/with.md');
  assert.equal(document.querySelector('main').getAttribute('tabindex'), '-1');

  await window.PageRouter.navigate('/no-md', { push: true });
  assert.equal(document.head.querySelector('link[rel="alternate"][type="text/markdown"]'), null);
});

test('router: navigate() falls back when destination has no main or is a homepage document', async () => {
  const { window, assigned } = setup({
    url: 'https://jayptl.me/projects',
    reducedMotion: true,
    fetch: async (url) => {
      if (url.endsWith('/broken')) return htmlResponse('<html><body><div>No main</div></body></html>');
      return htmlResponse('<html><body><div id="preloader"></div><main><h1>Home</h1></main></body></html>');
    }
  });

  assert.equal(await window.PageRouter.navigate('/broken', { push: true }), false);
  assert.equal(await window.PageRouter.navigate('/home-like', { push: true }), false);
  assert.deepEqual(assigned, ['https://jayptl.me/broken', 'https://jayptl.me/home-like']);
});

// ---------------------------------------------------------------------------
// Core path coverage: teardownHome()
// ---------------------------------------------------------------------------

test('router: teardownHome() destroys homepage components and removes preloader and lock classes', async () => {
  const { window, document } = setup({
    url: 'https://jayptl.me/',
    reducedMotion: true,
    bodyClass: 'preloading no-scroll nav-open',
    bodyHtml: '<div id="preloader"></div><div class="text-reveal-container"></div><main><h1>Home</h1></main>',
    fetch: async () => htmlResponse('<html><head><title>About</title></head><body><main><h1>About</h1></main></body></html>')
  });

  let revealDestroyed = false;
  let stackDestroyed = false;
  window.scrollRevealComponent = { destroy: () => { revealDestroyed = true; } };
  window.scrollStack = { destroy: () => { stackDestroyed = true; } };

  const ok = await window.PageRouter.navigate('/about', { push: true });
  assert.equal(ok, true);
  assert.equal(revealDestroyed, true);
  assert.equal(stackDestroyed, true);
  assert.equal(window.scrollRevealComponent, null);
  assert.equal(window.scrollStack, null);
  assert.equal(document.getElementById('preloader'), null);
  assert.equal(document.body.classList.contains('preloading'), false);
  assert.equal(document.body.classList.contains('no-scroll'), false);
  assert.equal(document.body.classList.contains('nav-open'), false);
});

// ---------------------------------------------------------------------------
// Core path coverage: morphSwap()
// ---------------------------------------------------------------------------

test('router: morphSwap() runs view transition, assigns and clears viewTransitionName and pt-morphing', async () => {
  const finishDeferred = deferred();
  let capturedMorphNames = null;

  const { window, document } = setup({
    url: 'https://jayptl.me/projects',
    reducedMotion: false,
    bodyHtml: '<main><article data-morph><a id="cardLink" href="/projects/alpha"><h3>Alpha</h3></a></article></main>',
    startViewTransition: (cb) => {
      const updateCallbackDone = Promise.resolve().then(() => cb()).then(() => {
        const hero = document.querySelector('[data-morph-target]');
        capturedMorphNames = {
          hero: hero.style.viewTransitionName,
          title: hero.querySelector('h1').style.viewTransitionName,
          morphing: document.documentElement.classList.contains('pt-morphing'),
          swappedHidden: document.querySelector('main').classList.contains('pt-swapped')
        };
      });
      return { updateCallbackDone, finished: finishDeferred.promise };
    },
    fetch: async () => htmlResponse(
      '<html><head><title>Alpha</title></head><body><main><section data-morph-target><h1>Alpha Study</h1></section></main></body></html>'
    )
  });

  const card = document.querySelector('[data-morph]');
  const title = card.querySelector('h3');
  const ok = await window.PageRouter.navigate('/projects/alpha', { push: true, morph: { card, title } });

  assert.equal(ok, true);
  assert.deepEqual(capturedMorphNames, {
    hero: 'case-cover',
    title: 'case-title',
    morphing: true,
    swappedHidden: false
  });
  assert.equal(document.documentElement.classList.contains('pt-entered'), true);

  finishDeferred.resolve();
  await new Promise((r) => setTimeout(r, 10));

  const hero = document.querySelector('[data-morph-target]');
  assert.equal(hero.style.viewTransitionName, '');
  assert.equal(hero.querySelector('h1').style.viewTransitionName, '');
  assert.equal(document.documentElement.classList.contains('pt-morphing'), false);
});

// ---------------------------------------------------------------------------
// Core path coverage: cover() and stageEntry() with PixelSwap
// ---------------------------------------------------------------------------

test('router: cover() and stageEntry() drive PixelSwap reveal/dissolve, mark pt-item, and clean up veil', async () => {
  const phases = [];
  const { window, document } = setup({
    url: 'https://jayptl.me/projects',
    reducedMotion: false,
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 20)),
    pixelSwap: {
      reveal: (veil, opts) => {
        phases.push({ type: 'reveal', id: veil.id, pattern: opts.pattern });
        opts.onComplete();
      },
      dissolve: (veil, opts) => {
        phases.push({ type: 'dissolve', id: veil.id, pattern: opts.pattern });
        opts.onComplete();
      }
    },
    fetch: async () => htmlResponse(
      '<html><head><title>About</title></head><body><main><section>One</section><section>Two</section></main><footer>Foot</footer></body></html>'
    )
  });

  const ok = await window.PageRouter.navigate('/about', { push: true });
  assert.equal(ok, true);
  assert.deepEqual(phases, [
    { type: 'reveal', id: 'ptVeil', pattern: 'edges' },
    { type: 'dissolve', id: 'ptVeil', pattern: 'center' }
  ]);
  assert.equal(document.getElementById('ptVeil'), null, 'veil must be removed after dissolve settles');
  assert.equal(document.documentElement.classList.contains('pt-entered'), true);
  assert.equal(document.querySelector('main').classList.contains('pt-swapped'), false);

  await new Promise((r) => setTimeout(r, 40));
  const items = Array.from(document.querySelectorAll('.pt-item'));
  assert.equal(items.length, 3);
  assert.equal(items.every((el) => el.classList.contains('pt-in')), true);
  assert.equal(items[0].style.getPropertyValue('--pt-index'), '0');
  assert.equal(items[2].style.getPropertyValue('--pt-index'), '2');
});

// ---------------------------------------------------------------------------
// Core path coverage: bindClicks() modifier/button guards and popstate to /
// ---------------------------------------------------------------------------

test('router: bindClicks ignores modifier keys, non-left buttons, and defaultPrevented', async () => {
  const { window, document, fetchCalls } = setup({
    url: 'https://jayptl.me/projects',
    reducedMotion: true,
    bodyHtml: '<main><a id="link" href="/about">About</a></main>'
  });

  const link = document.getElementById('link');
  link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0, metaKey: true }));
  link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ctrlKey: true }));
  link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 1 }));

  const prevented = new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  prevented.preventDefault();
  link.dispatchEvent(prevented);

  await new Promise((r) => setTimeout(r, 15));
  assert.equal(fetchCalls.length, 0);
});

test('router: popstate back to homepage triggers full window.location.reload()', () => {
  const { window, getReloaded } = setup({
    url: 'https://jayptl.me/about',
    reducedMotion: true
  });

  window.history.replaceState(null, '', '/');
  window.dispatchEvent(new window.PopStateEvent('popstate', { state: null }));
  assert.equal(getReloaded(), 1);
});
