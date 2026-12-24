// Artifact tests: llms.txt, openapi.json, robots.txt, markdown companions,
// and HTML content checks (no-JS visibility, JSON-LD). Runs against dist/.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  PAGES,
  ROUTES,
  MD_ROUTES,
  PERMANENT_REDIRECTS,
  STATIC_PERMANENT_REDIRECTS,
  NODE_ONLY_PERMANENT_REDIRECTS,
  HTML_FILES,
  MD_COMPANIONS,
  LLMS_FULL_DOCUMENTS,
  STATIC_CLEAN_ROUTES
} = require('../scripts/routes.js');
const { ROUTES: SERVER_ROUTES, MD_ROUTES: SERVER_MD_ROUTES } = require('../scripts/server.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

const distExists = fs.existsSync(dist);
if (!distExists) {
  console.error('dist/ not found — run `bun run build` (or `node scripts/build.js`) before tests.');
}
assert.ok(distExists, 'dist/ must exist (run the build first)');

const read = (p) => fs.readFileSync(path.join(dist, p), 'utf8');

/* ------------------------------ llms.txt -------------------------------- */

test('llms.txt follows the llmstxt.org format', () => {
  const content = read('llms.txt');
  assert.ok(content.startsWith('# '), 'must start with an H1 site name');
  assert.match(content, /^> /m, 'must contain a blockquote summary');
  assert.match(content, /^## /m, 'must contain sections');
  assert.match(content, /jayptl\.me/i, 'brand name present');
});

test('llms.txt lists the core agent resources', () => {
  const content = read('llms.txt');
  assert.ok(content.includes('openapi.json'), 'links the OpenAPI spec');
  // The site is served by a static host, so it has no /api/health; the separate API
  // service is the one with a health probe. Linking the site's own 404 is the bug
  // tests/llms-links.test.mjs now refuses (5 Dec 2026).
  assert.ok(content.includes('https://api.jayptl.me/v1/health'), 'links the separate API health endpoint');
  assert.ok(!content.includes('https://jayptl.me/api/health'), 'does not link a site health endpoint nothing serves');
  assert.ok(content.includes('llms-full.txt'), 'links the full content dump');
  assert.ok(content.includes('privacy.md'), 'links the privacy policy markdown');
});

test('every site-relative or same-origin llms.txt link resolves to a dist file', () => {
  const content = read('llms.txt');
  const links = [...content.matchAll(/\]\((https:\/\/jayptl\.me)?(\/[^)#\s]+)\)/g)].map(m => m[2]);
  assert.ok(links.length >= 10, 'expected a healthy number of links');
  const routeToFile = {
    '/': 'index.md',
    ...Object.fromEntries(Object.entries(MD_ROUTES).map(([route, target]) => [route, target.slice(1)]))
  };
  // No exemptions: a path llms.txt links must exist in dist or be rewritten by
  // render.yaml, whatever scripts/server.js can do on a laptop (5 Dec 2026).
  for (const link of links) {
    const file = routeToFile[link] ?? link.slice(1);
    assert.ok(
      fs.existsSync(path.join(dist, file)),
      `llms.txt links ${link} but dist/${file} does not exist`
    );
  }
});

test('llms-full.txt contains every markdown document', () => {
  const full = read('llms-full.txt');
  for (const doc of LLMS_FULL_DOCUMENTS) {
    const source = fs.readFileSync(path.join(dist, doc), 'utf8').trim();
    assert.ok(full.includes(source.slice(0, 200)), `${doc} content missing from llms-full.txt`);
  }
  assert.match(full, /<!-- source: https:\/\/jayptl\.me\//, 'sections carry source URLs');
});

/* ----------------------------- openapi.json ----------------------------- */

test('openapi.json is a valid OpenAPI document describing the site', () => {
  const spec = JSON.parse(read('openapi.json'));
  assert.match(spec.openapi, /^3\./, 'OpenAPI version 3.x');
  assert.equal(spec.info.title, 'jayptl.me');
  assert.ok(spec.info.description.length > 50, 'meaningful description');
  assert.ok(spec.servers.length >= 1, 'server entry present');

  for (const p of ['/', '/about', '/projects', '/projects/{slug}', '/privacy',
    '/api/health', '/openapi.json', '/llms.txt', '/llms-full.txt', '/robots.txt', '/sitemap.xml']) {
    assert.ok(spec.paths[p], `path ${p} documented`);
  }

  const health = spec.paths['/api/health'].get.responses['200'].content['application/json'].schema;
  assert.equal(health.$ref.includes('Health'), true);
});

test('openapi.json documents the JSON error contract with codes, messages, and hints', () => {
  const spec = JSON.parse(read('openapi.json'));
  const errorSchema = spec.components.schemas.Error;
  assert.ok(errorSchema, 'Error schema present');
  const props = errorSchema.properties.error.properties;
  for (const field of ['code', 'message', 'hint']) {
    assert.ok(props[field], `error.${field} documented`);
  }
  assert.ok(spec.components.responses.NotFound, '404 response documented');
  assert.ok(spec.components.responses.NotAcceptable, '406 response documented');
});

test('markdown and html content types are both documented on negotiable pages', () => {
  const spec = JSON.parse(read('openapi.json'));
  for (const p of ['/', '/about', '/projects', '/projects/{slug}', '/privacy']) {
    const content = spec.paths[p].get.responses['200'].content;
    assert.ok(content['text/html'], `${p} documents text/html`);
    assert.ok(content['text/markdown'], `${p} documents text/markdown`);
  }
});

/* ------------------------------ robots.txt ------------------------------ */

test('robots.txt explicitly allows the audited AI crawlers', () => {
  const robots = read('robots.txt');
  for (const agent of ['GPTBot', 'ClaudeBot', 'ChatGPT-User', 'PerplexityBot',
    'Google-Extended', 'Applebot-Extended', 'DeepSeekBot']) {
    assert.ok(robots.includes(`User-agent: ${agent}`), `${agent} must be explicitly allowed`);
    // The group that follows the agent line must allow crawling
    const group = robots.slice(robots.indexOf(`User-agent: ${agent}`));
    assert.match(group, /Allow: \//, `${agent} group must have Allow: /`);
  }
  assert.ok(robots.includes('Sitemap: https://jayptl.me/sitemap.xml'));
});

test('robots.txt does not disallow anything', () => {
  const robots = read('robots.txt');
  const disallows = [...robots.matchAll(/^Disallow:/gm)];
  assert.equal(disallows.length, 0, 'no Disallow directives (all commented examples removed)');
});

/* -------------------------- markdown companions ------------------------- */

const MARKDOWN_PAGES = PAGES.filter((page) => page.md);

test('every content page has a substantive markdown companion', () => {
  for (const { route, md: file } of MARKDOWN_PAGES) {
    const md = read(file);
    assert.ok(md.startsWith('# '), `${route}: markdown starts with an H1`);
    assert.ok(md.length > 500, `${route}: markdown is substantive (${md.length} chars)`);
  }
});

test('markdown companions mention the brand', () => {
  for (const { md: file } of MARKDOWN_PAGES) {
    assert.match(read(file), /Jay Patel/, `${file} mentions Jay Patel`);
  }
});

/* ------------------------------- HTML ----------------------------------- */

function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

test('homepage is meaningful without JavaScript (H1 + 500+ chars of raw text)', () => {
  const html = read('index.html');
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
  assert.ok(h1, 'homepage has an H1');
  assert.ok(stripHtml(h1[1]).length > 10, 'H1 has text');
  const text = stripHtml(html);
  assert.ok(text.length >= 500, `raw text is ${text.length} chars, need >= 500`);
});

test('homepage JSON-LD parses and carries Person identity fields', () => {
  const html = read('index.html');
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.ok(blocks.length >= 1, 'JSON-LD present');
  const graphs = blocks.map(b => JSON.parse(b[1]));
  const nodes = graphs.flatMap(g => (g['@graph'] ? g['@graph'] : [g]));
  const person = nodes.find(n => n['@type'] === 'Person');
  assert.ok(person, 'Person node present');
  assert.equal(person.name, 'Jay Patel');
  assert.ok(person.description && person.description.length > 50, 'Person.description');
  assert.equal(person.url, 'https://jayptl.me/');
  assert.ok(Array.isArray(person.sameAs) && person.sameAs.length >= 1, 'Person.sameAs');
  assert.ok(nodes.some(n => n['@type'] === 'WebSite'), 'WebSite node present');
});

test('every content page advertises its markdown alternate and parses its JSON-LD', () => {
  for (const { html: page, mdRoute: mdHref } of MARKDOWN_PAGES) {
    const html = read(page);
    assert.ok(
      html.includes(`rel="alternate" type="text/markdown" href="${mdHref}"`),
      `${page} must link its markdown alternate`
    );
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    assert.ok(blocks.length >= 1, `${page} has JSON-LD`);
    for (const b of blocks) JSON.parse(b[1]);
  }
});

/* ----------------------- entity graph (Wave 1 pin) ----------------------- */

// The 11 confirmed external profiles, as declared in <link rel="me"> on the
// three entity pages and listed in llms.txt's Optional section. Pinned as a
// set: order is presentation, membership is identity.
const ENTITY_PAGES = ['index.html', 'pages/about.html', 'pages/resume.html'];
const ENTITY_PROFILES = [
  'https://github.com/jayptl-me',
  'https://www.linkedin.com/in/jayptl-rq',
  'https://huggingface.co/jayptl-rq',
  'https://instagram.com/jayptl.me',
  'https://dev.to/jayptl_rq',
  'https://hashnode.com/@jayptl-rq',
  'https://app.daily.dev/jayptl_rq',
  'https://x.com/jayptl_rq',
  'https://www.reddit.com/user/jayptl-rq/',
  'https://medium.com/@jayptl-rq',
  'https://devfolio.co/@jayptl_rq'
];

function personNode(page) {
  const html = read(page);
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.ok(blocks.length >= 1, `${page} has JSON-LD`);
  const nodes = blocks.map(b => JSON.parse(b[1])).flatMap(g => (g['@graph'] ? g['@graph'] : [g]));
  // About/resume nest Person under ProfilePage.mainEntity; homepage uses @graph.
  const person = nodes.find(n => n['@type'] === 'Person') || nodes.find(n => n.mainEntity)?.mainEntity;
  assert.ok(person, `${page} carries a Person node`);
  return person;
}

test('entity pages declare the 11 confirmed rel=me profiles in the head', () => {
  for (const page of ENTITY_PAGES) {
    const html = read(page);
    const head = html.split('</head>')[0];
    const hrefs = [...head.matchAll(/<link rel="me" href="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual([...hrefs].sort(), [...ENTITY_PROFILES].sort(), `${page} rel=me set`);
  }
});

test('Person alternateName tail carries the pinned aliases', () => {
  for (const page of ENTITY_PAGES) {
    const person = personNode(page);
    assert.ok(Array.isArray(person.alternateName), `${page} Person.alternateName is an array`);
    assert.deepEqual(
      person.alternateName.slice(-3),
      ['jayptl-rq', 'Jay PTL RQ', 'jayptl.me'],
      `${page} Person.alternateName tail`
    );
  }
});

test('Person jobTitle is the pinned six, without AI Developer', () => {
  for (const page of ENTITY_PAGES) {
    const person = personNode(page);
    assert.deepEqual(
      [...person.jobTitle].sort(),
      ['Applied AI Engineer', 'Forward Deployed Engineer', 'Full Stack Engineer', 'Mobile Developer', 'Software Developer', 'Software Engineer'],
      `${page} Person.jobTitle set`
    );
    assert.ok(!person.jobTitle.includes('AI Developer'), `${page} Person.jobTitle must not carry AI Developer`);
  }
});

test('llms.txt external profiles match the rel=me set', () => {
  const content = read('llms.txt');
  const external = [...content.matchAll(/\]\((https?:\/\/[^)#\s]+)\)/g)]
    .map(m => m[1])
    .filter(u => !/^https:\/\/(api\.)?jayptl\.me(\/|$)/.test(u));
  assert.deepEqual([...new Set(external)].sort(), [...ENTITY_PROFILES].sort(), 'llms.txt external profile set');
});

/* --------------- SEO wave 2 remainder pin (15 Dec 2026) --------------- */

test('wave 2 remainder: twitter creator tags reuse the og image alt on the entity pages', () => {
  const metaOf = (html, attr, name) => {
    const re = new RegExp(`<meta\\s+${attr}="${name}"\\s+content="([^"]*)"`, 'g');
    return [...html.matchAll(re)].map((m) => m[1]);
  };
  for (const page of ENTITY_PAGES) {
    const html = read(page);
    assert.deepEqual(metaOf(html, 'name', 'twitter:site'), ['@jayptl_rq'], `${page} twitter:site`);
    assert.deepEqual(metaOf(html, 'name', 'twitter:creator'), ['@jayptl_rq'], `${page} twitter:creator`);
    const ogAlt = metaOf(html, 'property', 'og:image:alt')[0];
    assert.deepEqual(metaOf(html, 'name', 'twitter:image:alt'), [ogAlt], `${page} twitter:image:alt reuses og:image:alt`);
    assert.ok(/Jay Patel/.test(ogAlt), `${page} og alt names Jay Patel`);
  }
});

test('wave 2 remainder: contact Elsewhere carries the visible X link beside its neighbours', () => {
  const contact = read('pages/contact.html');
  const elsewhere = contact.match(/<ul class="links-row">([\s\S]*?)<\/ul>/);
  assert.ok(elsewhere, 'contact Elsewhere list present');
  assert.match(elsewhere[1], /<li><a href="https:\/\/x\.com\/jayptl_rq" target="_blank" rel="noopener noreferrer">X<\/a><\/li>/, 'contact Elsewhere carries X in the neighbour pattern');
});

test('wave 2 remainder: manifest description is the pinned line, name and short_name kept', () => {
  const manifest = JSON.parse(read('site.webmanifest'));
  assert.equal(manifest.name, 'Jay Patel Portfolio');
  assert.equal(manifest.short_name, 'Jay Patel');
  assert.equal(
    manifest.description,
    'Jay Patel, Software Engineer: Full-Stack, Mobile & Applied AI from Anand, Gujarat, India. 31 shipped projects. jayptl.me'
  );
});

test('page titles carry the brand token for name-based search', () => {
  for (const { html: page } of PAGES) {
    const title = read(page).match(/<title>(.*?)<\/title>/)[1];
    assert.ok(/jayptl\.me/.test(title), `${page} title mentions jayptl.me`);
  }
});

/* ------------------- static hosting clean URL routes ------------------- */

test('every content page exists as a directory index.html for static clean URL hosting', () => {
  for (const route of STATIC_CLEAN_ROUTES) {
    const fullPath = path.join(dist, route);
    assert.ok(fs.existsSync(fullPath), `Expected ${route} to exist in dist/ for static clean URLs`);
    const content = fs.readFileSync(fullPath, 'utf8');
    assert.ok(content.includes('<!DOCTYPE html>'), `${route} must contain valid HTML`);
  }
});

test('clean markdown companions exist in dist for direct static access', () => {
  for (const mdRoute of Object.keys(MD_ROUTES)) {
    const companion = mdRoute.slice(1);
    const fullPath = path.join(dist, companion);
    assert.ok(fs.existsSync(fullPath), `Expected ${companion} to exist in dist/ for static markdown requests`);
  }
});

/* ------------------- shared route manifest parity ---------------------- */

// The deployed hosts differ intentionally. These checks compare the entire
// explicit static rule volumes, not simply the common subset of Node aliases.
const resumeTracks = ['fde', 'fullstack', 'frontend', 'backend', 'mobile', 'ai', 'web3'];
const resumeRules = resumeTracks.map((track) => [`/resumes/${track}.pdf`, `/assets/resumes/${track}.pdf`]);

function renderRules(yaml) {
  const rules = yaml.split(/\r?\n/).filter((line) => !line.trim().startsWith('#')).join('\n');
  return [...rules.matchAll(/- type: (rewrite|redirect)\s+source: (\S+)\s+destination: (\S+)/g)]
    .map((m) => [m[1], m[2], m[3]]);
}
function redirectRules(content) {
  return content.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const [source, destination, status] = line.split(/\s+/);
      return [status, source, destination];
    });
}
function expectedRenderRules() {
  return [
    ...Object.keys(ROUTES).map((route) => ['rewrite', route, `${route}/index.html`]),
    ...resumeRules.map(([source, target]) => ['rewrite', source, target]),
    ...Object.entries(STATIC_PERMANENT_REDIRECTS).map(([source, target]) => ['redirect', source, target])
  ];
}
function expectedRedirectRules() {
  return [
    ...Object.entries(ROUTES).map(([source, target]) => ['200', source, target]),
    ...resumeRules.map(([source, target]) => ['200', source, target]),
    ...Object.entries(STATIC_PERMANENT_REDIRECTS).map(([source, target]) => ['301!', source, target]),
    ['404', '/*', '/pages/404.html']
  ];
}
function sortedRules(rules) {
  // Exact multiset equality catches missing, duplicate and changed rules.
  return rules.map((rule) => JSON.stringify(rule)).sort();
}
function rewriteDirectives(content) {
  return content.split(/\r?\n/).map((line) => line.trim()).filter((line) => /^Rewrite(?:Cond|Rule)\s/.test(line));
}
function expectedApacheDirectives() {
  return [
    'RewriteCond %{HTTPS} off',
    'RewriteRule ^(.*)$ https://jayptl.me%{REQUEST_URI} [L,R=301]',
    ...PAGES.filter((page) => page.md).flatMap((page) => [
      'RewriteCond %{HTTP:Accept} text/markdown',
      `RewriteRule ^${page.route.slice(1)}$ ${page.md} [T=text/markdown; charset=utf-8,L]`
    ]),
    ...Object.entries(ROUTES).map(([route, target]) => `RewriteRule ^${route.slice(1)}$ ${target} [L]`),
    'RewriteRule ^about\\.html$ /pages/about.html [R=301,L]',
    'RewriteRule ^privacy\\.html$ /pages/privacy.html [R=301,L]',
    'RewriteRule ^projects\\.html$ /pages/projects/index.html [R=301,L]'
  ];
}

test('scripts/routes.js exports complete, consistent route manifests and server.js re-exports them', () => {
  assert.equal(HTML_FILES.length, 19, 'all 19 HTML files (17 canonical pages + 2 error pages)');
  assert.equal(MD_COMPANIONS.length, 16, 'all 16 markdown companions');
  assert.equal(LLMS_FULL_DOCUMENTS.length, 16, 'all 16 llms-full.txt documents');
  assert.equal(STATIC_CLEAN_ROUTES.length, 16, 'all 16 static clean URL routes');
  assert.equal(Object.keys(ROUTES).length, 16, 'all 16 clean subpage routes');
  assert.equal(Object.keys(MD_ROUTES).length, 16, 'all 16 direct markdown routes');
  assert.equal(Object.keys(PERMANENT_REDIRECTS).length, 62, 'all 62 Node permanent redirects');
  assert.equal(Object.keys(STATIC_PERMANENT_REDIRECTS).length, 28, 'all 28 published static redirects');
  assert.equal(Object.keys(NODE_ONLY_PERMANENT_REDIRECTS).length, 34, '34 Node-only aliases are intentional');
  assert.deepEqual({...STATIC_PERMANENT_REDIRECTS, ...NODE_ONLY_PERMANENT_REDIRECTS}, PERMANENT_REDIRECTS);
  assert.deepEqual(SERVER_ROUTES, ROUTES, 'server.js exports ROUTES from scripts/routes.js');
  assert.deepEqual(SERVER_MD_ROUTES, MD_ROUTES, 'server.js exports MD_ROUTES from scripts/routes.js');
});

test('render.yaml explicitly covers all 16 static rewrites, seven PDFs, and 28 static aliases', () => {
  const yaml = fs.readFileSync(path.join(root, 'render.yaml'), 'utf8');
  assert.deepEqual(sortedRules(renderRules(yaml)), sortedRules(expectedRenderRules()));
});

test('_redirects explicitly covers all 16 static rewrites, seven PDFs, 28 static aliases, and one fallback', () => {
  const redirects = fs.readFileSync(path.join(root, '_redirects'), 'utf8');
  assert.deepEqual(sortedRules(redirectRules(redirects)), sortedRules(expectedRedirectRules()));
  assert.deepEqual(redirectRules(redirects).at(-1), ['404', '/*', '/pages/404.html'], 'fallback must stay last');
});

test('generated and source .htaccess preserve every ordered HTTPS, markdown, clean URL, and legacy rule', () => {
  const expected = expectedApacheDirectives();
  assert.deepEqual(rewriteDirectives(read('.htaccess')), expected);
  assert.deepEqual(rewriteDirectives(fs.readFileSync(path.join(root, '.htaccess'), 'utf8')), expected);
});

test('negative controls catch missing rewrites and dropped or changed redirects', () => {
  const yaml = fs.readFileSync(path.join(root, 'render.yaml'), 'utf8');
  const droppedRewrite = yaml.replace(/\s*- type: rewrite\s+source: \/resume\s+destination: \/resume\/index\.html/, '');
  const droppedAlias = yaml.replace(/\s*- type: redirect\s+source: \/resume\.html\s+destination: \/resume/, '');
  assert.notDeepEqual(sortedRules(renderRules(droppedRewrite)), sortedRules(expectedRenderRules()));
  assert.notDeepEqual(sortedRules(renderRules(droppedAlias)), sortedRules(expectedRenderRules()));
  const redirects = fs.readFileSync(path.join(root, '_redirects'), 'utf8');
  const wrongTarget = redirects.replace(/^(\/resume\.html\s+)\/resume(\s+301!)$/m, '$1/about$2');
  const missingDirect = redirects.replace(/^\/pages\/resume\.html\s+\/resume\s+301!$/m, '');
  assert.notDeepEqual(sortedRules(redirectRules(wrongTarget)), sortedRules(expectedRedirectRules()));
  assert.notDeepEqual(sortedRules(redirectRules(missingDirect)), sortedRules(expectedRedirectRules()));
  const apache = read('.htaccess');
  assert.notDeepEqual(rewriteDirectives(apache.replace(/^\s*RewriteRule \^resume\$ \/pages\/resume\.html \[L\]$/m, '')), expectedApacheDirectives());
});

test('actual validator rejects a missing required HTML page', () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-validation-'));
  const missing = 'pages/projects/vini-tini.html';
  try {
    // Use a private dist copy so the real build is never mutated.
    const copied = path.join(scratch, 'dist');
    fs.cpSync(dist, copied, { recursive: true });
    fs.unlinkSync(path.join(copied, missing));
    const check = spawnSync(process.execPath, [path.join(root, 'scripts/validate.js')], {
      cwd: scratch, encoding: 'utf8'
    });
    assert.equal(check.status, 1);
    assert.ok(check.stdout.includes(`Missing required HTML file: ${missing}`));
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

/* --------------------------- resume downloads --------------------------- */

test('every resume PDF linked from the resume page resolves to a real file in dist', () => {
  const html = read('resume/index.html');
  const links = [...new Map([...html.matchAll(/href="(\/(?:assets\/)?resumes\/([a-z0-9-]+)\.pdf)"/g)]
    .map((m) => [m[2], m[1]])).entries()];
  assert.ok(links.length >= 4, `resume page links the tailored PDFs (found ${links.length})`);
  const renderYaml = fs.readFileSync(path.join(root, 'render.yaml'), 'utf8');
  for (const [t, href] of links) {
    // The link must resolve as served. A rewrite declared in render.yaml is not
    // proof: the live host ignored every render.yaml rule on 2026-10-29.
    const file = path.join(dist, href.replace(/^\//, ''));
    assert.ok(fs.existsSync(file), `${href} as linked resolves in dist`);
    assert.equal(fs.readFileSync(file).subarray(0, 5).toString('latin1'), '%PDF-', `${t}.pdf is a PDF`);
    assert.ok(
      renderYaml.includes(`source: /resumes/${t}.pdf`) && renderYaml.includes(`destination: /assets/resumes/${t}.pdf`),
      `render.yaml still rewrites the legacy /resumes/${t}.pdf form`,
    );
  }
});

test('resume.json carries dated work history and the canonical headline', () => {
  const r = JSON.parse(read('assets/resumes/resume.json'));
  assert.ok(Array.isArray(r.work) && r.work.length > 0, 'work history is not empty');
  for (const w of r.work) assert.match(w.startDate || '', /^\d{4}(-\d{2})?$/, `${w.name} has a start date`);
  assert.equal(r.basics.email, 'hello@jayptl.me');
  assert.match(r.basics.label, /Software Engineer/);
  const award = (r.awards || []).find((a) => /CHARUSAT-Odoo/.test(a.title || ''));
  assert.ok(award, 'CHARUSAT-Odoo award is present');
  assert.equal(award.date, '2025-03', 'Ai-Vestor award date is 2025-03');
});

/* ------------------------ asset publish policy -------------------------- */

function distWalk(dir, exts, out = []) {
  for (const entry of fs.readdirSync(path.join(dist, dir), { withFileTypes: true })) {
    const rel = dir ? path.join(dir, entry.name) : entry.name;
    if (entry.isDirectory()) distWalk(rel, exts, out);
    else if (exts.some((ext) => rel.endsWith(ext))) out.push(rel);
  }
  return out;
}

// The build only copies what scripts/asset-policy.js names, so this is the
// check that makes the allow-list safe: a page referencing something the policy
// withholds would 404 in production instead of failing here.
test('every /assets/ reference in the built pages resolves to a shipped file', () => {
  const files = distWalk('', ['.html', '.css', '.js', '.webmanifest']);
  assert.ok(files.length > 40, 'expected the real built file set');
  const missing = [];
  for (const rel of files) {
    const src = fs.readFileSync(path.join(dist, rel), 'utf8');
    for (const match of src.matchAll(/\/assets\/[A-Za-z0-9._/-]+/g)) {
      const target = path.join(dist, match[0].slice(1));
      if (!fs.existsSync(target)) missing.push(`${rel} -> ${match[0]}`);
    }
  }
  assert.deepEqual(missing, [], 'a reference to an unpublished asset would 404 live');
});

test('the build does not ship screenshots that no page links', () => {
  // The exact files that were publicly reachable before the policy existed:
  // an admin partner directory with third-party contact data, and the gallery
  // sets that no page ever referenced.
  const withheld = [
    'assets/case-studies/aviz-health/08-admin-verify-partners.png',
    'assets/case-studies/aviz-health/09-admin-homecare.png',
    'assets/case-studies/aviz-health/07-admin-dashboard.png',
    'assets/case-studies/aviz-health/gallery/desktop-01.jpg',
    'assets/projects/thhiya/gallery/desktop-01.jpg',
    'assets/case-studies/swalook-crm/05-crm-billing-demo.webp',
    'assets/icons/home.svg'
  ];
  for (const rel of withheld) {
    assert.equal(fs.existsSync(path.join(dist, rel)), false, `${rel} is referenced by nothing and must not ship`);
  }
  // And the imagery the pages do use still ships, so this is a policy and not
  // an accidental deletion.
  for (const kept of [
    'assets/case-studies/aviz-health/hero.jpg',
    'assets/case-studies/aviz-health/cover-desktop.jpg',
    'assets/projects/thhiya/cover-phone.jpg',
    'assets/fonts/space-grotesk-400.woff2',
    'assets/resumes/resume.json'
  ]) {
    assert.ok(fs.existsSync(path.join(dist, kept)), `${kept} is referenced and must ship`);
  }
});
