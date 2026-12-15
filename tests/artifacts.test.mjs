// Artifact tests: llms.txt, openapi.json, robots.txt, markdown companions,
// and HTML content checks (no-JS visibility, JSON-LD). Runs against dist/.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const {
  discoverHtmlFiles,
  validateHeadMetadata,
  validateWebManifest,
  validateHumansTxt
} = require('../scripts/validate.js');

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
    '/index.md': 'index.md',
    '/about.md': 'pages/about.md',
    '/resume.md': 'pages/resume.md',
    '/privacy.md': 'pages/privacy.md',
    '/projects.md': 'pages/projects/index.md',
    '/projects/aviz-health.md': 'pages/projects/aviz-health.md',
    '/projects/swalook.md': 'pages/projects/swalook.md',
    '/projects/genuinest.md': 'pages/projects/genuinest.md',
    '/projects/vini-tini.md': 'pages/projects/vini-tini.md'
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
  for (const doc of [
    'pages/about.md', 'pages/projects/index.md', 'pages/projects/aviz-health.md',
    'pages/projects/swalook.md', 'pages/projects/genuinest.md',
    'pages/projects/vini-tini.md', 'pages/privacy.md',
    'pages/contact.md', 'pages/book.md', 'pages/now.md', 'pages/uses.md', 'pages/colophon.md', 'pages/changelog.md', 'pages/ai.md'
  ]) {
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

const ROUTES = {
  '/': 'index.md',
  '/about': 'pages/about.md',
  '/resume': 'pages/resume.md',
  '/privacy': 'pages/privacy.md',
  '/projects': 'pages/projects/index.md',
  '/projects/aviz-health': 'pages/projects/aviz-health.md',
  '/projects/swalook': 'pages/projects/swalook.md',
  '/projects/genuinest': 'pages/projects/genuinest.md',
  '/projects/vini-tini': 'pages/projects/vini-tini.md',
  '/contact': 'pages/contact.md',
  '/book': 'pages/book.md',
  '/now': 'pages/now.md',
  '/uses': 'pages/uses.md',
  '/colophon': 'pages/colophon.md',
  '/changelog': 'pages/changelog.md',
  '/ai': 'pages/ai.md'
};

test('every content page has a substantive markdown companion', () => {
  for (const [route, file] of Object.entries(ROUTES)) {
    const md = read(file);
    assert.ok(md.startsWith('# '), `${route}: markdown starts with an H1`);
    assert.ok(md.length > 500, `${route}: markdown is substantive (${md.length} chars)`);
  }
});

test('markdown companions mention the brand', () => {
  for (const file of Object.values(ROUTES)) {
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
  const pages = {
    'index.html': '/index.md',
    'pages/about.html': '/about.md',
    'pages/resume.html': '/resume.md',
    'pages/privacy.html': '/privacy.md',
    'pages/projects/index.html': '/projects.md',
    'pages/projects/aviz-health.html': '/projects/aviz-health.md',
    'pages/projects/swalook.html': '/projects/swalook.md',
    'pages/projects/genuinest.html': '/projects/genuinest.md',
    'pages/projects/vini-tini.html': '/projects/vini-tini.md',
    'pages/contact.html': '/contact.md',
    'pages/book.html': '/book.md',
    'pages/now.html': '/now.md',
    'pages/uses.html': '/uses.md',
    'pages/colophon.html': '/colophon.md',
    'pages/changelog.html': '/changelog.md',
    'pages/ai.html': '/ai.md'
  };
  for (const [page, mdHref] of Object.entries(pages)) {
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
  for (const page of ['index.html', 'pages/about.html', 'pages/resume.html', 'pages/projects/index.html',
    'pages/privacy.html', 'pages/projects/aviz-health.html', 'pages/projects/swalook.html',
    'pages/projects/genuinest.html', 'pages/projects/vini-tini.html',
    'pages/contact.html', 'pages/book.html', 'pages/now.html', 'pages/uses.html', 'pages/colophon.html', 'pages/changelog.html', 'pages/ai.html']) {
    const title = read(page).match(/<title>(.*?)<\/title>/)[1];
    assert.ok(/jayptl\.me/.test(title), `${page} title mentions jayptl.me`);
  }
});

/* ---------------- shared head metadata & brand parity ------------------- */

test('all 19 HTML pages emit identical shared head metadata and omit meta name="title"', () => {
  const htmlFiles = discoverHtmlFiles(dist);
  assert.equal(htmlFiles.length, 19, `expected 19 HTML files in dist/, found ${htmlFiles.length}`);

  const problems = [];
  for (const rel of htmlFiles) {
    problems.push(...validateHeadMetadata(read(rel), rel));
  }
  assert.deepEqual(problems, []);
});

test('site.webmanifest and humans.txt match canonical role positioning without stale terms', () => {
  const resume = JSON.parse(read('assets/resumes/resume.json'));
  const canonicalRole = resume.basics.label;

  const manifestRaw = read('site.webmanifest');
  assert.deepEqual(validateWebManifest(manifestRaw), []);
  assert.ok(
    manifestRaw.replace(/ & /g, ' and ').includes(canonicalRole),
    'site.webmanifest matches resume.json canonical role'
  );

  const humansRaw = read('humans.txt');
  assert.deepEqual(validateHumansTxt(humansRaw), []);
  assert.ok(humansRaw.includes(canonicalRole), 'humans.txt matches resume.json canonical role');
});

test('head metadata parity, negative controls: missing shared tags and meta name="title" are rejected', () => {
  const minimal = `<!DOCTYPE html><html lang="en"><head>
    <title>Test</title>
    <meta name="title" content="Test | Software Developer & Designer">
    <meta property="og:site_name" content="Jay Patel Portfolio">
  </head><body></body></html>`;
  const errors = validateHeadMetadata(minimal, 'negative.html');
  assert.ok(errors.some((e) => /manifest/.test(e)), 'rejects missing manifest');
  assert.ok(errors.some((e) => /sitemap/.test(e)), 'rejects missing sitemap');
  assert.ok(errors.some((e) => /og:site_name/.test(e)), 'rejects wrong og:site_name');
  assert.ok(errors.some((e) => /light theme-color/.test(e)), 'rejects missing light theme-color');
  assert.ok(errors.some((e) => /dark theme-color/.test(e)), 'rejects missing dark theme-color');
  assert.ok(errors.some((e) => /meta name="title"/.test(e)), 'rejects non-standard meta name="title"');
});

test('brand metadata, negative controls: stale role terms and off-palette manifest colors are rejected', () => {
  const staleManifest = JSON.stringify({
    name: 'Old Designer Portfolio',
    short_name: 'Old',
    description: "Jay Patel's portfolio showcasing software development, UI/UX, creative direction, and projects.",
    background_color: '#000000',
    theme_color: '#2196f3'
  });
  const manifestErrors = validateWebManifest(staleManifest);
  assert.ok(manifestErrors.some((e) => /name must be/.test(e)), 'rejects conflicting manifest name');
  assert.ok(manifestErrors.some((e) => /short_name must be/.test(e)), 'rejects conflicting manifest short_name');
  assert.ok(manifestErrors.some((e) => /description must include/.test(e)), 'rejects missing canonical role');
  assert.ok(manifestErrors.some((e) => /stale role/.test(e)), 'rejects stale role terms in manifest');
  assert.ok(manifestErrors.some((e) => /theme_color/.test(e)), 'rejects off-palette theme_color');

  const staleHumans = [
    '/* ME */',
    'Developer: Jay Patel',
    'Role: Software Developer / UI-UX / Creative Direction',
    'Last-Updated: not-a-date'
  ].join('\n');
  const humansErrors = validateHumansTxt(staleHumans);
  assert.ok(humansErrors.some((e) => /Role must be/.test(e)), 'rejects non-canonical Role');
  assert.ok(humansErrors.some((e) => /stale role/.test(e)), 'rejects stale role terms in humans.txt');
  assert.ok(humansErrors.some((e) => /Last-Updated/.test(e)), 'rejects invalid Last-Updated date');

  const designerCopy = 'Role: Software Developer & Designer\nLast-Updated: 2026-12-14\n';
  assert.ok(
    validateHumansTxt(designerCopy).some((e) => /stale role/.test(e)),
    'rejects Software Developer & Designer'
  );
});

/* ------------------- static hosting clean URL routes ------------------- */

test('every content page exists as a directory index.html for static clean URL hosting', () => {
  const staticRoutes = [
    'about/index.html',
    'resume/index.html',
    'privacy/index.html',
    'design-system/index.html',
    'projects/index.html',
    'projects/aviz-health/index.html',
    'projects/swalook/index.html',
    'projects/genuinest/index.html',
    'projects/vini-tini/index.html',
    'contact/index.html',
    'book/index.html',
    'now/index.html',
    'uses/index.html',
    'colophon/index.html',
    'changelog/index.html',
    'ai/index.html'
  ];

  for (const route of staticRoutes) {
    const fullPath = path.join(dist, route);
    assert.ok(fs.existsSync(fullPath), `Expected ${route} to exist in dist/ for static clean URLs`);
    const content = fs.readFileSync(fullPath, 'utf8');
    assert.ok(content.includes('<!DOCTYPE html>'), `${route} must contain valid HTML`);
  }
});

test('clean markdown companions exist in dist for direct static access', () => {
  const mdCompanions = [
    'index.md',
    'about.md',
    'resume.md',
    'privacy.md',
    'projects.md',
    'projects/aviz-health.md',
    'projects/swalook.md',
    'projects/genuinest.md',
    'projects/vini-tini.md',
    'contact.md',
    'book.md',
    'now.md',
    'uses.md',
    'colophon.md',
    'changelog.md',
    'ai.md'
  ];

  for (const companion of mdCompanions) {
    const fullPath = path.join(dist, companion);
    assert.ok(fs.existsSync(fullPath), `Expected ${companion} to exist in dist/ for static markdown requests`);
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
