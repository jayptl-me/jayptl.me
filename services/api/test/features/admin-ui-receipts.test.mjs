// Admin UI only: synthetic fetches in a tiny DOM, no server or credentials.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import page from '../../src/features/admin/page.js';

const stamp = '2026-12-01T10:20:30.000Z';
const entry = { game: 'Fixture game', platform: 'Fixture platform', at: stamp, now: true };
const current = { ...entry, source: 'manual' };
const json = (value, status = 200, type = 'application/json; charset=utf-8') =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': type } });
const flush = () => new Promise((resolve) => setImmediate(resolve));
const delayed = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

function harness({ reads = [], writes = [] } = {}) {
  const requests = [];
  const root = new Map();
  function node(tag, id = '') {
    const attrs = new Map();
    const listeners = {};
    let text = '';
    return {
      tagName: tag.toUpperCase(), id, value: '', checked: false, disabled: false, isConnected: true, childNodes: [],
      get firstChild() { return this.childNodes[0] || null; },
      get textContent() { return text + this.childNodes.map((child) => child.textContent).join(''); },
      set textContent(value) {
        for (const child of this.childNodes) child.isConnected = false;
        this.childNodes = [];
        text = String(value);
      },
      appendChild(child) { this.childNodes.push(child); child.isConnected = this.isConnected; return child; },
      removeChild(child) {
        this.childNodes = this.childNodes.filter((item) => item !== child);
        child.isConnected = false;
        return child;
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) || null; },
      removeAttribute(k) { attrs.delete(k); },
      addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
      dispatch(type) { for (const fn of listeners[type] || []) fn({ preventDefault() {} }); }
    };
  }
  for (const [id, tag] of Object.entries({
    current: 'p', playForm: 'form', secret: 'input', game: 'input', platform: 'input',
    now: 'input', at: 'input', save: 'button', clear: 'button', msg: 'p'
  })) root.set(id, node(tag, id));
  const find = (target, id) => target.id === id ? target
    : target.childNodes.map((child) => find(child, id)).find(Boolean);
  const $ = (id) => root.get(id) || [...root.values()].map((el) => find(el, id)).find(Boolean) || null;
  const document = {
    getElementById: $,
    createElement: (tag) => node(tag),
    createTextNode: (text) => ({ textContent: String(text), id: '', childNodes: [] })
  };
  const storage = new Map();
  const sessionStorage = { getItem: (k) => storage.get(k), setItem: (k, v) => storage.set(k, String(v)) };
  const fetch = (url, init = {}) => {
    const read = url === '/v1/playing';
    const method = init.method || 'GET';
    assert.ok(read || url === '/v1/admin/playing', 'unexpected network target');
    const body = init.body && JSON.parse(init.body);
    requests.push({ method, body });
    assert.equal(init.redirect, 'error', 'unexpected redirect must not replay a request');
    if (read) assert.equal(init.cache, 'no-store', 'retry reads must not use a cached receipt');
    if (!read) assert.equal(init.headers.Authorization, 'Bearer synthetic-fixture-only');
    const response = (read ? reads : writes).shift();
    if (response === undefined && read) return Promise.resolve(json({}));
    assert.notEqual(response, undefined, 'unexpected extra mutation request');
    return typeof response === 'function' ? response(body) : Promise.resolve(response);
  };
  runInNewContext(page.ADMIN_JS, { document, sessionStorage, fetch, Date, JSON, Promise, Object, Array, Number, String });
  $('secret').value = 'synthetic-fixture-only';
  $('game').value = entry.game;
  $('platform').value = entry.platform;
  $('now').checked = true;
  return {
    $, requests,
    submit: () => $('playForm').dispatch('submit'),
    clear: () => $('clear').dispatch('click'),
    mutations: () => requests.filter((r) => r.method !== 'GET'),
    reads: () => requests.filter((r) => r.method === 'GET')
  };
}

function released(h) {
  assert.equal(h.$('save').disabled, false);
  assert.equal(h.$('clear').disabled, false);
  assert.equal(h.$('playForm').getAttribute('aria-busy'), 'false');
}

test('admin UI: POST positive exact receipt and DELETE positive receipt, no duplicate in-flight mutation', async () => {
  const pending = delayed();
  const h = harness({ writes: [() => pending.promise, json({ ok: true })] });
  await flush();
  h.$('game').value = '  Fixture game ';
  h.$('platform').value = ' Fixture platform ';
  h.submit();
  h.submit();
  h.clear();
  assert.equal(h.mutations().length, 1);
  assert.deepEqual(h.mutations()[0].body, { game: entry.game, platform: entry.platform, now: true });
  assert.equal(h.$('save').disabled, true);
  assert.equal(h.$('clear').disabled, true);
  assert.equal(h.$('playForm').getAttribute('aria-busy'), 'true');
  pending.resolve(json(entry));
  await flush();
  assert.equal(h.$('msg').textContent, 'Saved.');
  released(h);
  h.clear();
  await flush();
  assert.equal(h.$('msg').textContent, 'Cleared.');
  assert.deepEqual(h.mutations().map((r) => r.method), ['POST', 'DELETE']);
  released(h);
});

test('admin UI: explicit historical time is normalized and a different returned time is not a receipt', async () => {
  for (const matching of [true, false]) {
    const h = harness({ writes: [(body) => Promise.resolve(json({
      game: body.game, platform: body.platform, now: body.now, at: matching ? body.at : stamp
    }))] });
    await flush();
    h.$('now').checked = false;
    h.$('at').value = '2026-12-03T13:00';
    h.submit();
    await flush();
    assert.equal(h.mutations()[0].body.at, new Date('2026-12-03T13:00').toISOString());
    assert.equal(h.$('msg').textContent === 'Saved.', matching);
    if (!matching) assert.match(h.$('msg').textContent, /not confirmed/);
    released(h);
  }
});

test('admin UI: malformed or mismatched 2xx POST receipts never claim a save, never replay, always release', async (t) => {
  const cases = [
    ['empty JSON', () => json({})],
    ['null JSON', () => json(null)],
    ['array', () => json([entry])],
    ['wrong operation', () => json({ ok: true })],
    ['wrong game', () => json({ ...entry, game: 'Wrong' })],
    ['wrong platform', () => json({ ...entry, platform: 'Wrong' })],
    ['wrong now', () => json({ ...entry, now: false })],
    ['bad timestamp', () => json({ ...entry, at: 'yesterday' })],
    ['extra error field', () => json({ ...entry, error: 'proxy error' })],
    ['wrong content type', () => json(entry, 200, 'text/html')],
    ['wrong 2xx status', () => json(entry, 201)],
    ['no content', () => new Response(null, { status: 204 })],
    ['HTML proxy', () => new Response('<html>proxy</html>', { headers: { 'Content-Type': 'text/html' } })],
    ['broken JSON', () => new Response('{', { headers: { 'Content-Type': 'application/json' } })],
    ['body-read failure', () => ({ ok: true, status: 200, headers: new Headers({ 'Content-Type': 'application/json' }), text: () => Promise.reject(new Error('truncated')) })],
    ['network loss', null]
  ];
  for (const [name, make] of cases) await t.test(name, async () => {
    const h = harness({ writes: [make ? make() : () => Promise.reject(new TypeError('offline'))] });
    await flush();
    h.submit();
    await flush();
    assert.match(h.$('msg').textContent, /not confirmed.*may have been applied/i);
    assert.equal(h.mutations().length, 1);
    assert.equal(h.reads().length, 2, 'read-only refresh, never repeat mutation');
    released(h);
  });
});

test('admin UI: DELETE requires the exact positive receipt, not a truthy value', async (t) => {
  for (const [name, make] of [
    ['empty', () => json({})], ['false', () => json({ ok: false })],
    ['string true', () => json({ ok: 'true' })], ['extra error', () => json({ ok: true, error: 'bad' })],
    ['HTML', () => new Response('proxy', { headers: { 'Content-Type': 'text/html' } })],
    ['204', () => new Response(null, { status: 204 })]
  ]) await t.test(name, async () => {
    const h = harness({ writes: [make()] });
    await flush();
    h.clear();
    await flush();
    assert.match(h.$('msg').textContent, /not confirmed/);
    assert.equal(h.mutations().length, 1);
    assert.equal(h.reads().length, 2);
    released(h);
  });
});

test('admin UI: errors distinguish current empty, active, malformed and retryable HTTP/network failures', async () => {
  const h = harness({ reads: [
    json({ game: 'Fake error' }, 503),
    new Response('<html>proxy</html>', { headers: { 'Content-Type': 'text/html' } }),
    json(null), json({ game: 'not a real current entry' }),
    () => Promise.reject(new TypeError('offline')),
    json({ ...current, source: 'steam', recentMinutes: 20 })
  ] });
  await flush();
  assert.match(h.$('current').textContent, /503/);
  for (let i = 0; i < 4; i++) {
    const retry = h.$('current-retry');
    assert.ok(retry);
    retry.dispatch('click');
    await flush();
    assert.equal(h.$('current').getAttribute('data-state'), 'error');
    assert.equal(h.$('current').getAttribute('aria-busy'), 'false');
  }
  h.$('current-retry').dispatch('click');
  await flush();
  assert.equal(h.$('current').getAttribute('data-state'), 'ready');
  assert.match(h.$('current').textContent, /Fixture game.*steam/);
  assert.equal(h.$('current-retry'), null);
  const empty = harness({ reads: [json({})] });
  await flush();
  assert.equal(empty.$('current').getAttribute('data-state'), 'empty');
});

test('admin UI: a stale retry, response-body success or failure cannot overwrite the current mutation refresh', async () => {
  for (const fail of [false, true]) {
    const old = delayed();
    const h = harness({ reads: [
      json({}, 503),
      { ok: true, status: 200, headers: new Headers({ 'Content-Type': 'application/json' }), text: () => old.promise },
      json({ ...current, game: 'Fresh read' })
    ], writes: [json(entry)] });
    await flush();
    const staleRetry = h.$('current-retry');
    staleRetry.dispatch('click');
    await flush();
    staleRetry.dispatch('click');
    assert.equal(h.reads().length, 2, 'detached retry cannot issue another GET');
    h.submit();
    await flush();
    assert.equal(h.$('msg').textContent, 'Saved.');
    assert.match(h.$('current').textContent, /Fresh read/);
    if (fail) old.reject(new Error('old body failure'));
    else old.resolve(JSON.stringify({ ...current, game: 'Stale read' }));
    await flush();
    assert.equal(h.$('current').getAttribute('data-state'), 'ready');
    assert.match(h.$('current').textContent, /Fresh read/);
    assert.equal(h.reads().length, 3);
    released(h);
  }
});

test('admin UI: invalid input is not sent, known rejections have no success or raw server error text', async () => {
  const h = harness({ writes: [
    json({ message: 'internal synthetic detail' }, 401),
    json({ message: 'internal synthetic detail' }, 400),
    json({}, 429),
    new Response('proxy', { status: 503 })
  ] });
  await flush();
  h.$('secret').value = '';
  h.clear();
  assert.equal(h.mutations().length, 0);
  h.$('secret').value = 'synthetic-fixture-only';
  h.$('game').value = ' ';
  h.submit();
  assert.equal(h.mutations().length, 0);
  h.$('game').value = entry.game;
  h.$('now').checked = false;
  h.$('at').value = 'not a date';
  h.submit();
  assert.equal(h.mutations().length, 0);
  assert.match(h.$('msg').textContent, /date/);
  h.$('now').checked = true; // inactive date field must not throw or deadlock.
  for (const [trigger, status] of [[() => h.submit(), 401], [() => h.submit(), 400], [() => h.clear(), 429], [() => h.clear(), 503]]) {
    trigger();
    await flush();
    assert.match(h.$('msg').textContent, new RegExp(String(status)));
    assert.doesNotMatch(h.$('msg').textContent, /internal synthetic detail|Saved\.|Cleared\./);
    released(h);
  }
  assert.equal(h.mutations().length, 4);
});
