// Ratchet guard for CSS color tokens: all UI colors outside the four base
// token sheets must come from committed design tokens in variables.css,
// theme.css, or surface.css. Modelled on tests/ui-system.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function walk(dir, ext, out = []) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(rel, ext, out);
    else if (rel.endsWith(ext)) out.push(rel);
  }
  return out;
}

// Base token definition sheets that own raw palette values.
const EXEMPT_FILES = new Set([
  'css/base/variables.css',
  'css/base/theme.css',
  'css/components/surface.css',
  'css/base/consistency.css'
]);

// Ratchet: stylesheets with legacy raw color literals. Counts may only go
// down; each migration phase brings its files to zero and deletes the entry.
const LEGACY = {
  'css/components/api-status.css': 7,
  'css/components/audio-toggle.css': 21,
  'css/components/buttons.css': 6,
  'css/components/consent-banner.css': 24,
  'css/components/custom-scrollbar.css': 16,
  'css/components/gel.css': 56,
  'css/components/hud.css': 6,
  'css/components/navbar.css': 157,
  'css/components/overlap-deck.css': 20,
  'css/components/page-transition.css': 1,
  'css/components/pointer-play.css': 4,
  'css/components/resume-sheet.css': 4,
  'css/components/scroll-reveal.css': 24,
  'css/components/scroll-stack.css': 20,
  'css/components/ship-status.css': 9,
  'css/components/stretch-rail.css': 13,
  'css/pages/home.css': 1,
  'css/utilities/cursor.css': 3,
  'css/utilities/icons.css': 32
};

function stripMediaPrint(css) {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const idx = css.indexOf('@media print', i);
    if (idx === -1) {
      out += css.slice(i);
      break;
    }
    out += css.slice(i, idx);
    const open = css.indexOf('{', idx);
    if (open === -1) break;
    let depth = 1;
    let j = open + 1;
    while (j < css.length && depth > 0) {
      if (css[j] === '{') depth++;
      else if (css[j] === '}') depth--;
      j++;
    }
    i = j;
  }
  return out;
}

export function findRawColorLiterals(css, file = '') {
  let clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  clean = stripMediaPrint(clean);

  // Exempt the 14-color risograph artwork palette in footer-landscape.css.
  if (file === 'css/components/footer-landscape.css') {
    clean = clean.replace(/--print-[a-z0-9-]+\s*:[^;]+;/gi, '');
  }

  // Exempt CSS mask alpha stops (mask / -webkit-mask / mask-image / -webkit-mask-image).
  clean = clean.replace(/(?:-webkit-)?mask(?:-image)?\s*:[^;]+;/gi, '');

  const hits = [];
  for (const m of clean.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
    hits.push(m[0]);
  }
  for (const m of clean.matchAll(/\brgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*[^)]+)?\)/gi)) {
    const r = Number(m[1]);
    const g = Number(m[2]);
    const b = Number(m[3]);
    // Pure neutral grayscale (black/white/gray) shadows and overlays are allowed.
    if (!(r === g && g === b)) {
      hits.push(m[0]);
    }
  }
  return hits;
}

test('color tokens: non-token stylesheets add no raw hex or non-neutral rgb/rgba literals', () => {
  const problems = [];
  for (const file of walk('css', '.css').sort()) {
    if (EXEMPT_FILES.has(file)) continue;
    const hits = findRawColorLiterals(src(file), file);
    const allowed = LEGACY[file] || 0;
    if (hits.length > allowed) {
      problems.push(`${file}: ${hits.length} raw color literals (allowed ${allowed})`);
    }
  }
  assert.deepEqual(problems, []);
});

test('color tokens: the ratchet list has no stale or zero entries', () => {
  for (const [file, allowed] of Object.entries(LEGACY)) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} no longer exists, drop it`);
    const n = findRawColorLiterals(src(file), file).length;
    assert.ok(n <= allowed, `${file} grew to ${n} (allowed ${allowed})`);
    assert.ok(n > 0, `${file} is fully tokenized now, delete its line from LEGACY`);
  }
});

test('color tokens: detector catches raw hex and non-neutral rgb/rgba while allowing exemptions', () => {
  assert.deepEqual(findRawColorLiterals('.a { color: #2196f3; }'), ['#2196f3']);
  assert.deepEqual(findRawColorLiterals('.a { background: rgba(33, 150, 243, 0.2); }'), ['rgba(33, 150, 243, 0.2)']);
  assert.deepEqual(findRawColorLiterals('.a { box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12); }'), []);
  assert.deepEqual(findRawColorLiterals('.a { mask-image: linear-gradient(#000, rgba(0, 0, 0, 0)); }'), []);
  assert.deepEqual(findRawColorLiterals('@media print { .a { color: #123456; } }'), []);
  assert.deepEqual(
    findRawColorLiterals(':root { --print-sky: #7ec8e3; }', 'css/components/footer-landscape.css'),
    []
  );
});
