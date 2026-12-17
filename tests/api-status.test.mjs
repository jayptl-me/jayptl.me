import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const MOUNT_SRC = read('js/components/mount.js');
const API_STATUS_SRC = read('js/components/api-status.js');

const flush = () => new Promise((r) => setTimeout(r, 0));

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup({ enabled = true, get } = {}) {
  const window = new Window({ url: 'https://jayptl.me/colophon' });
  const document = window.document;
  document.body.innerHTML = [
    '<section id="uptime">',
    '  <p class="hud-readout"><span class="footer-api" data-component="api-dot"></span></p>',
    '  <div class="uptime-strip" data-component="uptime-strip"></div>',
    '</section>',
  ].join('');

  const calls = [];
  window.SiteApi = {
    enabled: () => enabled,
    get: (p) => {
      calls.push(p);
      return get ? get(p, calls.length) : Promise.resolve(null);
    },
  };

  new Function('window', 'document', MOUNT_SRC)(window, document);
  new Function('window', 'document', API_STATUS_SRC)(window, document);

  return {
    window,
    document,
    calls,
    dot: document.querySelector('[data-component="api-dot"]'),
    strip: document.querySelector('[data-component="uptime-strip"]'),
  };
}

test('api-status: renders 30-bar loading skeleton and aria-busy while /v1/status is pending', async () => {
  const d = createDeferred();
  const { dot, strip, calls, window } = setup({ get: () => d.promise });

  try {
    assert.equal(calls.length, 1, 'dot and strip share one in-flight /v1/status call');
    assert.equal(calls[0], '/v1/status');

    assert.equal(dot.hidden, false);
    assert.equal(dot.getAttribute('aria-busy'), 'true');
    assert.ok(dot.classList.contains('is-loading'));
    assert.match(dot.textContent, /Checking API status/);

    assert.equal(strip.hidden, false);
    assert.equal(strip.getAttribute('aria-busy'), 'true');
    assert.ok(strip.classList.contains('is-loading'));
    assert.equal(strip.querySelectorAll('.uptime-bar--skeleton').length, 30);

    d.resolve({
      ok: true,
      redis: true,
      uptime24h: 1,
      uptime30d: 0.998,
      days: [{ date: '2026-11-30', uptime: 1 }],
    });
    await flush();

    assert.equal(dot.hasAttribute('aria-busy'), false);
    assert.equal(strip.hasAttribute('aria-busy'), false);
    assert.ok(dot.classList.contains('is-up'));
    assert.match(dot.textContent, /API up, 99\.8% this month/);
    assert.equal(strip.querySelectorAll('.uptime-bar:not(.uptime-bar--skeleton)').length, 1);
  } finally {
    window.close();
  }
});

test('api-status: resets cache on null failure, shows error banner with Retry, and deduplicates rapid clicks', async () => {
  const first = createDeferred();
  const second = createDeferred();
  const responses = [first.promise, second.promise];
  const { dot, strip, calls, window } = setup({
    get: () => responses.shift() || Promise.resolve(null),
  });

  try {
    first.resolve(null);
    await flush();

    assert.equal(calls.length, 1);
    assert.equal(dot.hasAttribute('aria-busy'), false);
    assert.ok(dot.classList.contains('is-error'));
    assert.match(dot.textContent, /API status unavailable/);

    const banner = strip.querySelector('.uptime-banner--error[role="status"]');
    assert.ok(banner, 'error banner renders with role="status"');
    const retryBtn = banner.querySelector('button.uptime-retry');
    assert.ok(retryBtn, 'Retry button renders inside error banner');
    assert.equal(retryBtn.textContent, 'Retry');

    // Click Retry and immediately click again while second request is in flight.
    retryBtn.click();
    assert.equal(strip.getAttribute('aria-busy'), 'true', 'Retry restores aria-busy');
    assert.equal(strip.querySelectorAll('.uptime-bar--skeleton').length, 30, 'Retry restores 30-bar skeleton');
    assert.equal(dot.getAttribute('aria-busy'), 'true', 'Retry restores dot loading state');
    retryBtn.click();
    await flush();
    assert.equal(calls.length, 2, 'duplicate Retry clicks while in-flight do not send extra requests');

    second.resolve({
      ok: true,
      redis: true,
      uptime24h: 1,
      uptime30d: 1,
      days: [
        { date: '2026-11-29', uptime: 0.95 },
        { date: '2026-11-30', uptime: 1 },
      ],
    });
    await flush();

    assert.ok(dot.classList.contains('is-up'));
    assert.equal(strip.querySelector('.uptime-banner--error'), null);
    assert.equal(strip.querySelectorAll('.uptime-bar').length, 2);
  } finally {
    window.close();
  }
});

test('api-status: resets cache on rejected promise and allows retry recovery', async () => {
  let attempt = 0;
  const { strip, calls, window } = setup({
    get: () => {
      attempt += 1;
      if (attempt === 1) return Promise.reject(new Error('network down'));
      return Promise.resolve({
        ok: true,
        redis: true,
        uptime24h: 1,
        uptime30d: 0.995,
        days: [{ date: '2026-11-30', uptime: 1 }],
      });
    },
  });

  try {
    await flush();
    assert.equal(calls.length, 1);
    const retryBtn = strip.querySelector('button.uptime-retry');
    assert.ok(retryBtn, 'renders Retry after rejected promise');

    retryBtn.click();
    await flush();

    assert.equal(calls.length, 2);
    assert.equal(strip.querySelectorAll('.uptime-bar').length, 1);
  } finally {
    window.close();
  }
});

test('api-status: renders bespoke empty state when s.days is empty', async () => {
  const { dot, strip, window } = setup({
    get: () =>
      Promise.resolve({
        ok: true,
        redis: true,
        uptime24h: 0,
        uptime30d: 0,
        days: [],
      }),
  });

  try {
    await flush();
    assert.ok(dot.classList.contains('is-up'));
    assert.ok(strip.classList.contains('is-empty'));
    assert.equal(strip.querySelectorAll('.uptime-bar').length, 0);
    const emptyBanner = strip.querySelector('.uptime-banner--empty');
    assert.ok(emptyBanner, 'renders bespoke empty state banner');
    assert.match(emptyBanner.textContent, /No daily heartbeat records exist yet/i);
  } finally {
    window.close();
  }
});

test('api-status: renders specific degraded copy for API, Redis, or both failures', async () => {
  const cases = [
    { ok: false, redis: true, expectRe: /API health check failed.*Retry or check back later/i },
    { ok: true, redis: false, expectRe: /Redis store unavailable.*Retry or check back later/i },
    { ok: false, redis: false, expectRe: /API and Redis unavailable.*Retry or check back later/i },
  ];

  for (const c of cases) {
    const { dot, window } = setup({
      get: () =>
        Promise.resolve({
          ok: c.ok,
          redis: c.redis,
          uptime24h: 0.5,
          uptime30d: 0.9,
          days: [{ date: '2026-11-30', uptime: 0.5 }],
        }),
    });

    try {
      await flush();
      assert.ok(dot.classList.contains('is-down'));
      assert.doesNotMatch(dot.textContent, /having a moment/i);
      assert.match(dot.textContent, c.expectRe);
      assert.ok(dot.querySelector('button.uptime-retry'), 'degraded state offers Retry action');
    } finally {
      window.close();
    }
  }
});

test('api-status: keeps hosts hidden and skips fetch when SiteApi.enabled() is false', async () => {
  const { dot, strip, calls, window } = setup({ enabled: false });

  try {
    await flush();
    assert.equal(calls.length, 0);
    assert.equal(dot.hidden, true);
    assert.equal(strip.hidden, true);
    assert.equal(dot.hasAttribute('aria-busy'), false);
    assert.equal(strip.hasAttribute('aria-busy'), false);
  } finally {
    window.close();
  }
});

test('api-status: ignores async updates when elements are disconnected before settlement', async () => {
  const d = createDeferred();
  const { dot, strip, window } = setup({ get: () => d.promise });

  try {
    dot.remove();
    strip.remove();
    d.resolve({
      ok: true,
      redis: true,
      uptime24h: 1,
      uptime30d: 1,
      days: [{ date: '2026-11-30', uptime: 1 }],
    });
    await flush();

    assert.ok(dot.classList.contains('is-loading'), 'disconnected dot is not updated after removal');
    assert.ok(strip.classList.contains('is-loading'), 'disconnected strip is not updated after removal');
  } finally {
    window.close();
  }
});

test('api-status: colophon markup and reduced-motion CSS follow spec', () => {
  const html = read('pages/colophon.html');
  const win = new Window({ url: 'https://jayptl.me/colophon' });
  try {
    win.document.write(html);
    const dot = win.document.querySelector('#uptime [data-component="api-dot"]');
    const strip = win.document.querySelector('#uptime [data-component="uptime-strip"]');
    assert.ok(dot, 'colophon mounts api-dot inside #uptime');
    assert.ok(strip, 'colophon mounts uptime-strip inside #uptime');
    assert.equal(dot.hasAttribute('hidden'), false, 'api-dot is not hardcoded hidden');
    assert.equal(strip.hasAttribute('hidden'), false, 'uptime-strip is not hardcoded hidden');
  } finally {
    win.close();
  }

  const css = read('css/components/api-status.css');
  assert.match(
    css,
    /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.uptime-bar--skeleton[\s\S]*?animation:\s*none/,
    'reduced-motion disables skeleton animation'
  );
});
