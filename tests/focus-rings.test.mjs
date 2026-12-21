// Keyboard users can see where they are: every control a visitor can tab to
// shows the pill ring (2px solid accent, 3px offset). The sound toggle, the
// theme toggle and the deck search had none (audit 2026-11-07).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const css = (rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

// The declarations of every rule whose selector list contains `selector`.
function rulesFor(text, selector) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[1].split(',').map((s) => s.trim()).includes(selector)) out.push(m[2]);
  }
  return out;
}

export function ringed(text, selector) {
  const decls = rulesFor(text, selector).join(';');
  return /outline\s*:\s*2px solid var\(--sf-accent\)/.test(decls) && /outline-offset\s*:\s*3px/.test(decls);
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
  ['css/components/consent-banner.css', '.consent-settings-dialog-close:focus-visible'],
  ['css/components/consent-banner.css', '.consent-switch:focus-visible'],
];

test('focus: the sound toggle, theme toggle, deck search, navbar controls and case-study code blocks show the pill ring', () => {
  const missing = CASES.filter(([f, sel]) => !ringed(css(f), sel)).map(([f, sel]) => `${f} ${sel}`);
  assert.deepEqual(missing, []);
});

test('focus: no keyboard focus state removes the outline without a ring', () => {
  const bad = CASES.filter(([f, sel]) => rulesFor(css(f), sel).some((d) => /outline\s*:\s*(none|0)\b/.test(d)));
  assert.deepEqual(bad.map(([f, s]) => `${f} ${s}`), []);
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
  assert.equal(ringed('.x:focus-visible { transform: scale(1.08); outline: none; }', '.x:focus-visible'), false);
  assert.equal(ringed('.x:focus-visible { outline: 2px solid var(--sf-accent); outline-offset: 3px; }', '.x:focus-visible'), true);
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
