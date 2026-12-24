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

const {
  createApp,
  ROUTES,
  MD_ROUTES,
  PERMANENT_REDIRECTS,
  getCanonicalRedirect
} = require('../scripts/server.js');

// pages/design-system.html intentionally has no .md companion.
const MD_EXEMPT_ROUTES = new Set(['/design-system']);
const CLEAN_HTML_ROUTES = ['/', ...Object.keys(ROUTES)];
const CONTENT_ROUTES = CLEAN_HTML_ROUTES.filter((route) => !MD_EXEMPT_ROUTES.has(route));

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
  assert.equal(CONTENT_ROUTES.length, 16, 'expected 16 content routes with markdown twins');
  for (const route of CONTENT_ROUTES) {
    const res = await get(route, { Accept: 'text/markdown' });
    assert.equal(res.status, 200, route);
    assert.match(res.headers.get('content-type'), /^text\/markdown/, route);
    assert.ok((res.headers.get('vary') || '').includes('Accept'), `${route} Vary must include Accept`);
    const body = await res.text();
    assert.ok(body.startsWith('# '), `${route} markdown has H1`);
  }
});

test('direct .md URLs are served with text/markdown', async () => {
  const mdRoutes = Object.keys(MD_ROUTES);
  assert.equal(mdRoutes.length, 16, 'expected 16 direct .md routes');
  for (const p of mdRoutes) {
    const res = await get(p);
    assert.equal(res.status, 200, p);
    assert.match(res.headers.get('content-type'), /^text\/markdown/, p);
    const body = await res.text();
    assert.ok(body.startsWith('# '), `${p} markdown has H1`);
  }
});

test('malformed Accept q-value returns 406 while valid q-value negotiates to markdown', async () => {
  const malformed = await get('/about', { Accept: 'text/markdown;q=abc' });
  assert.equal(malformed.status, 406);
  assert.match(malformed.headers.get('content-type'), /^application\/json/);
  assert.equal((await malformed.json()).error.code, 'NOT_ACCEPTABLE');

  // Negative control: valid q=0.8 must not be zeroed out
  const valid = await get('/about', { Accept: 'text/markdown;q=0.8' });
  assert.equal(valid.status, 200);
  assert.match(valid.headers.get('content-type'), /^text\/markdown/);

  // One invalid range may not invalidate a valid sibling.
  const mixed = await get('/about', { Accept: 'text/markdown;q=abc, text/html;q=0.7' });
  assert.equal(mixed.status, 200);
  assert.match(mixed.headers.get('content-type'), /^text\/html/);
  await mixed.body.cancel();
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

test('clean URLs serve HTML for all 17 routes in ROUTES plus root', async () => {
  const markers = {
    '/projects': 'Every suit',
    '/about': 'Jay Patel',
    '/privacy': 'Privacy Policy'
  };
  assert.equal(CLEAN_HTML_ROUTES.length, 17, 'expected / plus 16 ROUTES entries');
  for (const route of CLEAN_HTML_ROUTES) {
    const res = await get(route, { Accept: 'text/html' });
    assert.equal(res.status, 200, route);
    assert.match(res.headers.get('content-type'), /^text\/html/, route);
    assert.ok((res.headers.get('vary') || '').includes('Accept'), `${route} Vary must include Accept`);
    const body = await res.text();
    assert.match(body, /<!DOCTYPE html>/i, `${route} must return an HTML document`);
    if (markers[route]) {
      assert.ok(body.includes(markers[route]), route);
    }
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
  const { SECURITY_HEADERS } = require('../scripts/security-headers.js');
  const redirects = Object.entries(PERMANENT_REDIRECTS);
  assert.equal(redirects.length, 62, 'expected all 62 PERMANENT_REDIRECTS entries');

  for (const [source, destination] of redirects) {
    const res = await get(source);
    assert.equal(res.status, 301, `${source} must return 301`);
    assert.equal(res.headers.get('location'), destination, `${source} location header must be ${destination}`);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      if (name === 'Strict-Transport-Security') continue;
      assert.equal(res.headers.get(name), value, `${source} missing/mismatched ${name}`);
    }
  }
});

test('generic /pages/ fallback redirects unlisted index paths and rejects unknown paths', async () => {
  assert.equal(getCanonicalRedirect('/pages/index.html'), '/');
  assert.equal(getCanonicalRedirect('/pages/about/index.html'), '/about');
  assert.equal(getCanonicalRedirect('/pages/nonexistent.html'), null);

  for (const [source, destination] of [
    ['/pages/index.html', '/'],
    ['/pages/about/index.html', '/about'],
    ['/pages/about/index.html?ref=legacy', '/about?ref=legacy']
  ]) {
    const res = await get(source);
    assert.equal(res.status, 301, `${source} must 301-redirect`);
    assert.equal(res.headers.get('location'), destination, `${source} must redirect to ${destination}`);
  }

  // Negative control: unknown /pages/ path returns 404 with no Location header
  const missing = await get('/pages/nonexistent.html');
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('location'), null);
});

test('resume PDFs are served at /resumes/<track>.pdf and /assets/resumes/<track>.pdf with canonical and noindex headers', async () => {
  const resumesDir = path.join(dist, 'assets', 'resumes');
  const pdfFiles = fs.readdirSync(resumesDir).filter((name) => name.endsWith('.pdf')).sort();
  assert.equal(pdfFiles.length, 7, 'expected 7 resume PDF files in dist/assets/resumes/');

  for (const file of pdfFiles) {
    for (const urlPath of [`/resumes/${file}`, `/assets/resumes/${file}`]) {
      const res = await get(urlPath);
      assert.equal(res.status, 200, urlPath);
      assert.equal(res.headers.get('content-type'), 'application/pdf', urlPath);
      assert.equal(res.headers.get('link'), '<https://jayptl.me/resume>; rel="canonical"', urlPath);
      assert.equal(res.headers.get('x-robots-tag'), 'noindex', urlPath);
      assert.equal(res.headers.get('cache-control'), 'public, max-age=3600, must-revalidate', urlPath);

      const bytes = Buffer.from(await res.arrayBuffer());
      assert.equal(bytes.subarray(0, 5).toString('ascii'), '%PDF-', `${urlPath} must start with %PDF-`);
    }
  }

  // Negative: a missing PDF is not an indexable attachment.
  for (const badPath of ['/resumes/nonexistent.pdf', '/resumes/resume.json']) {
    const res = await get(badPath);
    assert.equal(res.status, 404, `${badPath} must return 404`);
    assert.equal(res.headers.get('x-robots-tag'), null, `${badPath} must not set X-Robots-Tag`);
    assert.equal(res.headers.get('link'), null, `${badPath} must not set a PDF canonical`);
  }

  // A real, positively served non-PDF file under the same assets prefix must
  // not acquire the PDF-only headers. A 404 would bypass serveFile entirely.
  const jsonAsset = await get('/assets/resumes/resume.json');
  assert.equal(jsonAsset.status, 200);
  assert.match(jsonAsset.headers.get('content-type'), /^application\/json/);
  const jsonBytes = Buffer.from(await jsonAsset.arrayBuffer());
  assert.deepEqual(jsonBytes, fs.readFileSync(path.join(resumesDir, 'resume.json')));
  assert.equal(jsonAsset.headers.get('x-robots-tag'), null);
  assert.equal(jsonAsset.headers.get('link'), null);

  // Negative control: canonical HTML /resume page must not carry X-Robots-Tag
  const resumePage = await get('/resume', { Accept: 'text/html' });
  assert.equal(resumePage.status, 200);
  assert.equal(resumePage.headers.get('x-robots-tag'), null);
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
/* ------------------------ route-table drift guard ----------------------- */

const ERROR_PAGE_FILES = new Set(['pages/404.html', 'pages/500.html']);

function listDistPageFiles(distDir) {
  const pagesRoot = path.join(distDir, 'pages');
  const results = [];

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.html')) {
        const rel = path.relative(distDir, fullPath).split(path.sep).join('/');
        if (!ERROR_PAGE_FILES.has(rel)) {
          results.push(rel);
        }
      }
    }
  }

  walk(pagesRoot);
  return results.sort();
}

function pageFileToCleanRoute(pageFile) {
  const withoutPrefix = pageFile.replace(/^pages\//, '/');
  return withoutPrefix.replace(/\/index\.html$/, '').replace(/\.html$/, '') || '/';
}

function auditRouteTables({
  pageFiles,
  routes,
  mdRoutes,
  permanentRedirects,
  mdExemptRoutes = MD_EXEMPT_ROUTES
}) {
  const issues = [];
  const pageFileSet = new Set(pageFiles);

  // 1. Every HTML file in dist/pages/ (excluding 404.html, 500.html) must be in ROUTES
  for (const pageFile of pageFiles) {
    const expectedTarget = '/' + pageFile;
    const cleanRoute = pageFileToCleanRoute(pageFile);
    if (routes[cleanRoute] !== expectedTarget) {
      issues.push(`unregistered page: ${pageFile} (expected ROUTES['${cleanRoute}'] = '${expectedTarget}')`);
    }
  }

  // 2. Every ROUTES entry must point to a built page, have a /pages/ redirect,
  //    and (unless exempt) have a matching MD_ROUTES entry
  if (mdRoutes['/index.md'] !== '/index.md') {
    issues.push("missing MD_ROUTES entry for /: expected MD_ROUTES['/index.md'] = '/index.md'");
  }
  for (const [cleanRoute, targetFile] of Object.entries(routes)) {
    const relFile = targetFile.replace(/^\//, '');
    if (!pageFileSet.has(relFile)) {
      issues.push(`stale ROUTES entry: ${cleanRoute} -> ${targetFile} not found in dist/pages/`);
    }
    if (permanentRedirects[targetFile] !== cleanRoute) {
      issues.push(`missing PERMANENT_REDIRECTS entry: ${targetFile} -> ${cleanRoute}`);
    }
    if (!mdExemptRoutes.has(cleanRoute)) {
      const mdRoute = `${cleanRoute}.md`;
      const expectedMdFile = targetFile.replace(/\.html$/, '.md');
      if (mdRoutes[mdRoute] !== expectedMdFile) {
        issues.push(`missing MD_ROUTES entry for ${cleanRoute}: expected MD_ROUTES['${mdRoute}'] = '${expectedMdFile}'`);
      }
    }
  }

  // 3. Reject orphan Markdown aliases, including ones pointing at existing
  // content but masquerading as a clean route.
  for (const [source, destination] of Object.entries(mdRoutes)) {
    if (source === '/index.md' && destination === '/index.md') continue;
    const cleanRoute = source.endsWith('.md') ? source.slice(0, -3) : null;
    const target = cleanRoute && routes[cleanRoute];
    if (!target || mdExemptRoutes.has(cleanRoute) || destination !== target.replace(/\.html$/, '.md')) {
      issues.push(`orphan MD_ROUTES entry: ${source} -> ${destination}`);
    }
  }

  // 4. Redirects may not shadow a canonical route (including Markdown).
  for (const [source, destination] of Object.entries(permanentRedirects)) {
    if (source === '/' || Object.hasOwn(routes, source) || Object.hasOwn(mdRoutes, source)) {
      issues.push(`redirect shadows canonical route: ${source} -> ${destination}`);
    }
    const known = destination === '/' || Boolean(routes[destination]) || Boolean(mdRoutes[destination]);
    if (!known) {
      issues.push(`redirect points to unknown target: ${source} -> ${destination}`);
    }
  }

  return issues;
}

test('route-completeness guard: dist/pages/ HTML files match ROUTES, MD_ROUTES, and PERMANENT_REDIRECTS', () => {
  const pageFiles = listDistPageFiles(dist);
  assert.equal(pageFiles.length, Object.keys(ROUTES).length, 'built page count should match ROUTES');
  const issues = auditRouteTables({
    pageFiles,
    routes: ROUTES,
    mdRoutes: MD_ROUTES,
    permanentRedirects: PERMANENT_REDIRECTS
  });
  assert.deepEqual(issues, []);
});

test('route-completeness guard negative control: flags unregistered pages, missing MD_ROUTES, and unknown redirect targets', () => {
  const realPageFiles = listDistPageFiles(dist);

  // 1. Synthetic unregistered page
  const orphanIssues = auditRouteTables({
    pageFiles: [...realPageFiles, 'pages/orphan.html'],
    routes: ROUTES,
    mdRoutes: MD_ROUTES,
    permanentRedirects: PERMANENT_REDIRECTS
  });
  assert.ok(
    orphanIssues.some((msg) => msg.includes('pages/orphan.html')),
    `expected orphan page to be flagged, got: ${JSON.stringify(orphanIssues)}`
  );

  // 2. Route missing from MD_ROUTES
  const incompleteMdRoutes = { ...MD_ROUTES };
  delete incompleteMdRoutes['/about.md'];
  const missingMdIssues = auditRouteTables({
    pageFiles: realPageFiles,
    routes: ROUTES,
    mdRoutes: incompleteMdRoutes,
    permanentRedirects: PERMANENT_REDIRECTS
  });
  assert.ok(
    missingMdIssues.some((msg) => msg.includes('/about.md')),
    `expected missing MD_ROUTES entry to be flagged, got: ${JSON.stringify(missingMdIssues)}`
  );

  // 3. Redirect pointing to an unknown target
  const badRedirects = {
    ...PERMANENT_REDIRECTS,
    '/legacy-ghost.html': '/does-not-exist'
  };
  const badRedirectIssues = auditRouteTables({
    pageFiles: realPageFiles,
    routes: ROUTES,
    mdRoutes: MD_ROUTES,
    permanentRedirects: badRedirects
  });
  assert.ok(
    badRedirectIssues.some((msg) => msg.includes('/legacy-ghost.html') && msg.includes('/does-not-exist')),
    `expected unknown redirect target to be flagged, got: ${JSON.stringify(badRedirectIssues)}`
  );
});




// Use otherwise valid destinations so missing-target checks cannot accidentally
// satisfy these controls when the relevant guard is removed.
test('route-completeness guard flags redirect sources shadowing canonical routes and orphan Markdown aliases', () => {
  const fixtures = {
    pageFiles: listDistPageFiles(dist),
    routes: ROUTES,
    mdRoutes: { ...MD_ROUTES, '/ghost.md': '/pages/about.md' },
    permanentRedirects: { ...PERMANENT_REDIRECTS, '/about': '/resume', '/book.md': '/resume.md' }
  };
  const issues = auditRouteTables(fixtures);
  assert.ok(issues.includes('orphan MD_ROUTES entry: /ghost.md -> /pages/about.md'));
  assert.ok(issues.includes('redirect shadows canonical route: /about -> /resume'));
  assert.ok(issues.includes('redirect shadows canonical route: /book.md -> /resume.md'));
});
