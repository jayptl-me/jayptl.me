// Base anchor links show a solid offset underline at rest (WCAG 2.2 SC 1.4.1 /
// G182) so inline links never rely on color alone, while UI chrome components
// keep explicit text-decoration: none opt-outs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const css = (rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function rulesFor(text, selector) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[1].split(',').map((s) => s.trim()).includes(selector)) out.push(m[2]);
  }
  return out;
}

test('links: base anchor rule underlines at rest with offset, thickness, and skip-ink', () => {
  const decls = rulesFor(css('css/base/typography.css'), 'a').join(';');
  assert.match(decls, /text-decoration(?:-line)?\s*:\s*underline\b/);
  assert.match(decls, /text-underline-offset\s*:/);
  assert.match(decls, /text-decoration-thickness\s*:/);
  assert.match(decls, /text-decoration-skip-ink\s*:\s*auto\b/);
});

test('links: base hover and focus-visible states preserve underline and show visual feedback', () => {
  const typo = css('css/base/typography.css');
  const hover = rulesFor(typo, 'a:hover').join(';');
  const focus = rulesFor(typo, 'a:focus-visible').join(';');

  assert.doesNotMatch(hover, /text-decoration(?:-line)?\s*:\s*none\b/);
  assert.match(hover, /color\s*:\s*var\(--theme-primary-hover\)/);

  assert.doesNotMatch(focus, /text-decoration(?:-line)?\s*:\s*none\b/);
  assert.match(focus, /outline\s*:\s*2px solid var\(--theme-primary\)/);
});

test('links: privacy page inherits base anchor rule without redundant override', () => {
  const privacy = css('css/pages/privacy.css');
  assert.deepEqual(rulesFor(privacy, '.privacy-section a'), []);
});

test('links: non-prose UI chrome components keep explicit text-decoration: none opt-outs', () => {
  const optOuts = [
    ['css/components/buttons.css', '.pill-btn'],
    ['css/components/talk-chip.css', '.talk-chip--nav .talk-chip-copy'],
    ['css/pages/home.css', '.links-row a'],
    ['css/components/footer-landscape.css', '.site-footer-group a'],
    ['css/components/footer-landscape.css', '.site-footer-bar a'],
    ['css/components/scroll-stack.css', '.scroll-stack-card-title a'],
    ['css/components/overlap-deck.css', '.work-deck-sheet a'],
    ['css/pages/case-study.css', '.case-body .case-rail a'],
  ];

  const missing = optOuts
    .filter(([file, sel]) => !/text-decoration\s*:\s*none\b/.test(rulesFor(css(file), sel).join(';')))
    .map(([file, sel]) => `${file} ${sel}`);

  assert.deepEqual(missing, []);
});
