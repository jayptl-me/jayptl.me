// Keyboard users can see where they are: every control a visitor can tab to
// shows a solid --sf-accent focus ring (2px solid var(--sf-accent)).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';
import postcss from 'postcss';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const css = (rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

// Recursively collect all .css files under a directory, returning posix-style relative paths.
function listCssFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listCssFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.css')) {
      out.push(path.relative(root, full).split(path.sep).join('/'));
    }
  }
  return out.sort();
}

// Extract leaf CSS rules as { selectors: string[], decls: string }.
function parseRules(text) {
  const out = [];
  postcss.parse(text).walkRules((rule) => {
    out.push({ selectors: rule.selectors, decls: rule.nodes.map((node) => node.toString()).join(';') });
  });
  return out;
}

// The declarations of every rule whose selector list contains `selector`.
function rulesFor(text, selector) {
  return parseRules(text)
    .filter((r) => r.selectors.includes(selector))
    .map((r) => r.decls);
}

export function ringed(text, selector, offset = '3px') {
  const decls = rulesFor(text, selector).join(';');
  const hasOutline = /outline\s*:\s*2px solid var\(--sf-accent\)/.test(decls);
  const hasOffset = new RegExp(`outline-offset\\s*:\\s*${offset}\\b`).test(decls);
  return hasOutline && hasOffset;
}

const OUTLINE_REMOVAL_RE = /\boutline\s*:\s*(none|0(?:px)?)\b/i;
const SOLID_OUTLINE_RE = /\boutline\s*:\s*[2-9](?:\.\d+)?px\s+solid\s+var\(--sf-accent\)\s*(?:!important\s*)?(?:;|$)/i;

// True when a selector actively targets :focus or :focus-visible (and is NOT
// merely :not(:focus) or mouse-only :focus:not(:focus-visible)).
function targetsKeyboardFocus(selector) {
  const stripped = selector
    .replace(/:focus:not\(:focus-visible\)|:not\(:focus-visible\):focus/g, '')
    .replace(/:not\([^)]*:focus[^)]*\)/g, '');
  return /:focus(?:-visible)?(?![-\w])/.test(stripped);
}

// Container-delegated focus rings: inner link suppresses its own outline only
// because its enclosing container paints `outline: 2px solid var(--sf-accent)`
// on :focus-within. Each entry is verified against the stylesheet itself.
const DELEGATED_FOCUS_PARENTS = new Map([
  ['css/pages/projects.css::.case-card-link:focus-visible', '.case-card:focus-within'],
]);

export function findOutlineViolations(text, fileRel = '<inline>') {
  const rules = parseRules(text);
  const violations = [];

  for (const rule of rules) {
    if (!OUTLINE_REMOVAL_RE.test(rule.decls)) continue;
    for (const sel of rule.selectors) {
      if (!targetsKeyboardFocus(sel)) continue;

      // If this rule itself declares a solid outline after removal, allow it.
      if (SOLID_OUTLINE_RE.test(rule.decls)) continue;

      // Check for a verified container-delegated :focus-within solid ring.
      const delegatedParent = DELEGATED_FOCUS_PARENTS.get(`${fileRel}::${sel}`);
      if (delegatedParent && ringed(text, delegatedParent)) continue;

      violations.push(`${fileRel} ${sel}`);
    }
  }
  return violations;
}

const CASES = [
  ['css/components/audio-toggle.css', '.audio-toggle:focus-visible'],
  ['css/components/theme-toggle.css', '.theme-toggle:focus-visible'],
  ['css/components/command-deck.css', '.deck-search:focus-within'],
  ['css/pages/case-study.css', '.case-body pre:focus-visible'],
  ['css/components/navbar.css', '.nav-identity:focus-visible'],
  ['css/components/navbar.css', '.nav-rail-link:focus-visible'],
  ['css/components/navbar.css', '.nav-cta-btn:focus-visible'],
  ['css/components/navbar.css', '.nav-toggle:focus-visible'],
  ['css/components/navbar.css', '.mobile-rail-link:focus-visible'],
];

const UNIFIED_3PX_CASES = [
  ['css/components/navbar.css', '.nav-identity:focus-visible'],
  ['css/components/navbar.css', '.nav-rail-link:focus-visible'],
  ['css/components/navbar.css', '.nav-cta-btn:focus-visible'],
  ['css/components/navbar.css', '.nav-toggle:focus-visible'],
  ['css/components/navbar.css', '.mobile-rail-link:focus-visible'],
  ['css/components/scroll-reveal.css', '.stepper-dot:focus-visible'],
  ['css/components/scroll-reveal.css', '.stepper-dot.active:focus-visible'],
  ['css/components/consent-banner.css', '.consent-btn-accept:focus-visible'],
  ['css/components/consent-banner.css', '.consent-btn-decline:focus-visible'],
  ['css/components/consent-banner.css', '.consent-btn-settings:focus-visible'],
  ['css/components/consent-banner.css', '.consent-banner-close:focus-visible'],
  ['css/components/consent-banner.css', '.consent-settings-toggle:focus-visible'],
  ['css/components/consent-banner.css', '.consent-settings-dialog-close:focus-visible'],
];

const UNIFIED_2PX_CASES = [
  ['css/components/forms.css', '.form-input:focus-visible'],
  ['css/components/forms.css', '.form-textarea:focus-visible'],
  ['css/components/forms.css', '.form-select:focus-visible'],
  ['css/components/forms.css', '.form-input-glass:focus-visible'],
  ['css/components/forms.css', '.form-textarea-glass:focus-visible'],
  ['css/components/forms.css', '.form-select-glass:focus-visible'],
  ['css/components/forms.css', '.checkbox input:focus-visible~.checkbox-mark'],
  ['css/components/forms.css', '.radio input:focus-visible~.radio-mark'],
  ['css/components/forms.css', '.toggle input:focus-visible~.toggle-track'],
];

test('focus: the sound toggle, theme toggle, deck search, navbar controls and case-study code blocks show the pill ring', () => {
  const missing = CASES.filter(([f, sel]) => !ringed(css(f), sel)).map(([f, sel]) => `${f} ${sel}`);
  assert.deepEqual(missing, []);
});

test('focus: navbar, stepper, consent, and form controls show the unified --sf-accent ring', () => {
  const missing3 = UNIFIED_3PX_CASES
    .filter(([f, sel]) => !ringed(css(f), sel, '3px'))
    .map(([f, sel]) => `${f} ${sel}`);
  const missing2 = UNIFIED_2PX_CASES
    .filter(([f, sel]) => !ringed(css(f), sel, '2px'))
    .map(([f, sel]) => `${f} ${sel}`);
  assert.deepEqual([...missing3, ...missing2], []);
});

test('focus: no keyboard focus state removes the outline without a ring', () => {
  const bad = CASES.filter(([f, sel]) => rulesFor(css(f), sel).some((d) => /outline\s*:\s*(none|0)\b/.test(d)));
  assert.deepEqual(bad.map(([f, s]) => `${f} ${s}`), []);
});

test('focus: no stylesheet under css/ suppresses outline on :focus or :focus-visible without a compliant ring', () => {
  const files = listCssFiles(path.join(root, 'css'));
  assert.ok(files.length > 0, 'expected stylesheets under css/');
  const violations = files.flatMap((rel) => findOutlineViolations(css(rel), rel));
  assert.deepEqual(violations, []);
});

test('focus: scroll-reveal.css does not strip outlines on .glass-nav focus selectors', () => {
  const text = css('css/components/scroll-reveal.css');
  const re = /([^{}]+)\{([^{}]*)\}/g;
  const offenders = [];
  let m;
  while ((m = re.exec(text))) {
    const selectors = m[1].split(',').map((s) => s.trim());
    const decls = m[2];
    const hasGlassNavFocus = selectors.some((s) => s.includes('.glass-nav') && s.includes(':focus'));
    if (hasGlassNavFocus && /outline\s*:\s*(none|0)\b/.test(decls)) {
      offenders.push(selectors.join(', '));
    }
  }
  assert.deepEqual(offenders, []);
});

test('focus: navbar.css delegates #themeToggle focus ring to theme-toggle.css', () => {
  const text = css('css/components/navbar.css');
  assert.deepEqual(rulesFor(text, '.glass-nav .theme-toggle:focus-visible'), []);
});

test('focus: theme.css defines high-contrast dark-mode --theme-accent in both manual and OS dark themes', () => {
  const text = css('css/base/theme.css');
  const darkManual = /html\[data-theme="dark"\]\s*\{[^}]*--theme-accent\s*:\s*var\(--accent-300\)/.test(text);
  const darkMedia = /@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)\s*\{\s*:root\s*\{[^}]*--theme-accent\s*:\s*var\(--accent-300\)/.test(text);
  assert.equal(darkManual, true, 'html[data-theme="dark"] defines --theme-accent: var(--accent-300)');
  assert.equal(darkMedia, true, '@media (prefers-color-scheme: dark) defines --theme-accent: var(--accent-300)');
});

test('focus, negative control: an outline:none focus rule is caught', () => {
  assert.deepEqual(findOutlineViolations('.has-gel:is(.a, .b):focus-visible { outline: none; }', 'test.css'), ['test.css .has-gel:is(.a, .b):focus-visible']);
  assert.deepEqual(findOutlineViolations('.x:focus { outline: none; outline: 2px solid transparent; }', 'test.css'), ['test.css .x:focus']);
  assert.deepEqual(findOutlineViolations('.x:not(:focus-visible):focus { outline: none; }', 'test.css'), []);
  assert.equal(ringed('.x:focus-visible { transform: scale(1.08); outline: none; }', '.x:focus-visible'), false);
  assert.equal(ringed('.x:focus-visible { outline: 2px solid var(--sf-accent); outline-offset: 3px; }', '.x:focus-visible'), true);
  assert.deepEqual(
    findOutlineViolations('.btn:focus { outline: none; }', 'test.css'),
    ['test.css .btn:focus'],
  );
  assert.deepEqual(
    findOutlineViolations('.btn:focus-visible { outline: 0; box-shadow: 0 0 0 3px rgba(0, 0, 0, 0.2); }', 'test.css'),
    ['test.css .btn:focus-visible'],
  );
  assert.deepEqual(
    findOutlineViolations(
      '.btn:focus:not(:focus-visible) { outline: none; } .btn:focus-visible { outline: 2px solid var(--sf-accent); outline-offset: 3px; }',
      'test.css',
    ),
    [],
  );
});

test('focus: Aviz Health scrollable code block is keyboard focusable with region semantics', () => {
  const html = fs.readFileSync(path.join(root, 'pages/projects/aviz-health.html'), 'utf8');
  const win = new Window();
  try {
    win.document.body.innerHTML = html;
    const pre = win.document.querySelector('#cs-04 > pre');
    assert.ok(pre, '#cs-04 > pre exists in pages/projects/aviz-health.html');
    assert.equal(pre.getAttribute('tabindex'), '0');
    assert.equal(pre.getAttribute('role'), 'region');
    const label = pre.getAttribute('aria-label');
    assert.ok(label && label.trim().length > 0, '#cs-04 > pre has a non-empty aria-label');
  } finally {
    win.close();
  }
});
