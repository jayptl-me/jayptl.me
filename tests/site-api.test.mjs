// Unit tests for js/components/site-api.js structured result methods
// (getResult, postResult) and legacy wrappers (get, post).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = fs.readFileSync(path.join(root, 'js/components/site-api.js'), 'utf8');

function loadSiteApi({
  fetchImpl = async () => { throw new Error('unexpected fetch'); },
  disabled = false,
  AbortControllerImpl = AbortController,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout
} = {}) {
  let code = SOURCE;
  if (disabled) {
    const replaced = code.replace(/var API_BASE = '[^']*';/, "var API_BASE = '';");
    assert.notEqual(replaced, code, 'expected API_BASE declaration in site-api.js');
    code = replaced;
  }
  const window = {};
  new Function(
    'window',
    'fetch',
    'AbortController',
    'setTimeout',
    'clearTimeout',
    code
  )(window, fetchImpl, AbortControllerImpl, setTimeoutImpl, clearTimeoutImpl);
  return window.SiteApi;
}

function makeFastTimers() {
  const scheduled = [];
  const cleared = [];
  let nextId = 1;
  const setTimeoutImpl = (fn, ms) => {
    const id = nextId++;
    const handle = setTimeout(fn, 5);
    scheduled.push({ id, ms, handle });
    return id;
  };
  const clearTimeoutImpl = (id) => {
    cleared.push(id);
    const entry = scheduled.find((item) => item.id === id);
    if (entry) clearTimeout(entry.handle);
  };
  return { scheduled, cleared, setTimeoutImpl, clearTimeoutImpl };
}

for (const method of ['getResult', 'postResult']) {
  const isPost = method === 'postResult';
  const invoke = (api) => (isPost ? api.postResult('/v1/book', { slot: '2026-12-20T10:00:00Z' }) : api.getResult('/v1/slots'));

  test(`SiteApi.${method}: ok returns structured success shape and clears timer`, async () => {
    const timers = makeFastTimers();
    const calls = [];
    const payload = isPost ? { id: 'bk_1', start: '2026-12-20T10:00:00Z' } : { slots: ['2026-12-20T10:00:00Z'] };
    const api = loadSiteApi({
      ...timers,
      fetchImpl: async (url, opts) => {
        calls.push({ url, opts });
        return { ok: true, status: 200, json: async () => payload };
      }
    });

    const result = await invoke(api);
    assert.deepEqual(result, {
      ok: true,
      status: 200,
      reason: null,
      error: null,
      data: payload
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${api.base}${isPost ? '/v1/book' : '/v1/slots'}`);
    assert.equal(calls[0].opts.method, isPost ? 'POST' : 'GET');
    if (isPost) {
      assert.equal(calls[0].opts.headers['Content-Type'], 'application/json');
      assert.equal(calls[0].opts.body, JSON.stringify({ slot: '2026-12-20T10:00:00Z' }));
    }
    assert.equal(timers.scheduled.length, 1);
    assert.equal(timers.scheduled[0].ms, 8000);
    assert.deepEqual(timers.cleared, [timers.scheduled[0].id]);
  });

  test(`SiteApi.${method}: disabled classifies empty API_BASE without calling fetch`, async () => {
    let fetchCalls = 0;
    const api = loadSiteApi({
      disabled: true,
      fetchImpl: async () => {
        fetchCalls += 1;
        return { ok: true, status: 200, json: async () => ({}) };
      }
    });

    assert.equal(api.enabled(), false);
    const result = await invoke(api);
    assert.equal(result.ok, false);
    assert.equal(result.status, null);
    assert.equal(result.reason, 'disabled');
    assert.equal(typeof result.error, 'string');
    assert.ok(result.error.length > 0);
    assert.equal(result.data, null);
    assert.equal(fetchCalls, 0);
  });

  test(`SiteApi.${method}: timeout classifies 8000ms AbortController abort`, async () => {
    const timers = makeFastTimers();
    const api = loadSiteApi({
      ...timers,
      fetchImpl: (_url, opts) => new Promise((_resolve, reject) => {
        opts.signal.addEventListener('abort', () => {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      })
    });

    const result = await invoke(api);
    assert.equal(timers.scheduled.length, 1);
    assert.equal(timers.scheduled[0].ms, 8000);
    assert.equal(result.ok, false);
    assert.equal(result.status, null);
    assert.equal(result.reason, 'timeout');
    assert.equal(typeof result.error, 'string');
    assert.ok(result.error.length > 0);
    assert.equal(result.data, null);
  });

  test(`SiteApi.${method}: offline classifies network rejection and clears timer`, async () => {
    const timers = makeFastTimers();
    const api = loadSiteApi({
      ...timers,
      fetchImpl: async () => {
        throw new TypeError('Failed to fetch');
      }
    });

    const result = await invoke(api);
    assert.equal(result.ok, false);
    assert.equal(result.status, null);
    assert.equal(result.reason, 'offline');
    assert.equal(result.error, 'Failed to fetch');
    assert.equal(result.data, null);
    assert.deepEqual(timers.cleared, [timers.scheduled[0].id]);
  });

  test(`SiteApi.${method}: http_error preserves JSON body and falls back to HTTP status`, async () => {
    const apiWithBody = loadSiteApi({
      fetchImpl: async () => ({
        ok: false,
        status: 409,
        json: async () => ({ error: 'slot_taken', message: 'Already booked' })
      })
    });
    const res1 = await invoke(apiWithBody);
    assert.deepEqual(res1, {
      ok: false,
      status: 409,
      reason: 'http_error',
      error: 'slot_taken',
      data: { error: 'slot_taken', message: 'Already booked' }
    });

    const apiWithBadJson = loadSiteApi({
      fetchImpl: async () => ({
        ok: false,
        status: 502,
        json: async () => { throw new SyntaxError('Unexpected token <'); }
      })
    });
    const res2 = await invoke(apiWithBadJson);
    assert.deepEqual(res2, {
      ok: false,
      status: 502,
      reason: 'http_error',
      error: 'HTTP 502',
      data: {}
    });
  });

  test(`SiteApi.${method}: parse_error classifies invalid JSON on 2xx response`, async () => {
    const api = loadSiteApi({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => { throw new SyntaxError('Unexpected end of JSON input'); }
      })
    });

    const result = await invoke(api);
    assert.equal(result.ok, false);
    assert.equal(result.status, 200);
    assert.equal(result.reason, 'parse_error');
    assert.equal(result.error, 'Unexpected end of JSON input');
    assert.equal(result.data, null);
  });
}

test('SiteApi.get legacy wrapper preserves successful HTTP parse fallback and null on transport failures', async () => {
  const okApi = loadSiteApi({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ slots: ['a'] }) })
  });
  assert.deepEqual(await okApi.get('/v1/slots'), { slots: ['a'] });

  const disabledApi = loadSiteApi({ disabled: true });
  assert.equal(await disabledApi.get('/v1/slots'), null);

  const offlineApi = loadSiteApi({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
  assert.equal(await offlineApi.get('/v1/slots'), null);

  const httpErrApi = loadSiteApi({ fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({ error: 'boom' }) }) });
  assert.equal(await httpErrApi.get('/v1/slots'), null);

  const parseErrApi = loadSiteApi({ fetchImpl: async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad'); } }) });
  assert.deepEqual(await parseErrApi.get('/v1/slots'), {});

  const timers = makeFastTimers();
  const timeoutApi = loadSiteApi({
    ...timers,
    fetchImpl: (_url, opts) => new Promise((_resolve, reject) => {
      opts.signal.addEventListener('abort', () => reject(new Error('aborted')));
    })
  });
  assert.equal(await timeoutApi.get('/v1/slots'), null);
});

test('SiteApi.post legacy wrapper resolves data on success, null on disabled, and rejects with metadata on failure', async () => {
  const okApi = loadSiteApi({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, id: 1 }) })
  });
  assert.deepEqual(await okApi.post('/v1/book', { name: 'Jay' }), { ok: true, id: 1 });

  const disabledApi = loadSiteApi({ disabled: true });
  assert.equal(await disabledApi.post('/v1/book', { name: 'Jay' }), null);

  const httpErrApi = loadSiteApi({
    fetchImpl: async () => ({ ok: false, status: 409, json: async () => ({ error: 'slot_taken' }) })
  });
  await assert.rejects(
    () => httpErrApi.post('/v1/book', { name: 'Jay' }),
    (err) => {
      assert.ok(err instanceof Error);
      assert.equal(err.message, 'slot_taken');
      assert.equal(err.status, 409);
      assert.deepEqual(err.data, { error: 'slot_taken' });
      assert.equal(err.reason, 'http_error');
      return true;
    }
  );

  const offlineApi = loadSiteApi({
    fetchImpl: async () => { throw new TypeError('Failed to fetch'); }
  });
  await assert.rejects(
    () => offlineApi.post('/v1/book', { name: 'Jay' }),
    (err) => {
      assert.ok(err instanceof Error);
      assert.equal(err.status, null);
      assert.equal(err.data, null);
      assert.equal(err.reason, 'offline');
      return true;
    }
  );

  const timers = makeFastTimers();
  const timeoutApi = loadSiteApi({
    ...timers,
    fetchImpl: (_url, opts) => new Promise((_resolve, reject) => {
      opts.signal.addEventListener('abort', () => reject(new Error('aborted')));
    })
  });
  await assert.rejects(
    () => timeoutApi.post('/v1/book', { name: 'Jay' }),
    (err) => {
      assert.ok(err instanceof Error);
      assert.equal(err.status, null);
      assert.equal(err.data, null);
      assert.equal(err.reason, 'timeout');
      return true;
    }
  );

  const parseErrApi = loadSiteApi({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad json'); } })
  });
  assert.deepEqual(await parseErrApi.post('/v1/book', { name: 'Jay' }), {});
});

test('structured deadline covers a stalled body even after response headers arrive', async () => {
  const timers = makeFastTimers();
  const api = loadSiteApi({ ...timers, fetchImpl: async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) }) });
  const result = await Promise.race([api.getResult('/v1/slots'), new Promise(resolve => setTimeout(() => resolve({ reason: 'hung' }), 40))]);
  assert.equal(result.reason, 'timeout');
  assert.equal(timers.scheduled.length, 1);
  assert.deepEqual(timers.cleared, [timers.scheduled[0].id]);
});

test('structured deadline still works with no AbortController', async () => {
  const timers = makeFastTimers();
  const api = loadSiteApi({ ...timers, AbortControllerImpl: undefined, fetchImpl: () => new Promise(() => {}) });
  const result = await Promise.race([api.getResult('/v1/slots'), new Promise(resolve => setTimeout(() => resolve({ reason: 'hung' }), 40))]);
  assert.equal(result.reason, 'timeout');
});

test('structured failures do not change legacy successful-HTTP malformed-body semantics', async () => {
  const api = loadSiteApi({ fetchImpl: async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad'); } }) });
  assert.equal((await api.postResult('/v1/book', {})).reason, 'parse_error');
  assert.deepEqual(await api.post('/v1/book', {}), {});
});
