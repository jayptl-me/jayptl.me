// Checks the built site the way a visitor, a search engine and an attacker would meet it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { build, pages, inlineScripts, renderYaml, post, article, REDIRECTS } from '../scripts/build.mjs';
import { serve } from '../scripts/serve.mjs';
import { parse } from '../scripts/fetch-commits.mjs';

const ROOT = new URL('..', import.meta.url).pathname, DIST = ROOT + 'dist/';
const made = await build(), html = new Map(made.files.map(f => [f, fs.readFileSync(DIST + f, 'utf8')])), real = [...html].filter(([f]) => !/^(404|500)\.html$/.test(f));
const all = (s, re) => [...s.matchAll(re)].map(m => m[1]);
const withoutScripts = html => {
  let out = html;
  while (true) {
    const start = out.toLowerCase().indexOf('<script');
    if (start < 0) break;
    const end = out.toLowerCase().indexOf('</script>', start);
    if (end < 0) break;
    out = out.slice(0, start) + out.slice(end + 9);
  }
  return out;
};
const cspMap = csp => new Map(csp.split(';').map(d => { const parts = d.trim().split(/\s+/); return [parts[0], new Set(parts.slice(1))]; }));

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
  for (const [f, s] of html) for (const u of all(withoutScripts(s), /(?:href|src)="(\/[^"]*)"/g)) { const p = u.split(/[?#]/)[0]; if (!routes.has(p) && !fs.existsSync(path.join(DIST, p))) lost.push(`${f} -> ${u}`); }
  for (const s of all([...html.values()].join(''), /<script[^>]*src="([^"]+)"/g)) assert.ok(s.startsWith('/js/') && fs.existsSync(DIST + s), s);
  for (const css of ['css/site.css', 'css/find.css']) for (const u of all(fs.readFileSync(DIST + css, 'utf8'), /url\(["']?([^"')]+)/g)) if (!/^(data:|#|%23)/.test(u)) assert.ok(fs.existsSync(path.join(DIST, 'css', u)), `${css} -> ${u}`);
  assert.deepEqual(lost, []);
});

test('links into a page land on a real spot', () => {
  for (const [f, s] of html) for (const u of all(s, /href="(\/[^"#]*#[^"]+|#[^"]+)"/g)) { const [p, id] = u.split('#'); if (id === 'top') continue; const to = p === '' ? s : html.get((p.slice(1) + '/index.html').replace(/^\//, '')); assert.ok(to?.includes(`id="${id}"`), `${f} -> ${u}`); }
});

test('no inline script runs unless its exact text is on the list', () => {
  for (const [f, s] of html) { const csp = s.match(/Security-Policy" content="([^"]+)/)?.[1]; assert.ok(csp, f); assert.ok(!/script-src[^;]*unsafe/.test(csp), f); assert.ok(!/ on(click|load|error|submit)=/i.test(withoutScripts(s)), f); for (const x of inlineScripts(s)) assert.ok(csp.includes(createHash('sha256').update(x).digest('base64')), f); }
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

test('a script never waits for a part that nobody ships', () => {
  const src = fs.readdirSync(path.join(DIST, '../site/scripts')).map(f => fs.readFileSync(path.join(DIST, '../site/scripts', f), 'utf8')).join('\n');
  const used = new Set(all(src, /window\.([A-Z]+[a-z][A-Za-z]*)\b/g)), given = new Set(['AudioContext', ...all(src, /window\.([A-Z][A-Za-z]+) *=[^=]/g)]); // names all in capitals are test hooks that may be absent
  assert.deepEqual([...used].filter(n => !given.has(n)), []);
  for (const [f, needs] of [['book/index.html', ['parts', 'site-api', 'slot-picker']], ['about/index.html', ['parts', 'toys']]]) { const order = all(html.get(f), /<script defer src="\/js\/([a-z-]+)\.js"/g); assert.deepEqual(order.filter(n => needs.includes(n)), needs, f); }
});

test('the GitHub year is read right, and a strange answer is not', () => {
  const days = parse('<td tabindex="0" data-date="2026-01-02" id="c-1" data-level="2" class="x"></td><td data-date="2026-01-01" id="c-0" data-level="0"></td><tool-tip id="t" for="c-1">1,204 contributions on January 2nd.</tool-tip><tool-tip for="c-0">No contributions on January 1st.</tool-tip>');
  assert.deepEqual(days, [{ date: '2026-01-01', level: 0, count: 0 }, { date: '2026-01-02', level: 2, count: 1204 }]);
  assert.deepEqual(parse('<td data-date="x\"><script>" id="a" data-level="9">'), []);
});

test('a picture with a size written on it keeps its shape', () => {
  // width="1200" height="750" plus a width in the stylesheet means: 750 high, however narrow. The stylesheet has to say height too.
  const css = fs.readFileSync(path.join(DIST, '../site/styles/look.css'), 'utf8') + fs.readFileSync(path.join(DIST, '../site/styles/more.css'), 'utf8');
  for (const [rule, body] of [...css.matchAll(/([^{}]*\bimg)\{([^}]*\bwidth:100%[^}]*)\}/g)].map(m => [m[1], m[2]])) assert.match(body, /height:/, rule);
});

test('the wrong door stays out of search, names only known rooms, and the law pages are linked everywhere', () => {
  const door = html.get('wrong-door/index.html'), code = fs.readFileSync(DIST + 'js/door.js', 'utf8');
  assert.match(door, /name="robots" content="noindex/); assert.ok(!fs.readFileSync(DIST + 'sitemap.xml', 'utf8').includes('wrong-door')); assert.ok(!/innerHTML/.test(code)); assert.match(code, /includes\(/);
  for (const [f, s] of html) if (f !== 'index.html') for (const p of ['/privacy', '/terms']) assert.ok(s.includes(`href="${p}"`), `${f} -> ${p}`);
  assert.match(html.get('book/index.html'), /18 and over/); assert.match(html.get('privacy/index.html'), /data-count-none/);
});

test('every page wakes the booking server first, before any other script', () => {
  for (const [f, s] of html) { const first = s.match(/<script(?![^>]*(?:ld\+json|speculationrules))[^>]*>([\s\S]*?)<\/script>/)?.[1] || ''; assert.match(first, /api\.jayptl\.me\/v1\/health/, f); assert.ok(first.includes("location.hostname==='jayptl.me'"), f); }
  assert.ok(!fs.readFileSync(DIST + 'js/consent.js', 'utf8').includes('/v1/health'));
});

test('nothing the old site could do is missing: ball, snake, counting numbers, full design page', () => {
  const about = html.get('about/index.html'), design = html.get('design-system/index.html');
  for (const k of ['ball', 'snake']) assert.ok(about.includes(`data-toy="${k}"`), k); assert.ok(about.includes('/js/toys.js'));
  assert.ok((design.match(/<h2/g) || []).length >= 9); assert.match(design, /data-tally/); assert.ok(html.get('resume/index.html').includes('class="ring"'));
});

test('small projects show their real screen or none, never a drawing', () => { const h = html.get('projects/index.html'), pics = [...h.matchAll(/<figure class="scr[^>]*>(?:<(?:div|span)[^>]*>)*(<img[^>]*>)/g)]; assert.ok(pics.length >= 14); for (const [, i] of pics) assert.match(i, /width="\d+" height="\d+" loading="lazy" decoding="async" alt="[^"]{10,}"/); for (const id of ['whyknot-live-y-knot', 'within', 'jayptl-me-this-site']) assert.match(h, new RegExp('<details id="' + id + '"[^>]*><summary><h3><img class="lg"'), id); });
test('a browser bar that comes or goes moves nothing: in-flow sizes use the held height', () => { for (const f of ['look.css', 'more.css']) { const css = fs.readFileSync(ROOT + 'site/styles/' + f, 'utf8'); for (const m of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) if (!/^\s*(\.reader|\.finder|\.fl|\.grow)/.test(m[1])) assert.doesNotMatch(m[2].replaceAll('var(--vh,1vh)', ''), /\d(s|d|l)?vh/, f + ' ' + m[1]); } });
test('headings carry no line and links no default underline', () => { const css = fs.readFileSync(ROOT + 'site/styles/look.css', 'utf8'); assert.doesNotMatch(css, /h2 \.pen/); assert.match(css, /a\{color:var\(--link\);text-decoration:none\}/); });

test("no empty status pill anywhere", () => { for (const [f, s] of html) assert.ok(!/<span class="st[^"]*"><\/span>/.test(s), f); });
test('one link effect: the drop is drawn over the words and never takes them apart', () => { const s = fs.readFileSync(ROOT + 'site/scripts/drop.js', 'utf8'); assert.doesNotMatch(s, /\ba\.(innerHTML|textContent|replaceChildren|append|prepend)\s*[=(]/); assert.match(s, /if \(still\(\)/); assert.match(s, /aria-hidden/); for (const [f, h] of html) if (f !== 'index.html') assert.doesNotMatch(h, /data-line/, f); });
test('no page and no CV claims a finished language model', () => { const files = [...html].map(([f, h]) => [f, h]); for (const f of fs.readdirSync(ROOT + 'site/assets/resumes/html').filter(f => f.endsWith('.html'))) files.push([f, fs.readFileSync(ROOT + 'site/assets/resumes/html/' + f, 'utf8')]); files.push(['resume.json', fs.readFileSync(ROOT + 'site/assets/resumes/resume.json', 'utf8')]); for (const [f, h] of files) assert.doesNotMatch(h, /language models? (?:<[^>]+>)*(?:trained )?from scratch|trained (?:two )?small (?:language|AI) models|trains small language models|both v1 models/i, f); });

test('old addresses that people hold still lead somewhere: CVs, share picture, Markdown copies', () => {
  const go = new Map(REDIRECTS); for (const c of ['fde', 'fullstack', 'frontend', 'backend', 'mobile', 'ai', 'web3']) { assert.equal(go.get(`/resumes/${c}.pdf`), `/assets/resumes/${c}.pdf`); assert.ok(fs.existsSync(`${DIST}assets/resumes/${c}.pdf`), c); }
  for (const p of ['/security.txt', '/assets/favicon.ico', '/assets/share-card.png', '/markdown/index.md', '/markdown/pages/about.md']) assert.ok(go.has(p), p);
});

test('the privacy page names every service that counts, and none that is switched off', () => {
  const js = fs.readFileSync(ROOT + 'site/scripts/consent.js', 'utf8'), page = html.get('privacy/index.html'), csp = made.csp, key = js.match(/POSTHOG = '([^']*)'/)[1];
  assert.equal(/PostHog/.test(page), key !== '', 'PostHog on the page and its key go together');
  const dirs = cspMap(csp);
  assert.ok(js.includes('static.cloudflareinsights.com/beacon.min.js') && dirs.get('script-src')?.has('https://static.cloudflareinsights.com') && dirs.get('connect-src')?.has('https://cloudflareinsights.com') && /Cloudflare<\/strong>[^<]*measures/.test(page));
  assert.ok(js.includes('googletagmanager') && /Google Analytics<\/strong> starts only after your yes/.test(page));
});

test("figures and roles stay what Jay confirmed: Ai-Vestor 93 %, Aviz led and not alone", () => {
  const files = [...html].map(([f, h]) => [f, h]); for (const f of fs.readdirSync(ROOT + 'site/assets/resumes/html').filter(f => f.endsWith('.html'))) files.push([f, fs.readFileSync(ROOT + 'site/assets/resumes/html/' + f, 'utf8')]);
  files.push(['resume.json', fs.readFileSync(ROOT + 'site/assets/resumes/resume.json', 'utf8')]);
  for (const [f, h] of files) { const t = h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); assert.doesNotMatch(t, /90 ?% (prediction )?accura/i, f); assert.doesNotMatch(t, /sole full-stack/i, f); }
  assert.match(html.get('projects/aviz-health/index.html'), /Lead full-stack engineer/); assert.equal((html.get('projects/aviz-health/index.html').match(/play\.google\.com\/store\/apps/g) || []).length, 3);
});

test('the lock file fits package.json, or the host refuses to build', () => {
  const p = JSON.parse(fs.readFileSync(ROOT + 'package.json', 'utf8')), lock = fs.readFileSync(ROOT + 'bun.lock', 'utf8'), own = lock.slice(lock.indexOf('"workspaces"'), lock.indexOf('"packages"'));
  const named = k => { const m = own.match(new RegExp('"' + k + '": \\{([^}]*)\\}')); return m ? Object.fromEntries([...m[1].matchAll(/"([^"]+)": "([^"]+)"/g)].map(x => [x[1], x[2]])) : {}; };
  for (const k of ['dependencies', 'devDependencies']) assert.deepEqual(named(k), p[k] || {}, k);
});

test('the day list never skips a day when the clocks change', () => {
  const src = fs.readFileSync(ROOT + 'site/scripts/slot-picker.js', 'utf8'); assert.doesNotMatch(src, /i \* 86400000/);
  const line = src.match(/var d = (new Date\(today[^;]+);/)[1], tz = process.env.TZ; process.env.TZ = 'America/New_York';
  try { const today = new Date('2026-03-08T04:30:00Z'), days = Array.from({ length: 14 }, (_, i) => new Function('today', 'i', 'return ' + line)(today, i).toLocaleDateString('en-US')); assert.equal(new Set(days).size, 14); assert.equal(days[1], '3/8/2026'); }
  finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
});

test('a page fetches only the sounds it plays, and a failed one is tried again', async () => {
  const { sound } = await import('../site/scripts/sound.js'), node = () => ({ gain: { value: 0, setTargetAtTime() { } }, playbackRate: {}, connect(x) { return x; }, start() { }, stop() { } }), old = [globalThis.AudioContext, globalThis.fetch], asked = []; let broken = true;
  globalThis.AudioContext = class { currentTime = 9; state = 'running'; resume() { return Promise.resolve(); } createGain() { return node(); } createBufferSource() { return node(); } async decodeAudioData() { return {}; } };
  globalThis.fetch = async u => { asked.push(u); if (broken && u === 'press') throw new Error('offline'); return { ok: true, arrayBuffer: async () => new ArrayBuffer(1) }; };
  try { const S = sound(async () => ({ lake: 'lake', cloud: 'cloud', press: 'press' }), ['cloud', 'press']); await S.start(); assert.deepEqual(S.state.loaded, ['cloud']); S.hit('press'); S.mix({ lake: 1 }); broken = false; await S.start(); await S.start(); assert.deepEqual(S.state.loaded, ['cloud', 'press']); assert.deepEqual(asked, ['cloud', 'press', 'press']); }
  finally { [globalThis.AudioContext, globalThis.fetch] = old; }
});

test('without scripts nothing covers the home page, and the menu fits a 320 px phone', () => {
  assert.match(fs.readFileSync(DIST + 'index.html', 'utf8'), /<noscript><style>#pre,/);
  for (const f of ['look.css', 'home.css']) assert.match(fs.readFileSync(ROOT + 'site/styles/' + f, 'utf8'), /@media\(max-width:389px\)\{#main\{left:6px;right:6px;gap:3px\}/, f);
});

test('keyboard and screen reader: toys, day list, code and home page can be reached and make sense', () => {
  const about = html.get('about/index.html'), home = fs.readFileSync(DIST + 'index.html', 'utf8'), look = fs.readFileSync(ROOT + 'site/styles/look.css', 'utf8');
  assert.equal((about.match(/<canvas class="toy-canvas" tabindex="0"/g) || []).length, 2); assert.match(about, /<em aria-hidden="true">keep building/);
  for (const [f, s] of html) for (const m of s.match(/<pre\b[^>]*>/g) || []) assert.match(m, /tabindex="0"/, f);
  for (const w of ['days', 'times']) assert.ok(look.includes('.slot-' + w + ' input:focus-visible+label'));
  assert.equal((home.match(/<main\b/g) || []).length, 1); assert.ok(home.indexOf('id="s4"') < home.indexOf('</main>')); assert.match(home, /getItem\('calm'\)==='1'/);
  assert.doesNotMatch(html.get('projects/sickcv/index.html'), /sick-\d\.webp"[^>]*alt=""/);
});

test('without 3D graphics each picture belongs to its own device, also when a page shows one device twice', () => { const s = fs.readFileSync(ROOT + 'site/scripts/page.js', 'utf8'); assert.doesNotMatch(s, /\blist\[i\]/); assert.match(s, /list\[who\[i\]\]\.kind/); });

test('every stage holds real screens, its own colours, and phones with a status strip and a home strip', () => { const h = html.get('projects/index.html'), css = fs.readFileSync(ROOT + 'site/styles/stage.css', 'utf8'), g = [...h.matchAll(/class="stg [^"]*" style="([^"]*)"/g)]; assert.equal((css.match(/@keyframes (?!stg-)/g) || []).length, 0, 'a keyframe of the stages must not replace one of another sheet'); for (const [, alt] of h.matchAll(/class="s-(?:ph|dk) [^"]*"[^>]*>(?:<span>)?<img[^>]*alt="([^"]*)"/g)) assert.ok(alt.length >= 10, 'a shown screen without words'); assert.ok(g.length >= 18, String(g.length)); for (const [, s] of g) for (const k of ['--a:#', '--m:#', '--z:#', '--k:']) assert.ok(s.includes(k), s); const ph = [...h.matchAll(/class="s-ph [^"]*" style="([^"]*)"/g)]; assert.ok(ph.length >= 14); for (const [, s] of ph) assert.match(s, /--t:#[0-9a-f]{6};--e:#[0-9a-f]{6};--l:#/); assert.match(css, /\.s-ph>span::before\{content:"";display:block;height:11\.5cqi/); assert.match(css, /\.s-ph>span::after\{content:"";display:block;height:8cqi/); for (const [, src] of h.matchAll(/src="(\/assets\/shelf\/[^"]+)"/g)) { assert.ok(fs.existsSync(DIST + src), src); assert.ok(fs.statSync(DIST + src).size < 60000, src); } });
test('work that has ended never says present: Swalook and Genuinest', () => { const files = [...html].map(([f, h]) => [f, h]); for (const f of fs.readdirSync(ROOT + 'site/assets/resumes/html').filter(f => f.endsWith('.html'))) files.push([f, fs.readFileSync(ROOT + 'site/assets/resumes/html/' + f, 'utf8')]); files.push(['resume.json', fs.readFileSync(ROOT + 'site/assets/resumes/resume.json', 'utf8')]); const END = { Swalook: 'Dec 2025 to Jul 2026', Genuinest: 'Jan to Jun 2026' }; let n = 0; for (const [f, h] of files) for (const m of h.replace(/<[^>]*>/g, ' ').matchAll(/(Swalook|Genuinest)(?: CRM)?[\s,·]*(?:Full-Stack Developer|Founding Engineer \(Contract\))[\s,·]*((?:[A-Z][a-z]{2} )?(?:\d{4} )?to (?:present|now|[A-Z][a-z]{2} \d{4}))/g)) { n++; assert.equal(m[2], END[m[1]], f + ' ' + m[1]); } assert.ok(n >= 20, 'work entries found: ' + n); });
