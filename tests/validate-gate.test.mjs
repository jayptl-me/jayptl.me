import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const validator = require('../scripts/validate.js');
const { PAGES } = require('../scripts/routes.js');

const ALL_HTML_FILES = [
  'index.html',
  'pages/about.html',
  'pages/privacy.html',
  'pages/design-system.html',
  'pages/contact.html',
  'pages/book.html',
  'pages/now.html',
  'pages/uses.html',
  'pages/colophon.html',
  'pages/changelog.html',
  'pages/ai.html',
  'pages/resume.html',
  'pages/projects/index.html',
  'pages/projects/aviz-health.html',
  'pages/projects/swalook.html',
  'pages/projects/genuinest.html',
  'pages/projects/vini-tini.html',
  'pages/404.html',
  'pages/500.html'
];

const ALL_MD_COMPANIONS = [
  'index.md',
  'pages/about.md',
  'pages/privacy.md',
  'pages/projects/index.md',
  'pages/projects/aviz-health.md',
  'pages/projects/swalook.md',
  'pages/projects/genuinest.md',
  'pages/projects/vini-tini.md',
  'pages/contact.md',
  'pages/book.md',
  'pages/now.md',
  'pages/uses.md',
  'pages/colophon.md',
  'pages/changelog.md',
  'pages/ai.md',
  'pages/resume.md'
];

function makeValidHtml(loc = 'https://jayptl.me/') {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <title>Jay Patel</title>
  <meta name="description" content="Portfolio">
  <meta property="og:title" content="Jay Patel">
  <meta property="og:type" content="website">
  <script type="application/ld+json">{
    "@context": "https://schema.org",
    "@type": "WebPage",
    "@id": "${loc}#webpage",
    "url": "${loc}",
    "name": "Jay Patel",
    "description": "Portfolio",
    "inLanguage": "en",
    "isPartOf": { "@id": "https://jayptl.me/#website" },
    "about": { "@id": "https://jayptl.me/#person" }
  }</script>
</head>
<body><main>Hello</main></body>
</html>`;
}

const VALID_HTML = makeValidHtml('https://jayptl.me/');

const VALID_ROBOTS = [
  'User-agent: *',
  'Allow: /',
  'User-agent: GPTBot',
  'Allow: /',
  'User-agent: ClaudeBot',
  'Allow: /',
  'User-agent: ChatGPT-User',
  'Allow: /',
  'User-agent: PerplexityBot',
  'Allow: /',
  'User-agent: Google-Extended',
  'Allow: /',
  'User-agent: Applebot-Extended',
  'Allow: /',
  'User-agent: DeepSeekBot',
  'Allow: /',
  'Sitemap: https://jayptl.me/sitemap.xml'
].join('\n');

const VALID_SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${PAGES.map((page) => `  <url>
    <loc>https://jayptl.me${page.route}</loc>
    <lastmod>2026-11-10</lastmod>
  </url>`).join('\n')}
</urlset>`;

const VALID_LLMS = [
  '# Jay Patel',
  '',
  '> Portfolio and engineering notes.',
  '',
  '- [Home](https://jayptl.me/)',
  '- [About](https://jayptl.me/about)',
  '- [OpenAPI](https://jayptl.me/openapi.json)'
].join('\n');

const VALID_OPENAPI = JSON.stringify({
  openapi: '3.1.0',
  info: { title: 'jayptl.me API', version: '1.0.0' },
  paths: { '/api/health': { get: { summary: 'Health check' } } }
});

const rootDirRepo = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const { inlineScripts } = require('../scripts/security-headers.js');
const [PRELOADER_INLINE_SCRIPT] = inlineScripts(
  fs.readFileSync(path.join(rootDirRepo, 'index.html'), 'utf8')
);

const VALID_HOME_HTML = VALID_HTML.replace(
  '</head>',
  `  <script>${PRELOADER_INLINE_SCRIPT}</script>\n</head>`
);

function writeFile(baseDir, relPath, content) {
  const full = path.join(baseDir, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

function makeTempFixture(t) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-gate-'));
  const distDir = path.join(tmpDir, 'dist');
  fs.mkdirSync(distDir, { recursive: true });
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  return { rootDir: tmpDir, distDir };
}

function populateValidDist(distDir) {
  for (const htmlFile of ALL_HTML_FILES) {
    writeFile(distDir, htmlFile, htmlFile === 'index.html' ? VALID_HOME_HTML : VALID_HTML);
  }
  for (const page of PAGES) {
    if (page.route === '/') continue;
    const slug = page.route.replace(/^\/+|\/+$/g, '');
    writeFile(distDir, path.join(slug, 'index.html'), makeValidHtml(`https://jayptl.me${page.route}`));
  }
  for (const mdFile of ALL_MD_COMPANIONS) {
    writeFile(distDir, mdFile, '# Page\n');
  }
  writeFile(distDir, 'robots.txt', VALID_ROBOTS);
  writeFile(distDir, 'sitemap.xml', VALID_SITEMAP);
  writeFile(distDir, 'site.webmanifest', '{}');
  writeFile(distDir, '.htaccess', 'RewriteEngine On\n');
  writeFile(distDir, 'llms.txt', VALID_LLMS);
  writeFile(distDir, 'llms-full.txt', '# Full\n');
  writeFile(distDir, 'openapi.json', VALID_OPENAPI);
  writeFile(distDir, 'googlee57e004af9024243.html', 'google-site-verification: googlee57e004af9024243.html');
  writeFile(distDir, 'build-info.json', JSON.stringify({ buildDate: new Date(Date.now() + 60_000).toISOString() }));
  fs.mkdirSync(path.join(distDir, 'css'), { recursive: true });
  fs.mkdirSync(path.join(distDir, 'js'), { recursive: true });
  fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
}

test('validate.js exports all ten validation functions and state factory alongside validate()', () => {
  const expectedExports = [
    'validate',
    'createValidationState',
    'validateFreshness',
    'validateSourceComments',
    'validateRequiredFiles',
    'validateHTML',
    'validateRobotsTxt',
    'validateSitemap',
    'validateAssets',
    'validateAgentReadiness',
    'validateInlineScriptHashes',
    'printSummary',
    'checkInlineScriptHashes',
    'parseSitemapEntries',
    'validateHtmlStructuredData',
    'checkStructuredData'
  ];
  for (const name of expectedExports) {
    assert.equal(typeof validator[name], 'function', `expected ${name} to be exported as a function`);
  }
});

test('validate.js: fresh validation state resets errors and warnings across invocations', async (t) => {
  const { distDir } = makeTempFixture(t);

  // First run against empty dist accumulates errors.
  const first = validator.createValidationState({ distDir });
  await validator.validateRequiredFiles(first);
  assert.ok(first.errors.length > 0, 'empty dist should record missing required file errors');

  // Second run against populated dist must start clean with zero leaked errors.
  populateValidDist(distDir);
  const second = validator.createValidationState({ distDir });
  await validator.validateRequiredFiles(second);
  assert.deepEqual(second.errors, [], 'second invocation must not inherit errors from first invocation');
});

test('validateFreshness: passes on fresh build and fails on missing, invalid, or stale build-info.json', async (t) => {
  const { rootDir, distDir } = makeTempFixture(t);
  writeFile(rootDir, 'index.html', VALID_HTML);

  // Missing build-info.json -> error
  const missingState = validator.createValidationState({ distDir, rootDir });
  await validator.validateFreshness(missingState);
  assert.ok(missingState.errors.some((e) => /build-info\.json missing/.test(e)));

  // Invalid buildDate -> error
  writeFile(distDir, 'build-info.json', JSON.stringify({ buildDate: 'not-a-date' }));
  const invalidState = validator.createValidationState({ distDir, rootDir });
  await validator.validateFreshness(invalidState);
  assert.ok(invalidState.errors.some((e) => /no valid buildDate/.test(e)));

  // Stale buildDate (older than index.html) -> error
  writeFile(distDir, 'build-info.json', JSON.stringify({ buildDate: '2020-01-01T00:00:00.000Z' }));
  const staleState = validator.createValidationState({ distDir, rootDir });
  await validator.validateFreshness(staleState);
  assert.ok(staleState.errors.some((e) => /dist\/ is stale/.test(e)));

  // Fresh buildDate (newer than sources) -> passes
  writeFile(distDir, 'build-info.json', JSON.stringify({ buildDate: new Date(Date.now() + 60_000).toISOString() }));
  const freshState = validator.createValidationState({ distDir, rootDir });
  await validator.validateFreshness(freshState);
  assert.deepEqual(freshState.errors, []);
});

test('validateSourceComments: passes on clean comments and catches forbidden vendor branding', async (t) => {
  const { rootDir, distDir } = makeTempFixture(t);
  writeFile(rootDir, 'render.yaml', '# Static host configuration\nservices: []\n');
  writeFile(rootDir, '_headers', '# Security headers\n');

  const cleanState = validator.createValidationState({ distDir, rootDir });
  await validator.validateSourceComments(cleanState);
  assert.deepEqual(cleanState.errors, []);

  // Negative control: forbidden vendor names in comments.
  writeFile(rootDir, 'render.yaml', '# Render static blueprint\n');
  writeFile(rootDir, 'scripts/build.js', '// Powered by Netlify and GA4\n');
  const dirtyState = validator.createValidationState({ distDir, rootDir });
  await validator.validateSourceComments(dirtyState);
  assert.ok(dirtyState.errors.length >= 2, `expected vendor comment errors, got: ${dirtyState.errors.join('; ')}`);
  assert.ok(dirtyState.errors.some((e) => e.includes('render.yaml:1')));
  assert.ok(dirtyState.errors.some((e) => e.includes('scripts/build.js:1')));
});

test('validateRequiredFiles: passes when all 10 required files exist and fails when any is missing', async (t) => {
  const { distDir } = makeTempFixture(t);
  populateValidDist(distDir);

  const okState = validator.createValidationState({ distDir });
  await validator.validateRequiredFiles(okState);
  assert.deepEqual(okState.errors, []);

  // Negative control: remove openapi.json
  fs.unlinkSync(path.join(distDir, 'openapi.json'));
  const badState = validator.createValidationState({ distDir });
  await validator.validateRequiredFiles(badState);
  assert.ok(badState.errors.some((e) => e.includes('Missing required file: openapi.json')));
});

test('validateHTML: validates all 19 shipped HTML pages including resume and projects and treats missing metadata as errors', async (t) => {
  const { distDir } = makeTempFixture(t);
  populateValidDist(distDir);

  const okState = validator.createValidationState({ distDir });
  await validator.validateHTML(okState);
  assert.deepEqual(okState.errors, []);
  assert.deepEqual(okState.warnings, []);

  // Regression & negative control: break metadata on pages/resume.html and all 5 pages/projects/*.html.
  const newlyCoveredPages = [
    'pages/resume.html',
    'pages/projects/index.html',
    'pages/projects/aviz-health.html',
    'pages/projects/swalook.html',
    'pages/projects/genuinest.html',
    'pages/projects/vini-tini.html'
  ];
  for (const rel of newlyCoveredPages) {
    writeFile(distDir, rel, '<html><head></head><body>bare</body></html>');
  }

  const badState = validator.createValidationState({ distDir });
  await validator.validateHTML(badState);

  for (const rel of newlyCoveredPages) {
    const label = path.basename(rel) === 'index.html' ? 'projects/index.html' : path.basename(rel);
    const matches = badState.errors.filter((e) => e.includes(label) || e.includes(rel));
    assert.ok(matches.length >= 5, `expected 5 metadata errors for ${rel}, got: ${matches.join('; ')}`);
    assert.ok(matches.some((e) => /DOCTYPE/.test(e)), `${rel}: missing DOCTYPE must be an error`);
    assert.ok(matches.some((e) => /<title>/.test(e)), `${rel}: missing <title> must be an error`);
    assert.ok(matches.some((e) => /description/.test(e)), `${rel}: missing meta description must be an error`);
    assert.ok(matches.some((e) => /Open Graph/.test(e)), `${rel}: missing og: tags must be an error`);
    assert.ok(matches.some((e) => /lang attribute/.test(e)), `${rel}: missing lang attribute must be an error`);
  }
  assert.deepEqual(badState.warnings, [], 'metadata failures must be errors, not warnings');

  // Structural tags negative control
  writeFile(distDir, 'index.html', 'plain text without html structure');
  const structState = validator.createValidationState({ distDir });
  await validator.validateHTML(structState);
  assert.ok(structState.errors.some((e) => e.includes('index.html') && e.includes('<html>')));
  assert.ok(structState.errors.some((e) => e.includes('index.html') && e.includes('<head>')));
  assert.ok(structState.errors.some((e) => e.includes('index.html') && e.includes('<body>')));
});

test('validateRobotsTxt: passes on valid robots.txt and catches missing User-agent, missing Sitemap, and non-HTTPS Sitemap', async (t) => {
  const { distDir } = makeTempFixture(t);
  writeFile(distDir, 'robots.txt', VALID_ROBOTS);

  const okState = validator.createValidationState({ distDir });
  await validator.validateRobotsTxt(okState);
  assert.deepEqual(okState.errors, []);
  assert.deepEqual(okState.warnings, []);

  // Negative control: missing User-agent and missing Sitemap
  writeFile(distDir, 'robots.txt', 'Allow: /\n');
  const badState = validator.createValidationState({ distDir });
  await validator.validateRobotsTxt(badState);
  assert.ok(badState.errors.some((e) => /Missing User-agent/.test(e)));
  assert.ok(badState.warnings.some((w) => /Missing Sitemap/.test(w)));

  // Negative control: HTTP sitemap
  writeFile(distDir, 'robots.txt', 'User-agent: *\nSitemap: http://jayptl.me/sitemap.xml\n');
  const httpState = validator.createValidationState({ distDir });
  await validator.validateRobotsTxt(httpState);
  assert.deepEqual(httpState.errors, []);
  assert.ok(httpState.warnings.some((w) => /should use HTTPS/.test(w)));
});

test('validateSitemap: passes on valid sitemap.xml and catches missing XML declaration, urlset, url, and loc', async (t) => {
  const { distDir } = makeTempFixture(t);
  writeFile(distDir, 'sitemap.xml', VALID_SITEMAP);

  const okState = validator.createValidationState({ distDir });
  await validator.validateSitemap(okState);
  assert.deepEqual(okState.errors, []);
  assert.deepEqual(okState.warnings, []);

  // Negative control: empty malformed sitemap
  writeFile(distDir, 'sitemap.xml', '<broken></broken>');
  const badState = validator.createValidationState({ distDir });
  await validator.validateSitemap(badState);
  assert.ok(badState.errors.some((e) => /Missing XML declaration/.test(e)));
  assert.ok(badState.errors.some((e) => /Missing <urlset>/.test(e)));
  assert.ok(badState.warnings.some((w) => /No URLs found/.test(w)));
  assert.ok(badState.warnings.some((w) => /No <loc> tags found/.test(w)));
});

test('validateAssets: passes when css, js, and assets directories exist and warns when any is missing', async (t) => {
  const { distDir } = makeTempFixture(t);
  fs.mkdirSync(path.join(distDir, 'css'));
  fs.mkdirSync(path.join(distDir, 'js'));
  fs.mkdirSync(path.join(distDir, 'assets'));

  const okState = validator.createValidationState({ distDir });
  await validator.validateAssets(okState);
  assert.deepEqual(okState.warnings, []);

  fs.rmdirSync(path.join(distDir, 'assets'));
  const badState = validator.createValidationState({ distDir });
  await validator.validateAssets(badState);
  assert.ok(badState.warnings.some((w) => /Missing assets\//.test(w)));
});

test('validateAgentReadiness: checks all 16 markdown companions (including pages/resume.md) and all agent-readiness guards', async (t) => {
  const { distDir } = makeTempFixture(t);
  populateValidDist(distDir);

  const okState = validator.createValidationState({ distDir });
  await validator.validateAgentReadiness(okState);
  assert.deepEqual(okState.errors, []);
  assert.deepEqual(okState.warnings, []);

  // Regression & negative control: removing pages/resume.md must be caught as an error.
  fs.unlinkSync(path.join(distDir, 'pages/resume.md'));
  const missingResumeMd = validator.createValidationState({ distDir });
  await validator.validateAgentReadiness(missingResumeMd);
  assert.ok(
    missingResumeMd.errors.some((e) => e.includes('Missing markdown companion: pages/resume.md')),
    `expected pages/resume.md error, got: ${missingResumeMd.errors.join('; ')}`
  );

  // Restore pages/resume.md, then test negative controls for llms.txt, llms-full.txt, openapi.json, AI crawlers, and structured data.
  writeFile(distDir, 'pages/resume.md', '# Resume\n');
  writeFile(distDir, 'llms.txt', 'No heading and only one [link](https://jayptl.me/)');
  fs.unlinkSync(path.join(distDir, 'llms-full.txt'));
  writeFile(distDir, 'openapi.json', '{ invalid json');
  writeFile(distDir, 'robots.txt', 'User-agent: *\nAllow: /\n');
  writeFile(distDir, 'index.html', '<!DOCTYPE html><html lang="en"><head><title>No LD</title></head><body></body></html>');

  const badState = validator.createValidationState({ distDir });
  await validator.validateAgentReadiness(badState);

  assert.ok(badState.errors.some((e) => /llms\.txt: must start with an H1/.test(e)));
  assert.ok(badState.warnings.some((w) => /llms\.txt: missing blockquote/.test(w)));
  assert.ok(badState.warnings.some((w) => /llms\.txt: very few links/.test(w)));
  assert.ok(badState.warnings.some((w) => /llms\.txt: does not reference the OpenAPI spec/.test(w)));
  assert.ok(badState.warnings.some((w) => /llms-full\.txt not found/.test(w)));
  assert.ok(badState.errors.some((e) => /openapi\.json: does not parse as JSON/.test(e)));
  assert.ok(badState.warnings.some((w) => /AI crawler GPTBot not explicitly allowed/.test(w)));
  assert.ok(badState.errors.some((e) => /missing JSON-LD/.test(e)));

  // Also test openapi.json missing required fields and missing /api/health
  writeFile(distDir, 'openapi.json', JSON.stringify({ info: {} }));
  const badOpenapi = validator.createValidationState({ distDir });
  await validator.validateAgentReadiness(badOpenapi);
  assert.ok(badOpenapi.errors.some((e) => /openapi\.json: missing openapi\/info\/paths/.test(e)));

  writeFile(distDir, 'openapi.json', JSON.stringify({ openapi: '3.1.0', info: { title: 'Test' }, paths: {} }));
  const noHealth = validator.createValidationState({ distDir });
  await validator.validateAgentReadiness(noHealth);
  assert.ok(noHealth.warnings.some((w) => /\/api\/health not documented/.test(w)));
});

test('validate(): runs full gate with fresh state and returns passed/errors/warnings without leaking state', async (t) => {
  const { rootDir, distDir } = makeTempFixture(t);
  populateValidDist(distDir);

  const ok = await validator.validate({ distDir, rootDir, exitOnFail: false });
  assert.equal(ok.passed, true);
  assert.deepEqual(ok.errors, []);

  // Negative control: break resume.html metadata -> validate() fails with passed === false.
  writeFile(distDir, 'pages/resume.html', '<html><head></head><body>broken</body></html>');
  const fail = await validator.validate({ distDir, rootDir, exitOnFail: false });
  assert.equal(fail.passed, false);
  assert.ok(fail.errors.some((e) => e.includes('resume.html')));
});
