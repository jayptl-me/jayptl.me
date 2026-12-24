// Artifact tests: llms.txt, openapi.json, robots.txt, markdown companions,
// and HTML content checks (no-JS visibility, JSON-LD). Runs against dist/.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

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
const { ROUTES: SERVER_ROUTES, MD_ROUTES: SERVER_MD_ROUTES, PERMANENT_REDIRECTS: SERVER_PERMANENT_REDIRECTS } = require('../scripts/server.js');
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

function withTempDir(prefix, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/* ------------------------------ llms.txt -------------------------------- */

const LLMS_ROUTE_TO_FILE = {
  '/': 'index.md',
  ...Object.fromEntries(Object.entries(MD_ROUTES).map(([route, file]) => [route, file.slice(1)]))
};

const LLMS_FULL_DOCS = LLMS_FULL_DOCUMENTS;

export function validateLlmsFormat(content) {
  const problems = [];
  if (!content.startsWith('# ')) problems.push('must start with an H1 site name');
  if (!/^> /m.test(content)) problems.push('must contain a blockquote summary');
  if (!/^## /m.test(content)) problems.push('must contain sections');
  if (!/jayptl\.me/i.test(content)) problems.push('brand name missing');
  return problems;
}

export function validateLlmsCoreResources(content) {
  const problems = [];
  if (!content.includes('openapi.json')) problems.push('missing openapi.json link');
  if (!content.includes('https://api.jayptl.me/v1/health')) {
    problems.push('missing https://api.jayptl.me/v1/health link');
  }
  if (content.includes('https://jayptl.me/api/health')) {
    problems.push('must not link https://jayptl.me/api/health');
  }
  if (!content.includes('llms-full.txt')) problems.push('missing llms-full.txt link');
  if (!content.includes('privacy.md')) problems.push('missing privacy.md link');
  return problems;
}

export function validateLlmsLinks(content, distDir, minLinks = 10) {
  const problems = [];
  const links = [...content.matchAll(/\]\((https:\/\/jayptl\.me)?(\/[^)#\s]+)\)/g)].map((m) => m[2]);
  if (links.length < minLinks) {
    problems.push(`expected at least ${minLinks} links, got ${links.length}`);
  }
  for (const link of links) {
    const file = LLMS_ROUTE_TO_FILE[link] ?? link.slice(1);
    if (!fs.existsSync(path.join(distDir, file))) {
      problems.push(`llms.txt links ${link} but dist/${file} does not exist`);
    }
  }
  return problems;
}

export function validateLlmsFull(full, distDir, docs = LLMS_FULL_DOCS) {
  const problems = [];
  for (const doc of docs) {
    const filePath = path.join(distDir, doc);
    if (!fs.existsSync(filePath)) {
      problems.push(`${doc} missing from dist`);
      continue;
    }
    const source = fs.readFileSync(filePath, 'utf8').trim();
    if (!full.includes(source.slice(0, 200))) {
      problems.push(`${doc} content missing from llms-full.txt`);
    }
  }
  if (!/<!-- source: https:\/\/jayptl\.me\//.test(full)) {
    problems.push('sections must carry source URLs');
  }
  return problems;
}

test('llms.txt follows the llmstxt.org format', () => {
  assert.deepEqual(validateLlmsFormat(read('llms.txt')), []);
});

test('llms.txt lists the core agent resources', () => {
  // The site is served by a static host, so it has no /api/health; the separate API
  // service is the one with a health probe. Linking the site's own 404 is the bug
  // tests/llms-links.test.mjs now refuses (5 Dec 2026).
  assert.deepEqual(validateLlmsCoreResources(read('llms.txt')), []);
});

test('every site-relative or same-origin llms.txt link resolves to a dist file', () => {
  // No exemptions: a path llms.txt links must exist in dist or be rewritten by
  // render.yaml, whatever scripts/server.js can do on a laptop (5 Dec 2026).
  assert.deepEqual(validateLlmsLinks(read('llms.txt'), dist), []);
});

test('llms-full.txt contains every markdown document', () => {
  assert.deepEqual(validateLlmsFull(read('llms-full.txt'), dist), []);
});

/* ----------------------------- openapi.json ----------------------------- */

const OPENAPI_REQUIRED_PATHS = [
  '/', '/about', '/projects', '/projects/{slug}', '/privacy',
  '/api/health', '/openapi.json', '/llms.txt', '/llms-full.txt', '/robots.txt', '/sitemap.xml',
];

const OPENAPI_NEGOTIABLE_PATHS = ['/', '/about', '/projects', '/projects/{slug}', '/privacy'];

export function validateOpenApiCore(spec) {
  const problems = [];
  if (!(spec?.openapi || '').startsWith('3.')) problems.push('OpenAPI version must be 3.x');
  if (spec?.info?.title !== 'jayptl.me') problems.push('info.title must be jayptl.me');
  if (!spec?.info?.description || spec.info.description.length <= 50) {
    problems.push('info.description must exceed 50 chars');
  }
  if (!Array.isArray(spec?.servers) || spec.servers.length < 1) {
    problems.push('servers must have at least one entry');
  }
  for (const p of OPENAPI_REQUIRED_PATHS) {
    if (!spec?.paths?.[p]) problems.push(`missing path ${p}`);
  }
  const ref = spec?.paths?.['/api/health']?.get?.responses?.['200']?.content?.['application/json']?.schema?.$ref || '';
  if (!ref.includes('Health')) problems.push('/api/health 200 schema must reference Health');
  return problems;
}

export function validateOpenApiErrorContract(spec) {
  const problems = [];
  const errorSchema = spec?.components?.schemas?.Error;
  if (!errorSchema) {
    problems.push('Error schema missing');
  } else {
    const props = errorSchema?.properties?.error?.properties || {};
    for (const field of ['code', 'message', 'hint']) {
      if (!props[field]) problems.push(`error.${field} missing`);
    }
  }
  if (!spec?.components?.responses?.NotFound) problems.push('404 NotFound response missing');
  if (!spec?.components?.responses?.NotAcceptable) problems.push('406 NotAcceptable response missing');
  return problems;
}

export function validateOpenApiNegotiablePages(spec) {
  const problems = [];
  for (const p of OPENAPI_NEGOTIABLE_PATHS) {
    const content = spec?.paths?.[p]?.get?.responses?.['200']?.content;
    if (!content?.['text/html']) problems.push(`${p} missing text/html`);
    if (!content?.['text/markdown']) problems.push(`${p} missing text/markdown`);
  }
  return problems;
}

test('openapi.json is a valid OpenAPI document describing the site', () => {
  assert.deepEqual(validateOpenApiCore(JSON.parse(read('openapi.json'))), []);
});

test('openapi.json documents the JSON error contract with codes, messages, and hints', () => {
  assert.deepEqual(validateOpenApiErrorContract(JSON.parse(read('openapi.json'))), []);
});

test('markdown and html content types are both documented on negotiable pages', () => {
  assert.deepEqual(validateOpenApiNegotiablePages(JSON.parse(read('openapi.json'))), []);
});

/* ------------------------------ robots.txt ------------------------------ */

const AI_CRAWLERS = [
  'GPTBot', 'ClaudeBot', 'ChatGPT-User', 'PerplexityBot',
  'Google-Extended', 'Applebot-Extended', 'DeepSeekBot',
];

export function validateRobotsAllowList(robots) {
  const problems = [];
  for (const agent of AI_CRAWLERS) {
    const marker = `User-agent: ${agent}`;
    if (!robots.includes(marker)) {
      problems.push(`${agent} must be explicitly allowed`);
      continue;
    }
    const group = robots.slice(robots.indexOf(marker));
    if (!/Allow: \//.test(group)) {
      problems.push(`${agent} group must have Allow: /`);
    }
  }
  if (!robots.includes('Sitemap: https://jayptl.me/sitemap.xml')) {
    problems.push('missing Sitemap: https://jayptl.me/sitemap.xml');
  }
  return problems;
}

export function validateRobotsNoDisallow(robots) {
  return [...robots.matchAll(/^Disallow:.*$/gm)].map((m) => m[0]);
}

test('robots.txt explicitly allows the audited AI crawlers', () => {
  assert.deepEqual(validateRobotsAllowList(read('robots.txt')), []);
});

test('robots.txt does not disallow anything', () => {
  assert.deepEqual(validateRobotsNoDisallow(read('robots.txt')), []);
});

/* -------------------------- markdown companions ------------------------- */

const MARKDOWN_ROUTES = Object.fromEntries(PAGES.filter((page) => page.md).map((page) => [page.route, page.md]));

export function validateMarkdownCompanion(md, label = 'markdown') {
  const problems = [];
  if (!md.startsWith('# ')) problems.push(`${label}: markdown must start with an H1`);
  if (md.length <= 500) problems.push(`${label}: markdown too short (${md.length} chars)`);
  if (!/Jay Patel/.test(md)) problems.push(`${label}: must mention Jay Patel`);
  return problems;
}

test('every content page has a substantive markdown companion', () => {
  for (const [route, file] of Object.entries(MARKDOWN_ROUTES)) {
    const md = read(file);
    assert.ok(md.startsWith('# '), `${route}: markdown starts with an H1`);
    assert.ok(md.length > 500, `${route}: markdown is substantive (${md.length} chars)`);
  }
});

test('markdown companions mention the brand', () => {
  for (const [route, file] of Object.entries(MARKDOWN_ROUTES)) {
    assert.deepEqual(validateMarkdownCompanion(read(file), route), []);
  }
});

/* ------------------------------- HTML ----------------------------------- */

export function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function validateHomepageNoJs(html) {
  const problems = [];
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
  if (!h1) problems.push('homepage missing H1');
  else if (stripHtml(h1[1]).length <= 10) problems.push('homepage H1 text too short');
  const text = stripHtml(html);
  if (text.length < 500) problems.push(`raw text is ${text.length} chars, need >= 500`);
  return problems;
}

export function validateHomepageJsonLd(html) {
  const problems = [];
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  if (blocks.length < 1) return ['JSON-LD missing'];
  let nodes;
  try {
    const graphs = blocks.map((b) => JSON.parse(b[1]));
    nodes = graphs.flatMap((g) => (g['@graph'] ? g['@graph'] : [g]));
  } catch (err) {
    return [`invalid JSON-LD: ${err.message}`];
  }
  const person = nodes.find((n) => n['@type'] === 'Person');
  if (!person) {
    problems.push('Person node missing');
  } else {
    if (person.name !== 'Jay Patel') problems.push('Person.name must be Jay Patel');
    if (!person.description || person.description.length <= 50) problems.push('Person.description too short');
    if (person.url !== 'https://jayptl.me/') problems.push('Person.url must be https://jayptl.me/');
    if (!Array.isArray(person.sameAs) || person.sameAs.length < 1) problems.push('Person.sameAs missing');
  }
  if (!nodes.some((n) => n['@type'] === 'WebSite')) problems.push('WebSite node missing');
  return problems;
}

export function validatePageAlternateAndJsonLd(html, mdHref) {
  const problems = [];
  if (!html.includes(`rel="alternate" type="text/markdown" href="${mdHref}"`)) {
    problems.push(`missing markdown alternate ${mdHref}`);
  }
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  if (blocks.length < 1) {
    problems.push('missing JSON-LD');
  } else {
    for (const b of blocks) {
      try {
        JSON.parse(b[1]);
      } catch (err) {
        problems.push(`invalid JSON-LD: ${err.message}`);
      }
    }
  }
  return problems;
}

test('homepage is meaningful without JavaScript (H1 + 500+ chars of raw text)', () => {
  assert.deepEqual(validateHomepageNoJs(read('index.html')), []);
});

test('homepage JSON-LD parses and carries Person identity fields', () => {
  assert.deepEqual(validateHomepageJsonLd(read('index.html')), []);
});

test('every content page advertises its markdown alternate and parses its JSON-LD', () => {
  const pages = Object.fromEntries(PAGES.filter((page) => page.md).map((page) => [page.html, page.mdRoute]));
  for (const [page, mdHref] of Object.entries(pages)) {
    assert.deepEqual(validatePageAlternateAndJsonLd(read(page), mdHref), [], page);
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
  'https://devfolio.co/@jayptl_rq',
];

const PINNED_JOB_TITLES = [
  'Applied AI Engineer',
  'Forward Deployed Engineer',
  'Full Stack Engineer',
  'Mobile Developer',
  'Software Developer',
  'Software Engineer',
];

export function extractPersonNode(html) {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  if (blocks.length < 1) return null;
  const nodes = blocks.map((b) => JSON.parse(b[1])).flatMap((g) => (g['@graph'] ? g['@graph'] : [g]));
  // About/resume nest Person under ProfilePage.mainEntity; homepage uses @graph.
  return nodes.find((n) => n['@type'] === 'Person') || nodes.find((n) => n.mainEntity)?.mainEntity || null;
}

export function validateEntityRelMe(html, expectedProfiles = ENTITY_PROFILES) {
  const head = html.split('</head>')[0];
  const hrefs = [...head.matchAll(/<link rel="me" href="([^"]+)"/g)].map((m) => m[1]).sort();
  const expected = [...expectedProfiles].sort();
  if (hrefs.length !== expected.length || hrefs.some((h, i) => h !== expected[i])) {
    return [`rel=me mismatch: got ${hrefs.length}, expected ${expected.length}`];
  }
  return [];
}

export function validatePersonAlternateName(person) {
  const problems = [];
  if (!Array.isArray(person?.alternateName)) {
    return ['Person.alternateName must be an array'];
  }
  const tail = person.alternateName.slice(-3);
  const expected = ['jayptl-rq', 'Jay PTL RQ', 'jayptl.me'];
  if (tail.length !== 3 || tail.some((v, i) => v !== expected[i])) {
    problems.push(`Person.alternateName tail mismatch: ${JSON.stringify(tail)}`);
  }
  return problems;
}

export function validatePersonJobTitle(person) {
  const problems = [];
  if (!Array.isArray(person?.jobTitle)) {
    return ['Person.jobTitle must be an array'];
  }
  if (person.jobTitle.includes('AI Developer')) {
    problems.push('Person.jobTitle must not carry AI Developer');
  }
  const sorted = [...person.jobTitle].sort();
  if (sorted.length !== PINNED_JOB_TITLES.length || sorted.some((v, i) => v !== PINNED_JOB_TITLES[i])) {
    problems.push(`Person.jobTitle set mismatch: ${JSON.stringify(sorted)}`);
  }
  return problems;
}

export function validateLlmsExternalProfiles(content, expectedProfiles = ENTITY_PROFILES) {
  const external = [...content.matchAll(/\]\((https?:\/\/[^)#\s]+)\)/g)]
    .map((m) => m[1])
    .filter((u) => !/^https:\/\/(api\.)?jayptl\.me(\/|$)/.test(u));
  const actual = [...new Set(external)].sort();
  const expected = [...expectedProfiles].sort();
  if (actual.length !== expected.length || actual.some((u, i) => u !== expected[i])) {
    return [`llms.txt external profile mismatch: got ${actual.length}, expected ${expected.length}`];
  }
  return [];
}

test('entity pages declare the 11 confirmed rel=me profiles in the head', () => {
  for (const page of ENTITY_PAGES) {
    assert.deepEqual(validateEntityRelMe(read(page)), [], `${page} rel=me set`);
  }
});

test('Person alternateName tail carries the pinned aliases', () => {
  for (const page of ENTITY_PAGES) {
    const person = extractPersonNode(read(page));
    assert.ok(person, `${page} carries a Person node`);
    assert.deepEqual(validatePersonAlternateName(person), [], `${page} Person.alternateName tail`);
  }
});

test('Person jobTitle is the pinned six, without AI Developer', () => {
  for (const page of ENTITY_PAGES) {
    const person = extractPersonNode(read(page));
    assert.ok(person, `${page} carries a Person node`);
    assert.deepEqual(validatePersonJobTitle(person), [], `${page} Person.jobTitle set`);
  }
});

test('llms.txt external profiles match the rel=me set', () => {
  assert.deepEqual(validateLlmsExternalProfiles(read('llms.txt')), []);
});

/* --------------- SEO wave 2 remainder pin (15 Dec 2026) --------------- */

export function validateTwitterCreatorTags(html) {
  const metaOf = (attr, name) => {
    const re = new RegExp(`<meta\\s+${attr}="${name}"\\s+content="([^"]*)"`, 'g');
    return [...html.matchAll(re)].map((m) => m[1]);
  };
  const problems = [];
  const site = metaOf('name', 'twitter:site');
  if (site.length !== 1 || site[0] !== '@jayptl_rq') problems.push('twitter:site must be @jayptl_rq');
  const creator = metaOf('name', 'twitter:creator');
  if (creator.length !== 1 || creator[0] !== '@jayptl_rq') problems.push('twitter:creator must be @jayptl_rq');
  const ogAlt = metaOf('property', 'og:image:alt')[0];
  const twAlt = metaOf('name', 'twitter:image:alt');
  if (!ogAlt || twAlt.length !== 1 || twAlt[0] !== ogAlt) {
    problems.push('twitter:image:alt must reuse og:image:alt');
  }
  if (!ogAlt || !/Jay Patel/.test(ogAlt)) {
    problems.push('og:image:alt must name Jay Patel');
  }
  return problems;
}

export function validateContactElsewhereX(html) {
  const elsewhere = html.match(/<ul class="links-row">([\s\S]*?)<\/ul>/);
  if (!elsewhere) return ['contact Elsewhere list missing'];
  if (!/<li><a href="https:\/\/x\.com\/jayptl_rq" target="_blank" rel="noopener noreferrer">X<\/a><\/li>/.test(elsewhere[1])) {
    return ['contact Elsewhere missing X link in neighbour pattern'];
  }
  return [];
}

export function validateManifest(manifest) {
  const problems = [];
  if (manifest?.name !== 'Jay Patel Portfolio') problems.push('manifest.name mismatch');
  if (manifest?.short_name !== 'Jay Patel') problems.push('manifest.short_name mismatch');
  const expectedDesc = 'Jay Patel, Software Engineer: Full-Stack, Mobile & Applied AI from Anand, Gujarat, India. 31 shipped projects. jayptl.me';
  if (manifest?.description !== expectedDesc) problems.push('manifest.description mismatch');
  return problems;
}

export function validatePageTitleBrand(html) {
  const m = html.match(/<title>(.*?)<\/title>/);
  if (!m) return ['missing <title>'];
  if (!/jayptl\.me/.test(m[1])) return [`title missing jayptl.me: ${m[1]}`];
  return [];
}

test('wave 2 remainder: twitter creator tags reuse the og image alt on the entity pages', () => {
  for (const page of ENTITY_PAGES) {
    assert.deepEqual(validateTwitterCreatorTags(read(page)), [], page);
  }
});

test('wave 2 remainder: contact Elsewhere carries the visible X link beside its neighbours', () => {
  assert.deepEqual(validateContactElsewhereX(read('pages/contact.html')), []);
});

test('wave 2 remainder: manifest description is the pinned line, name and short_name kept', () => {
  assert.deepEqual(validateManifest(JSON.parse(read('site.webmanifest'))), []);
});

test('page titles carry the brand token for name-based search', () => {
  for (const { html: page } of PAGES) {
    assert.deepEqual(validatePageTitleBrand(read(page)), [], page);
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

export function validateStaticRoutes(distDir, staticRoutes) {
  const problems = [];
  for (const route of staticRoutes) {
    const fullPath = path.join(distDir, route);
    if (!fs.existsSync(fullPath)) {
      problems.push(`missing ${route}`);
      continue;
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    if (!content.includes('<!DOCTYPE html>')) {
      problems.push(`${route} missing <!DOCTYPE html>`);
    }
  }
  return problems;
}

export function validateCleanMarkdownCompanions(distDir, mdCompanions) {
  const problems = [];
  for (const companion of mdCompanions) {
    if (!fs.existsSync(path.join(distDir, companion))) {
      problems.push(`missing ${companion}`);
    }
  }
  return problems;
}

test('every content page exists as a directory index.html for static clean URL hosting', () => {
  const staticRoutes = STATIC_CLEAN_ROUTES;
  assert.deepEqual(validateStaticRoutes(dist, staticRoutes), []);
});

test('clean markdown companions exist in dist for direct static access', () => {
  const mdCompanions = Object.keys(MD_ROUTES).map((route) => route.slice(1));
  assert.deepEqual(validateCleanMarkdownCompanions(dist, mdCompanions), []);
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
  assert.deepEqual(SERVER_PERMANENT_REDIRECTS, PERMANENT_REDIRECTS, 'server.js exports manifest aliases for route guards');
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

export function validateResumePdfLinks(html, distDir, renderYaml, minLinks = 4) {
  const problems = [];
  const links = [...new Map([...html.matchAll(/href="(\/(?:assets\/)?resumes\/([a-z0-9-]+)\.pdf)"/g)]
    .map((m) => [m[2], m[1]])).entries()];
  if (links.length < minLinks) {
    problems.push(`resume page must link at least ${minLinks} PDFs (found ${links.length})`);
  }
  for (const [t, href] of links) {
    // The link must resolve as served. A rewrite declared in render.yaml is not
    // proof: the live host ignored every render.yaml rule on 2026-10-29.
    const file = path.join(distDir, href.replace(/^\//, ''));
    if (!fs.existsSync(file)) {
      problems.push(`${href} missing in dist`);
      continue;
    }
    if (fs.readFileSync(file).subarray(0, 5).toString('latin1') !== '%PDF-') {
      problems.push(`${t}.pdf is not a valid PDF`);
    }
    if (!renderYaml.includes(`source: /resumes/${t}.pdf`) || !renderYaml.includes(`destination: /assets/resumes/${t}.pdf`)) {
      problems.push(`render.yaml missing legacy rewrite for /resumes/${t}.pdf`);
    }
  }
  return problems;
}

export function validateResumeJson(r) {
  const problems = [];
  if (!Array.isArray(r?.work) || r.work.length === 0) {
    problems.push('work history is empty');
  } else {
    for (const w of r.work) {
      if (!/^\d{4}(-\d{2})?$/.test(w.startDate || '')) {
        problems.push(`${w.name || 'entry'} missing valid startDate`);
      }
    }
  }
  if (r?.basics?.email !== 'hello@jayptl.me') problems.push('basics.email must be hello@jayptl.me');
  if (!/Software Engineer/.test(r?.basics?.label || '')) problems.push('basics.label must mention Software Engineer');
  const award = (r?.awards || []).find((a) => /CHARUSAT-Odoo/.test(a.title || ''));
  if (!award) problems.push('CHARUSAT-Odoo award missing');
  else if (award.date !== '2025-03') problems.push('Ai-Vestor award date must be 2025-03');
  return problems;
}

test('every resume PDF linked from the resume page resolves to a real file in dist', () => {
  const renderYaml = fs.readFileSync(path.join(root, 'render.yaml'), 'utf8');
  assert.deepEqual(validateResumePdfLinks(read('resume/index.html'), dist, renderYaml), []);
});

test('resume.json carries dated work history and the canonical headline', () => {
  assert.deepEqual(validateResumeJson(JSON.parse(read('assets/resumes/resume.json'))), []);
});

/* ------------------------ asset publish policy -------------------------- */

function walkFiles(baseDir, dir, exts, out = []) {
  for (const entry of fs.readdirSync(path.join(baseDir, dir), { withFileTypes: true })) {
    const rel = dir ? path.join(dir, entry.name) : entry.name;
    if (entry.isDirectory()) walkFiles(baseDir, rel, exts, out);
    else if (exts.some((ext) => rel.endsWith(ext))) out.push(rel);
  }
  return out;
}

export function validateAssetReferences(distDir, minFiles = 0) {
  const files = walkFiles(distDir, '', ['.html', '.css', '.js', '.webmanifest']);
  const missing = [];
  if (files.length <= minFiles) {
    missing.push(`expected more than ${minFiles} built files, got ${files.length}`);
  }
  for (const rel of files) {
    const src = fs.readFileSync(path.join(distDir, rel), 'utf8');
    for (const match of src.matchAll(/\/assets\/[A-Za-z0-9._/-]+/g)) {
      const target = path.join(distDir, match[0].slice(1));
      if (!fs.existsSync(target)) missing.push(`${rel} -> ${match[0]}`);
    }
  }
  return missing;
}

export function validateAssetPublishPolicy(distDir, withheld, kept) {
  const problems = [];
  for (const rel of withheld) {
    if (fs.existsSync(path.join(distDir, rel))) {
      problems.push(`withheld asset shipped: ${rel}`);
    }
  }
  for (const rel of kept) {
    if (!fs.existsSync(path.join(distDir, rel))) {
      problems.push(`required asset missing: ${rel}`);
    }
  }
  return problems;
}

// The build only copies what scripts/asset-policy.js names, so this is the
// check that makes the allow-list safe: a page referencing something the policy
// withholds would 404 in production instead of failing here.
test('every /assets/ reference in the built pages resolves to a shipped file', () => {
  assert.deepEqual(
    validateAssetReferences(dist, 40),
    [],
    'a reference to an unpublished asset would 404 live'
  );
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
    'assets/icons/home.svg',
  ];
  // And the imagery the pages do use still ships, so this is a policy and not
  // an accidental deletion.
  const kept = [
    'assets/case-studies/aviz-health/hero.jpg',
    'assets/case-studies/aviz-health/cover-desktop.jpg',
    'assets/projects/thhiya/cover-phone.jpg',
    'assets/fonts/space-grotesk-400.woff2',
    'assets/resumes/resume.json',
  ];
  assert.deepEqual(validateAssetPublishPolicy(dist, withheld, kept), []);
});

/* ------------------------- Negative controls ---------------------------- */

test('artifacts, negative control: llms.txt and llms-full.txt validators catch malformed or broken links', () => {
  assert.equal(validateLlmsFormat('plain text without heading').length, 4);
  assert.deepEqual(validateLlmsFormat('# Incorrect host\n> A valid summary\n## Index'), ['brand name missing']);
  assert.ok(
    validateLlmsCoreResources('https://jayptl.me/api/health').some((p) => p.includes('must not link'))
  );
  assert.equal(validateLlmsCoreResources('empty').length, 4);

  withTempDir('artifacts-llms-', (tmp) => {
    const broken = '[Missing](/missing.md)';
    assert.ok(validateLlmsLinks(broken, tmp, 1).some((p) => p.includes('dist/missing.md')));

    fs.mkdirSync(path.join(tmp, 'pages'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'pages/about.md'), '# About Jay Patel\nBody text.');
    assert.equal(validateLlmsFull('empty dump', tmp, ['pages/about.md']).length, 2);
  });
});

test('artifacts, negative control: openapi.json and robots.txt validators catch missing specs and Disallow rules', () => {
  assert.ok(validateOpenApiCore({ openapi: '2.0', info: { title: 'wrong', description: 'short' }, servers: [], paths: {} }).length >= 5);
  assert.equal(validateOpenApiErrorContract({ components: { schemas: {}, responses: {} } }).length, 3);
  assert.equal(validateOpenApiNegotiablePages({ paths: { '/': { get: { responses: { '200': { content: { 'text/html': {} } } } } } } }).length, 9);

  assert.ok(validateRobotsAllowList('User-agent: *\nAllow: /').length >= AI_CRAWLERS.length);
  assert.deepEqual(validateRobotsNoDisallow('User-agent: *\nDisallow: /private'), ['Disallow: /private']);
});

test('artifacts, negative control: markdown, HTML no-JS, and JSON-LD validators catch broken markup', () => {
  assert.equal(validateMarkdownCompanion('short text', '/test').length, 3);
  assert.equal(validateHomepageNoJs('<div>short</div>').length, 2);
  assert.deepEqual(validateHomepageJsonLd('<html></html>'), ['JSON-LD missing']);
  assert.ok(validateHomepageJsonLd('<script type="application/ld+json">{bad json}</script>')[0].includes('invalid JSON-LD'));
  assert.equal(validatePageAlternateAndJsonLd('<html></html>', '/about.md').length, 2);
});

test('artifacts, negative control: entity-graph and wave 2 metadata validators catch drift', () => {
  assert.equal(validateEntityRelMe('<head><link rel="me" href="https://github.com/jayptl-me"></head>').length, 1);
  assert.equal(validatePersonAlternateName({ alternateName: ['wrong'] }).length, 1);
  assert.ok(validatePersonJobTitle({ jobTitle: ['AI Developer'] }).some((p) => p.includes('AI Developer')));
  assert.equal(validateLlmsExternalProfiles('[GitHub](https://github.com/jayptl-me)').length, 1);
  assert.equal(validateTwitterCreatorTags('<meta name="twitter:site" content="@wrong">').length, 4);
  assert.equal(validateContactElsewhereX('<ul class="links-row"></ul>').length, 1);
  assert.equal(validateManifest({ name: 'Wrong', short_name: 'Wrong', description: 'Wrong' }).length, 3);
  assert.equal(validatePageTitleBrand('<title>Untitled</title>').length, 1);
});

test('artifacts, negative control: clean URL routes, resume artifacts, and asset policy catch missing or leaked files', () => {
  withTempDir('artifacts-policy-', (tmp) => {
    fs.mkdirSync(path.join(tmp, 'about'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'about/index.html'), '<html>no doctype</html>');
    assert.equal(validateStaticRoutes(tmp, ['about/index.html', 'missing/index.html']).length, 2);
    assert.equal(validateCleanMarkdownCompanions(tmp, ['missing.md']).length, 1);

    // Bad resume PDF (not %PDF-) and missing render.yaml rewrite.
    fs.mkdirSync(path.join(tmp, 'assets/resumes'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'assets/resumes/bad.pdf'), 'not a pdf');
    const resumeHtml = '<a href="/assets/resumes/bad.pdf">Bad</a>';
    const pdfProblems = validateResumePdfLinks(resumeHtml, tmp, '', 1);
    assert.ok(pdfProblems.some((p) => p.includes('not a valid PDF')));
    assert.ok(pdfProblems.some((p) => p.includes('render.yaml')));

    assert.ok(validateResumeJson({ work: [{ name: 'Co', startDate: 'soon' }], basics: { email: 'x@y.z', label: 'Dev' }, awards: [] }).length >= 4);

    // Broken /assets/ reference and leaked withheld asset.
    fs.writeFileSync(path.join(tmp, 'index.html'), '<img src="/assets/missing.png">');
    assert.deepEqual(validateAssetReferences(tmp, 0), ['index.html -> /assets/missing.png']);

    fs.mkdirSync(path.join(tmp, 'assets/secret'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'assets/secret/leak.png'), 'leak');
    const policyProblems = validateAssetPublishPolicy(tmp, ['assets/secret/leak.png'], ['assets/required.png']);
    assert.equal(policyProblems.length, 2);
  });
});
