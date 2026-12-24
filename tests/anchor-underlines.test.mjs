// Base anchor links show a solid offset underline at rest (WCAG 2.2 SC 1.4.1 /
// G182) so inline links never rely on color alone, while UI chrome components
// keep explicit text-decoration: none opt-outs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '');
const css = (rel) => stripComments(fs.readFileSync(path.join(root, rel), 'utf8'));

function normalizeSelector(sel) {
  return sel
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\s*([>+~])\s*/g, ' $1 ');
}

export function rulesFor(text, selector) {
  const clean = stripComments(text);
  const target = normalizeSelector(selector);
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(clean))) {
    if (m[1].split(',').map(normalizeSelector).includes(target)) out.push(m[2]);
  }
  return out;
}

export function validateBaseAnchorUnderline(text) {
  const decls = rulesFor(text, 'a').join(';');
  const problems = [];
  if (!/text-decoration(?:-line)?\s*:\s*underline\b/.test(decls)) {
    problems.push('missing text-decoration: underline on a');
  }
  if (!/text-underline-offset\s*:/.test(decls)) {
    problems.push('missing text-underline-offset on a');
  }
  if (!/text-decoration-thickness\s*:/.test(decls)) {
    problems.push('missing text-decoration-thickness on a');
  }
  if (!/text-decoration-skip-ink\s*:\s*auto\b/.test(decls)) {
    problems.push('missing text-decoration-skip-ink: auto on a');
  }
  return problems;
}

export function validateAnchorInteractionStates(text) {
  const hover = rulesFor(text, 'a:hover').join(';');
  const focus = rulesFor(text, 'a:focus-visible').join(';');
  const problems = [];

  if (/text-decoration(?:-line)?\s*:\s*none\b/.test(hover)) {
    problems.push('a:hover removes text-decoration');
  }
  if (!/color\s*:\s*var\(--theme-primary-hover\)/.test(hover)) {
    problems.push('a:hover missing color: var(--theme-primary-hover)');
  }
  if (/text-decoration(?:-line)?\s*:\s*none\b/.test(focus)) {
    problems.push('a:focus-visible removes text-decoration');
  }
  if (!/outline\s*:\s*2px solid var\(--theme-primary\)/.test(focus)) {
    problems.push('a:focus-visible missing outline: 2px solid var(--theme-primary)');
  }
  return problems;
}

export function findPrivacyLinkOverrides(text) {
  const hits = [];
  postcss.parse(text).walkRules((rule) => {
    for (const rawSel of rule.selectors) {
      const sel = normalizeSelector(rawSel);
      // Inspect complete selectors (including :is/:where argument lists) rather
      // than splitting every comma. Ignore attribute values and negated type
      // names; neither is a positive anchor selector.
      let positive = sel.replace(/\[(?:[^\]"']|"[^"]*"|'[^']*')*\]/g, '');
      let negated;
      const not = /:not\(/gi;
      while ((negated = not.exec(positive))) {
        let depth = 1;
        let end = not.lastIndex;
        while (end < positive.length && depth) {
          if (positive[end] === '(') depth += 1;
          if (positive[end] === ')') depth -= 1;
          end += 1;
        }
        positive = positive.slice(0, negated.index) + positive.slice(end);
        not.lastIndex = negated.index;
      }
      if (/\.privacy-section(?![-\w]).*(?<![.#\w-])a(?=$|[\s:.[,()+~>|])/.test(positive)) {
        hits.push(sel);
      }
    }
  });
  return hits;
}

export function hasUnderlineOptOut(text, selector) {
  return /text-decoration(?:-line)?\s*:\s*none\b/.test(rulesFor(text, selector).join(';'));
}

test('links: base anchor rule underlines at rest with offset, thickness, and skip-ink', () => {
  assert.deepEqual(validateBaseAnchorUnderline(css('css/base/typography.css')), []);
});

test('links: base hover and focus-visible states preserve underline and show visual feedback', () => {
  assert.deepEqual(validateAnchorInteractionStates(css('css/base/typography.css')), []);
});

test('links: privacy page inherits base anchor rule without redundant override', () => {
  const privacy = css('css/pages/privacy.css');
  assert.deepEqual(findPrivacyLinkOverrides(privacy), []);
});

test('links: non-prose UI chrome components keep explicit text-decoration: none opt-outs', () => {
  const optOuts = [
    ['css/components/buttons.css', '.pill-btn'],
    ['css/components/talk-chip.css', '.talk-chip--nav .talk-chip-copy'],
    ['css/pages/home.css', '.links-row a'],
    ['css/components/footer-landscape.css', '.site-footer-group a'],
    ['css/components/footer-landscape.css', '.site-footer-bar a'],
    ['css/components/overlap-deck.css', '.work-deck-sheet a'],
    ['css/pages/case-study.css', '.case-body .case-rail a'],
  ];

  const missing = optOuts
    .filter(([file, sel]) => !hasUnderlineOptOut(css(file), sel))
    .map(([file, sel]) => `${file} ${sel}`);

  assert.deepEqual(missing, []);
});

test('links, negative control: missing base anchor underline declarations are caught', () => {
  const missingUnderline = `
    a {
      text-underline-offset: 0.16em;
      text-decoration-thickness: 1px;
      text-decoration-skip-ink: auto;
    }
  `;
  assert.ok(validateBaseAnchorUnderline(missingUnderline).length > 0);

  const missingOffset = `
    a {
      text-decoration: underline;
      text-decoration-thickness: 1px;
      text-decoration-skip-ink: auto;
    }
  `;
  assert.ok(validateBaseAnchorUnderline(missingOffset).length > 0);

  const missingSkipInk = `
    a {
      text-decoration: underline;
      text-underline-offset: 0.16em;
      text-decoration-thickness: 1px;
    }
  `;
  assert.ok(validateBaseAnchorUnderline(missingSkipInk).length > 0);
});

test('links, negative control: text-decoration: none on hover or focus-visible is caught', () => {
  const badHover = `
    a:hover { color: var(--theme-primary-hover); text-decoration: none; }
    a:focus-visible { outline: 2px solid var(--theme-primary); }
  `;
  assert.ok(validateAnchorInteractionStates(badHover).some((p) => p.includes('a:hover')));

  const badFocus = `
    a:hover { color: var(--theme-primary-hover); }
    a:focus-visible { outline: 2px solid var(--theme-primary); text-decoration-line: none; }
  `;
  assert.ok(validateAnchorInteractionStates(badFocus).some((p) => p.includes('a:focus-visible')));
});

test('links, negative control: privacy link overrides including pseudo-classes and child combinators are caught', () => {
  assert.deepEqual(
    findPrivacyLinkOverrides('.privacy-section a { text-decoration: none; }'),
    ['.privacy-section a']
  );
  assert.deepEqual(
    findPrivacyLinkOverrides('.privacy-section a:link { text-decoration: none; }'),
    ['.privacy-section a:link']
  );
  assert.deepEqual(
    findPrivacyLinkOverrides('.privacy-section > a { text-decoration: none; }'),
    ['.privacy-section > a']
  );
  assert.deepEqual(
    findPrivacyLinkOverrides('.privacy-section .article { color: inherit; }'),
    []
  );
  assert.deepEqual(
    findPrivacyLinkOverrides('.privacy-section :where(a) { text-decoration: none; }'),
    ['.privacy-section :where(a)']
  );
  assert.deepEqual(
    findPrivacyLinkOverrides('@media (min-width: 600px) { .privacy-section :is(.article, a:any-link), .elsewhere a { color: inherit; } }'),
    ['.privacy-section :is(.article, a:any-link)']
  );
  assert.deepEqual(
    findPrivacyLinkOverrides('.privacy-section :not(a), .privacy-section [data-name="a"], .privacy-section-alt a { color: inherit; }'),
    []
  );
});

test('links: privacy selector negation is ASCII case-insensitive without hiding positive anchors', () => {
  // Pseudo-class names may use any ASCII case. Negated anchors are not
  // positive overrides, while independently positive anchors still are.
  for (const spelling of ['not', 'NOT', 'NoT']) {
    assert.deepEqual(
      findPrivacyLinkOverrides(`.privacy-section :${spelling}(a), .privacy-section :${spelling}(:is(a, .example)) { color: inherit; }`),
      [],
      `negated anchor: :${spelling}`
    );
    assert.deepEqual(
      findPrivacyLinkOverrides(`.privacy-section a:${spelling}(.external), .privacy-section :is(a, :${spelling}(a)) { text-decoration: none; }`),
      [`.privacy-section a:${spelling}(.external)`, `.privacy-section :is(a, :${spelling}(a))`],
      `positive anchor remains: :${spelling}`
    );
  }
});

test('links, negative control: missing UI chrome underline opt-outs are caught', () => {
  assert.equal(hasUnderlineOptOut('.pill-btn { color: inherit; }', '.pill-btn'), false);
  assert.equal(hasUnderlineOptOut('.pill-btn { text-decoration: none; }', '.pill-btn'), true);
});
