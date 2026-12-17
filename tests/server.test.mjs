// Integration tests: boot scripts/server.js against dist/ and exercise every
// agent-facing behavior (markdown negotiation, Vary, JSON errors, health,
// agent files, security headers, clean URLs, traversal protection).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

if (!fs.existsSync(dist)) {
  console.error('dist/ not found — run `bun run build` (or `node scripts/build.js`) before tests.');
}
assert.ok(fs.existsSync(dist), 'dist/ must exist (run the build first)');

const { createApp } = require('../scripts/server.js');

const server = createApp({ distDir: dist, quiet: true });
await new Promise((resolve) => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}`;

test.after(() => new Promise((resolve) => server.close(resolve)));

function get(pathname, headers = {}, method = 'GET') {
  return fetch(base + pathname, { method, headers, redirect: 'manual' });
}

/* ------------------- markdown content negotiation ----------------------- */

test('homepage serves HTML to browsers with Vary: Accept', async () => {
  const res = await get('/', { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/html/);
  assert.ok(res.headers.get('vary').includes('Accept'), 'Vary must include Accept');
  const body = await res.text();
  assert.match(body, /<h1/);
  assert.match(body, /Jay Patel/);
});

test('homepage serves markdown for Accept: text/markdown (acceptmarkdown.com)', async () => {
  const res = await get('/', { Accept: 'text/markdown' });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/markdown; ?charset=utf-8/);
  assert.ok(res.headers.get('vary').includes('Accept'), 'Vary must include Accept');
  const body = await res.text();
  assert.ok(body.startsWith('# '), 'markdown body starts with an H1');
  assert.match(body, /Jay Patel/);
});

test('markdown negotiation honors q-values', async () => {
  const prefersHtml = await get('/', { Accept: 'text/html;q=1.0, text/markdown;q=0.5' });
  assert.match(prefersHtml.headers.get('content-type'), /^text\/html/);

  const prefersMd = await get('/', { Accept: 'text/html;q=0.3, text/markdown;q=0.9' });
  assert.match(prefersMd.headers.get('content-type'), /^text\/markdown/);
});

test('no Accept header defaults to HTML', async () => {
  const res = await fetch(base + '/', { method: 'GET' }); // fetch sends */* by default
  assert.match(res.headers.get('content-type'), /^text\/html/);
  const res2 = await get('/about', { Accept: '*/*' });
  assert.match(res2.headers.get('content-type'), /^text\/html/);
});

test('unsatisfiable Accept header gets 406 with a JSON explanation', async () => {
  const res = await get('/', { Accept: 'application/xml' });
  assert.equal(res.status, 406);
  assert.match(res.headers.get('content-type'), /^application\/json/);
  const body = await res.json();
  assert.equal(body.error.code, 'NOT_ACCEPTABLE');
  assert.ok(body.error.hint.length > 10, 'resolution hint present');
});

test('every content route negotiates to markdown', async () => {
  for (const route of ['/about', '/resume', '/privacy', '/projects',
    '/projects/aviz-health', '/projects/swalook', '/projects/genuinest', '/projects/vini-tini']) {
    const res = await get(route, { Accept: 'text/markdown' });
    assert.equal(res.status, 200, route);
    assert.match(res.headers.get('content-type'), /^text\/markdown/, route);
    const body = await res.text();
    assert.ok(body.startsWith('# '), `${route} markdown has H1`);
  }
});

test('direct .md URLs are served with text/markdown', async () => {
  for (const p of ['/index.md', '/about.md', '/resume.md', '/projects.md', '/projects/aviz-health.md']) {
    const res = await get(p);
    assert.equal(res.status, 200, p);
    assert.match(res.headers.get('content-type'), /^text\/markdown/, p);
  }
});

/* ---------------------------- JSON errors ------------------------------- */

test('unknown /api/* path returns a structured JSON 404', async () => {
  const res = await get('/api/nonexistent');
  assert.equal(res.status, 404);
  assert.match(res.headers.get('content-type'), /^application\/json/);
  const body = await res.json();
  assert.equal(body.error.code, 'NOT_FOUND');
  assert.equal(body.error.status, 404);
  assert.equal(body.error.path, '/api/nonexistent');
  assert.ok(body.error.hint.includes('openapi.json'), 'hint points at the API docs');
  assert.ok(body.error.documentation, 'documentation link present');
});

test('unknown page returns JSON 404 when the client prefers JSON', async () => {
  const res = await get('/no-such-page', { Accept: 'application/json' });
  assert.equal(res.status, 404);
  assert.match(res.headers.get('content-type'), /^application\/json/);
  const body = await res.json();
  assert.equal(body.error.code, 'NOT_FOUND');
});

test('unknown page returns the HTML 404 page for browsers (behavior preserved)', async () => {
  const res = await get('/no-such-page', {
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
  });
  assert.equal(res.status, 404);
  assert.match(res.headers.get('content-type'), /^text\/html/);
  const body = await res.text();
  assert.match(body, /<!DOCTYPE html>/i);
});

test('unsupported methods get a JSON 405 with Allow', async () => {
  const res = await get('/', { Accept: '*/*' }, 'POST');
  assert.equal(res.status, 405);
  assert.match(res.headers.get('allow'), /GET/);
  const body = await res.json();
  assert.equal(body.error.code, 'METHOD_NOT_ALLOWED');

  const del = await get('/api/health', {}, 'DELETE');
  assert.equal(del.status, 405);
  assert.equal((await del.json()).error.code, 'METHOD_NOT_ALLOWED');
});

test('OPTIONS advertises allowed methods', async () => {
  const res = await get('/', {}, 'OPTIONS');
  assert.equal(res.status, 204);
  assert.match(res.headers.get('allow'), /GET, HEAD/);
});

/* ------------------------------ /api/health ----------------------------- */

test('GET /api/health returns JSON status', async () => {
  const res = await get('/api/health');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^application\/json/);
  const body = await res.json();
  assert.equal(body.status, 'ok');
  assert.equal(body.service, 'jayptl.me');
  assert.ok(typeof body.uptimeSeconds === 'number');
});

test('/api/health rejects Accept headers it cannot satisfy', async () => {
  const res = await get('/api/health', { Accept: 'text/html' });
  assert.equal(res.status, 406);
  assert.equal((await res.json()).error.code, 'NOT_ACCEPTABLE');
});

/* --------------------------- agent resources ---------------------------- */

test('llms.txt and llms-full.txt are served', async () => {
  const res = await get('/llms.txt');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/markdown/);
  assert.ok((await res.text()).startsWith('# '));

  const full = await get('/llms-full.txt');
  assert.equal(full.status, 200);
  const text = await full.text();
  assert.ok((text.match(/^# /gm) || []).length >= 7, 'all documents included');
});

test('openapi.json is served as JSON', async () => {
  const res = await get('/openapi.json');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^application\/json/);
  const spec = await res.json();
  assert.equal(spec.info.title, 'jayptl.me');
});

test('robots.txt is served and allows AI agents', async () => {
  const res = await get('/robots.txt');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/plain/);
  const body = await res.text();
  assert.ok(body.includes('User-agent: GPTBot'));
  assert.ok(body.includes('User-agent: ClaudeBot'));
  assert.ok(body.includes('User-agent: ChatGPT-User'));
});

/* ------------------------- headers and routing -------------------------- */

test('security headers match scripts/security-headers.js', async () => {
  const { SECURITY_HEADERS } = require('../scripts/security-headers.js');
  const res = await get('/');
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (name === 'Strict-Transport-Security') continue; // HTTPS only, tested below
    assert.equal(res.headers.get(name), value, name);
  }
});

test('HSTS is set for HTTPS requests and absent for plain HTTP', async () => {
  const https = await get('/', { 'X-Forwarded-Proto': 'https', Accept: 'text/html' });
  assert.match(https.headers.get('strict-transport-security') || '', /max-age=\d+/);
  const httpRes = await get('/', { Accept: 'text/html' });
  assert.equal(httpRes.headers.get('strict-transport-security'), null);
});

test('clean URLs and legacy redirects still route correctly', async () => {
  for (const [route, marker] of [
    ['/projects', 'Every suit'],
    ['/about', 'Jay Patel'],
    ['/privacy', 'Privacy Policy'],
    ['/design-system', '']
  ]) {
    const res = await get(route, { Accept: 'text/html' });
    assert.equal(res.status, 200, route);
    if (marker) assert.ok((await res.text()).includes(marker), route);
  }
});

test('trailing slashes are normalized', async () => {
  const res = await get('/about/', { Accept: 'text/html' });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/html/);
});

test('HEAD requests return headers with no body', async () => {
  const res = await get('/', { Accept: 'text/html' }, 'HEAD');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/html/);
  const body = await res.text();
  assert.equal(body, '');
});

test('directory traversal outside dist/ is rejected', async () => {
  const status = await new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: server.address().port, path: '/..%2f..%2fpackage.json' },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      }
    );
    req.on('error', reject);
    req.end();
  });
  assert.equal(status, 404);
});

function rawRequest(reqPath, headers = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: server.address().port, path: reqPath, method, headers },
      (res) => {
        res.resume();
        resolve({ status: res.statusCode, headers: res.headers });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

test('www host redirects 301 to apex canonical', async () => {
  const res = await get('/about', { 'X-Forwarded-Host': 'www.jayptl.me' });
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('location'), 'https://jayptl.me/about');
});

test('www.jayptl.me redirect includes Vary, security headers, and HSTS over HTTPS', async () => {
  const { SECURITY_HEADERS } = require('../scripts/security-headers.js');
  const httpsRes = await get('/about', {
    'X-Forwarded-Host': 'www.jayptl.me',
    'X-Forwarded-Proto': 'https'
  });
  assert.equal(httpsRes.status, 301);
  assert.equal(httpsRes.headers.get('location'), 'https://jayptl.me/about');
  assert.equal(httpsRes.headers.get('vary'), 'Host, X-Forwarded-Host');
  assert.equal(httpsRes.headers.get('cache-control'), 'public, max-age=31536000');
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    assert.equal(httpsRes.headers.get(name), value, name);
  }

  const httpRes = await get('/about', { 'X-Forwarded-Host': 'www.jayptl.me' });
  assert.equal(httpRes.status, 301);
  assert.equal(httpRes.headers.get('strict-transport-security'), null);
});

test('www.jayptl.me handles uppercase, port-suffixed, comma-separated, and Host header values', async () => {
  const cases = [
    { 'X-Forwarded-Host': 'WWW.JAYPTL.ME:443' },
    { 'X-Forwarded-Host': 'www.jayptl.me:443, proxy.internal' },
    { Host: 'www.jayptl.me' },
    { Host: 'WWW.JAYPTL.ME:80' }
  ];
  for (const headers of cases) {
    const res = await rawRequest('/about?ref=check', headers);
    assert.equal(res.status, 301, JSON.stringify(headers));
    assert.equal(res.headers.location, 'https://jayptl.me/about?ref=check', JSON.stringify(headers));
    assert.equal(res.headers.vary, 'Host, X-Forwarded-Host', JSON.stringify(headers));
  }
});

test('untrusted www.* Host and X-Forwarded-Host headers do not trigger open redirects', async () => {
  const untrustedCases = [
    { Host: 'jayptl.me', 'X-Forwarded-Host': 'www.example.invalid' },
    { Host: 'www.example.invalid' },
    { Host: 'jayptl.me', 'X-Forwarded-Host': 'www.jayptl.me.example.invalid' },
    { Host: 'jayptl.me', 'X-Forwarded-Host': 'www.example.invalid, www.jayptl.me' }
  ];
  for (const headers of untrustedCases) {
    const res = await rawRequest('/about?ref=canary', headers);
    assert.equal(res.status, 200, `unexpected redirect for ${JSON.stringify(headers)}`);
    assert.equal(res.headers.location, undefined, `location must be absent for ${JSON.stringify(headers)}`);
  }
});

test('X-Forwarded-Host cannot poison apex cache without Vary separation', async () => {
  const res = await rawRequest('/about', {
    Host: 'jayptl.me',
    'X-Forwarded-Host': 'www.jayptl.me'
  });
  assert.equal(res.status, 301);
  assert.equal(res.headers.location, 'https://jayptl.me/about');
  const vary = (res.headers.vary || '').toLowerCase();
  assert.ok(vary.includes('host'), 'Vary must include Host');
  assert.ok(vary.includes('x-forwarded-host'), 'Vary must include X-Forwarded-Host');
});

test('legacy path 301 redirects include security headers and HSTS over HTTPS', async () => {
  const { SECURITY_HEADERS } = require('../scripts/security-headers.js');
  const res = await get('/about.html', { 'X-Forwarded-Proto': 'https' });
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('location'), '/about');
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    assert.equal(res.headers.get(name), value, name);
  }
});

test('legacy .html and direct /pages/ paths 301-redirect to clean canonical URLs', async () => {
  const redirects = [
    ['/index.html', '/'],
    ['/about.html', '/about'],
    ['/resume.html', '/resume'],
    ['/privacy.html', '/privacy'],
    ['/design-system.html', '/design-system'],
    ['/projects.html', '/projects'],
    ['/pages/about.html', '/about'],
    ['/pages/about', '/about'],
    ['/pages/resume.html', '/resume'],
    ['/pages/privacy.html', '/privacy'],
    ['/pages/design-system.html', '/design-system'],
    ['/pages/projects/index.html', '/projects'],
    ['/pages/projects.html', '/projects'],
    ['/pages/projects', '/projects'],
    ['/pages/projects/aviz-health.html', '/projects/aviz-health'],
    ['/pages/projects/swalook.html', '/projects/swalook'],
    ['/pages/projects/genuinest.html', '/projects/genuinest'],
    ['/pages/projects/vini-tini.html', '/projects/vini-tini'],
    ['/pages/about.md', '/about.md'],
    ['/pages/resume.md', '/resume.md'],
    ['/pages/projects/index.md', '/projects.md'],
    ['/pages/projects/aviz-health.md', '/projects/aviz-health.md']
  ];

  for (const [source, destination] of redirects) {
    const res = await get(source);
    assert.equal(res.status, 301, `${source} must return 301`);
    assert.equal(res.headers.get('location'), destination, `${source} location header must be ${destination}`);
  }
});

test('legacy redirects preserve query strings', async () => {
  const res = await get('/about.html?ref=google');
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('location'), '/about?ref=google');
});

test('www host with legacy path redirects directly to apex canonical path', async () => {
  const res = await get('/about.html?ref=twitter', { 'X-Forwarded-Host': 'www.jayptl.me' });
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('location'), 'https://jayptl.me/about?ref=twitter');
});

test('www host redirect encodes non-ASCII percent-encoded paths and keeps server healthy', async () => {
  for (const headers of [
    { 'X-Forwarded-Host': 'www.jayptl.me' },
    { Host: 'www.jayptl.me' }
  ]) {
    const res = await rawRequest('/%e2%9c%93', headers);
    assert.equal(res.status, 301);
    assert.equal(res.headers.location, 'https://jayptl.me/%E2%9C%93');

    const health = await get('/api/health');
    assert.equal(health.status, 200);
  }
});

test('www host redirect normalizes trailing slash on non-ASCII paths', async () => {
  const res = await rawRequest('/%e2%9c%93/', { 'X-Forwarded-Host': 'www.jayptl.me' });
  assert.equal(res.status, 301);
  assert.equal(res.headers.location, 'https://jayptl.me/%E2%9C%93');
});

test('redirects preserve percent-encoded query strings without double-encoding', async () => {
  const wwwRes = await rawRequest('/about.html?q=%E2%9C%93&ref=google', {
    'X-Forwarded-Host': 'www.jayptl.me'
  });
  assert.equal(wwwRes.status, 301);
  assert.equal(wwwRes.headers.location, 'https://jayptl.me/about?q=%E2%9C%93&ref=google');

  const pathRes = await rawRequest('/about.html?q=%E2%9C%93&ref=google');
  assert.equal(pathRes.status, 301);
  assert.equal(pathRes.headers.location, '/about?q=%E2%9C%93&ref=google');
});

test('www host redirect rejects control characters in paths with 400 and stays healthy', async () => {
  for (const badPath of ['/%0d%0aSet-Cookie:%20x=1', '/%00']) {
    const res = await rawRequest(badPath, { 'X-Forwarded-Host': 'www.jayptl.me' });
    assert.equal(res.status, 400, `${badPath} should return 400`);
    assert.equal(res.headers.location, undefined);
  }
  const health = await get('/api/health');
  assert.equal(health.status, 200);
});

test('www host redirect blocks spoofed and malformed www hosts', async () => {
  const spoofed = await rawRequest('/about', { 'X-Forwarded-Host': 'www.evil.com' });
  assert.equal(spoofed.status, 200);
  assert.equal(spoofed.headers.location, undefined);

  const malformed = await rawRequest('/about', { 'X-Forwarded-Host': 'www.bad host' });
  assert.equal(malformed.status, 200);
  assert.equal(malformed.headers.location, undefined);
});

test('buildRedirectLocation validates host, path, and query safely', () => {
  const { buildRedirectLocation } = require('../scripts/server.js');
  assert.equal(
    buildRedirectLocation({ host: 'jayptl.me', pathname: '/✓', query: '?q=%E2%9C%93' }),
    'https://jayptl.me/%E2%9C%93?q=%E2%9C%93'
  );
  assert.equal(buildRedirectLocation({ host: 'evil.com', pathname: '/about' }), null);
  assert.equal(buildRedirectLocation({ host: 'jayptl.me\r\n', pathname: '/about' }), null);
  assert.equal(buildRedirectLocation({ host: 'jayptl.me', pathname: '/a\r\nb' }), null);
  assert.equal(buildRedirectLocation({ pathname: '/about', query: '?a=1\nX:2' }), null);
  assert.equal(buildRedirectLocation({ pathname: '/about', query: '?a=\0' }), null);
});

test('server returns image/avif for .avif assets and image/webp for .webp assets', async () => {
  const avif = await get('/assets/case-studies/aviz-health/deck/emergency-dispatch-640.avif');
  assert.equal(avif.status, 200);
  assert.equal(avif.headers.get('content-type'), 'image/avif');

  const webp = await get('/assets/case-studies/aviz-health/deck/emergency-dispatch-640.webp');
  assert.equal(webp.status, 200);
  assert.equal(webp.headers.get('content-type'), 'image/webp');
});

test('server rejects null bytes, control characters, and malformed percent-encoding with 400 and stays healthy', async () => {
  const badPaths = [
    '/%00',
    '/probe%00.txt',
    '/about%00.html',
    '/resumes/fde%00.pdf',
    '/%0d%0a',
    '/%7f',
    '/%E0%A4%A'
  ];

  for (const badPath of badPaths) {
    const res = await rawRequest(badPath);
    assert.equal(res.status, 400, `${badPath} should return 400`);
  }

  const jsonRes = await rawRequest('/%00', { Accept: 'application/json' });
  assert.equal(jsonRes.status, 400);
  assert.match(jsonRes.headers['content-type'], /^application\/json/);

  const health = await get('/api/health');
  assert.equal(health.status, 200);
});

test('preview server rejects null bytes, control characters, and malformed percent-encoding with 400 and stays healthy', async () => {
  const { createPreviewServer } = require('../scripts/preview.js');
  const previewServer = createPreviewServer({ distDir: dist });
  await new Promise((resolve) => previewServer.listen(0, '127.0.0.1', resolve));

  try {
    const previewPort = previewServer.address().port;
    const previewRequest = (reqPath) =>
      new Promise((resolve, reject) => {
        const req = http.request(
          { host: '127.0.0.1', port: previewPort, path: reqPath, method: 'GET' },
          (res) => {
            res.resume();
            resolve({ status: res.statusCode, headers: res.headers });
          }
        );
        req.on('error', reject);
        req.end();
      });

    for (const badPath of ['/%00', '/probe%00.txt', '/resumes/fde%00.pdf', '/%0a', '/%7f', '/%E0%A4%A']) {
      const res = await previewRequest(badPath);
      assert.equal(res.status, 400, `preview ${badPath} should return 400`);
      assert.match(res.headers['content-type'], /^text\/plain/);
    }

    const ok = await previewRequest('/');
    assert.equal(ok.status, 200);
  } finally {
    await new Promise((resolve) => previewServer.close(resolve));
  }
});
