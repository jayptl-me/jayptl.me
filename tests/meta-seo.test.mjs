// SEO metadata guardrail: enforces title length and suffix, Open Graph and
// Twitter title bounds, description length bounds, and declarative first-person
// singular voice across all 19 HTML pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TITLE_SUFFIX = ' | jayptl.me';
const MAX_TITLE_LEN = 60;
const MIN_DESC_LEN = 80;
const MAX_DESC_LEN = 160;
const MIN_EXEMPT_TW_DESC_LEN = 50;
const TW_DESC_EXEMPT_PAGES = new Set(['pages/projects/vini-tini.html']);
const PLURAL_PRONOUN_RE = /\b(we|our|us)\b/i;

function pages() {
  const list = ['index.html'];
  for (const dir of ['pages', 'pages/projects']) {
    for (const f of fs.readdirSync(path.join(root, dir))) {
      if (f.endsWith('.html')) list.push(`${dir}/${f}`);
    }
  }
  return list.sort();
}

function decodeEntities(str) {
  return str
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&apos;', "'");
}

function extractTitle(html) {
  const match = html.match(/<title>([\s\S]*?)<\/title>/i);
  return match ? decodeEntities(match[1].trim()) : null;
}

function extractMeta(html, attr, name) {
  const re = new RegExp(`<meta\\s+${attr}="${name}"\\s+content="([^"]*)"`, 'g');
  return [...html.matchAll(re)].map((m) => decodeEntities(m[1].trim()));
}

function validatePageMeta(html, page) {
  const errors = [];

  const title = extractTitle(html);
  if (!title) {
    errors.push(`${page}: missing <title>`);
  } else {
    if (title.length > MAX_TITLE_LEN) {
      errors.push(`${page}: <title> length ${title.length} > ${MAX_TITLE_LEN} ("${title}")`);
    }
    if (!title.endsWith(TITLE_SUFFIX)) {
      errors.push(`${page}: <title> must end with "${TITLE_SUFFIX}" ("${title}")`);
    }
  }

  for (const [attr, name] of [
    ['property', 'og:title'],
    ['name', 'twitter:title'],
  ]) {
    const vals = extractMeta(html, attr, name);
    if (vals.length !== 1 || !vals[0]) {
      errors.push(`${page}: expected exactly 1 non-empty ${name}, found ${vals.length}`);
      continue;
    }
    const val = vals[0];
    if (val.length > MAX_TITLE_LEN) {
      errors.push(`${page}: ${name} length ${val.length} > ${MAX_TITLE_LEN} ("${val}")`);
    }
    if (val.includes('•')) {
      errors.push(`${page}: ${name} must not contain bullet separator ("${val}")`);
    }
  }

  const descFields = [
    ['name', 'description', MIN_DESC_LEN],
    ['property', 'og:description', MIN_DESC_LEN],
    [
      'name',
      'twitter:description',
      TW_DESC_EXEMPT_PAGES.has(page) ? MIN_EXEMPT_TW_DESC_LEN : MIN_DESC_LEN,
    ],
  ];

  for (const [attr, name, minLen] of descFields) {
    const vals = extractMeta(html, attr, name);
    if (vals.length !== 1 || !vals[0]) {
      errors.push(`${page}: expected exactly 1 non-empty ${name}, found ${vals.length}`);
      continue;
    }
    const val = vals[0];
    if (val.length < minLen || val.length > MAX_DESC_LEN) {
      errors.push(
        `${page}: ${name} length ${val.length} outside [${minLen}, ${MAX_DESC_LEN}] ("${val}")`
      );
    }
    if (PLURAL_PRONOUN_RE.test(val)) {
      errors.push(`${page}: ${name} uses plural first-person pronoun ("${val}")`);
    }
    if (val.includes('!')) {
      errors.push(`${page}: ${name} must not contain exclamation marks ("${val}")`);
    }
  }

  return errors;
}

test('meta SEO: discovers all 19 HTML pages', () => {
  const discovered = pages();
  assert.equal(discovered.length, 19, `expected 19 HTML pages, found ${discovered.length}`);
});

test('meta SEO: every page has valid title, social titles, descriptions, and voice', () => {
  const failures = [];
  for (const p of pages()) {
    const html = fs.readFileSync(path.join(root, p), 'utf8');
    failures.push(...validatePageMeta(html, p));
  }
  assert.deepEqual(failures, [], failures.join('\n'));
});

test('meta SEO, negative control: catches overlong titles, bad suffixes, out-of-bounds descriptions, and voice violations', () => {
  const overlongTitleHtml = `
    <title>This Title Is Definitely Way Too Long For Search Engines To Display Properly | jayptl.me</title>
    <meta property="og:title" content="Page Not Found • jayptl.me" />
    <meta name="twitter:title" content="Too Long Twitter Title That Exceeds Sixty Characters By Quite A Lot" />
    <meta name="description" content="Too short description." />
    <meta property="og:description" content="We build amazing things on our end for us and everyone else who visits this site every single day!" />
    <meta name="twitter:description" content="${'a'.repeat(165)}" />
  `;
  const errors = validatePageMeta(overlongTitleHtml, 'fixture/bad.html');
  assert.ok(errors.some((e) => e.includes('<title> length')), 'catches overlong <title>');
  assert.ok(errors.some((e) => e.includes('bullet separator')), 'catches bullet separator');
  assert.ok(errors.some((e) => e.includes('twitter:title length')), 'catches overlong twitter:title');
  assert.ok(errors.some((e) => e.includes('description length')), 'catches short description');
  assert.ok(errors.some((e) => e.includes('plural first-person pronoun')), 'catches plural pronouns');
  assert.ok(errors.some((e) => e.includes('exclamation marks')), 'catches exclamation marks');
  assert.ok(errors.some((e) => e.includes('twitter:description length')), 'catches overlong twitter:description');

  const badSuffixHtml = `
    <title>500 Server Error | Jay Patel</title>
    <meta property="og:title" content="500 Server Error | jayptl.me" />
    <meta name="twitter:title" content="500 Server Error | jayptl.me" />
    <meta name="description" content="Something went wrong on my end while serving this page on jayptl.me. Try again in a moment or return to my portfolio homepage." />
    <meta property="og:description" content="Something went wrong on my end while serving this page on jayptl.me. Try again in a moment or return to my portfolio homepage." />
  `;
  const suffixErrors = validatePageMeta(badSuffixHtml, 'fixture/bad-suffix.html');
  assert.ok(suffixErrors.some((e) => e.includes('must end with')), 'catches wrong title suffix');
  assert.ok(suffixErrors.some((e) => e.includes('twitter:description')), 'catches missing twitter:description');
});
