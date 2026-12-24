// Custom cursor coverage: every shipped HTML page must load the global
// custom cursor (JS + CSS) so no page is left with `cursor: none` and no
// replacement cursor. Runs against dist/ (built output).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

const distExists = fs.existsSync(dist);
if (!distExists) {
  console.error('dist/ not found — run `bun run build` (or `node scripts/build.js`) before tests.');
}
assert.ok(distExists, 'dist/ must exist (run the build first)');

const read = (p) => fs.readFileSync(path.join(dist, p), 'utf8');

function walkHtml(baseDir, relDir, out = []) {
  const fullDir = path.join(baseDir, relDir);
  if (!fs.existsSync(fullDir)) return out;
  for (const entry of fs.readdirSync(fullDir, { withFileTypes: true })) {
    const rel = path.posix.join(relDir, entry.name);
    if (entry.isDirectory()) walkHtml(baseDir, rel, out);
    else if (entry.name.endsWith('.html')) out.push(rel);
  }
  return out;
}

// Every user-facing HTML page shipped to production (index.html + pages/**/*.html).
// Preview fixtures, google verification file, and markdown companions are excluded.
export function discoverShippedPages(baseDir = root) {
  const pages = [];
  if (fs.existsSync(path.join(baseDir, 'index.html'))) pages.push('index.html');
  pages.push(...walkHtml(baseDir, 'pages').sort());
  return pages;
}

export function validateCursorCssWiring(sourceMainCss, builtMainCss) {
  const problems = [];
  if (!sourceMainCss.includes('components/custom-cursor.css')) {
    problems.push('source css/main.css must import components/custom-cursor.css');
  }
  if (!/\.custom-cursor\b/.test(builtMainCss)) {
    problems.push('built css/main.css must contain the cursor rules');
  }
  return problems;
}

export function validateShellBundleCursor(bundleJs, cursorAssetJs) {
  const problems = [];
  if (!/custom-cursor\.js/.test(bundleJs)) {
    problems.push('built dist/js/shell.bundle.js must carry the lazy loader for custom-cursor.js');
  }
  if (/cursor-follower/.test(bundleJs)) {
    problems.push('built dist/js/shell.bundle.js must not eagerly bundle custom-cursor.js');
  }
  if (!/\bcustomCursor\b/.test(cursorAssetJs)) {
    problems.push('dist/js/components/custom-cursor.js must expose customCursor');
  }
  if (!/\bsetCursorState\b/.test(cursorAssetJs)) {
    problems.push('dist/js/components/custom-cursor.js must expose setCursorState');
  }
  return problems;
}

export function validatePageCursorWiring(page, sourceHtml, builtHtml) {
  const problems = [];
  if (!sourceHtml.includes('/js/components/custom-cursor.js')) {
    problems.push(`source ${page} must include /js/components/custom-cursor.js`);
  }
  if (!builtHtml.includes('/js/shell.bundle.js')) {
    problems.push(`built ${page} must load /js/shell.bundle.js`);
  }
  return problems;
}

const PAGES = discoverShippedPages(root);

test('custom cursor assets exist in dist', () => {
  assert.ok(
    fs.existsSync(path.join(dist, 'js/components/custom-cursor.js')),
    'dist/js/components/custom-cursor.js must exist'
  );
  assert.ok(
    fs.existsSync(path.join(dist, 'css/components/custom-cursor.css')),
    'dist/css/components/custom-cursor.css must exist'
  );
});

test('main.css wires the cursor sheet and the built css carries its rules', () => {
  // Wiring is a source fact: dist/css/main.css is flattened by
  // scripts/css-bundle.js and then minified by scripts/optimize.js, so an
  // @import line is not in the shipped file. Asserting on one here passed
  // while a path comment survived the bundler and died under cssnano.
  const source = fs.readFileSync(path.join(root, 'css/main.css'), 'utf8');
  const built = read('css/main.css');
  assert.deepEqual(validateCursorCssWiring(source, built), []);
});

test('every shipped page wires custom-cursor.js and lazy-loads it through the built shell bundle', () => {
  // Source HTML pages keep individual <script defer> tags for local dev/tests;
  // built HTML pages load /js/shell.bundle.js, which lazy-loads
  // /js/components/custom-cursor.js on first fine-pointer mousemove.
  assert.ok(PAGES.length >= 19, `expected all 19+ shipped pages, got ${PAGES.length}`);
  for (const required of [
    'pages/ai.html',
    'pages/book.html',
    'pages/changelog.html',
    'pages/colophon.html',
    'pages/contact.html',
    'pages/now.html',
    'pages/uses.html',
  ]) {
    assert.ok(PAGES.includes(required), `dynamic page discovery must include ${required}`);
  }

  const bundlePath = path.join(dist, 'js/shell.bundle.js');
  assert.ok(fs.existsSync(bundlePath), 'dist/js/shell.bundle.js must exist');
  assert.deepEqual(
    validateShellBundleCursor(read('js/shell.bundle.js'), read('js/components/custom-cursor.js')),
    []
  );

  const problems = [];
  for (const page of PAGES) {
    const sourceHtml = fs.readFileSync(path.join(root, page), 'utf8');
    assert.ok(fs.existsSync(path.join(dist, page)), `${page} must be shipped in dist/`);
    const builtHtml = read(page);
    problems.push(...validatePageCursorWiring(page, sourceHtml, builtHtml));
  }
  assert.deepEqual(problems, []);
});

test('custom cursor, negative control: catches missing source script, missing shell bundle, eager bundling, and missing CSS rules', () => {
  assert.ok(
    validatePageCursorWiring('pages/now.html', '<script src="/js/main.js"></script>', '<script src="/js/shell.bundle.js"></script>')
      .some((p) => p.includes('/js/components/custom-cursor.js'))
  );
  assert.ok(
    validatePageCursorWiring('pages/now.html', '<script src="/js/components/custom-cursor.js"></script>', '<script src="/js/main.js"></script>')
      .some((p) => p.includes('/js/shell.bundle.js'))
  );
  assert.ok(
    validateShellBundleCursor('const el = "cursor-follower"; load("/js/components/custom-cursor.js");', 'window.customCursor = {}; window.setCursorState = () => {};')
      .some((p) => p.includes('eagerly bundle'))
  );
  assert.ok(
    validateShellBundleCursor('console.log("no loader");', 'window.customCursor = {};')
      .length >= 2
  );
  assert.ok(
    validateCursorCssWiring('@import "components/buttons.css";', '.btn { display: flex; }')
      .length === 2
  );

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-pages-'));
  try {
    fs.writeFileSync(path.join(tmp, 'index.html'), '<html></html>');
    fs.mkdirSync(path.join(tmp, 'pages/sub'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'pages/new-page.html'), '<html></html>');
    fs.writeFileSync(path.join(tmp, 'pages/sub/nested.html'), '<html></html>');
    fs.writeFileSync(path.join(tmp, 'pages/readme.md'), '# ignore');
    assert.deepEqual(discoverShippedPages(tmp), ['index.html', 'pages/new-page.html', 'pages/sub/nested.html']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
