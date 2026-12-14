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
  ['css/components/consent-banner.css', '.consent-settings-dialog-close:focus-visible'],
  ['css/components/consent-banner.css', '.consent-switch:focus-visible'],
];

test('focus: the sound toggle, theme toggle, deck search and case-study code blocks show the pill ring', () => {
  const missing = CASES.filter(([f, sel]) => !ringed(css(f), sel)).map(([f, sel]) => `${f} ${sel}`);
  assert.deepEqual(missing, []);
});

test('focus: no keyboard focus state removes the outline without a ring', () => {
  const bad = CASES.filter(([f, sel]) => rulesFor(css(f), sel).some((d) => /outline\s*:\s*(none|0)\b/.test(d)));
  assert.deepEqual(bad.map(([f, s]) => `${f} ${s}`), []);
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
