// Behavioral tests for live-data frontend widgets:
// site-api.js, api-status.js, now-playing.js, and view-counter.js.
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
  'NodeFilter', 'fetch', 'AbortController', 'setTimeout', 'clearTimeout'
];

function makeWindow({ url = 'https://jayptl.me/' } = {}) {
  const window = new Window({ url, innerWidth: 1280, innerHeight: 800 });
  window.setTimeout = setTimeout;
  window.clearTimeout = clearTimeout;
  window.AbortController = AbortController;
  return { window, document: window.document };
}

function run(win, rel) {
  const fn = new Function(...GLOBALS, src(rel));
  fn(...GLOBALS.map((n) => {
    const v = win[n];
    return typeof v === 'function' && !/^[A-Z]/.test(n) ? v.bind(win) : v;
  }));
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/* ---- SiteApi ---------------------------------------------------------- */

test('site-api: exposes enabled() and sends expected GET/POST headers and JSON body', async () => {
  const { window } = makeWindow();
  const requests = [];
  window.fetch = async (url, opts) => {
    requests.push({ url, opts });
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, method: opts.method })
    };
  };
  run(window, 'js/components/site-api.js');

  assert.equal(window.SiteApi.enabled(), true);
  assert.equal(window.SiteApi.base, 'https://api.jayptl.me');

  const got = await window.SiteApi.get('/v1/status');
  assert.deepEqual(got, { ok: true, method: 'GET' });
  assert.equal(requests[0].url, 'https://api.jayptl.me/v1/status');
  assert.equal(requests[0].opts.method, 'GET');
  assert.equal(requests[0].opts.mode, 'cors');
  assert.equal(requests[0].opts.credentials, 'omit');
  assert.deepEqual(requests[0].opts.headers, { Accept: 'application/json' });
  assert.equal(requests[0].opts.body, undefined);

  const posted = await window.SiteApi.post('/v1/hit', { path: '/about' });
  assert.deepEqual(posted, { ok: true, method: 'POST' });
  assert.equal(requests[1].url, 'https://api.jayptl.me/v1/hit');
  assert.equal(requests[1].opts.method, 'POST');
  assert.deepEqual(requests[1].opts.headers, {
    Accept: 'application/json',
    'Content-Type': 'application/json'
  });
  assert.equal(requests[1].opts.body, '{"path":"/about"}');
});

test('site-api: rejects post() with status/data on HTTP errors and returns null from get()', async () => {
  const { window } = makeWindow();
  let mode = 'json-error';
  window.fetch = async () => {
    if (mode === 'json-error') {
      return {
        ok: false,
        status: 429,
        json: async () => ({ error: 'rate_limited', retryAfter: 30 })
      };
    }
    if (mode === 'bad-json') {
      return {
        ok: false,
        status: 502,
        json: async () => { throw new SyntaxError('unexpected token'); }
      };
    }
    throw new Error('network down');
  };
  run(window, 'js/components/site-api.js');

  await assert.rejects(
    () => window.SiteApi.post('/v1/book', { slot: '10:00' }),
    (err) => {
      assert.equal(err.message, 'rate_limited');
      assert.equal(err.status, 429);
      assert.deepEqual(err.data, { error: 'rate_limited', retryAfter: 30 });
      return true;
    }
  );

  mode = 'bad-json';
  await assert.rejects(
    () => window.SiteApi.post('/v1/book', { slot: '10:00' }),
    (err) => {
      assert.equal(err.message, 'HTTP 502');
      assert.equal(err.status, 502);
      assert.deepEqual(err.data, {});
      return true;
    }
  );
  assert.equal(await window.SiteApi.get('/v1/status'), null);

  mode = 'network';
  assert.equal(await window.SiteApi.get('/v1/status'), null);
});

test('site-api: aborts requests after the 8000ms timeout and clears timers on completion', async () => {
  const { window } = makeWindow();
  const timers = [];
  const cleared = [];
  window.setTimeout = (fn, ms) => {
    const id = timers.length + 1;
    timers.push({ id, fn, ms });
    return id;
  };
  window.clearTimeout = (id) => {
    cleared.push(id);
  };

  let capturedSignal = null;
  window.fetch = (_url, opts) => new Promise((_resolve, reject) => {
    capturedSignal = opts.signal;
    opts.signal.addEventListener('abort', () => {
      reject(new Error('Aborted'));
    });
  });

  run(window, 'js/components/site-api.js');

  const req = window.SiteApi.post('/v1/hit', { path: '/' });
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 8000);
  assert.equal(capturedSignal.aborted, false);

  timers[0].fn();
  assert.equal(capturedSignal.aborted, true);

  await assert.rejects(() => req, /Aborted/);
  assert.deepEqual(cleared, [1]);
});

/* ---- API Status ------------------------------------------------------- */

test('api-status: retries /v1/status after a failed fetch resolves to null', async () => {
  const { window, document } = makeWindow();
  let calls = 0;
  window.SiteApi = {
    enabled: () => true,
    get: async () => {
      calls += 1;
      if (calls === 1) return null;
      return { ok: true, redis: true, uptime30d: 0.998, uptime24h: 1, days: [] };
    }
  };
  run(window, 'js/components/mount.js');
  document.body.innerHTML = '<span id="dot1" data-component="api-dot" hidden></span>';
  run(window, 'js/components/api-status.js');
  await tick(10);

  assert.equal(calls, 1);
  assert.equal(document.getElementById('dot1').hidden, true);

  document.body.innerHTML = '<span id="dot2" data-component="api-dot" hidden></span>';
  window.Mount.scan(document);
  await tick(10);

  assert.equal(calls, 2, 'retries after failed null status');
  const dot2 = document.getElementById('dot2');
  assert.equal(dot2.hidden, false);
  assert.ok(dot2.classList.contains('is-up'));
  assert.match(dot2.textContent, /99\.8% this month/);
});

test('api-status: caches successful status across concurrent and subsequent mounts', async () => {
  const { window, document } = makeWindow();
  let calls = 0;
  const gate = deferred();
  window.SiteApi = {
    enabled: () => true,
    get: () => {
      calls += 1;
      return gate.promise;
    }
  };
  run(window, 'js/components/mount.js');
  document.body.innerHTML =
    '<span id="dot1" data-component="api-dot" hidden></span>' +
    '<div id="strip1" data-component="uptime-strip" hidden></div>';
  run(window, 'js/components/api-status.js');

  assert.equal(calls, 1, 'concurrent dot and strip share one in-flight request');

  gate.resolve({
    ok: true,
    redis: true,
    uptime30d: 0.995,
    uptime24h: 1,
    days: [{ date: '2026-10-01', uptime: 1 }]
  });
  await tick(10);

  assert.equal(document.getElementById('dot1').hidden, false);
  assert.equal(document.getElementById('strip1').hidden, false);

  document.body.innerHTML = '<span id="dot2" data-component="api-dot" hidden></span>';
  window.Mount.scan(document);
  await tick(10);

  assert.equal(calls, 1, 'successful cached status does not refetch');
  assert.equal(document.getElementById('dot2').hidden, false);
});

test('api-status: guards non-finite uptime values instead of writing NaN', async () => {
  const { window, document } = makeWindow();
  window.SiteApi = {
    enabled: () => true,
    get: async () => ({
      ok: true,
      redis: true,
      uptime30d: 'bad',
      uptime24h: Number.POSITIVE_INFINITY,
      days: [
        { date: '2026-10-01', uptime: 'bad' },
        { date: '2026-10-02', uptime: undefined },
        { date: '2026-10-03', uptime: Number.NaN },
        { date: '2026-10-04', uptime: Number.POSITIVE_INFINITY }
      ]
    })
  };
  run(window, 'js/components/mount.js');
  document.body.innerHTML = '<div id="strip" data-component="uptime-strip" hidden></div>';
  run(window, 'js/components/api-status.js');
  await tick(10);

  const strip = document.getElementById('strip');
  assert.equal(strip.hidden, false);
  assert.equal(
    strip.querySelector('.uptime-head').textContent,
    '0.0% uptime, last 30 days · 0.0% last 24 hours'
  );
  const bars = [...strip.querySelectorAll('.uptime-bar')];
  assert.equal(bars.length, 4);
  for (const bar of bars) {
    assert.ok(bar.classList.contains('is-down'), 'non-finite uptime is classified is-down');
    assert.equal(bar.style.getPropertyValue('--u'), '0.08');
    assert.match(bar.title, /: 0\.0%$/);
    assert.match(bar.querySelector('.sr-only').textContent, /, 0\.0%$/);
  }
});

test('api-status: preserves exact classes and --u values for valid uptime rows', async () => {
  const { window, document } = makeWindow();
  window.SiteApi = {
    enabled: () => true,
    get: async () => ({
      ok: false,
      redis: true,
      uptime30d: 0.95,
      uptime24h: 0.5,
      days: [
        { date: '2026-10-01', uptime: 1 },
        { date: '2026-10-02', uptime: 0.95 },
        { date: '2026-10-03', uptime: 0.5 },
        { date: '2026-10-04', uptime: 0 }
      ]
    })
  };
  run(window, 'js/components/mount.js');
  document.body.innerHTML =
    '<span id="dot" data-component="api-dot" hidden></span>' +
    '<div id="strip" data-component="uptime-strip" hidden></div>';
  run(window, 'js/components/api-status.js');
  await tick(10);

  const dot = document.getElementById('dot');
  assert.equal(dot.hidden, false);
  assert.ok(dot.classList.contains('is-down'));
  assert.equal(dot.querySelector('a').textContent, 'API having a moment');

  const bars = [...document.querySelectorAll('#strip .uptime-bar')];
  assert.deepEqual(
    bars.map((b) => [b.className, b.style.getPropertyValue('--u'), b.title]),
    [
      ['uptime-bar is-full', '1', '2026-10-01: 100.0%'],
      ['uptime-bar is-dip', '0.95', '2026-10-02: 95.0%'],
      ['uptime-bar is-down', '0.5', '2026-10-03: 50.0%'],
      ['uptime-bar is-down', '0.08', '2026-10-04: 0.0%']
    ]
  );
});

test('api-status: leaves disconnected hosts untouched when async status settles', async () => {
  const { window, document } = makeWindow();
  const gate = deferred();
  window.SiteApi = { enabled: () => true, get: () => gate.promise };
  run(window, 'js/components/mount.js');
  document.body.innerHTML =
    '<span id="dot" data-component="api-dot" hidden></span>' +
    '<div id="strip" data-component="uptime-strip" hidden></div>';
  const dot = document.getElementById('dot');
  const strip = document.getElementById('strip');
  run(window, 'js/components/api-status.js');

  dot.remove();
  strip.remove();
  gate.resolve({ ok: true, redis: true, uptime30d: 1, uptime24h: 1, days: [{ date: '2026-10-01', uptime: 1 }] });
  await tick(10);

  assert.equal(dot.hidden, true);
  assert.equal(dot.textContent, '');
  assert.equal(strip.hidden, true);
  assert.equal(strip.textContent, '');
});

/* ---- Now Playing ------------------------------------------------------ */

test('now-playing: omits trailing comma when data.at is invalid', () => {
  const { window } = makeWindow();
  run(window, 'js/components/now-playing.js');

  assert.equal(
    window.NowPlaying.format({ game: 'Hades', at: 'not-a-date' }),
    'last played Hades'
  );
  assert.equal(
    window.NowPlaying.format({ game: 'Hades', at: 'not-a-date', recentMinutes: 90 }),
    'last played Hades · 1.5h these two weeks'
  );
});

test('now-playing: preserves comma for valid dates and formats live/recent states', () => {
  const { window } = makeWindow();
  run(window, 'js/components/now-playing.js');

  const now = Date.now();
  assert.equal(window.NowPlaying.format(null), '');
  assert.equal(window.NowPlaying.format({}), '');
  assert.equal(
    window.NowPlaying.format({ game: 'Hollow Knight', now: true }),
    'playing Hollow Knight right now'
  );
  assert.equal(
    window.NowPlaying.format({ game: 'Hades', at: new Date(now - 5 * 60000).toISOString() }),
    'last played Hades, 5 minutes ago'
  );
  assert.equal(
    window.NowPlaying.format({
      game: 'Hades',
      at: new Date(now - 60 * 60000).toISOString(),
      recentMinutes: 45
    }),
    'last played Hades, 1 hour ago · 45m these two weeks'
  );
  assert.equal(
    window.NowPlaying.format({ game: 'Hades', at: new Date(now - 48 * 60 * 60000).toISOString() }),
    'last played Hades, 2 days ago'
  );
});

test('now-playing: mounts into connected host and ignores disconnected host', async () => {
  const { window, document } = makeWindow();
  const gate = deferred();
  window.SiteApi = { enabled: () => true, get: () => gate.promise };
  run(window, 'js/components/mount.js');
  document.body.innerHTML =
    '<p id="live" data-component="now-playing" hidden></p>' +
    '<p id="stale" data-component="now-playing" hidden></p>';
  const live = document.getElementById('live');
  const stale = document.getElementById('stale');
  run(window, 'js/components/now-playing.js');

  stale.remove();
  gate.resolve({ game: 'Celeste', now: true });
  await tick(10);

  assert.equal(live.hidden, false);
  assert.equal(live.textContent, 'playing Celeste right now');
  assert.equal(stale.hidden, true);
  assert.equal(stale.textContent, '');
});

/* ---- View Counter ----------------------------------------------------- */

test('view-counter: normalizes /index.html to / and retries after failed hit', async () => {
  const { window, document } = makeWindow({ url: 'https://jayptl.me/index.html' });
  const sentPaths = [];
  window.SiteApi = {
    enabled: () => true,
    post: async (_url, body) => {
      sentPaths.push(body.path);
      if (sentPaths.length === 1) throw new Error('offline');
      return { views: 12, total: 345 };
    }
  };
  run(window, 'js/components/mount.js');
  document.body.innerHTML = '<span id="vc1" data-component="view-count" data-scope="page" hidden><span data-odometer></span></span>';
  run(window, 'js/components/view-counter.js');
  await tick(10);

  assert.deepEqual(sentPaths, ['/']);
  assert.equal(document.getElementById('vc1').hidden, true);

  document.body.innerHTML = '<span id="vc2" data-component="view-count" data-scope="page" hidden><span data-odometer></span></span>';
  window.Mount.scan(document);
  await tick(10);

  assert.deepEqual(sentPaths, ['/', '/']);
  const vc2 = document.getElementById('vc2');
  assert.equal(vc2.hidden, false);
  assert.equal(vc2.querySelector('[data-odometer]').textContent, '12');
});

test('view-counter: normalizes subdirectory index and non-index .html paths accurately', async () => {
  const cases = [
    ['https://jayptl.me/index.html', '/'],
    ['https://jayptl.me/projects/index.html', '/projects'],
    ['https://jayptl.me/projects/', '/projects'],
    ['https://jayptl.me/index-card.html', '/index-card'],
    ['https://jayptl.me/', '/']
  ];

  for (const [url, expected] of cases) {
    const { window } = makeWindow({ url });
    const sent = [];
    window.SiteApi = {
      enabled: () => true,
      post: async (_endpoint, body) => {
        sent.push(body.path);
        return { views: 1, total: 10 };
      }
    };
    run(window, 'js/components/view-counter.js');
    await window.ViewCounter.hit();
    assert.deepEqual(sent, [expected], `${url} normalizes to ${expected}`);
  }
});

test('view-counter: deduplicates concurrent page/site mounts and cached hits on the same path', async () => {
  const { window, document } = makeWindow({ url: 'https://jayptl.me/projects/genuinest.html' });
  let calls = 0;
  const gate = deferred();
  const odometerCalls = [];
  window.DigitOdometer = {
    set: (el, n) => {
      odometerCalls.push([el.id, n]);
      el.textContent = String(n);
    }
  };
  window.SiteApi = {
    enabled: () => true,
    post: (_endpoint, body) => {
      calls += 1;
      assert.equal(body.path, '/projects/genuinest');
      return gate.promise;
    }
  };
  run(window, 'js/components/mount.js');
  document.body.innerHTML =
    '<span id="pageWrap" data-component="view-count" data-scope="page" hidden><span id="pageNum" data-odometer></span></span>' +
    '<span id="siteWrap" data-component="view-count" data-scope="site" hidden><span id="siteNum" data-odometer></span></span>';
  run(window, 'js/components/view-counter.js');

  assert.equal(calls, 1, 'concurrent page and site counters share one POST /v1/hit');

  gate.resolve({ views: 42, total: 1234 });
  await tick(10);

  assert.equal(document.getElementById('pageWrap').hidden, false);
  assert.equal(document.getElementById('siteWrap').hidden, false);
  assert.deepEqual(odometerCalls, [['pageNum', 42], ['siteNum', 1234]]);

  // Subsequent mount on the same path reuses the successful hit promise.
  const extra = document.createElement('span');
  extra.setAttribute('data-component', 'view-count');
  extra.setAttribute('data-scope', 'site');
  extra.hidden = true;
  extra.innerHTML = '<span id="extraNum" data-odometer></span>';
  document.body.appendChild(extra);
  window.Mount.scan(document);
  await tick(10);

  assert.equal(calls, 1, 'successful hit stays deduplicated on the same path');
  assert.equal(extra.hidden, false);
  assert.equal(document.getElementById('extraNum').textContent, '1234');
});

test('view-counter: ignores disconnected hosts and does not let stale failures clear a new route', async () => {
  const { window, document } = makeWindow({ url: 'https://jayptl.me/about' });
  const first = deferred();
  const second = deferred();
  const sentPaths = [];
  window.SiteApi = {
    enabled: () => true,
    post: (_endpoint, body) => {
      sentPaths.push(body.path);
      return sentPaths.length === 1 ? first.promise : second.promise;
    }
  };
  run(window, 'js/components/mount.js');
  document.body.innerHTML = '<span id="vc" data-component="view-count" data-scope="page" hidden><span data-odometer></span></span>';
  const vc = document.getElementById('vc');
  run(window, 'js/components/view-counter.js');

  // Disconnect host and navigate to a new route before the first hit fails.
  vc.remove();
  window.history.pushState({}, '', '/colophon');
  const secondPromise = window.ViewCounter.hit();
  first.reject(new Error('aborted'));
  await tick(10);

  assert.equal(vc.hidden, true);
  assert.equal(vc.querySelector('[data-odometer]').textContent, '');

  // Second route's in-flight promise must still be deduplicated even after first failed.
  assert.equal(window.ViewCounter.hit(), secondPromise);
  second.resolve({ views: 7, total: 99 });
  assert.deepEqual(await secondPromise, { views: 7, total: 99 });
  assert.deepEqual(sentPaths, ['/about', '/colophon']);
});
