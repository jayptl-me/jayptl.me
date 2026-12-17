// Homepage inline <style> must not override light-mode --theme-primary or
// --hud-label tokens defined in css/base/theme.css, so homepage links and HUD
// labels inherit accessible --primary-800 (#1565c0, >= 4.5:1 WCAG AA) in light
// mode while dark mode keeps turquoise --accent-400 / --accent-300 tokens.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '');
const readText = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

export function extractInlineStyles(html) {
  const blocks = [];
  const re = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  let m;
  while ((m = re.exec(html))) {
    blocks.push(stripComments(m[1]));
  }
  return blocks.join('\n');
}

function normalizeSelector(sel) {
  return sel
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/'/g, '"')
    .replace(/\s*=\s*/g, '=');
}

function normalizeMediaQuery(query) {
  return stripComments(query)
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\s*([:()])\s*/g, '$1')
    .trim();
}

export function rulesFor(text, selector) {
  const clean = stripComments(text);
  const targets = (Array.isArray(selector) ? selector : [selector]).map(normalizeSelector);
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(clean))) {
    const sels = m[1].split(',').map(normalizeSelector);
    if (sels.some((s) => targets.includes(s))) {
      out.push(m[2]);
    }
  }
  return out;
}

export function mediaBlocksFor(text, query) {
  const clean = stripComments(text);
  const target = normalizeMediaQuery(query);
  const out = [];
  const re = /@media\b([^{]*)\{/gi;
  let m;
  while ((m = re.exec(clean))) {
    const open = m.index + m[0].length - 1;
    let depth = 1;
    let pos = open + 1;
    while (pos < clean.length && depth > 0) {
      if (clean[pos] === '{') depth += 1;
      else if (clean[pos] === '}') depth -= 1;
      pos += 1;
    }
    if (normalizeMediaQuery(m[1]).includes(target)) {
      out.push(clean.slice(open + 1, pos - 1));
    }
    re.lastIndex = pos;
  }
  return out.join('\n');
}

const LIGHT_THEME_SELECTORS = [
  'html[data-theme="light"]',
  ':root[data-theme="light"]',
  '[data-theme="light"]',
];

const DARK_THEME_SELECTORS = [
  'html[data-theme="dark"]',
  ':root[data-theme="dark"]',
  '[data-theme="dark"]',
];

export function findHomeLightTokenOverrides(html) {
  const inlineCss = extractInlineStyles(html);
  const lightDecls = [
    ...rulesFor(inlineCss, [':root', ...LIGHT_THEME_SELECTORS]),
    mediaBlocksFor(inlineCss, '(prefers-color-scheme: light)'),
  ].join(';');

  const violations = [];
  if (/--theme-primary\s*:/.test(lightDecls)) violations.push('--theme-primary');
  if (/--hud-label\s*:/.test(lightDecls)) violations.push('--hud-label');
  return violations;
}

export function hasManualLightPrimary800(html) {
  const inlineCss = extractInlineStyles(html);
  const manualLight = rulesFor(inlineCss, LIGHT_THEME_SELECTORS).join(';');
  return /--primary-800\s*:\s*#1565c0\b/i.test(manualLight);
}

export function validateThemeLightBindings(themeCss) {
  const clean = stripComments(themeCss);
  const rootDecls = rulesFor(clean, ':root').join(';');
  const lightDecls = rulesFor(clean, LIGHT_THEME_SELECTORS).join(';');
  const missing = [];

  if (!/--theme-primary\s*:\s*var\(--primary-800\)/.test(rootDecls)) {
    missing.push(':root --theme-primary');
  }
  if (!/--hud-label\s*:\s*var\(--primary-800\)/.test(rootDecls)) {
    missing.push(':root --hud-label');
  }
  if (!/--theme-primary\s*:\s*var\(--primary-800\)/.test(lightDecls)) {
    missing.push('light --theme-primary');
  }
  if (!/--hud-label\s*:\s*var\(--primary-800\)/.test(lightDecls)) {
    missing.push('light --hud-label');
  }
  return missing;
}

export function validateThemeDarkBindings(themeCss) {
  const clean = stripComments(themeCss);
  const manualDark = rulesFor(clean, DARK_THEME_SELECTORS).join(';');
  const mediaDark = mediaBlocksFor(clean, '(prefers-color-scheme: dark)');
  const missing = [];

  if (!/--theme-primary\s*:\s*var\(--accent-400\)/.test(manualDark)) {
    missing.push('dark --theme-primary');
  }
  if (!/--hud-label\s*:\s*var\(--accent-300\)/.test(manualDark)) {
    missing.push('dark --hud-label');
  }
  if (!/--theme-primary\s*:\s*var\(--accent-400\)/.test(mediaDark)) {
    missing.push('@media dark --theme-primary');
  }
  if (!/--hud-label\s*:\s*var\(--accent-300\)/.test(mediaDark)) {
    missing.push('@media dark --hud-label');
  }
  return missing;
}

test('home theme tokens: index.html inline <style> does not override --theme-primary or --hud-label in light-mode rules', () => {
  const html = readText('index.html');
  assert.ok(extractInlineStyles(html).length > 0, 'expected inline <style> block in index.html');
  assert.deepEqual(findHomeLightTokenOverrides(html), []);
});

test('home theme tokens: index.html manual light override still restores --primary-800: #1565c0', () => {
  assert.equal(hasManualLightPrimary800(readText('index.html')), true);
});

test('home theme tokens: css/base/theme.css keeps var(--primary-800) for light mode', () => {
  assert.deepEqual(validateThemeLightBindings(readText('css/base/theme.css')), []);
});

test('home theme tokens: css/base/theme.css keeps var(--accent-400) and var(--accent-300) for dark mode', () => {
  assert.deepEqual(validateThemeDarkBindings(readText('css/base/theme.css')), []);
});

test('home theme tokens, negative control: catches unspaced media queries, single-quoted attributes, and :root[data-theme="light"] overrides', () => {
  assert.deepEqual(
    findHomeLightTokenOverrides('<style>@media (prefers-color-scheme:light) { :root { --theme-primary: #00acc1; } }</style>'),
    ['--theme-primary']
  );
  assert.deepEqual(
    findHomeLightTokenOverrides("<style>html[data-theme='light'] { --hud-label: #00acc1; }</style>"),
    ['--hud-label']
  );
  assert.deepEqual(
    findHomeLightTokenOverrides('<style>:root[data-theme="light"] { --theme-primary: #00acc1; --hud-label: #00acc1; }</style>'),
    ['--theme-primary', '--hud-label']
  );
  assert.equal(
    hasManualLightPrimary800('<style>html[data-theme="light"] { --primary-800: #00acc1; }</style>'),
    false
  );
});

test('home theme tokens, negative control: catches missing light and dark token bindings in theme.css', () => {
  const badLight = `
    :root { --theme-primary: var(--primary-800); }
    html[data-theme="light"] { --hud-label: var(--primary-800); }
  `;
  assert.deepEqual(validateThemeLightBindings(badLight), [':root --hud-label', 'light --theme-primary']);

  const badDark = `
    html[data-theme="dark"] { --theme-primary: var(--accent-400); }
    @media (prefers-color-scheme:dark) { :root { --hud-label: var(--accent-300); } }
  `;
  assert.deepEqual(validateThemeDarkBindings(badDark), ['dark --hud-label', '@media dark --theme-primary']);
});
