// Homepage inline <style> must not override light-mode --theme-primary or
// --hud-label tokens defined in css/base/theme.css, so homepage links and HUD
// labels inherit accessible --primary-800 (#1565c0, >= 4.5:1 WCAG AA) in light
// mode while dark mode keeps turquoise --accent-400 / --accent-300 tokens.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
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

// Three-valued evaluation of the color-scheme part of a media query.
// Unknown features (width, pointer, etc.) can be true or false; treating
// them as unknown prevents a mixed query from hiding a possible override.
const NO = 1, YES = 2, UNKNOWN = NO | YES;
function splitMedia(text, operator) {
  const parts = [];
  let depth = 0, start = 0;
  const tokens = /\(|\)|,|\band\b|\bor\b/g;
  let m;
  while ((m = tokens.exec(text))) {
    if (m[0] === '(') depth += 1;
    else if (m[0] === ')') depth -= 1;
    else if (!depth && m[0] === operator) {
      parts.push(text.slice(start, m.index).trim());
      start = tokens.lastIndex;
    }
  }
  return [...parts, text.slice(start).trim()];
}
function combineMedia(left, right, and) {
  let result = 0;
  for (const l of [NO, YES]) {
    for (const r of [NO, YES]) {
      if ((left & l) && (right & r)) {
        result |= (and ? l === YES && r === YES : l === YES || r === YES) ? YES : NO;
      }
    }
  }
  return result;
}
function mediaPossibility(text, scheme) {
  const q = stripComments(text).trim().toLowerCase();
  const alternatives = splitMedia(q, ',');
  if (alternatives.length > 1) return alternatives.map(x => mediaPossibility(x, scheme)).reduce((a, b) => combineMedia(a, b, false));
  if (/^not\s+/.test(q)) {
    const value = mediaPossibility(q.replace(/^not\s+/, ''), scheme);
    return ((value & YES) ? NO : 0) | ((value & NO) ? YES : 0);
  }
  if (/^only\s+/.test(q)) return mediaPossibility(q.replace(/^only\s+/, ''), scheme);
  for (const operator of ['or', 'and']) {
    const parts = splitMedia(q, operator);
    if (parts.length > 1) return parts.map(x => mediaPossibility(x, scheme)).reduce((a, b) => combineMedia(a, b, operator === 'and'));
  }
  const color = q.match(/^\(\s*prefers-color-scheme\s*:\s*(light|dark)\s*\)$/);
  if (color) return color[1] === scheme ? YES : NO;
  // Parenthesized groups can contain nested media conditions. Atomic non-color
  // features and media types remain unknown rather than falsely declaring light.
  if (q.startsWith('(') && q.endsWith(')') && /\bprefers-color-scheme\b/.test(q)) {
    return mediaPossibility(q.slice(1, -1), scheme);
  }
  return UNKNOWN;
}
function ruleMediaContext(rule) {
  const queries = [];
  for (let p = rule.parent; p; p = p.parent) {
    if (p.type === 'atrule' && p.name.toLowerCase() === 'media') queries.push(p.params);
  }
  return {
    hasColor: queries.some(q => /\bprefers-color-scheme\b/i.test(q)),
    mayMatch: scheme => queries.every(q => mediaPossibility(q, scheme) & YES),
  };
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
  const target = query.match(/^\(\s*prefers-color-scheme\s*:\s*(light|dark)\s*\)$/i);
  assert.ok(target, 'expected a color-scheme query');
  const scheme = target[1].toLowerCase();
  const other = scheme === 'light' ? 'dark' : 'light';
  const out = [];
  postcss.parse(text).walkRules(rule => {
    const context = ruleMediaContext(rule);
    if (context.hasColor && context.mayMatch(scheme) && !context.mayMatch(other)) out.push(rule.toString());
  });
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
  const violations = new Set();
  postcss.parse(inlineCss).walkRules(rule => {
    const selectors = rule.selectors.map(normalizeSelector);
    const context = ruleMediaContext(rule);
    const manualLight = selectors.some(sel => LIGHT_THEME_SELECTORS.includes(sel));
    const rootMayMatchLight = selectors.includes(':root') && context.mayMatch('light');
    const possibleLightMedia = context.hasColor && context.mayMatch('light');
    if (!manualLight && !rootMayMatchLight && !possibleLightMedia) return;
    for (const prop of ['--theme-primary', '--hud-label']) {
      if (rule.nodes.some(node => node.type === 'decl' && node.prop === prop)) violations.add(prop);
    }
  });
  return ['--theme-primary', '--hud-label'].filter(prop => violations.has(prop));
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

test('home theme tokens: media conditions respect negation, grouped alternatives and nested scopes', () => {
  const inline = (query, selector = ':root') => '<style>@media ' + query +
    ' { ' + selector + ' { --theme-primary: #00acc1; } }</style>';
  assert.deepEqual(findHomeLightTokenOverrides(inline('not (prefers-color-scheme: light)')), []);
  assert.deepEqual(findHomeLightTokenOverrides(inline('(prefers-color-scheme: dark) and (min-width: 600px)')), []);
  assert.deepEqual(findHomeLightTokenOverrides(inline('not (prefers-color-scheme: dark)')), ['--theme-primary']);
  assert.deepEqual(findHomeLightTokenOverrides(inline('(prefers-color-scheme: dark), (min-width: 600px)')), ['--theme-primary']);
  assert.deepEqual(findHomeLightTokenOverrides(inline('not (prefers-color-scheme: light)', 'html[data-theme="light"]')), ['--theme-primary']);
  assert.deepEqual(findHomeLightTokenOverrides('<style>@media (prefers-color-scheme: dark) { @media (min-width: 600px) { :root { --hud-label: #aaa; } } }</style>'), []);
  assert.match(mediaBlocksFor('@media not (prefers-color-scheme:light) { :root { --hud-label: var(--accent-300); } }', '(prefers-color-scheme: dark)'), /--hud-label/);
  assert.equal(mediaBlocksFor('@media not (prefers-color-scheme:light) { :root { --hud-label: var(--accent-300); } }', '(prefers-color-scheme: light)'), '');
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
