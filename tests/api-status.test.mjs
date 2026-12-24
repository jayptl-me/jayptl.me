import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { Window } from 'happy-dom';

const source = fs.readFileSync(new URL('../js/components/api-status.js', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../pages/colophon.html', import.meta.url), 'utf8');
const dayKey = (date) => date.toISOString().slice(0, 10);
const today = dayKey(new Date());
const yesterday = dayKey(new Date(Date.now() - 86400000));
const fresh = (overrides = {}) => ({ ok: true, redis: true, lastTick: new Date().toISOString(), uptime24h: 1,
  uptime30d: 0.95, days: [{ date: yesterday, uptime: 0 }, { date: today, uptime: 1 }], ...overrides });
const success = (data) => ({ ok: true, data });
const failure = (reason = 'offline') => ({ ok: false, reason, data: null });
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

function setup(result) {
  const window = new Window({ url: 'https://jayptl.me/colophon' });
  const { document } = window;
  document.body.innerHTML = html.match(/<section id="uptime"[\s\S]*?<\/section>/)[0];
  const reads = [];
  const registrations = {};
  let response = result;
  window.SiteApi = {
    enabled: () => true,
    getResult: (path) => { reads.push(path); return Promise.resolve(response); },
    get: (path) => { reads.push(path); return Promise.resolve(response.ok ? response.data : null); }
  };
  window.Mount = { register: (name, spec) => { registrations[name] = spec; } };
  new Function('window', 'document', source)(window, document);
  const dot = document.querySelector('[data-component="api-dot"]');
  const strip = document.querySelector('[data-component="uptime-strip"]');
  registrations['api-dot'].mount(dot);
  const state = registrations['uptime-strip'].mount(strip);
  return { window, document, dot, strip, state, registrations, reads, setResponse: (value) => { response = value; } };
}

test('status is visibly useful with no JS or no response', () => {
  const t = setup(failure());
  assert.equal(t.dot.hidden, false);
  assert.equal(t.strip.hidden, false);
  assert.match(t.strip.textContent, /requires a connection/);
});

test('offline and parse errors never become zero uptime', async () => {
  for (const reason of ['offline', 'timeout', 'http_error', 'parse_error', 'disabled']) {
    const t = setup(failure(reason));
    await flush();
    assert.match(t.dot.textContent, /unavailable/);
    assert.equal(t.strip.hidden, false);
    assert.match(t.strip.textContent, /Daily uptime history unavailable/);
    assert.deepEqual(t.reads, ['/v1/status']);
    assert.doesNotMatch(t.strip.textContent, /0\.0%/);
  }
});

test('degraded storage is not reported as measured downtime', async () => {
  const t = setup(success({ ok: false, redis: false, lastTick: null, uptime24h: 0, uptime30d: 0, days: [] }));
  await flush();
  assert.match(t.dot.textContent, /API degraded/);
  assert.doesNotMatch(t.strip.textContent, /0\.0%/);
});

test('no heartbeat history is not reported as 0%', async () => {
  const t = setup(success(fresh({ lastTick: null, uptime24h: 0, uptime30d: 0, days: [] })));
  await flush();
  assert.match(t.dot.textContent, /API reachable/);
  assert.match(t.strip.textContent, /No recorded heartbeats yet/);
  assert.doesNotMatch(t.strip.textContent, /0\.0%/);
});

test('known 0% data remains distinct from 28 unmeasured days, requests coalesced', async () => {
  const t = setup(success(fresh({ uptime24h: 0 })));
  await flush();
  assert.match(t.dot.textContent, /API reachable/);
  assert.deepEqual(t.reads, ['/v1/status']);
  const cells = [...t.strip.querySelectorAll('.uptime-bar')];
  assert.equal(cells.length, 30);
  assert.equal(cells.filter((c) => c.classList.contains('is-unknown')).length, 28);
  assert.equal(cells[28].style.getPropertyValue('--u'), '0');
  assert.ok(cells[28].classList.contains('is-zero'));
  assert.match(cells[28].title, /0\.0% uptime/);
  assert.match(cells[0].title, /not measured/);
  assert.match(t.strip.textContent, /2\/30 UTC dates measured/);
  assert.match(t.strip.textContent, /Last recorded heartbeat:/);
});

test('delayed heartbeats retain actual history with explicit delayed label', async () => {
  const t = setup(success(fresh({ lastTick: new Date(Date.now() - 7200000).toISOString() })));
  await flush();
  assert.match(t.dot.textContent, /Heartbeat delayed/);
  assert.match(t.strip.textContent, /95\.0%/);
});

test('invalid schemas, duplicate dates and impossible values fail closed', async () => {
  const bad = [
    {}, fresh({ lastTick: 'invalid' }), fresh({ uptime24h: undefined }), fresh({ uptime30d: 1.1 }),
    fresh({ days: [{ date: today, uptime: '1' }] }), fresh({ days: [{ date: '2026-02-30', uptime: 1 }] }),
    fresh({ days: [{ date: today, uptime: 1 }, { date: today, uptime: 0 }] }),
    fresh({ days: [{ date: dayKey(new Date(Date.now() + 86400000)), uptime: 1 }] }),
    fresh({ days: [] }), fresh({ days: [{ date: today, uptime: -0.2 }] })
  ];
  for (const payload of bad) {
    const t = setup(success(payload));
    await flush();
    assert.match(t.dot.textContent, /unavailable/);
    assert.equal(t.strip.querySelectorAll('.uptime-bar').length, 0);
  }
});

test('keyboard and tap give the exact date and value for one chart day', async () => {
  const t = setup(success(fresh()));
  await flush();
  const graph = t.strip.querySelector('.uptime-bars');
  const detail = t.strip.querySelector('.uptime-detail');
  graph.dispatchEvent(new t.window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  assert.equal(detail.textContent, yesterday + ': 0.0% uptime');
  graph.dispatchEvent(new t.window.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
  assert.match(detail.textContent, /not measured/);
  t.strip.querySelector('[aria-label="Next day"]').click();
  assert.match(detail.textContent, /not measured/);
  graph.querySelector('li:last-child').click();
  assert.equal(detail.textContent, today + ': 100.0% uptime');
});

test('refresh retries a failed request, updates both views and preserves keyboard focus', async () => {
  const t = setup(failure());
  await flush();
  t.setResponse(success(fresh()));
  const button = t.strip.querySelector('.uptime-refresh');
  button.focus();
  button.click();
  await flush();
  assert.equal(t.reads.length, 2);
  assert.match(t.dot.textContent, /API reachable/);
  assert.equal(t.strip.querySelectorAll('.uptime-bar').length, 30);
  assert.equal(t.document.activeElement, t.strip.querySelector('.uptime-refresh'));
});

test('an unmounted strip does not get changed by a pending reply', async () => {
  const t = setup(success(fresh()));
  t.registrations['uptime-strip'].unmount(t.strip, t.state);
  await flush();
  assert.equal(t.strip.querySelector('.uptime-bars'), null);
});

test('uptime track margins override the global list last-child exception', () => {
  const window = new Window();
  const { document } = window;
  const style = document.createElement('style');
  style.textContent = ['../css/base/variables.css', '../css/base/typography.css', '../css/components/api-status.css']
    .map((path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8')).join('\n');
  document.head.appendChild(style);
  document.body.innerHTML = '<ol class="uptime-bars">' + '<li class="uptime-bar"></li>'.repeat(30) + '</ol>';
  const margins = [...document.querySelectorAll('.uptime-bar')].map((el) => window.getComputedStyle(el).marginBottom);
  assert.deepEqual(margins, Array(30).fill('0px'), 'every candle track must share an identical baseline margin');
});

test('navigation keys use named, decorative site arrows and respect endpoint disabling', async () => {
  const t = setup(success(fresh()));
  await flush();
  const older = t.strip.querySelector('[aria-label="Previous day"]');
  const newer = t.strip.querySelector('[aria-label="Next day"]');
  const detail = t.strip.querySelector('.uptime-detail');
  assert.equal(older.querySelector('.arrow--left').getAttribute('aria-hidden'), 'true');
  assert.equal(newer.querySelector('.arrow--right').getAttribute('aria-hidden'), 'true');
  assert.equal(older.textContent, '');
  assert.equal(newer.textContent, '');
  assert.equal(newer.getAttribute('aria-disabled'), 'true');
  newer.click();
  assert.equal(detail.textContent, today + ': 100.0% uptime');
  older.click();
  assert.equal(detail.textContent, yesterday + ': 0.0% uptime');
  assert.equal(newer.getAttribute('aria-disabled'), 'false');
  newer.click();
  assert.equal(detail.textContent, today + ': 100.0% uptime');
  assert.equal(newer.getAttribute('aria-disabled'), 'true');
});

test('marks dot and strip aria-busy while initial request is pending and clears on settlement', async () => {
  const t = setup(success(fresh()));
  assert.equal(t.dot.getAttribute('aria-busy'), 'true');
  assert.equal(t.strip.getAttribute('aria-busy'), 'true');
  await flush();
  assert.equal(t.dot.hasAttribute('aria-busy'), false);
  assert.equal(t.strip.hasAttribute('aria-busy'), false);
});

test('degraded description distinguishes API, heartbeat storage, and combined failures', async () => {
  const cases = [
    { ok: false, redis: true, expectRe: /API health check failed\. Refresh to try again/i },
    { ok: true, redis: false, expectRe: /heartbeat storage is unavailable\. Refresh to try again/i },
    { ok: false, redis: false, expectRe: /API health check failed and heartbeat storage is unavailable/i }
  ];
  for (const c of cases) {
    const t = setup(success({ ok: c.ok, redis: c.redis, lastTick: null, uptime24h: 0, uptime30d: 0, days: [] }));
    await flush();
    assert.match(t.dot.textContent, /API degraded/);
    assert.match(t.strip.textContent, c.expectRe);
  }
});

test('rejected status request resets cache, deduplicates rapid refresh clicks, and recovers', async () => {
  const window = new Window({ url: 'https://jayptl.me/colophon' });
  const { document } = window;
  document.body.innerHTML = html.match(/<section id="uptime"[\s\S]*?<\/section>/)[0];
  const reads = [];
  const registrations = {};
  let resolveSecond;
  window.SiteApi = {
    enabled: () => true,
    getResult: (path) => {
      reads.push(path);
      if (reads.length === 1) return Promise.reject(new Error('network down'));
      return new Promise((res) => { resolveSecond = res; });
    }
  };
  window.Mount = { register: (name, spec) => { registrations[name] = spec; } };
  new Function('window', 'document', source)(window, document);
  const dot = document.querySelector('[data-component="api-dot"]');
  const strip = document.querySelector('[data-component="uptime-strip"]');
  registrations['api-dot'].mount(dot);
  registrations['uptime-strip'].mount(strip);
  await flush();

  assert.equal(reads.length, 1);
  assert.match(dot.textContent, /unavailable/);
  const button = strip.querySelector('.uptime-refresh');
  button.click();
  button.click();
  await flush();
  assert.equal(reads.length, 2, 'duplicate refresh clicks while in flight do not send extra requests');
  assert.equal(strip.getAttribute('aria-busy'), 'true');

  resolveSecond(success(fresh()));
  await flush();
  assert.equal(strip.hasAttribute('aria-busy'), false);
  assert.match(dot.textContent, /API reachable/);
  assert.equal(strip.querySelectorAll('.uptime-bar').length, 30);
});

test('disconnected dot and strip are not mutated when status settles', async () => {
  const t = setup(success(fresh()));
  t.dot.remove();
  t.strip.remove();
  await flush();
  assert.equal(t.dot.getAttribute('aria-busy'), 'true');
  assert.equal(t.strip.getAttribute('aria-busy'), 'true');
  assert.equal(t.strip.querySelector('.uptime-bars'), null);
});
