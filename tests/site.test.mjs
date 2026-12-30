// Checks the built site the way a visitor, a search engine and an attacker would meet it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { build, pages, inlineScripts, renderYaml, post, article, REDIRECTS } from '../scripts/build.mjs';
import { serve } from '../scripts/serve.mjs';

const ROOT = new URL('..', import.meta.url).pathname, DIST = ROOT + 'dist/';
const made = await build(), html = new Map(made.files.map(f => [f, fs.readFileSync(DIST + f, 'utf8')])), real = [...html].filter(([f]) => !/^(404|500)\.html$/.test(f));
const all = (s, re) => [...s.matchAll(re)].map(m => m[1]);

test('every page has one title, one description, one main heading and its own address', () => {
  const titles = new Set(), about = new Set();
  for (const [f, s] of real) {
    const t = all(s, /<title>([^<]+)<\/title>/g), d = all(s, /<meta name="description" content="([^"]+)"/g), c = all(s, /<link rel="canonical" href="([^"]+)"/g);
    assert.equal(t.length, 1, f); assert.equal(d.length, 1, f); assert.equal(c.length, 1, f); assert.equal(all(s, /(<h1[ >])/g).length, 1, f);
    assert.ok(t[0].length <= 65, `${f}: title has ${t[0].length} letters`); assert.ok(d[0].length <= 165, `${f}: description has ${d[0].length} letters`);
    assert.equal(c[0], 'https://jayptl.me/' + f.replace(/\/?index\.html$/, '')); titles.add(t[0]); about.add(d[0]);
  }
  assert.equal(titles.size, real.length); assert.equal(about.size, real.length);
});

test('every link and file on every page exists', () => {
  const routes = new Set(real.map(([f]) => '/' + f.replace(/\/?index\.html$/, ''))), lost = [];
  for (const [f, s] of html) for (const u of all(s.replace(/<script[\s\S]*?<\/script>/g, ''), /(?:href|src)="(\/[^"]*)"/g)) { const p = u.split(/[?#]/)[0]; if (!routes.has(p) && !fs.existsSync(path.join(DIST, p))) lost.push(`${f} -> ${u}`); }
  for (const s of all([...html.values()].join(''), /<script[^>]*src="([^"]+)"/g)) assert.ok(s.startsWith('/js/') && fs.existsSync(DIST + s), s);
  for (const css of ['css/site.css', 'css/find.css']) for (const u of all(fs.readFileSync(DIST + css, 'utf8'), /url\(["']?([^"')]+)/g)) if (!/^(data:|#|%23)/.test(u)) assert.ok(fs.existsSync(path.join(DIST, 'css', u)), `${css} -> ${u}`);
  assert.deepEqual(lost, []);
});

test('links into a page land on a real spot', () => {
  for (const [f, s] of html) for (const u of all(s, /href="(\/[^"#]*#[^"]+|#[^"]+)"/g)) { const [p, id] = u.split('#'); if (id === 'top') continue; const to = p === '' ? s : html.get((p.slice(1) + '/index.html').replace(/^\//, '')); assert.ok(to?.includes(`id="${id}"`), `${f} -> ${u}`); }
});

test('no inline script runs unless its exact text is on the list', () => {
  for (const [f, s] of html) { const csp = s.match(/Security-Policy" content="([^"]+)/)?.[1]; assert.ok(csp, f); assert.ok(!/script-src[^;]*unsafe/.test(csp), f); assert.ok(!/ on(click|load|error|submit)=/i.test(s.replace(/<script[\s\S]*?<\/script>/g, '')), f); for (const x of inlineScripts(s)) assert.ok(csp.includes(createHash('sha256').update(x).digest('base64')), f); }
});

test('the host settings say the same as the build', () => {
  const { list } = pages(); assert.equal(fs.readFileSync(ROOT + 'render.yaml', 'utf8'), renderYaml(list, made.csp), 'run "bun run sync"');
  const routes = new Set(real.map(([f]) => '/' + f.replace(/\/?index\.html$/, ''))); for (const [a, b] of REDIRECTS) { assert.ok(!routes.has(a), a); assert.ok(routes.has(b) || fs.existsSync(DIST + b), b); }
});

test('the sitemap lists exactly the open pages', () => {
  const map = all(fs.readFileSync(DIST + 'sitemap.xml', 'utf8'), /<loc>([^<]+)/g).sort(), open = real.filter(([, s]) => !/name="robots" content="noindex/.test(s)).map(([f]) => 'https://jayptl.me/' + f.replace(/\/?index\.html$/, '')).sort();
  assert.deepEqual(map, open); assert.match(fs.readFileSync(DIST + 'robots.txt', 'utf8'), /Sitemap: https:\/\/jayptl\.me\/sitemap\.xml/);
});

test('facts for search engines can be read', () => { for (const [f, s] of real) for (const j of all(s, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) assert.equal(JSON.parse(j)['@context'], 'https://schema.org', f); });

test('drafts never reach the built site', () => {
  const drafts = fs.readdirSync(ROOT + 'site/posts').map(f => post(f, fs.readFileSync(ROOT + 'site/posts/' + f, 'utf8'))).filter(p => p.draft);
  for (const p of drafts) { assert.ok(!fs.existsSync(`${DIST}blog/${p.slug}`)); for (const f of ['feed.xml', 'sitemap.xml', 'llms.txt', 'llms-full.txt', 'js/find-data.js']) assert.ok(!fs.readFileSync(DIST + f, 'utf8').includes(p.slug), f); }
});

test('an article cannot carry code into a page', () => {
  const bad = article('Hi <img src=x onerror=alert(1)> [x](javascript:alert(1)) `<script>`\n\n## <b>t</b>');
  assert.ok(!/<img|<script|<b>|href="javascript/i.test(bad)); assert.throws(() => post('a.md', '---\ntitle: x\n---\nhi'));
});

test('pages stay light', () => {
  const kb = f => fs.statSync(DIST + f).size / 1024; assert.ok(kb('js/page.js') < 190, `page.js ${kb('js/page.js')}`); assert.ok(kb('js/home.js') < 130, `home.js ${kb('js/home.js')}`); assert.ok(kb('css/site.css') < 60, `site.css ${kb('css/site.css')}`); assert.ok(kb('index.html') < 40, `index.html ${kb('index.html')}`);
  for (const f of fs.readdirSync(DIST + 'assets/task')) assert.ok(kb('assets/task/' + f) < 160, f);
});

test('the local server keeps to the rules of the host', async () => {
  const s = await serve(), at = `http://127.0.0.1:${s.address().port}`, get = (p, o) => fetch(at + p, { redirect: 'manual', ...o });
  try {
    for (const p of ['/', '/about', '/projects/sickcv', '/sitemap.xml', '/about.md', '/.well-known/security.txt']) assert.equal((await get(p)).status, 200, p);
    const old = await get('/pages/about.html'); assert.equal(old.status, 301); assert.equal(old.headers.get('location'), '/about');
    for (const p of ['/nope', '/../package.json', '/%2e%2e/package.json', '/..%2fpackage.json']) { const r = await get(p); assert.equal(r.status, 404, p); assert.ok(!(await r.text()).includes('devDependencies'), p); }
    const h = (await get('/')).headers; assert.equal(h.get('x-frame-options'), 'SAMEORIGIN'); assert.match(h.get('content-security-policy'), /frame-ancestors 'self'/);
  } finally { s.close(); }
});
