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
    out.push({
      selectors: rule.selectors,
      decls: rule.nodes.map((node) => node.toString()).join(';'),
      declarations: rule.nodes.filter(node => node.type === 'decl'),
    });
  });
  return out;
}

// The declarations of every rule whose selector list contains `selector`.
function rulesFor(text, selector) {
  return parseRules(text)
    .filter((r) => r.selectors.includes(selector))
    .map((r) => r.decls);
}

// CSS length tokens, including absolute, font, viewport and container units.
// Unitless zero is also a valid length. Do not accept a zero percentage or
// arbitrary suffix as a CSS outline length.
const lengthUnit = /^(?:px|cm|mm|q|in|pc|pt|em|rem|ex|rex|ch|rch|cap|rcap|ic|ric|lh|rlh|[sld]?v(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max))$/i;
function cssLength(value) {
  const match = value.match(/^([+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?)([a-z]*)$/i);
  if (!match) return null;
  const number = Number(match[1]);
  const unit = match[2].toLowerCase();
  return Number.isFinite(number) && (lengthUnit.test(unit) || (!unit && number === 0))
    ? { number, unit } : null;
}
function accentColor(value) {
  // The CSS function name is case-insensitive, the custom property is not.
  return /^[vV][aA][rR]\(\s*--sf-accent\s*\)$/.test(value);
}
function compliantWidth(value) {
  const length = cssLength(value || '');
  return length?.unit === 'px' && length.number >= 2;
}
function visibleShorthand(value) {
  // CSS outline components can appear in any order. Require exactly one
  // width, one solid style and the design token; no duplicate or unknown
  // components can prove a valid ring.
  const tokens = postcss.list.space(value);
  if (tokens.length !== 3) return null;
  const width = tokens.filter(compliantWidth);
  const style = tokens.filter(token => token.toLowerCase() === 'solid');
  const color = tokens.filter(accentColor);
  if (width.length !== 1 || style.length !== 1 || color.length !== 1) return null;
  return { width: width[0], style: 'solid', color: 'var(--sf-accent)' };
}

// Evaluate the effective outline declaration at equal selector specificity.
// Each shorthand resets its three longhands; importance wins before order.
// Unknown shorthand values fail closed rather than proving a visible ring.
function outlineState(declarations) {
  const state = new Map();
  function put(prop, value, important) {
    if (!state.get(prop)?.important || important) state.set(prop, { value, important });
  }
  for (const decl of declarations) {
    const prop = decl.prop.toLowerCase();
    const value = decl.value.trim().replace(/\s+/g, ' ');
    if (prop === 'outline') {
      const compliant = visibleShorthand(value);
      put('outline-width', compliant?.width ?? '', decl.important);
      put('outline-style', compliant?.style ?? '', decl.important);
      put('outline-color', compliant?.color ?? '', decl.important);
    } else if (['outline-width', 'outline-style', 'outline-color', 'outline-offset'].includes(prop)) {
      put(prop, value, decl.important);
    }
  }
  return prop => state.get(prop)?.value;
}
function compliantOutline(get) {
  return compliantWidth(get('outline-width')) &&
    (get('outline-style') || '').toLowerCase() === 'solid' && accentColor(get('outline-color') || '');
}
export function ringed(text, selector, offset = '3px') {
  const get = outlineState(parseRules(text).filter(r => r.selectors.includes(selector)).flatMap(r => r.declarations));
  return compliantOutline(get) && cssLength(get('outline-width')).number === 2 && get('outline-offset') === offset;
}
function removesOutline(decl) {
  const prop = decl.prop.toLowerCase();
  const value = decl.value.trim();
  const zero = token => cssLength(token)?.number === 0;
  return (prop === 'outline' && postcss.list.space(value).some(token =>
    /^(?:none|hidden|transparent)$/i.test(token) || zero(token))) ||
    (prop === 'outline-width' && (zero(value) || /^none$/i.test(value))) ||
    (prop === 'outline-style' && /^(none|hidden)$/i.test(value)) ||
    (prop === 'outline-color' && /^transparent$/i.test(value));
}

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
    if (!rule.declarations.some(removesOutline)) continue;
    for (const sel of rule.selectors) {
      if (!targetsKeyboardFocus(sel)) continue;

      // Allow an intermediate removal only when the final effective outline
      // in this declaration block is actually a compliant visible ring.
      if (compliantOutline(outlineState(rule.declarations))) continue;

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

const RETIRED_FORM_FOCUS_SELECTORS = [
  '.form-input:focus-visible',
  '.form-textarea:focus-visible',
  '.form-select:focus-visible',
  '.form-input-glass:focus-visible',
  '.form-textarea-glass:focus-visible',
  '.form-select-glass:focus-visible',
  '.checkbox input:focus-visible~.checkbox-mark',
  '.radio input:focus-visible~.radio-mark',
  '.toggle input:focus-visible~.toggle-track',
];

test('focus: the sound toggle, theme toggle, deck search, navbar controls and case-study code blocks show the pill ring', () => {
  const missing = CASES.filter(([f, sel]) => !ringed(css(f), sel)).map(([f, sel]) => `${f} ${sel}`);
  assert.deepEqual(missing, []);
});

test('focus: navbar, stepper, and consent controls show the unified --sf-accent ring', () => {
  const missing = UNIFIED_3PX_CASES
    .filter(([f, sel]) => !ringed(css(f), sel, '3px'))
    .map(([f, sel]) => `${f} ${sel}`);
  assert.deepEqual(missing, []);
});

// PR #53 removes the unused generic form stylesheet. Its selectors never
// mount on the delivered pages; actual booking and consent controls have
// their own styles. Test the retired path cannot return unseen, and retain
// the same nine generic-selector positive/negative controls as fixtures.
const retiredFormClasses = new Set((
  'form-group form-row form-label form-label-required form-hint form-input form-textarea form-select ' +
  'form-input-glass form-textarea-glass form-select-glass form-select-wrapper checkbox checkbox-mark checkbox-label ' +
  'radio radio-mark radio-label toggle toggle-track toggle-thumb toggle-label form-input-sm form-select-sm ' +
  'form-input-lg form-select-lg form-input-error form-textarea-error form-select-error form-error-message ' +
  'form-input-success form-textarea-success form-select-success form-input-wrapper form-input-icon form-check form-check-input form-check-label'
).split(' '));

function retiredFormMarkup(text) {
  const hits = [];
  for (const m of text.matchAll(/(?:\bclass|\bclassName)\s*=\s*["'`]([^"'`]+)["'`]/g)) {
    for (const token of m[1].split(/\s+/)) if (retiredFormClasses.has(token)) hits.push(token);
  }
  return hits;
}

function shippedFiles(dir, extension) {
  const result = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...shippedFiles(full, extension));
    else if (entry.isFile() && entry.name.endsWith(extension)) result.push(full);
  }
  return result;
}

test('focus: retired generic forms stay absent; their old focus selectors still exercise the detector', () => {
  assert.equal(fs.existsSync(path.join(root, 'css/components/forms.css')), false);
  assert.doesNotMatch(css('css/main.css'), /components\/forms\.css/);
  const delivered = [path.join(root, 'index.html'), ...shippedFiles(path.join(root, 'pages'), '.html'), ...shippedFiles(path.join(root, 'js'), '.js')];
  const offenders = delivered.flatMap(f => retiredFormMarkup(fs.readFileSync(f, 'utf8')).map(c => path.relative(root, f) + ' ' + c));
  assert.deepEqual(offenders, []);
  assert.deepEqual(retiredFormMarkup('<input class="form-input">'), ['form-input']);
  assert.deepEqual(retiredFormMarkup('<input class="booking-field">'), []);
  for (const selector of RETIRED_FORM_FOCUS_SELECTORS) {
    const valid = selector + ' { outline: 2px solid var(--sf-accent); outline-offset: 2px; }';
    const invalid = selector + ' { outline: none; }';
    assert.equal(ringed(valid, selector, '2px'), true);
    assert.equal(ringed(invalid, selector, '2px'), false);
    assert.equal(findOutlineViolations(invalid, '<retired-form-fixture>').length, 1);
  }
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
  const focus = body => '.x:focus-visible { ' + body + '; outline-offset: 3px; }';
  for (const body of [
    'outline: 2px solid var(--sf-accent); outline: none',
    'outline: 2px solid var(--sf-accent); outline: none !important',
    'outline: none !important; outline: 2px solid var(--sf-accent)',
    'outline: 2px solid var(--sf-accent); outline-width: 0',
    'outline: 2px solid var(--sf-accent); outline-style: none',
    'outline: 2px solid var(--sf-accent); outline-color: transparent',
  ]) {
    assert.deepEqual(findOutlineViolations(focus(body), 'test.css'), ['test.css .x:focus-visible'], body);
    assert.equal(ringed(focus(body), '.x:focus-visible'), false, body);
  }
  for (const body of [
    'outline: none; outline: 2px solid var(--sf-accent)',
    'outline: 2px solid var(--sf-accent) !important; outline: none',
  ]) {
    assert.deepEqual(findOutlineViolations(focus(body), 'test.css'), [], body);
    assert.equal(ringed(focus(body), '.x:focus-visible'), true, body);
  }
  assert.equal(ringed(focus('outline: 2px solid var(--sf-accent)') + '.x:focus-visible { outline: none; }', '.x:focus-visible'), false);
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

test('focus: all six valid outline shorthand orders restore the visible ring', () => {
  const pieces = ['2px', 'solid', 'var(--sf-accent)'];
  const focus = body => '.x:focus-visible { ' + body + '; outline-offset: 3px; }';
  for (const a of pieces) for (const b of pieces.filter(x => x !== a)) {
    const c = pieces.find(x => x !== a && x !== b);
    const shorthand = [a, b, c].join(' ');
    const text = focus('outline: none; outline: ' + shorthand);
    assert.deepEqual(findOutlineViolations(text, 'test.css'), [], shorthand);
    assert.equal(ringed(text, '.x:focus-visible'), true, shorthand);
  }
  for (const bad of [
    'solid 2px var(--sf-accent) solid',
    '2px 3px solid var(--sf-accent)',
    'solid 2px var(--sf-accent) transparent',
    'solid 2px var(--SF-accent)',
    'solid 2px var(--sf-accent) garbage',
    'solid 2px var(--other-accent)',
    'solid bogus var(--sf-accent)',
  ]) {
    const text = focus('outline: none; outline: ' + bad);
    assert.deepEqual(findOutlineViolations(text, 'test.css'), ['test.css .x:focus-visible'], bad);
    assert.equal(ringed(text, '.x:focus-visible'), false, bad);
  }
});

test('focus: zero outline widths in CSS length units are caught, even out of order', () => {
  const zeroes = ['0','-0','+.0','0.0','0e0',
    '0px','0em','0rem','0ex','0rex','0ch','0rch','0cap','0rcap','0ic','0ric','0lh','0rlh',
    '0cm','0mm','0q','0in','0pc','0pt',
    '0vw','0vh','0vi','0vb','0vmin','0vmax','0svw','0svh','0svi','0svb','0svmin','0svmax',
    '0lvw','0lvh','0lvi','0lvb','0lvmin','0lvmax','0dvw','0dvh','0dvi','0dvb','0dvmin','0dvmax',
    '0cqw','0cqh','0cqi','0cqb','0cqmin','0cqmax','+0.0REM','-0e2em'];
  const focus = body => '.x:focus-visible { ' + body + '; outline-offset: 3px; }';
  for (const zero of zeroes) for (const declaration of [
    'outline-width: ' + zero,
    'outline: ' + zero + ' solid var(--sf-accent)',
    'outline: solid var(--sf-accent) ' + zero,
  ]) {
    const text = focus('outline: 2px solid var(--sf-accent); ' + declaration);
    assert.deepEqual(findOutlineViolations(text, 'test.css'), ['test.css .x:focus-visible'], declaration);
    assert.equal(ringed(text, '.x:focus-visible'), false, declaration);
    const restored = focus(declaration + '; outline: solid var(--sf-accent) 2px');
    assert.deepEqual(findOutlineViolations(restored, 'test.css'), [], declaration + ' then restored');
    assert.equal(ringed(restored, '.x:focus-visible'), true, declaration + ' then restored');
  }
  const held = focus('outline: solid 2px var(--sf-accent) !important; outline-width: 0em');
  assert.deepEqual(findOutlineViolations(held, 'test.css'), []);
  assert.equal(ringed(held, '.x:focus-visible'), true);
  const hidden = focus('outline: solid 2px var(--sf-accent); outline-width: 0em !important');
  assert.deepEqual(findOutlineViolations(hidden, 'test.css'), ['test.css .x:focus-visible']);
  assert.equal(ringed(hidden, '.x:focus-visible'), false);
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
