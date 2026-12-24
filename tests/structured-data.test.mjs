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
  extractRelMeLinks,
  extractJsonLdEntities,
  extractPrimaryPerson,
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

  const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const expectedSameAs = extractRelMeLinks(indexHtml);
  const indexPerson = extractPrimaryPerson(extractJsonLdEntities(indexHtml));
  const expectedPersonKeys = indexPerson ? Object.keys(indexPerson) : null;
  assert.equal(expectedSameAs.length, 11, `expected 11 rel="me" links in index.html, found ${expectedSameAs.length}`);

  const problems = [];
  for (const { loc, lastmod } of entries) {
    const rel = sourceFileForRoute(loc);
    const full = path.join(root, rel);
    assert.ok(fs.existsSync(full), `source file missing for ${loc}: ${rel}`);
    const html = fs.readFileSync(full, 'utf8');
    problems.push(...validateHtmlStructuredData(html, {
      loc,
      lastmod,
      label: rel,
      expectedSameAs,
      expectedPersonKeys
    }));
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
      "name": "Privacy Policy | jayptl.me",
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
      "mainEntityOfPage": { "@type": "WebPage", "@id": "https://jayptl.me/projects/demo" }
    }</script>
    <script type="application/ld+json">{
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      "itemListElement": [
        { "@type": "ListItem", "position": 1, "name": "Home", "item": "https://jayptl.me/" },
        { "@type": "ListItem", "position": 2, "name": "Projects", "item": "https://jayptl.me/projects" },
        { "@type": "ListItem", "position": 3, "name": "Demo", "item": "https://jayptl.me/projects/demo" }
      ]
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
  assert.ok(articleErrors.some((e) => /mainEntityOfPage must be a WebPage object/.test(e)), articleErrors.join('; '));

  const staleProfile = `<html><head>
    <meta property="og:type" content="website">
    <script type="application/ld+json">{
      "@context": "https://schema.org",
      "@type": "ProfilePage",
      "@id": "https://jayptl.me/resume#profilepage",
      "url": "https://jayptl.me/resume",
      "name": "Resume",
      "description": "Resume",
      "inLanguage": "en",
      "dateModified": "2026-09-27",
      "isPartOf": { "@id": "https://jayptl.me/#website" },
      "mainEntity": {
        "@type": "Person",
        "@id": "https://jayptl.me/#person",
        "name": "Jay Patel",
        "url": "https://jayptl.me/",
        "description": "Software engineer",
        "knowsAbout": ["TypeScript"],
        "sameAs": ["https://github.com/jayptl-me"]
      }
    }</script>
  </head></html>`;
  const staleErrors = validateHtmlStructuredData(staleProfile, {
    loc: 'https://jayptl.me/resume',
    lastmod: '2026-12-10',
    label: 'resume'
  });
  assert.ok(staleErrors.some((e) => /dateModified "2026-09-27" does not match sitemap lastmod "2026-12-10"/.test(e)), staleErrors.join('; '));
});

test('structured data, negative control: missing ProfilePage isPartOf and non-profilepage @id are caught', () => {
  const brokenProfile = `<html><head>
    <meta property="og:type" content="website">
    <script type="application/ld+json">{
      "@context": "https://schema.org",
      "@type": "ProfilePage",
      "@id": "https://jayptl.me/resume#webpage",
      "url": "https://jayptl.me/resume",
      "name": "Resume",
      "description": "Resume",
      "inLanguage": "en",
      "dateModified": "2026-12-10",
      "mainEntity": {
        "@type": "Person",
        "@id": "https://jayptl.me/#person",
        "name": "Jay Patel",
        "url": "https://jayptl.me/",
        "description": "Software engineer",
        "knowsAbout": ["TypeScript"],
        "sameAs": ["https://github.com/jayptl-me"]
      }
    }</script>
  </head></html>`;
  const errors = validateHtmlStructuredData(brokenProfile, {
    loc: 'https://jayptl.me/resume',
    lastmod: '2026-12-10',
    label: 'resume'
  });
  assert.ok(errors.some((e) => /ProfilePage missing isPartOf.@id/.test(e)), errors.join('; '));
  assert.ok(errors.some((e) => /must end with #profilepage/.test(e)), errors.join('; '));
});

test('structured data, negative control: missing project BreadcrumbList is caught', () => {
  const projectsWithoutBreadcrumb = `<html><head>
    <meta property="og:type" content="website">
    <script type="application/ld+json">{
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      "@id": "https://jayptl.me/projects#webpage",
      "url": "https://jayptl.me/projects",
      "name": "Projects",
      "description": "Projects",
      "inLanguage": "en",
      "isPartOf": { "@id": "https://jayptl.me/#website" },
      "mainEntity": { "@type": "ItemList", "itemListElement": [] }
    }</script>
  </head></html>`;
  const indexErrors = validateHtmlStructuredData(projectsWithoutBreadcrumb, {
    loc: 'https://jayptl.me/projects',
    lastmod: '2026-12-10',
    label: 'projects/index.html'
  });
  assert.ok(indexErrors.some((e) => /missing BreadcrumbList for \/projects/.test(e)), indexErrors.join('; '));

  const caseStudyWithoutBreadcrumb = `<html><head>
    <meta property="og:type" content="article">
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
      "mainEntityOfPage": { "@type": "WebPage", "@id": "https://jayptl.me/projects/demo" }
    }</script>
  </head></html>`;
  const caseErrors = validateHtmlStructuredData(caseStudyWithoutBreadcrumb, {
    loc: 'https://jayptl.me/projects/demo',
    lastmod: '2026-11-10',
    label: 'projects/demo.html'
  });
  assert.ok(caseErrors.some((e) => /missing BreadcrumbList for \/projects\/demo/.test(e)), caseErrors.join('; '));
});

test('structured data, negative control: ContactPage passes with og:type website and fails on mismatch', () => {
  const validContact = `<html><head>
    <meta property="og:type" content="website">
    <script type="application/ld+json">{
      "@context": "https://schema.org",
      "@type": "ContactPage",
      "@id": "https://jayptl.me/contact#webpage",
      "url": "https://jayptl.me/contact",
      "name": "Contact Jay Patel | jayptl.me",
      "description": "Contact details",
      "inLanguage": "en",
      "isPartOf": { "@id": "https://jayptl.me/#website" },
      "about": { "@id": "https://jayptl.me/#person" }
    }</script>
  </head></html>`;
  assert.deepEqual(
    validateHtmlStructuredData(validContact, {
      loc: 'https://jayptl.me/contact',
      lastmod: '2026-12-10',
      label: 'contact'
    }),
    []
  );

  const mismatchedContact = validContact.replace('content="website"', 'content="article"');
  const mismatchErrors = validateHtmlStructuredData(mismatchedContact, {
    loc: 'https://jayptl.me/contact',
    lastmod: '2026-12-10',
    label: 'contact'
  });
  assert.ok(mismatchErrors.some((e) => /og:type "article" does not match ContactPage/.test(e)), mismatchErrors.join('; '));
});

test('structured data, negative control: Person sameAs drift and missing fields are caught', () => {
  const driftedProfile = `<html><head>
    <meta property="og:type" content="website">
    <script type="application/ld+json">{
      "@context": "https://schema.org",
      "@type": "ProfilePage",
      "@id": "https://jayptl.me/about#profilepage",
      "url": "https://jayptl.me/about",
      "name": "About",
      "description": "About",
      "inLanguage": "en",
      "dateModified": "2026-12-10",
      "isPartOf": { "@id": "https://jayptl.me/#website" },
      "mainEntity": {
        "@type": "Person",
        "@id": "https://jayptl.me/#person",
        "name": "Jay Patel",
        "url": "https://jayptl.me/",
        "sameAs": ["https://github.com/jayptl-me"]
      }
    }</script>
  </head></html>`;
  const errors = validateHtmlStructuredData(driftedProfile, {
    loc: 'https://jayptl.me/about',
    lastmod: '2026-12-10',
    label: 'about',
    expectedSameAs: ['https://github.com/jayptl-me', 'https://x.com/jayptl_rq'],
    expectedPersonKeys: ['@type', '@id', 'name', 'url', 'description', 'knowsAbout', 'sameAs']
  });
  assert.ok(errors.some((e) => /Person missing description/.test(e)), errors.join('; '));
  assert.ok(errors.some((e) => /Person missing knowsAbout/.test(e)), errors.join('; '));
  assert.ok(errors.some((e) => /Person sameAs missing rel="me" URL\(s\): https:\/\/x\.com\/jayptl_rq/.test(e)), errors.join('; '));
  assert.ok(errors.some((e) => /Person missing key\(s\)/.test(e)), errors.join('; '));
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

test('Article mainEntityOfPage must be a typed WebPage matching the canonical page, not an unrelated page', () => {
  const html = fs.readFileSync(path.join(root, 'pages/projects/aviz-health.html'), 'utf8');
  const loc = 'https://jayptl.me/projects/aviz-health';
  assert.deepEqual(validateHtmlStructuredData(html, { loc }), []);
  const wrong = html.replace(
    /"mainEntityOfPage"\s*:\s*\{[\s\S]*?\}/,
    '"mainEntityOfPage":{"@type":"WebPage","@id":"https://jayptl.me/projects/swalook"}'
  );
  assert.notEqual(wrong, html);
  assert.ok(validateHtmlStructuredData(wrong, { loc }).some(e => /mainEntityOfPage.*does not match/.test(e)));
});

test('optional authored breadcrumbs validate order and endpoint without making up new metadata', () => {
  const html = fs.readFileSync(path.join(root, 'pages/privacy.html'), 'utf8');
  const loc = 'https://jayptl.me/privacy';
  assert.deepEqual(validateHtmlStructuredData(html, { loc }), []);
  const wrong = html.replace(/"position": 2/, '"position": 7');
  assert.notEqual(wrong, html);
  assert.ok(validateHtmlStructuredData(wrong, { loc }).some(e => /BreadcrumbList invalid entry/.test(e)));
});
