// Every indexable route in sitemap.xml must emit valid JSON-LD with required
// schema properties, an aligned og:type tag, and fresh dateModified values.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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
  for (const { loc, lastmod } of entries) {
    const rel = sourceFileForRoute(loc);
    const full = path.join(root, rel);
    assert.ok(fs.existsSync(full), `source file missing for ${loc}: ${rel}`);
    const html = fs.readFileSync(full, 'utf8');
    problems.push(...validateHtmlStructuredData(html, { loc, lastmod, label: rel }));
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
