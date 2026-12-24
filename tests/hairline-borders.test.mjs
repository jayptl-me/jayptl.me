// Active UI borders stay hairline (<= 1px) across both light and dark themes,
// while preserving high-contrast accessibility overrides and reduced-motion rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const css = (rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

// Strip @media (prefers-contrast: more) blocks so high-contrast accessibility
// overrides are intentionally excluded from hairline checks.
function stripHighContrastBlocks(text) {
  let out = '';
  let i = 0;
  const marker = /@media\s*\(\s*prefers-contrast\s*:\s*more\s*\)\s*\{/g;
  let match;
  while ((match = marker.exec(text))) {
    out += text.slice(i, match.index);
    let depth = 1;
    let j = match.index + match[0].length;
    while (j < text.length && depth > 0) {
      if (text[j] === '{') depth++;
      else if (text[j] === '}') depth--;
      j++;
    }
    i = j;
    marker.lastIndex = j;
  }
  out += text.slice(i);
  return out;
}

// The declarations of every rule whose selector list contains `selector`.
function rulesFor(text, selector) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(text))) {
    const selectors = m[1].split(',').map((s) => s.trim());
    if (selectors.includes(selector)) out.push(m[2]);
  }
  return out;
}

// Extract numeric px border widths declared on `border*` properties.
function borderWidthsPx(decls) {
  const widths = [];
  for (const raw of decls.split(';')) {
    const decl = raw.trim();
    if (!decl) continue;
    const colon = decl.indexOf(':');
    if (colon < 0) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const val = decl.slice(colon + 1).trim();
    if (!/^border(?:-(?:top|right|bottom|left))?(?:-width)?$/.test(prop)) continue;
    for (const m of val.matchAll(/(\d*\.?\d+)px\b/g)) {
      widths.push(Number.parseFloat(m[1]));
    }
  }
  return widths;
}

export function isHairline(text, selector) {
  const decls = rulesFor(stripHighContrastBlocks(text), selector).join(';');
  const widths = borderWidthsPx(decls);
  return widths.length > 0 && widths.every((w) => w <= 1);
}

const ACTIVE_RULES = [
  ['css/pages/privacy.css', '.privacy-section h2'],
  ['css/pages/projects.css', '.feature-phone'],
  ['css/components/time-rail.css', '.time-rail-dot'],
  ['css/components/navbar.css', '.nav-status-dot'],
  ['css/components/navbar.css', 'html[data-theme="dark"] .nav-avatar'],
  ['css/components/navbar.css', ':root:not([data-theme="light"]) .nav-avatar'],
  ['css/components/navbar.css', 'html[data-theme="light"] .nav-avatar'],
];

test('borders: all seven active selectors declare hairline borders (<= 1px)', () => {
  const violations = ACTIVE_RULES
    .filter(([file, sel]) => !isHairline(css(file), sel))
    .map(([file, sel]) => `${file} ${sel}`);
  assert.deepEqual(violations, []);
});

test('borders: .nav-status-dot::after pulse inset matches the 1px border', () => {
  const decls = rulesFor(css('css/components/navbar.css'), '.nav-status-dot::after').join(';');
  assert.match(decls, /inset\s*:\s*-1px\b/);
  assert.doesNotMatch(decls, /inset\s*:\s*-2px\b/);
});

test('borders: custom-cursor preserves high-contrast and reduced-motion accessibility blocks', () => {
  const cursorCss = css('css/components/custom-cursor.css');
  assert.match(cursorCss, /@media\s*\(prefers-contrast:\s*more\)/);
  assert.match(cursorCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  for (const selector of ['.custom-cursor', '.cursor-ripple']) {
    const declarations = rulesFor(stripHighContrastBlocks(cursorCss), selector).join(';');
    assert.ok(borderWidthsPx(declarations).includes(2), selector + ' must retain its strong 2px border');
    assert.doesNotMatch(declarations, /border\s*:\s*1px\b/, selector + ' must not shrink to 1px');
  }
  assert.match(cursorCss, /@media\s*\(prefers-contrast:\s*more\)[\s\S]*?\.cursor-follower\s*\{[^}]*border:\s*2px\s+solid\s+var\(--theme-text\)/);

});

test('borders, negative control: a 2px or 1.5px border rule fails the hairline check', () => {
  assert.equal(isHairline('.x { border: 2px solid var(--sf-border); }', '.x'), false);
  assert.equal(isHairline('.x { border-bottom: 1.5px solid var(--theme-primary); }', '.x'), false);
  assert.equal(isHairline('.x { border: 1px solid var(--sf-border); }', '.x'), true);
});
