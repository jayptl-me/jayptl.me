// Custom cursor coverage: every shipped HTML page must load the global
// custom cursor (JS + CSS) so no page is left with `cursor: none` and no
// replacement cursor. Runs against dist/ (built output).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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

// Every user-facing HTML page shipped to production. Preview fixtures,
// google verification file, and markdown companions are intentionally excluded.
const PAGES = [
  'index.html',
  'pages/about.html',
  'pages/resume.html',
  'pages/privacy.html',
  'pages/design-system.html',
  'pages/projects/index.html',
  'pages/projects/aviz-health.html',
  'pages/projects/swalook.html',
  'pages/projects/genuinest.html',
  'pages/projects/vini-tini.html',
  'pages/404.html',
  'pages/500.html',
];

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
  assert.ok(
    source.includes('components/custom-cursor.css'),
    'source css/main.css must import components/custom-cursor.css'
  );
  const built = read('css/main.css');
  assert.match(built, /\.custom-cursor\b/, 'built css/main.css must contain the cursor rules');
});

test('every page wires custom-cursor.js and lazy-loads it through the built shell bundle', () => {
  // Source HTML pages keep individual <script defer> tags for local dev/tests;
  // built HTML pages load /js/shell.bundle.js, which lazy-loads
  // /js/components/custom-cursor.js on first fine-pointer mousemove.
  assert.ok(PAGES.length >= 12, 'page list must stay comprehensive');
  const bundlePath = path.join(dist, 'js/shell.bundle.js');
  assert.ok(fs.existsSync(bundlePath), 'dist/js/shell.bundle.js must exist');
  const bundle = read('js/shell.bundle.js');
  assert.match(
    bundle,
    /custom-cursor\.js/,
    'built dist/js/shell.bundle.js must carry the lazy loader for custom-cursor.js'
  );
  assert.doesNotMatch(
    bundle,
    /cursor-follower/,
    'built dist/js/shell.bundle.js must not eagerly bundle custom-cursor.js'
  );
  const cursorAsset = read('js/components/custom-cursor.js');
  assert.match(cursorAsset, /\bcustomCursor\b/, 'dist/js/components/custom-cursor.js must expose customCursor');
  assert.match(cursorAsset, /\bsetCursorState\b/, 'dist/js/components/custom-cursor.js must expose setCursorState');

  for (const page of PAGES) {
    const sourceHtml = fs.readFileSync(path.join(root, page), 'utf8');
    assert.ok(
      sourceHtml.includes('/js/components/custom-cursor.js'),
      `source ${page} must include /js/components/custom-cursor.js`
    );
    assert.ok(fs.existsSync(path.join(dist, page)), `${page} must be shipped in dist/`);
    const builtHtml = read(page);
    assert.ok(
      builtHtml.includes('/js/shell.bundle.js'),
      `built ${page} must load /js/shell.bundle.js`
    );
  }
});
