// Every indexable route in sitemap.xml must emit valid JSON-LD with required
// schema properties, an aligned og:type tag, and fresh dateModified values.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {
  parseSitemapEntries,
  validateSitemapRouteParity,
  validateHtmlStructuredData,
  checkStructuredData
} = require('../scripts/validate.js');
const {
  collectIndexableRoutes,
  normalizeRoutePath,
  resolveRouteDates,
  syncMetadataDatesInSource,
  syncMetadataDatesInDist
} = require('../scripts/sync-metadata-dates.js');

function sourceFileForRoute(loc) {
  const slug = new URL(loc).pathname.replace(/^\/+|\/+$/g, '');
  if (!slug) return 'index.html';
  const direct = `pages/${slug}.html`;
  if (fs.existsSync(path.join(root, direct))) return direct;
  return `pages/${slug}/index.html`;
}

test('structured data: every route in sitemap.xml has valid JSON-LD, required fields, and matching og:type in source', () => {
  const xml = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
  const entries = parseSitemapEntries(xml);
  assert.ok(entries.length >= 17, `expected at least 17 sitemap routes, found ${entries.length}`);

  const problems = [];
  const sitemapRoutes = new Set();
  for (const { loc, lastmod } of entries) {
    sitemapRoutes.add(normalizeRoutePath(loc));
    const rel = sourceFileForRoute(loc);
    const full = path.join(root, rel);
    assert.ok(fs.existsSync(full), `source file missing for ${loc}: ${rel}`);
    const html = fs.readFileSync(full, 'utf8');
    problems.push(...validateHtmlStructuredData(html, { loc, lastmod, label: rel }));
  }

  for (const route of collectIndexableRoutes(root)) {
    if (route.sourceRel === 'index.html') continue;
    if (!sitemapRoutes.has(route.routePath)) {
      problems.push(`${route.sourceRel}: indexable page (${route.routePath}) is missing from sitemap.xml (add <loc>${route.loc}</loc>)`);
    }
  }

  assert.deepEqual(problems, []);
});

test('structured data: every route in sitemap.xml passes validation in built dist/', () => {
  const distDir = path.join(root, 'dist');
  const result = checkStructuredData(distDir);
  assert.ok(result.count >= 17, `expected at least 17 sitemap routes in dist, found ${result.count}`);
  assert.deepEqual(result.errors, []);
});

test('structured data, negative control: missing JSON-LD block is caught', () => {
  const html = '<html><head><meta property="og:type" content="website"></head></html>';
  const errors = validateHtmlStructuredData(html, {
    loc: 'https://jayptl.me/design-system',
    lastmod: '2026-11-10',
    label: 'design-system'
  });
  assert.ok(errors.some((e) => /missing JSON-LD/.test(e)), errors.join('; '));
});

test('structured data, negative control: mismatched og:type is caught', () => {
  const webPageAsArticle = `<html><head>
    <meta property="og:type" content="article">
    <script type="application/ld+json">{
      "@context": "https://schema.org",
      "@type": "WebPage",
      "@id": "https://jayptl.me/privacy#webpage",
      "url": "https://jayptl.me/privacy",
      "name": "Privacy Policy",
      "description": "Privacy policy",
      "inLanguage": "en",
      "isPartOf": { "@id": "https://jayptl.me/#website" },
      "about": { "@id": "https://jayptl.me/#person" }
    }</script>
  </head></html>`;
  const webErrors = validateHtmlStructuredData(webPageAsArticle, {
    loc: 'https://jayptl.me/privacy',
    lastmod: '2026-11-10',
    label: 'privacy'
  });
  assert.ok(webErrors.some((e) => /og:type "article" does not match WebPage/.test(e)), webErrors.join('; '));

  const articleAsWebsite = `<html><head>
    <meta property="og:type" content="website">
    <script type="application/ld+json">{
      "@context": "https://schema.org",
      "@type": "Article",
      "@id": "https://jayptl.me/projects/demo#article",
      "headline": "Demo",
      "description": "Demo case study",
      "url": "https://jayptl.me/projects/demo",
      "image": "https://jayptl.me/assets/share-card.png",
      "datePublished": "2026-11-10",
      "dateModified": "2026-11-10",
      "inLanguage": "en",
      "author": { "@type": "Person", "@id": "https://jayptl.me/#person", "name": "Jay Patel", "url": "https://jayptl.me/" },
      "publisher": { "@type": "Person", "@id": "https://jayptl.me/#person", "name": "Jay Patel", "url": "https://jayptl.me/" },
      "isPartOf": { "@id": "https://jayptl.me/#website" },
      "mainEntityOfPage": "https://jayptl.me/projects/demo"
    }</script>
  </head></html>`;
  const articleErrors = validateHtmlStructuredData(articleAsWebsite, {
    loc: 'https://jayptl.me/projects/demo',
    lastmod: '2026-11-10',
    label: 'demo'
  });
  assert.ok(articleErrors.some((e) => /og:type "website" does not match Article/.test(e)), articleErrors.join('; '));
});

test('structured data, negative control: incomplete Article fields and stale dateModified are caught', () => {
  const incompleteArticle = `<html><head>
    <meta property="og:type" content="article">
    <script type="application/ld+json">{
      "@context": "https://schema.org",
      "@type": "Article",
      "@id": "https://jayptl.me/projects/demo#article",
      "headline": "Demo",
      "description": "Demo case study",
      "url": "https://jayptl.me/projects/demo",
      "inLanguage": "en",
      "author": { "@id": "https://jayptl.me/#person" },
      "publisher": { "@id": "https://jayptl.me/#person" },
      "isPartOf": { "@id": "https://jayptl.me/#website" },
      "mainEntityOfPage": "https://jayptl.me/projects/demo"
    }</script>
  </head></html>`;
  const articleErrors = validateHtmlStructuredData(incompleteArticle, {
    loc: 'https://jayptl.me/projects/demo',
    lastmod: '2026-11-10',
    label: 'demo'
  });
  assert.ok(articleErrors.some((e) => /missing image/.test(e)), articleErrors.join('; '));
  assert.ok(articleErrors.some((e) => /missing valid ISO datePublished/.test(e)), articleErrors.join('; '));
  assert.ok(articleErrors.some((e) => /missing valid ISO dateModified/.test(e)), articleErrors.join('; '));
  assert.ok(articleErrors.some((e) => /author must be an inline Person/.test(e)), articleErrors.join('; '));
  assert.ok(articleErrors.some((e) => /publisher must be an inline Person/.test(e)), articleErrors.join('; '));

  const staleProfile = `<html><head>
    <meta property="og:type" content="website">
    <script type="application/ld+json">{
      "@context": "https://schema.org",
      "@type": "ProfilePage",
      "@id": "https://jayptl.me/resume#webpage",
      "url": "https://jayptl.me/resume",
      "name": "Resume",
      "description": "Resume",
      "inLanguage": "en",
      "dateModified": "2026-09-27",
      "mainEntity": { "@type": "Person", "@id": "https://jayptl.me/#person" }
    }</script>
  </head></html>`;
  const staleErrors = validateHtmlStructuredData(staleProfile, {
    loc: 'https://jayptl.me/resume',
    lastmod: '2026-12-10',
    label: 'resume'
  });
  assert.ok(staleErrors.some((e) => /dateModified "2026-09-27" does not match sitemap lastmod "2026-12-10"/.test(e)), staleErrors.join('; '));
});

function makeFixtureSite(dir, { indexDate = '2026-10-01', aboutDate = '2026-10-02', sitemapIndexDate = '2026-09-01', sitemapAboutDate = '2026-09-02' } = {}) {
  fs.mkdirSync(path.join(dir, 'pages'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://jayptl.me/</loc>
    <lastmod>${sitemapIndexDate}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>https://jayptl.me/about</loc>
    <lastmod>${sitemapAboutDate}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.8</priority>
  </url>
</urlset>
`);
  fs.writeFileSync(path.join(dir, 'index.html'), `<!DOCTYPE html>
<html>
  <head>
    <meta property="og:type" content="profile" />
    <!-- htmlmin:ignore --><script>console.log('keep');</script><!-- htmlmin:ignore -->
    <script type="application/ld+json">
        {
            "@context": "https://schema.org",
            "@type": "ProfilePage",
            "@id": "https://jayptl.me/#profilepage",
            "url": "https://jayptl.me/",
            "name": "Home",
            "description": "Home",
            "inLanguage": "en",
            "dateModified": "${indexDate}",
            "mainEntity": { "@id": "https://jayptl.me/#person" }
        }
    </script>
  </head>
  <body></body>
</html>
`);
  fs.writeFileSync(path.join(dir, 'pages', 'about.html'), `<!DOCTYPE html>
<html>
  <head>
    <meta property="og:type" content="profile" />
    <script type="application/ld+json">
        {
            "@context": "https://schema.org",
            "@type": "ProfilePage",
            "@id": "https://jayptl.me/about#profilepage",
            "url": "https://jayptl.me/about",
            "name": "About",
            "description": "About",
            "inLanguage": "en",
            "dateModified": "${aboutDate}",
            "mainEntity": { "@id": "https://jayptl.me/#person" }
        }
    </script>
  </head>
  <body></body>
</html>
`);
  fs.writeFileSync(path.join(dir, 'pages', '404.html'), '<!DOCTYPE html><html><head></head><body>404</body></html>\n');
  fs.writeFileSync(path.join(dir, 'pages', '500.html'), '<!DOCTYPE html><html><head></head><body>500</body></html>\n');
}

function runGit(cwd, args, env = {}) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test Author',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test Author',
      GIT_COMMITTER_EMAIL: 'test@example.com',
      ...env
    }
  });
}

test('metadata date sync: derives dates from git history and preserves JSON-LD formatting and htmlmin:ignore markers', (t) => {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jayptl-date-sync-'));
  const distDir = path.join(repoDir, 'dist');
  t.after(() => fs.rmSync(repoDir, { recursive: true, force: true }));

  makeFixtureSite(repoDir);
  runGit(repoDir, ['init', '-b', 'main']);
  runGit(repoDir, ['add', 'sitemap.xml', 'pages/about.html', 'pages/404.html', 'pages/500.html']);
  runGit(repoDir, ['commit', '-m', 'add about'], {
    GIT_AUTHOR_DATE: '2026-11-15T12:00:00Z',
    GIT_COMMITTER_DATE: '2026-11-15T12:00:00Z'
  });
  runGit(repoDir, ['add', 'index.html']);
  runGit(repoDir, ['commit', '-m', 'add home'], {
    GIT_AUTHOR_DATE: '2026-12-03T12:00:00Z',
    GIT_COMMITTER_DATE: '2026-12-03T12:00:00Z'
  });

  // Prepare built dist layout mirroring scripts/build.js
  fs.mkdirSync(path.join(distDir, 'pages'), { recursive: true });
  fs.mkdirSync(path.join(distDir, 'about'), { recursive: true });
  fs.copyFileSync(path.join(repoDir, 'index.html'), path.join(distDir, 'index.html'));
  fs.copyFileSync(path.join(repoDir, 'pages', 'about.html'), path.join(distDir, 'pages', 'about.html'));
  fs.copyFileSync(path.join(repoDir, 'pages', 'about.html'), path.join(distDir, 'about', 'index.html'));
  fs.copyFileSync(path.join(repoDir, 'pages', 'about.html'), path.join(distDir, 'about.html'));
  fs.copyFileSync(path.join(repoDir, 'pages', '404.html'), path.join(distDir, 'pages', '404.html'));
  fs.copyFileSync(path.join(repoDir, 'pages', '500.html'), path.join(distDir, 'pages', '500.html'));

  const distSync = syncMetadataDatesInDist({ sourceDir: repoDir, distDir });
  assert.equal(distSync.usedGit, true);
  assert.equal(distSync.routeCount, 2);

  const distSitemap = fs.readFileSync(path.join(distDir, 'sitemap.xml'), 'utf8');
  assert.match(distSitemap, /<loc>https:\/\/jayptl\.me\/<\/loc>\s*<lastmod>2026-12-03<\/lastmod>/);
  assert.match(distSitemap, /<loc>https:\/\/jayptl\.me\/about<\/loc>\s*<lastmod>2026-11-15<\/lastmod>/);

  const distIndex = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  assert.ok(distIndex.includes('<!-- htmlmin:ignore --><script>console.log(\'keep\');</script><!-- htmlmin:ignore -->'));
  assert.ok(distIndex.includes('            "dateModified": "2026-12-03",'));

  const distCheck = checkStructuredData(distDir, { expectedRoutes: ['/', '/about'] });
  assert.deepEqual(distCheck.errors, []);

  // Source sync updates source files in place and is idempotent on repeat run
  const sourceSync = syncMetadataDatesInSource({ sourceDir: repoDir });
  assert.equal(sourceSync.usedGit, true);
  assert.equal(sourceSync.updatedSitemap, true);
  assert.deepEqual(sourceSync.updatedHtmlFiles, ['index.html', 'pages/about.html']);

  const repeatSync = syncMetadataDatesInSource({ sourceDir: repoDir });
  assert.equal(repeatSync.updatedSitemap, false);
  assert.deepEqual(repeatSync.updatedHtmlFiles, []);
});

test('metadata date sync: falls back cleanly to sitemap.xml dates on shallow clone or missing .git', (t) => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jayptl-shallow-fallback-'));
  const originDir = path.join(baseDir, 'origin');
  const shallowDir = path.join(baseDir, 'shallow');
  const noGitDir = path.join(baseDir, 'no-git');
  t.after(() => fs.rmSync(baseDir, { recursive: true, force: true }));

  fs.mkdirSync(originDir, { recursive: true });
  makeFixtureSite(originDir, {
    indexDate: '2026-08-01',
    aboutDate: '2026-08-02',
    sitemapIndexDate: '2026-11-20',
    sitemapAboutDate: '2026-11-21'
  });
  runGit(originDir, ['init', '-b', 'main']);
  runGit(originDir, ['add', '.']);
  runGit(originDir, ['commit', '-m', 'initial'], {
    GIT_AUTHOR_DATE: '2026-12-01T12:00:00Z',
    GIT_COMMITTER_DATE: '2026-12-01T12:00:00Z'
  });
  fs.appendFileSync(path.join(originDir, 'index.html'), '\n');
  runGit(originDir, ['add', 'index.html']);
  runGit(originDir, ['commit', '-m', 'second commit'], {
    GIT_AUTHOR_DATE: '2026-12-05T12:00:00Z',
    GIT_COMMITTER_DATE: '2026-12-05T12:00:00Z'
  });

  // Shallow clone via file:// forces a true shallow repository
  runGit(baseDir, ['clone', '--depth', '1', `file://${originDir}`, shallowDir]);
  const shallowSitemap = fs.readFileSync(path.join(shallowDir, 'sitemap.xml'), 'utf8');
  const shallowResolved = resolveRouteDates({ sourceDir: shallowDir, sitemapXml: shallowSitemap });
  assert.equal(shallowResolved.usedGit, false);
  assert.equal(shallowResolved.fallbackReason, 'shallow git checkout');
  assert.equal(shallowResolved.datesByLoc.get('https://jayptl.me/'), '2026-11-20');
  assert.equal(shallowResolved.datesByLoc.get('https://jayptl.me/about'), '2026-11-21');

  // Missing .git directory
  fs.mkdirSync(noGitDir, { recursive: true });
  makeFixtureSite(noGitDir, {
    sitemapIndexDate: '2026-11-22',
    sitemapAboutDate: '2026-11-23'
  });
  const noGitSitemap = fs.readFileSync(path.join(noGitDir, 'sitemap.xml'), 'utf8');
  const noGitResolved = resolveRouteDates({ sourceDir: noGitDir, sitemapXml: noGitSitemap });
  assert.equal(noGitResolved.usedGit, false);
  assert.equal(noGitResolved.fallbackReason, 'missing .git directory');
  assert.equal(noGitResolved.datesByLoc.get('https://jayptl.me/'), '2026-11-22');
  assert.equal(noGitResolved.datesByLoc.get('https://jayptl.me/about'), '2026-11-23');
});

test('structured data, negative control: indexable page under pages/ missing from sitemap.xml is caught', (t) => {
  const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jayptl-reverse-parity-'));
  t.after(() => fs.rmSync(distDir, { recursive: true, force: true }));

  makeFixtureSite(distDir, {
    indexDate: '2026-12-10',
    aboutDate: '2026-12-10',
    sitemapIndexDate: '2026-12-10',
    sitemapAboutDate: '2026-12-10'
  });
  fs.mkdirSync(path.join(distDir, 'about'), { recursive: true });
  fs.copyFileSync(path.join(distDir, 'pages', 'about.html'), path.join(distDir, 'about', 'index.html'));

  // Baseline passes (404.html and 500.html are excluded)
  assert.deepEqual(checkStructuredData(distDir, { expectedRoutes: ['/', '/about'] }).errors, []);

  // Adding an indexable page without a sitemap.xml entry must fail validation
  fs.writeFileSync(
    path.join(distDir, 'pages', 'unlisted.html'),
    '<!DOCTYPE html><html><head><title>Unlisted</title></head><body></body></html>\n'
  );
  const result = checkStructuredData(distDir, { expectedRoutes: ['/', '/about'] });
  assert.ok(
    result.errors.some((e) => /pages\/unlisted\.html:.*missing from sitemap\.xml/.test(e)),
    result.errors.join('; ')
  );
});

test('sitemap parity is bidirectional over canonical public routes, not filesystem aliases or Git timestamps', () => {
  const entries = parseSitemapEntries(fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8'));
  assert.deepEqual(validateSitemapRouteParity(entries), []);
  const changed = entries.filter(e => e.loc !== 'https://jayptl.me/book');
  changed.push(entries[0], { loc: 'https://jayptl.me/pages/500.html' }, { loc: 'https://unrelated.invalid/about' },
    { loc: 'https://jayptl.me/about?tracking=1' }, { loc: 'https://jayptl.me/about/' });
  const errors = validateSitemapRouteParity(changed);
  assert.equal(errors.length, 6, errors.join('\n'));
  assert.ok(errors.some(e => /Canonical route missing.*\/book/.test(e)));
  assert.ok(errors.some(e => /Duplicate sitemap URL/.test(e)));
  assert.equal(validateSitemapRouteParity(entries.map(e => ({ ...e, lastmod: '2000-01-01' }))).length, 0,
    'route parity does not invent editorial date policy');
});

test('Article entity can be exact URL string or typed WebPage, not an unrelated page', () => {
  const html = fs.readFileSync(path.join(root, 'pages/projects/aviz-health.html'), 'utf8');
  const loc = 'https://jayptl.me/projects/aviz-health';
  assert.deepEqual(validateHtmlStructuredData(html, { loc }), []);
  const typed = html.replace(/"mainEntityOfPage"\s*:\s*"[^"]+"/, '"mainEntityOfPage":{"@type":"WebPage","@id":"' + loc + '"}');
  assert.notEqual(typed, html);
  assert.deepEqual(validateHtmlStructuredData(typed, { loc }), []);
  const wrong = typed.replace(/"mainEntityOfPage":\{[^}]+\}/, '"mainEntityOfPage":{"@type":"WebPage","@id":"https://jayptl.me/projects/swalook"}');
  assert.ok(validateHtmlStructuredData(wrong, { loc }).some(e => /mainEntityOfPage does not match/.test(e)));
});

test('optional authored breadcrumbs validate order and endpoint without making up new metadata', () => {
  const html = fs.readFileSync(path.join(root, 'pages/privacy.html'), 'utf8');
  const loc = 'https://jayptl.me/privacy';
  assert.deepEqual(validateHtmlStructuredData(html, { loc }), []);
  const wrong = html.replace(/"position": 2/, '"position": 7');
  assert.notEqual(wrong, html);
  assert.ok(validateHtmlStructuredData(wrong, { loc }).some(e => /BreadcrumbList invalid entry/.test(e)));
});
