// Guards for the typography token migration: centralized --text-* and
// --text-fluid-* tokens in css/base/variables.css, 12px minimum floor,
// no raw clamp() outside variables.css, and a LEGACY ratchet matching
// tests/ui-system.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function walk(dir, ext, out = []) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name).replace(/\\/g, '/');
    if (entry.isDirectory()) walk(rel, ext, out);
    else if (rel.endsWith(ext)) out.push(rel);
  }
  return out.sort();
}

// Ratchet: stylesheets with remaining hardcoded px/rem font-size literals.
// A count may only go down; once a file reaches zero, delete its line.
const LEGACY = {};

// Allowlisted contextual/print/art exceptions (Requirement 3):
const PRINT_PT_ALLOWLIST = new Set(['css/pages/resume.css']);
const CONTEXTUAL_EM_ALLOWLIST = new Set([
  'css/base/typography.css',
  'css/pages/case-study.css',
  'css/pages/privacy.css',
  'css/pages/about.css',
  'css/components/footer-landscape.css',
]);
const CQW_ART_ALLOWLIST = new Set(['css/components/footer-landscape.css']);

const ALLOWED_TOKENS = /^(?:var\(--text-[a-z0-9-]+\)|var\(--pill-font\)|inherit|initial|unset)(?:\s*!important)?$/i;

function toPx(val) {
  const m = val.match(/^([0-9]*\.?[0-9]+)(px|rem)$/i);
  if (!m) return null;
  const num = Number(m[1]);
  return m[2].toLowerCase() === 'rem' ? num * 16 : num;
}

/**
 * Scan a CSS string for font-size declarations, tracking whether each
 * declaration sits inside a `@media print` block.
 */
function inspectFontSizes(file, rawCss) {
  const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const sub12 = [];
  const rawClamps = [];
  const offScale = [];

  let depth = 0;
  let printDepth = null;
  let i = 0;

  while (i < css.length) {
    if (css.startsWith('@media', i)) {
      const braceIdx = css.indexOf('{', i);
      if (braceIdx !== -1) {
        const prelude = css.slice(i, braceIdx);
        depth++;
        if (/\bprint\b/i.test(prelude) && printDepth === null) {
          printDepth = depth;
        }
        i = braceIdx + 1;
        continue;
      }
    }

    const ch = css[i];
    if (ch === '{') {
      depth++;
      i++;
      continue;
    }
    if (ch === '}') {
      if (printDepth !== null && depth === printDepth) {
        printDepth = null;
      }
      depth = Math.max(0, depth - 1);
      i++;
      continue;
    }

    if (
      (css[i] === 'f' || css[i] === 'F') &&
      /^font-size\s*:/i.test(css.slice(i, i + 16))
    ) {
      // Ensure we are at a declaration boundary (not inside a custom property like --foo-font-size)
      const prev = i > 0 ? css[i - 1] : '';
      if (/[a-z0-9_-]/i.test(prev)) {
        i++;
        continue;
      }
      const colonIdx = css.indexOf(':', i);
      let endIdx = colonIdx + 1;
      let parenDepth = 0;
      while (endIdx < css.length) {
        const c = css[endIdx];
        if (c === '(') parenDepth++;
        else if (c === ')') parenDepth = Math.max(0, parenDepth - 1);
        else if (parenDepth === 0 && (c === ';' || c === '}')) break;
        endIdx++;
      }
      const value = css.slice(colonIdx + 1, endIdx).trim();
      const inPrint = printDepth !== null;
      const cleanVal = value.replace(/\s*!important$/i, '').trim();

      if (ALLOWED_TOKENS.test(value)) {
        // Valid token or CSS keyword
      } else if (inPrint && PRINT_PT_ALLOWLIST.has(file) && /^[0-9]*\.?[0-9]+pt$/i.test(cleanVal)) {
        // Allowlisted @media print pt rule in resume.css
      } else if (CONTEXTUAL_EM_ALLOWLIST.has(file) && /^[0-9]*\.?[0-9]+em$/i.test(cleanVal)) {
        // Allowlisted contextual em rule
      } else if (CQW_ART_ALLOWLIST.has(file) && /^[0-9]*\.?[0-9]+cqw$/i.test(cleanVal)) {
        // Allowlisted container-query ASCII art rule
      } else if (/clamp\s*\(/i.test(cleanVal)) {
        rawClamps.push(value);
      } else {
        const px = toPx(cleanVal);
        if (px !== null && px < 12) {
          sub12.push(value);
        }
        offScale.push(value);
      }

      i = endIdx;
      continue;
    }
    i++;
  }

  return { sub12, rawClamps, offScale };
}

test('type scale: variables.css defines all 10 static tokens and fluid display tokens >= 12px', () => {
  const vars = src('css/base/variables.css').replace(/\/\*[\s\S]*?\*\//g, '');

  const staticTokens = [
    '--text-xs',
    '--text-sm',
    '--text-base',
    '--text-lg',
    '--text-xl',
    '--text-2xl',
    '--text-3xl',
    '--text-4xl',
    '--text-5xl',
    '--text-6xl',
  ];
  for (const token of staticTokens) {
    const m = vars.match(new RegExp(`${token}\\s*:\\s*([^;]+);`));
    assert.ok(m, `missing static token ${token} in css/base/variables.css`);
    const px = toPx(m[1].trim());
    assert.ok(px !== null && px >= 12, `${token} must be >= 12px, got ${m[1].trim()}`);
  }

  const fluidTokens = [
    '--text-fluid-hero',
    '--text-fluid-title',
    '--text-fluid-section',
    '--text-fluid-subtitle',
    '--text-fluid-mono',
    '--text-fluid-display',
  ];
  for (const token of fluidTokens) {
    const m = vars.match(new RegExp(`${token}\\s*:\\s*clamp\\(([^,]+),([^,]+),([^;]+)\\);`));
    assert.ok(m, `missing fluid token ${token} in css/base/variables.css`);
    const minBound = m[1].trim();
    const minIsToken = /^var\(--text-[a-z0-9-]+\)$/.test(minBound);
    const minPx = toPx(minBound);
    assert.ok(
      minIsToken || (minPx !== null && minPx >= 12),
      `${token} min bound must be a --text-* token or >= 12px, got ${minBound}`,
    );
  }
});

test('type scale: stylesheets use tokens, no sub-12px rules, no raw clamp(), legacy counts only go down', () => {
  const sub12Problems = [];
  const clampProblems = [];
  const legacyProblems = [];

  for (const file of walk('css', '.css')) {
    if (file === 'css/base/variables.css') continue;
    const { sub12, rawClamps, offScale } = inspectFontSizes(file, src(file));
    if (sub12.length > 0) {
      sub12Problems.push(`${file}: sub-12px font-size (${sub12.join(', ')})`);
    }
    if (rawClamps.length > 0) {
      clampProblems.push(`${file}: raw clamp() outside variables.css (${rawClamps.join(', ')})`);
    }
    const allowed = LEGACY[file] || 0;
    if (offScale.length > allowed) {
      legacyProblems.push(`${file}: ${offScale.length} off-scale font-size rules (allowed ${allowed}): ${offScale.join(', ')}`);
    }
  }

  assert.deepEqual(sub12Problems, []);
  assert.deepEqual(clampProblems, []);
  assert.deepEqual(legacyProblems, []);
});

test('type scale: the LEGACY ratchet list has no stale entries', () => {
  for (const [file, allowed] of Object.entries(LEGACY)) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} no longer exists, drop it`);
    const { offScale } = inspectFontSizes(file, src(file));
    assert.ok(offScale.length <= allowed, `${file} grew to ${offScale.length}`);
    assert.ok(offScale.length > 0, `${file} is fully on tokens now, delete its line from LEGACY`);
  }
});

test('type scale: negative control catches sub-12px, raw clamp(), and hardcoded literals', () => {
  const sample = `
    .tiny { font-size: 10px; }
    .small { font-size: 0.6875rem; }
    .fluid { font-size: clamp(1rem, 3vw, 2rem); }
    .hardcoded { font-size: 1rem; }
    .ok { font-size: var(--text-xs); }
  `;
  const res = inspectFontSizes('css/components/fake.css', sample);
  assert.deepEqual(res.sub12, ['10px', '0.6875rem']);
  assert.deepEqual(res.rawClamps, ['clamp(1rem, 3vw, 2rem)']);
  assert.deepEqual(res.offScale, ['10px', '0.6875rem', '1rem']);

  const printSample = `@media print { .resume-page { font-size: 10.5pt; } }`;
  const printRes = inspectFontSizes('css/pages/resume.css', printSample);
  assert.deepEqual(printRes, { sub12: [], rawClamps: [], offScale: [] });
});
