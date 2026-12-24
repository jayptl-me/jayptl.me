// The export and the /admin page.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { boot, MON_0830_IST } from '../helpers/boot.mjs';

function createAdminHarness(fetchImpl) {
  function makeNode(tag, id = '') {
    const attrs = {};
    const listeners = {};
    const node = {
      tagName: String(tag).toUpperCase(),
      id,
      className: '',
      type: '',
      value: '',
      checked: false,
      disabled: false,
      isConnected: true,
      childNodes: [],
      _text: '',
      get firstChild() { return this.childNodes[0] || null; },
      get textContent() {
        if (this.childNodes.length) return this.childNodes.map((c) => c.textContent).join('');
        return this._text;
      },
      set textContent(v) {
        for (const child of this.childNodes) child.isConnected = false;
        this.childNodes = [];
        this._text = String(v);
      },
      appendChild(child) {
        this.childNodes.push(child);
        child.isConnected = this.isConnected;
        return child;
      },
      removeChild(child) {
        const i = this.childNodes.indexOf(child);
        if (i >= 0) this.childNodes.splice(i, 1);
        child.isConnected = false;
        return child;
      },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
      removeAttribute(k) { delete attrs[k]; },
      addEventListener(type, fn) {
        (listeners[type] ||= []).push(fn);
      },
      dispatch(type, event = { preventDefault() {} }) {
        for (const fn of (listeners[type] || [])) fn(event);
      },
      find(pred) {
        if (pred(this)) return this;
        for (const child of this.childNodes) {
          if (typeof child.find === 'function') {
            const hit = child.find(pred);
            if (hit) return hit;
          }
        }
        return null;
      }
    };
    return node;
  }

  const elements = {
    current: makeNode('div', 'current'),
    playForm: makeNode('form', 'playForm'),
    secret: makeNode('input', 'secret'),
    game: makeNode('input', 'game'),
    platform: makeNode('input', 'platform'),
    now: makeNode('input', 'now'),
    at: makeNode('input', 'at'),
    save: makeNode('button', 'save'),
    clear: makeNode('button', 'clear'),
    msg: makeNode('p', 'msg')
  };
  elements.now.checked = true;

  const storage = new Map();
  const document = {
    getElementById: (id) => elements[id] || null,
    createElement: (tag) => makeNode(tag),
    createTextNode: (text) => ({ textContent: String(text) })
  };
  const sessionStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => { storage.set(k, String(v)); }
  };

  return {
    elements,
    storage,
    run(scriptSource) {
      vm.runInNewContext(scriptSource, {
        document,
        sessionStorage,
        fetch: fetchImpl,
        Date,
        JSON,
        String,
        Promise
      });
    }
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const jsonResponse = (value, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

test('export needs the admin secret, not the scheduler key, and returns views and bookings', async () => {
  const t = await boot();
  await t.call('POST', '/v1/hit', { body: { path: '/about' } });
  assert.equal((await t.call('GET', '/v1/export')).status, 401);
  assert.equal((await t.call('GET', '/v1/export', { token: 'tick-secret' })).status, 401, 'the scheduler key cannot read guest data');
  const r = await t.call('GET', '/v1/export', { token: 'admin-secret' });
  assert.equal(r.status, 200);
  assert.equal(r.body.views.paths['/about'], 1);
  assert.ok(Array.isArray(r.body.bookings));
  await t.close();
});

test('admin page is served with a strict CSP and no inline script', async () => {
  const t = await boot();
  const page = await t.call('GET', '/admin');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
  assert.ok(!/<script>/.test(page.body), 'no inline scripts');
  assert.match(page.body, /noindex/);
  await t.close();
});

test('ip-check shows the owner what each address header says, behind the admin key only', async () => {
  const t = await boot();
  assert.equal((await t.call('GET', '/v1/admin/ip-check')).status, 401);
  const r = await t.call('GET', '/v1/admin/ip-check', { token: 'admin-secret', ip: '1.2.3.4, 203.0.113.7', headers: { 'CF-Connecting-IP': '198.51.100.1' } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, {
    trustEdge: false,
    forwardedHops: 1,
    used: '203.0.113.7',
    edgeHeader: '198.51.100.1',
    forwardedFor: ['1.2.3.4', '203.0.113.7']
  });
  await t.close();
});

test('export reads views, bookings and playing concurrently', async () => {
  const t = await boot();
  await t.call('POST', '/v1/hit', { body: { path: '/about' } });
  const delayMs = 80;
  let inFlight = 0;
  let maxInFlight = 0;

  const track = async (fn) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      await new Promise((r) => setTimeout(r, delayMs));
      return await fn();
    } finally {
      inFlight--;
    }
  };

  const origPipeline = t.redis.pipeline;
  t.redis.pipeline = async (list) => {
    if (list[0]?.[0] === 'HGETALL' && list[0]?.[1] === 'v:paths') return track(() => origPipeline(list));
    return origPipeline(list);
  };

  const origCommand = t.redis.command;
  t.redis.command = async (args) => {
    if (args[0] === 'ZRANGEBYSCORE' || (args[0] === 'GET' && args[1] === 'play:manual')) {
      return track(() => origCommand(args));
    }
    return origCommand(args);
  };

  const started = performance.now();
  const r = await t.call('GET', '/v1/export', { token: 'admin-secret' });
  const elapsed = performance.now() - started;

  assert.equal(r.status, 200);
  assert.equal(r.body.views.paths['/about'], 1);
  assert.ok(Array.isArray(r.body.bookings));
  assert.equal(r.body.playing, null);
  assert.equal(maxInFlight, 3, 'all three export store reads overlap in flight');
  assert.ok(elapsed < delayMs * 2.5, `expected parallel latency < ${delayMs * 2.5}ms, got ${elapsed.toFixed(1)}ms`);
  await t.close();
});

test('admin page serves structured loading skeleton, no inline handlers, and accessible CSS tokens', async () => {
  const t = await boot();
  const [page, css, js] = await Promise.all([
    t.call('GET', '/admin'),
    t.call('GET', '/admin.css'),
    t.call('GET', '/admin.js')
  ]);

  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
  assert.ok(!/<script>/.test(page.body), 'no inline scripts');
  assert.ok(!/\son[a-z]+\s*=/i.test(page.body), 'no inline event handlers');
  assert.match(page.body, /id="current"[^>]*aria-busy="true"/);
  assert.match(page.body, /class="skeleton"/);
  assert.match(page.body, /id="save"/);

  assert.equal(css.status, 200);
  assert.match(css.body, /@media\s*\(prefers-color-scheme:\s*dark\)/);
  assert.match(css.body, /@media\s*\(max-width:\s*600px\)/);
  assert.match(css.body, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css.body, /animation:\s*none/);

  assert.equal(js.status, 200);
  assert.match(js.body, /!r\.ok/);
  await t.close();
});

test('admin load() renders skeleton while busy, distinct empty state on 200 {}, and active game on 200 payload', async () => {
  const t = await boot();
  const js = (await t.call('GET', '/admin.js')).body;

  let resolveFetch;
  const responses = [
    new Promise((resolve) => { resolveFetch = resolve; }),
    Promise.resolve(jsonResponse({
      game: 'Hades II',
      platform: 'Steam',
      now: true,
      at: '2026-12-01T10:20:30.000Z',
      source: 'steam'
    }))
  ];
  let callIndex = 0;
  const h = createAdminHarness(() => responses[callIndex++]);
  h.run(js);

  assert.equal(h.elements.current.getAttribute('aria-busy'), 'true');
  assert.equal(h.elements.current.getAttribute('data-state'), 'loading');
  assert.ok(h.elements.current.find((n) => n.className === 'skeleton'));

  resolveFetch(jsonResponse({}));
  await flush();

  assert.equal(h.elements.current.getAttribute('aria-busy'), 'false');
  assert.equal(h.elements.current.getAttribute('data-state'), 'empty');
  assert.match(h.elements.current.textContent, /Steam/i);
  assert.match(h.elements.current.textContent, /manual/i);
  assert.match(h.elements.current.textContent, /form below/i);
  assert.ok(!h.elements.current.textContent.includes('!'));

  // Trigger another load via a second harness with an active game
  const h2 = createAdminHarness(() => responses[1]);
  h2.run(js);
  await flush();

  assert.equal(h2.elements.current.getAttribute('aria-busy'), 'false');
  assert.equal(h2.elements.current.getAttribute('data-state'), 'ready');
  assert.match(h2.elements.current.textContent, /Hades II/);
  assert.match(h2.elements.current.textContent, /Steam/);
  await t.close();
});

test('admin load() shows retryable error for 429, 503, non-JSON 502, and network failures instead of empty state', async () => {
  const t = await boot();
  const js = (await t.call('GET', '/admin.js')).body;

  const queue = [
    () => Promise.resolve(jsonResponse({ error: 'rate_limited', message: 'Too many requests' }, 429)),
    () => Promise.resolve(jsonResponse({ error: 'storage_unavailable', message: 'Storage is not configured' }, 503)),
    () => Promise.resolve(new Response('<html><body>502 Bad Gateway</body></html>', { status: 502, headers: { 'Content-Type': 'text/html' } })),
    () => Promise.reject(new TypeError('network down')),
    () => Promise.resolve(jsonResponse({
      game: 'Balatro',
      platform: 'Switch',
      now: true,
      at: '2026-12-01T10:20:30.000Z',
      source: 'manual'
    }))
  ];
  let fetchCount = 0;
  const h = createAdminHarness(() => queue[fetchCount++]());
  h.run(js);
  await flush();

  // 1. 429 JSON error without game field
  assert.equal(h.elements.current.getAttribute('aria-busy'), 'false');
  assert.equal(h.elements.current.getAttribute('data-state'), 'error');
  assert.match(h.elements.current.textContent, /429/);
  assert.ok(!h.elements.current.textContent.includes('!'));
  let retryBtn = h.elements.current.find((n) => n.tagName === 'BUTTON' && n.textContent === 'Retry');
  assert.ok(retryBtn, '429 error renders Retry button');

  // 2. Click Retry -> 503 JSON error
  retryBtn.dispatch('click');
  await flush();
  assert.equal(h.elements.current.getAttribute('data-state'), 'error');
  assert.match(h.elements.current.textContent, /503/);
  retryBtn = h.elements.current.find((n) => n.tagName === 'BUTTON' && n.textContent === 'Retry');
  assert.ok(retryBtn, '503 error renders Retry button');

  // 3. Click Retry -> 502 HTML non-JSON proxy error
  retryBtn.dispatch('click');
  await flush();
  assert.equal(h.elements.current.getAttribute('data-state'), 'error');
  assert.match(h.elements.current.textContent, /502/);
  retryBtn = h.elements.current.find((n) => n.tagName === 'BUTTON' && n.textContent === 'Retry');
  assert.ok(retryBtn, '502 non-JSON error renders Retry button');

  // 4. Click Retry -> network failure
  retryBtn.dispatch('click');
  await flush();
  assert.equal(h.elements.current.getAttribute('data-state'), 'error');
  assert.match(h.elements.current.textContent, /connection/i);
  retryBtn = h.elements.current.find((n) => n.tagName === 'BUTTON' && n.textContent === 'Retry');
  assert.ok(retryBtn, 'network error renders Retry button');

  // 5. Click Retry -> recovers to ready state
  retryBtn.dispatch('click');
  await flush();
  assert.equal(fetchCount, 5);
  assert.equal(h.elements.current.getAttribute('data-state'), 'ready');
  assert.match(h.elements.current.textContent, /Balatro/);
  await t.close();
});

test('admin form actions lock out duplicates, toggle aria-busy, re-enable in finally, and show actionable error copy', async () => {
  const t = await boot();
  const js = (await t.call('GET', '/admin.js')).body;

  let pendingResolve;
  const adminResponses = [
    () => new Promise((resolve) => { pendingResolve = resolve; }),
    () => Promise.resolve(jsonResponse({ message: 'Slow down' }, 429)),
    () => Promise.resolve(jsonResponse({ message: 'Admin is not configured' }, 503)),
    () => Promise.resolve(new Response('<html>502 Bad Gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } })),
    () => Promise.reject(new TypeError('offline'))
  ];
  let adminCalls = 0;

  const h = createAdminHarness((url) => {
    if (url === '/v1/playing') {
      return Promise.resolve(jsonResponse({}));
    }
    return adminResponses[adminCalls++]();
  });
  h.run(js);
  h.elements.secret.value = 'wrong-secret';
  h.elements.game.value = 'Hollow Knight';
  await flush();

  // Trigger submit and verify in-flight lockout
  h.elements.playForm.dispatch('submit', { preventDefault() {} });
  assert.equal(adminCalls, 1);
  assert.equal(h.elements.save.disabled, true);
  assert.equal(h.elements.clear.disabled, true);
  assert.equal(h.elements.save.getAttribute('aria-busy'), 'true');
  assert.equal(h.elements.clear.getAttribute('aria-busy'), 'true');
  assert.equal(h.elements.playForm.getAttribute('aria-busy'), 'true');
  assert.match(h.elements.msg.textContent, /Saving/i);

  // Duplicate submit and clear clicks are ignored while in-flight
  h.elements.playForm.dispatch('submit', { preventDefault() {} });
  h.elements.clear.dispatch('click');
  assert.equal(adminCalls, 1, 'duplicate requests are blocked while in-flight');

  // Resolve with 401 -> Admin secret guidance and buttons re-enabled
  pendingResolve(jsonResponse({ message: 'Unauthorized' }, 401));
  await flush();
  assert.equal(h.elements.save.disabled, false);
  assert.equal(h.elements.clear.disabled, false);
  assert.equal(h.elements.playForm.getAttribute('aria-busy'), 'false');
  assert.match(h.elements.msg.textContent, /Admin secret/i);
  assert.ok(!h.elements.msg.textContent.includes('!'));

  // 429 -> wait and retry
  h.elements.clear.dispatch('click');
  await flush();
  assert.equal(h.elements.save.disabled, false);
  assert.equal(h.elements.clear.disabled, false);
  assert.match(h.elements.msg.textContent, /wait.*retry/i);
  assert.ok(!h.elements.msg.textContent.includes('!'));

  // 503 -> server environment configuration
  h.elements.clear.dispatch('click');
  await flush();
  assert.equal(h.elements.save.disabled, false);
  assert.equal(h.elements.clear.disabled, false);
  assert.match(h.elements.msg.textContent, /server environment configuration/i);
  assert.ok(!h.elements.msg.textContent.includes('!'));

  // Non-JSON 502 -> status fallback without parse crash
  h.elements.clear.dispatch('click');
  await flush();
  assert.equal(h.elements.save.disabled, false);
  assert.equal(h.elements.clear.disabled, false);
  assert.match(h.elements.msg.textContent, /502/);
  assert.ok(!h.elements.msg.textContent.includes('!'));

  // Network failure -> uncertain receipt guidance, buttons still re-enabled
  h.elements.clear.dispatch('click');
  await flush();
  assert.equal(h.elements.save.disabled, false);
  assert.equal(h.elements.clear.disabled, false);
  assert.match(h.elements.msg.textContent, /not confirmed.*may have been applied/i);
  assert.ok(!h.elements.msg.textContent.includes('!'));
  await t.close();
});

test('admin static assets /admin.js and /admin.css return 200 with expected content types', async () => {
  const t = await boot();
  const js = await t.call('GET', '/admin.js');
  assert.equal(js.status, 200);
  assert.equal(js.headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.ok(typeof js.body === 'string' && js.body.length > 0);

  const css = await t.call('GET', '/admin.css');
  assert.equal(css.status, 200);
  assert.equal(css.headers.get('content-type'), 'text/css; charset=utf-8');
  assert.ok(typeof css.body === 'string' && css.body.length > 0);
  await t.close();
});

test('POST /v1/admin/playing rejects wrong secret and missing/blank game without mutating play:manual', async () => {
  const t = await boot();
  const seeded = await t.call('POST', '/v1/admin/playing', {
    token: 'admin-secret',
    body: { game: 'Hollow Knight', platform: 'Steam', now: true }
  });
  assert.equal(seeded.status, 200);
  const before = t.redis.kv.get('play:manual');
  assert.ok(before, 'play:manual is stored');

  // Negative control: wrong secret returns 401 and leaves play:manual unchanged.
  const wrongSecret = await t.call('POST', '/v1/admin/playing', {
    token: 'wrong-secret',
    body: { game: 'Celeste' }
  });
  assert.equal(wrongSecret.status, 401);
  assert.equal(t.redis.kv.get('play:manual'), before);

  // Negative controls: missing, empty, and whitespace-only game return 400 game_required and leave play:manual unchanged.
  for (const body of [{}, { game: '' }, { game: '   \t\n  ' }]) {
    const res = await t.call('POST', '/v1/admin/playing', { token: 'admin-secret', body });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'game_required');
    assert.equal(t.redis.kv.get('play:manual'), before);
  }
  await t.close();
});

test('POST /v1/admin/playing normalizes timestamps, clamps fields, and coerces now to boolean', async () => {
  const t = await boot();
  const clockIso = new Date(MON_0830_IST).toISOString();

  // Valid ISO timestamp with offset is normalized to UTC ISO; fields are trimmed and clamped; now coerced to boolean.
  const longGame = `  ${'G'.repeat(95)}  `;
  const longPlatform = `  ${'P'.repeat(55)}  `;
  const custom = await t.call('POST', '/v1/admin/playing', {
    token: 'admin-secret',
    body: {
      game: longGame,
      platform: longPlatform,
      at: '2026-09-27T12:00:00+02:00',
      now: 1
    }
  });
  assert.equal(custom.status, 200);
  assert.deepEqual(custom.body, {
    game: 'G'.repeat(80),
    platform: 'P'.repeat(40),
    at: '2026-09-27T10:00:00.000Z',
    now: true
  });
  assert.deepEqual(JSON.parse(t.redis.kv.get('play:manual')), custom.body);

  // Invalid at falls back to the injected clock; missing platform defaults to empty string; falsy now coerces to false.
  const invalidAt = await t.call('POST', '/v1/admin/playing', {
    token: 'admin-secret',
    body: { game: 'Balatro', at: 'not-a-valid-date', now: 0 }
  });
  assert.equal(invalidAt.status, 200);
  assert.deepEqual(invalidAt.body, {
    game: 'Balatro',
    platform: '',
    at: clockIso,
    now: false
  });

  // Missing at also falls back to the injected clock.
  const missingAt = await t.call('POST', '/v1/admin/playing', {
    token: 'admin-secret',
    body: { game: 'Factorio', platform: 'Steam' }
  });
  assert.equal(missingAt.status, 200);
  assert.deepEqual(missingAt.body, {
    game: 'Factorio',
    platform: 'Steam',
    at: clockIso,
    now: false
  });
  await t.close();
});

test('DELETE /v1/admin/playing rejects missing and wrong secrets without clearing play:manual', async () => {
  const t = await boot();
  await t.call('POST', '/v1/admin/playing', {
    token: 'admin-secret',
    body: { game: 'Hades', platform: 'Steam', now: true }
  });
  const before = t.redis.kv.get('play:manual');
  assert.ok(before, 'play:manual is populated');

  assert.equal((await t.call('DELETE', '/v1/admin/playing')).status, 401);
  assert.equal(t.redis.kv.get('play:manual'), before);

  assert.equal((await t.call('DELETE', '/v1/admin/playing', { token: 'wrong-secret' })).status, 401);
  assert.equal(t.redis.kv.get('play:manual'), before);

  const cleared = await t.call('DELETE', '/v1/admin/playing', { token: 'admin-secret' });
  assert.equal(cleared.status, 200);
  assert.deepEqual(cleared.body, { ok: true });
  assert.equal(t.redis.kv.get('play:manual'), undefined);
  await t.close();
});

test('GET /v1/admin/ip-check rejects wrong secret and returns null edgeHeader without CF-Connecting-IP', async () => {
  const t = await boot();
  assert.equal((await t.call('GET', '/v1/admin/ip-check', { token: 'wrong-secret' })).status, 401);

  const r = await t.call('GET', '/v1/admin/ip-check', {
    token: 'admin-secret',
    ip: '198.51.100.9'
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, {
    trustEdge: false,
    forwardedHops: 1,
    used: '198.51.100.9',
    edgeHeader: null,
    forwardedFor: ['198.51.100.9']
  });
  await t.close();
});

test('admin routes return 503 not_configured before 401 checks when ADMIN_SECRET is empty', async () => {
  const t = await boot({ env: { ADMIN_SECRET: '' } });
  const cases = [
    ['GET', '/v1/export', undefined],
    ['POST', '/v1/admin/playing', { game: 'Hades' }],
    ['GET', '/v1/admin/ip-check', undefined],
    ['DELETE', '/v1/admin/playing', undefined]
  ];
  for (const [method, path, body] of cases) {
    const noToken = await t.call(method, path, body ? { body } : {});
    assert.equal(noToken.status, 503, `${method} ${path} without token should return 503`);
    assert.equal(noToken.body.error, 'not_configured');

    const withToken = await t.call(method, path, { token: 'admin-secret', ...(body ? { body } : {}) });
    assert.equal(withToken.status, 503, `${method} ${path} with token should return 503`);
    assert.equal(withToken.body.error, 'not_configured');
  }
  await t.close();
});
