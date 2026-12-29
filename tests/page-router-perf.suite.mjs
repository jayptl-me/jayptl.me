import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const routerSrc = fs.readFileSync(path.join(root, 'js/components/page-router.js'), 'utf8');

function setup(options = {}) {
  const window = new Window({ url: 'https://jayptl.me/projects' });
  const document = window.document;
  document.body.innerHTML = '<main></main>';
  const fetchStub = options.fetch || (async () => ({
    ok: true,
    headers: { get: () => 'text/html' },
    text: async () => '<html><head></head><body><main></main></body></html>'
  }));
  const navigatorStub = options.navigator || window.navigator;
  const run = new Function('window', 'document', 'DOMParser', 'fetch', 'navigator', routerSrc);
  run(window, document, window.DOMParser, fetchStub, navigatorStub);
  return { window, document };
}

test('router: missing page scripts are appended together in order before waiting', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { window, document } = setup();
    const parsed = new window.DOMParser().parseFromString(
      '<html><body><main></main>' +
      '<script defer src="/js/a.js"></script>' +
      '<script defer src="/js/b.js"></script>' +
      '<script defer src="/js/c.js"></script>' +
      '<script defer src="/js/d.js"></script>' +
      '</body></html>',
      'text/html'
    );
    const appended = [];
    const body = document.body;
    const original = body.appendChild.bind(body);
    body.appendChild = (node) => {
      if (node && node.tagName === 'SCRIPT') appended.push(node);
      return original(node);
    };

    const pending = window.PageRouter.loadMissingScripts(parsed);

    assert.equal(appended.length, 4, 'all four scripts must be appended before any load wait');
    assert.deepEqual(appended.map((node) => node.getAttribute('src')), [
      '/js/a.js', '/js/b.js', '/js/c.js', '/js/d.js'
    ]);
    assert.ok(appended.every((node) => node.async === false), 'ordered execution needs async=false');

    mock.timers.tick(3000);
    await pending;
    body.appendChild = original;
  } finally {
    mock.timers.reset();
  }
});

test('router: prefetch warms page CSS and JS once, as bytes only', async () => {
  const html = '<html><head><link rel="stylesheet" href="/css/pages/about.css"></head>' +
    '<body><main></main>' +
    '<script defer src="/js/components/a.js"></script>' +
    '<script defer src="/js/components/b.js"></script>' +
    '</body></html>';
  const { window, document } = setup({
    fetch: async () => ({ ok: true, headers: { get: () => 'text/html' }, text: async () => html })
  });

  await window.PageRouter.prefetch('/about');
  const links = Array.from(document.querySelectorAll('link[rel="prefetch"]'));
  assert.deepEqual(links.map((link) => link.getAttribute('href')).sort(), [
    '/css/pages/about.css', '/js/components/a.js', '/js/components/b.js'
  ]);
  assert.ok(links.every((link) => link.rel === 'prefetch'));

  await window.PageRouter.prefetch('/about');
  assert.equal(document.querySelectorAll('link[rel="prefetch"]').length, 3, 'no duplicate warm links');
});

test('router: prefetch respects Save-Data', async () => {
  const html = '<html><head><link rel="stylesheet" href="/css/pages/about.css"></head>' +
    '<body><main></main><script defer src="/js/components/a.js"></script></body></html>';
  const { window, document } = setup({
    navigator: { connection: { saveData: true, effectiveType: '4g' } },
    fetch: async () => ({ ok: true, headers: { get: () => 'text/html' }, text: async () => html })
  });

  await window.PageRouter.prefetch('/about');
  assert.equal(document.querySelectorAll('link[rel="prefetch"]').length, 0);
});

test('router: a swap carries the doodle sprite over when the page it leaves has none', () => {
  // Sprite marks are <use href="#d-..."> into an inline sprite outside <main>;
  // a swap that moves only <main> left them pointing at nothing.
  const { window, document } = setup();
  const parsed = new window.DOMParser().parseFromString(
    '<html><body><svg id="doodleSprite"><symbol id="d-underline"></symbol></svg>' +
    '<main><svg><use href="#d-underline"></use></svg></main></body></html>',
    'text/html'
  );
  assert.equal(document.getElementById('doodleSprite'), null);
  assert.ok(window.PageRouter.swapBody(parsed, true));
  assert.ok(document.getElementById('d-underline'), 'the sprite arrives with the page');
  window.PageRouter.swapBody(parsed, true);
  assert.equal(document.querySelectorAll('#doodleSprite').length, 1, 'never twice');
});

function setupNav(options = {}) {
  const src = options.src || routerSrc;
  const window = new Window({
    url: options.url || 'https://jayptl.me/projects',
    settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true }
  });
  const document = window.document;
  document.head.innerHTML = options.headHtml || '<link rel="stylesheet" href="/css/pages/projects.css">';
  document.body.innerHTML = options.bodyHtml || '<main><h1>Projects</h1></main>';

  const assigns = [];
  window.location.assign = (url) => assigns.push(url);

  if (options.pixelSwap) {
    window.PixelSwap = options.pixelSwap;
  }
  if (options.startViewTransition) {
    document.startViewTransition = options.startViewTransition;
  }

  const fetchStub = options.fetch || (async () => ({
    ok: true,
    headers: { get: () => 'text/html' },
    text: async () => '<html><head><title>About</title></head><body><main><h1>About</h1></main></body></html>'
  }));
  const navigatorStub = options.navigator || window.navigator;

  const run = new Function(
    'window', 'document', 'history', 'DOMParser', 'CustomEvent', 'fetch', 'navigator',
    src
  );
  run(window, document, window.history, window.DOMParser, window.CustomEvent, fetchStub, navigatorStub);
  return { window, document, assigns };
}

async function flushMicrotasks(count = 8) {
  for (let i = 0; i < count; i++) {
    await Promise.resolve();
  }
}

test('router: veil navigation preloads route CSS and JS during cover without mutating active styles or scripts', async () => {
  const aboutHtml =
    '<html><head><title>About</title>' +
    '<link rel="stylesheet" href="/css/pages/about.css">' +
    '</head><body><main><h1>About</h1></main>' +
    '<script defer src="/js/components/about-a.js"></script>' +
    '<script defer src="/js/components/about-b.js"></script>' +
    '</body></html>';
  const projectsHtml =
    '<html><head><title>Projects</title>' +
    '<link rel="stylesheet" href="/css/pages/projects.css">' +
    '</head><body><main><h1>Projects</h1></main>' +
    '</body></html>';

  let finishCover = null;
  let fetchResolver = null;
  const { window, document } = setupNav({
    pixelSwap: {
      reveal(_veil, opts) { finishCover = opts.onComplete; },
      dissolve(_veil, opts) { if (opts && opts.onComplete) opts.onComplete(); }
    },
    fetch: (url) => new Promise((resolve) => {
      const html = url.includes('/about') ? aboutHtml : projectsHtml;
      fetchResolver = () => resolve({
        ok: true,
        headers: { get: () => 'text/html' },
        text: async () => html
      });
    })
  });

  // Immediately resolve active stylesheet and script loads once appended after swap.
  const origHeadAppend = document.head.appendChild.bind(document.head);
  document.head.appendChild = (node) => {
    const res = origHeadAppend(node);
    if (node && node.tagName === 'LINK' && node.rel === 'stylesheet' && typeof node.onload === 'function') {
      queueMicrotask(() => node.onload());
    }
    return res;
  };
  const origBodyAppend = document.body.appendChild.bind(document.body);
  document.body.appendChild = (node) => {
    const res = origBodyAppend(node);
    if (node && node.tagName === 'SCRIPT' && typeof node.onload === 'function') {
      queueMicrotask(() => node.onload());
    }
    return res;
  };

  const navPromise = window.PageRouter.navigate('/about', { push: true });
  assert.equal(typeof finishCover, 'function', 'cover animation started');
  assert.equal(typeof fetchResolver, 'function', 'HTML fetch started');

  // HTML arrives while cover() is still running.
  fetchResolver();
  await flushMicrotasks();

  const preloads = Array.from(document.head.querySelectorAll('link[rel="preload"]'));
  assert.deepEqual(
    preloads.map((el) => ({ as: el.as, href: el.getAttribute('href') })),
    [
      { as: 'style', href: '/css/pages/about.css' },
      { as: 'script', href: '/js/components/about-a.js' },
      { as: 'script', href: '/js/components/about-b.js' }
    ],
    'CSS and JS preload links must be inserted into document.head before cover() resolves'
  );

  // Departing styles must stay intact and no active stylesheet or script may be added during cover.
  assert.ok(
    document.querySelector('link[rel="stylesheet"][href="/css/pages/projects.css"]'),
    'departing page stylesheet must not be removed during cover()'
  );
  assert.equal(
    document.querySelector('link[rel="stylesheet"][href="/css/pages/about.css"]'),
    null,
    'active destination stylesheet must not be inserted before cover() resolves'
  );
  assert.equal(
    document.querySelectorAll('script[src^="/js/"]').length,
    0,
    'destination scripts must not be appended before cover() resolves'
  );

  // Finish cover and let navigation complete.
  finishCover();
  const ok = await navPromise;
  assert.equal(ok, true);
  assert.ok(document.querySelector('link[rel="stylesheet"][href="/css/pages/about.css"]'));
  assert.equal(document.querySelector('link[rel="stylesheet"][href="/css/pages/projects.css"]'), null);
  assert.equal(document.querySelectorAll('script[src^="/js/"]').length, 2);

  // Navigate back to /projects and then to /about again: no duplicate preload links.
  const backPromise = window.PageRouter.navigate('/projects', { push: true });
  fetchResolver();
  await flushMicrotasks();
  finishCover();
  await backPromise;

  const againPromise = window.PageRouter.navigate('/about', { push: true });
  await flushMicrotasks();
  finishCover();
  await againPromise;

  const aboutPreloads = Array.from(document.head.querySelectorAll('link[rel="preload"][href="/css/pages/about.css"]'));
  assert.equal(aboutPreloads.length, 0, 'owned preloads are removed after use; repeated navigation cannot accumulate them');

  window.happyDOM.abort();
  window.close();
});

test('router: morphSwap and popstate insert script preloads before syncPageStyles resolves', async () => {
  const caseHtml =
    '<html><head><title>Case Study</title>' +
    '<link rel="stylesheet" href="/css/pages/case.css">' +
    '</head><body><main><section data-morph-target><h1>Case</h1></section></main>' +
    '<script defer src="/js/components/case-view.js"></script>' +
    '</body></html>';
  const resumeHtml =
    '<html><head><title>Resume</title>' +
    '<link rel="stylesheet" href="/css/pages/resume.css">' +
    '</head><body><main><h1>Resume</h1></main>' +
    '<script defer src="/js/components/resume-rail.js"></script>' +
    '</body></html>';

  const { window, document } = setupNav({
    bodyHtml: '<main><article data-morph><h3>Card</h3></article></main>',
    startViewTransition(callback) {
      const done = Promise.resolve().then(callback);
      return { updateCallbackDone: done, finished: done };
    },
    fetch: async (url) => ({
      ok: true,
      headers: { get: () => 'text/html' },
      text: async () => (url.includes('/case') ? caseHtml : resumeHtml)
    })
  });

  const seenPreloadBeforeStyleLoad = {};
  const origHeadAppend = document.head.appendChild.bind(document.head);
  document.head.appendChild = (node) => {
    const res = origHeadAppend(node);
    if (node && node.tagName === 'LINK' && node.rel === 'stylesheet') {
      const href = node.getAttribute('href');
      seenPreloadBeforeStyleLoad[href] = Array.from(
        document.head.querySelectorAll('link[rel="preload"][as="script"]')
      ).map((el) => el.getAttribute('href'));
      queueMicrotask(() => { if (typeof node.onload === 'function') node.onload(); });
    }
    return res;
  };
  const origBodyAppend = document.body.appendChild.bind(document.body);
  document.body.appendChild = (node) => {
    const res = origBodyAppend(node);
    if (node && node.tagName === 'SCRIPT' && typeof node.onload === 'function') {
      queueMicrotask(() => node.onload());
    }
    return res;
  };

  // 1. morphSwap navigation
  const card = document.querySelector('[data-morph]');
  const morphOk = await window.PageRouter.navigate('/case', {
    push: true,
    morph: { card, title: card.querySelector('h3') }
  });
  assert.equal(morphOk, true);
  assert.ok(
    (seenPreloadBeforeStyleLoad['/css/pages/case.css'] || []).includes('/js/components/case-view.js'),
    'morphSwap must insert script preload before syncPageStyles resolves'
  );

  // 2. popstate navigation (push: false)
  const popOk = await window.PageRouter.navigate('/resume', { push: false, y: 0 });
  assert.equal(popOk, true);
  assert.ok(
    (seenPreloadBeforeStyleLoad['/css/pages/resume.css'] || []).includes('/js/components/resume-rail.js'),
    'popstate navigation must insert script preload before syncPageStyles resolves'
  );

  window.happyDOM.abort();
  window.close();
});

test('router: active navigation preloads ignore Save-Data while speculative prefetch still respects it', async () => {
  const html =
    '<html><head><title>About</title><link rel="stylesheet" href="/css/pages/about.css"></head>' +
    '<body><main><h1>About</h1></main><script defer src="/js/components/about.js"></script></body></html>';
  const { window, document } = setupNav({
    navigator: { connection: { saveData: true, effectiveType: '4g' } },
    fetch: async () => ({
      ok: true,
      headers: { get: () => 'text/html' },
      text: async () => html
    })
  });

  const insertedPreloads = [];
  const origHeadAppend = document.head.appendChild.bind(document.head);
  document.head.appendChild = (node) => {
    const res = origHeadAppend(node);
    if (node && node.tagName === 'LINK' && node.rel === 'preload') insertedPreloads.push(node.getAttribute('href'));
    if (node && node.tagName === 'LINK' && node.rel === 'stylesheet' && typeof node.onload === 'function') {
      queueMicrotask(() => node.onload());
    }
    return res;
  };
  const origBodyAppend = document.body.appendChild.bind(document.body);
  document.body.appendChild = (node) => {
    const res = origBodyAppend(node);
    if (node && node.tagName === 'SCRIPT' && typeof node.onload === 'function') {
      queueMicrotask(() => node.onload());
    }
    return res;
  };

  await window.PageRouter.prefetch('/about');
  assert.equal(document.querySelectorAll('link[rel="prefetch"]').length, 0, 'speculative prefetch skips under Save-Data');

  const ok = await window.PageRouter.navigate('/about', { push: true });
  assert.equal(ok, true);
  assert.deepEqual(
    insertedPreloads.sort(),
    ['/css/pages/about.css', '/js/components/about.js'],
    'active navigation still preloads route assets under Save-Data'
  );

  assert.equal(document.head.querySelectorAll('link[rel="preload"]').length, 0, 'preloads cleaned after use');
  window.happyDOM.abort();
  window.close();
});

test('router: failed, non-HTML, missing-main, and home fetches insert no preloads and fall back cleanly', async () => {
  const cases = [
    {
      name: 'fetch error',
      url: '/broken',
      fetch: async () => { throw new Error('network'); }
    },
    {
      name: 'non-HTML',
      url: '/data.json',
      fetch: async () => ({ ok: true, headers: { get: () => 'application/json' }, text: async () => '{}' })
    },
    {
      name: 'missing <main>',
      url: '/fragment',
      fetch: async () => ({
        ok: true,
        headers: { get: () => 'text/html' },
        text: async () => '<html><head><link rel="stylesheet" href="/css/pages/x.css"></head><body><div>no main</div></body></html>'
      })
    },
    {
      name: 'home target',
      url: '/home-alias',
      fetch: async () => ({
        ok: true,
        headers: { get: () => 'text/html' },
        text: async () => '<html><head><link rel="stylesheet" href="/css/pages/home.css"></head><body><div id="preloader"></div><main></main></body></html>'
      })
    }
  ];

  for (const c of cases) {
    const { window, document, assigns } = setupNav({ fetch: c.fetch });
    let started = false;
    window.addEventListener('page:transition-start', () => { started = true; });
    const ok = await window.PageRouter.navigate(c.url, { push: true });
    assert.equal(ok, false, `${c.name}: navigate should return false on fallback`);
    assert.equal(started, false, `${c.name}: must not fire page:transition-start`);
    assert.equal(document.querySelectorAll('link[rel="preload"]').length, 0, `${c.name}: must not insert preload links`);
    assert.equal(assigns.length, 1, `${c.name}: must fall back to window.location.assign`);
    window.happyDOM.abort();
    window.close();
  }
});

async function measureSimulatedNavigationMs(src) {
  const COVER_MS = 380;
  const HTML_MS = 60;
  const CSS_MS = 100;
  const JS_MS = 100;

  let now = 0;
  const preloadReadyAt = new Map();
  let readyAt = null;

  const html =
    '<html><head><title>About</title>' +
    '<link rel="stylesheet" href="/css/pages/about.css">' +
    '</head><body><main><h1>About</h1></main>' +
    '<script defer src="/js/components/about-main.js"></script>' +
    '</body></html>';

  const { window, document } = setupNav({
    src,
    pixelSwap: {
      reveal(_veil, opts) { setTimeout(() => opts.onComplete(), COVER_MS); },
      dissolve(_veil, opts) { if (opts && opts.onComplete) opts.onComplete(); }
    },
    fetch: () => new Promise((resolve) => {
      setTimeout(() => resolve({
        ok: true,
        headers: { get: () => 'text/html' },
        text: async () => html
      }), HTML_MS);
    })
  });

  const origHeadAppend = document.head.appendChild.bind(document.head);
  document.head.appendChild = (node) => {
    if (node && node.tagName === 'LINK') {
      const href = node.getAttribute('href');
      if (node.rel === 'preload') {
        const cost = node.as === 'style' ? CSS_MS : JS_MS;
        if (!preloadReadyAt.has(href)) preloadReadyAt.set(href, now + cost);
        return origHeadAppend(node);
      }
      if (node.rel === 'stylesheet') {
        const onLoad = node.onload;
        node.onload = null;
        node.onerror = null;
        const res = origHeadAppend(node);
        const ready = preloadReadyAt.has(href) ? Math.max(now, preloadReadyAt.get(href)) : now + CSS_MS;
        const delay = ready - now;
        if (delay <= 0) queueMicrotask(() => { if (typeof onLoad === 'function') onLoad(); });
        else setTimeout(() => { if (typeof onLoad === 'function') onLoad(); }, delay);
        return res;
      }
    }
    return origHeadAppend(node);
  };

  const origBodyAppend = document.body.appendChild.bind(document.body);
  document.body.appendChild = (node) => {
    if (node && node.tagName === 'SCRIPT') {
      const srcAttr = node.getAttribute('src');
      const onLoad = node.onload;
      node.onload = null;
      node.onerror = null;
      const res = origBodyAppend(node);
      const ready = preloadReadyAt.has(srcAttr) ? Math.max(now, preloadReadyAt.get(srcAttr)) : now + JS_MS;
      const delay = ready - now;
      if (delay <= 0) queueMicrotask(() => { if (typeof onLoad === 'function') onLoad(); });
      else setTimeout(() => { if (typeof onLoad === 'function') onLoad(); }, delay);
      return res;
    }
    return origBodyAppend(node);
  };

  window.addEventListener('page:ready', () => { readyAt = now; }, { once: true });

  const navPromise = window.PageRouter.navigate('/about', { push: true });

  // Advance deterministic virtual clock in 10ms steps until navigation completes.
  let settled = false;
  navPromise.then(() => { settled = true; });
  while (!settled && now < 2000) {
    now += 10;
    mock.timers.tick(10);
    await flushMicrotasks(24);
  }
  await navPromise;

  window.happyDOM.abort();
  window.close();
  return readyAt;
}

test('router timing: preloading during cover overlaps CSS and JS inside the 380ms cover window', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const patchedMs = await measureSimulatedNavigationMs(routerSrc);
    assert.equal(patchedMs, 380, 'patched router should finish right when the 380ms cover completes');

    // Negative control: reverting preloadRouteAssets(doc) restores the sequential
    // 380ms cover + 100ms CSS + 100ms JS waterfall (~580ms).
    const preloadCall = 'preloadRouteAssets(doc);';
    assert.ok(routerSrc.includes(preloadCall), 'router must invoke preloadRouteAssets(doc)');
    const revertedSrc = routerSrc.replaceAll(preloadCall, '');
    const baselineMs = await measureSimulatedNavigationMs(revertedSrc);
    assert.equal(baselineMs, 580, 'reverted router should wait 380ms cover + 100ms CSS + 100ms JS');
    assert.ok(
      baselineMs - patchedMs >= 180,
      `expected >= 180ms savings from overlapping CSS and JS during cover (got ${baselineMs}ms vs ${patchedMs}ms)`
    );
  } finally {
    mock.timers.reset();
  }
});

test('router: superseding the cover discards owned preloads and keeps unrelated preload hints', async () => {
  let finishCover;
  const { window, document } = setupNav({
    bodyHtml: '<main><h1>Projects</h1></main>',
    fetch: async () => ({ ok:true, headers:{get:()=> 'text/html'},
      text:async()=> '<html><head><link rel="stylesheet" href="/css/pages/about.css"></head><body><main><h1>About</h1></main></body></html>' })
  });
  window.PixelSwap = { reveal: (_el, opts) => { finishCover = opts.onComplete; } };
  const existing = document.createElement('link');
  existing.rel='preload';existing.as='font';existing.href='/assets/keep.woff2';
  document.head.appendChild(existing);
  const nav = window.PageRouter.navigate('/about');
  await flushMicrotasks(24);
  assert.ok(document.head.querySelector('link[rel="preload"][href="/css/pages/about.css"]'));
  window.dispatchEvent(new window.PopStateEvent('popstate'));
  assert.equal(document.head.querySelector('link[rel="preload"][href="/css/pages/about.css"]'), null);
  assert.equal(existing.parentNode, document.head);
  finishCover();
  assert.equal(await nav, false);
  assert.equal(document.querySelector('main h1').textContent, 'Projects');
  window.happyDOM.abort();
  window.close();
});
