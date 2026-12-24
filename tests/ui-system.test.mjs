// Guards for the UI system round (2026-09-30): four screen tiers, one
// button family, drawn arrows, the SVG sizing fix, Ink Status and the
// press, hold and cancel states. Briefs: docs/motion-zen.md section 6b.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function walk(dir, ext, out = []) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(rel, ext, out);
    else if (rel.endsWith(ext)) out.push(rel);
  }
  return out;
}

const PAGES = ['index.html', ...walk('pages', '.html')];

/* ---- Screen tiers ------------------------------------------------------- */

// The four tiers: phone < 600, tablet 600 to 1023, laptop 1024 to 1439,
// wide 1440+. Only these edges may appear in width media queries.
const TIER_EDGES = new Set(['min:600', 'max:599.98', 'min:1024', 'max:1023.98', 'min:1440', 'max:1439.98']);

// Ratchet: stylesheets written before the tiers, with the number of
// off-tier width queries they still hold. A count may only go down; each
// page phase brings its own files to zero and deletes the line. The navbar
// is out of scope for this round and keeps its own breakpoints.
const LEGACY = {
  'css/base/reset.css': 1,
  'css/components/audio-toggle.css': 1,
  'css/components/command-deck.css': 3,
  'css/components/commit-field.css': 1,
  'css/components/consent-banner.css': 1,
  'css/components/control-dock.css': 1,
  'css/components/custom-cursor.css': 1,
  'css/components/custom-scrollbar.css': 4,
  'css/components/edge-blur.css': 3,
  'css/components/hero.css': 18,
  'css/components/particle-text.css': 1,
  'css/components/playful.css': 1,
  'css/components/role-ledger.css': 1,
  'css/components/scroll-reveal.css': 10,
  'css/components/split-text.css': 1,
  'css/components/sticker.css': 1,
  'css/components/theme-toggle.css': 1,
  'css/layout/containers.css': 3,
  'css/pages/home.css': 2,
  'css/utilities/cursor.css': 1,
  'css/utilities/responsive.css': 26,
  'css/utilities/text.css': 2
};
const NAVBAR_OWNED = new Set(['css/components/navbar.css']);
// The navbar's own copy-icon rule lives in talk-chip.css (max-width: 860px).
const NAVBAR_RULES = { 'css/components/talk-chip.css': 1 };

function isOnTierRange(op, value, unit) {
  if (unit !== 'px') return false;
  // The existing tier policy allows cumulative upper and lower bounds:
  // max-width:1023.98px, for example, intentionally covers phone + tablet.
  // Level 4's exclusive '< 1024px' is the native upper cut at that same tier
  // boundary; do not reject it just because it spans more than one tier.
  // Inclusive upper bounds use the declared legacy max edges, and a strict
  // lower bound ('> 1024px') wrongly excludes the tier's first pixel.
  if (op === '>=' || op === '<') return TIER_EDGES.has(`min:${Number(value)}`);
  if (op === '<=') return TIER_EDGES.has(`max:${Number(value)}`);
  return false;
}

export function offTier(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let n = 0;
  for (const m of clean.matchAll(/@media[^{]*\{/g)) {
    const header = m[0];
    for (const [, kind, value, unit] of header.matchAll(/(min|max)-width:\s*([0-9.]+)(px|em|rem)/g)) {
      if (unit !== 'px' || !TIER_EDGES.has(`${kind}:${value}`)) n++;
    }
    for (const [, op, value, unit] of header.matchAll(/\bwidth\s*(<=?|>=?)\s*([0-9.]+)(px|em|rem)/g)) {
      if (!isOnTierRange(op, value, unit)) n++;
    }
    for (const [, value, unit, rawOp] of header.matchAll(/([0-9.]+)(px|em|rem)\s*(<=?|>=?)\s*width\b/g)) {
      const flipped = { '<': '>', '<=': '>=', '>': '<', '>=': '<=' }[rawOp];
      if (!isOnTierRange(flipped, value, unit)) n++;
    }
  }
  return n;
}

export function findRetiredBtnClasses(html) {
  const classes = [...html.matchAll(/class=["']([^"']*)["']/g)].flatMap((m) => m[1].split(/\s+/));
  return classes.filter((c) => /^btn(-(primary|secondary|outline|ghost|glass|sm|lg|block))?$/.test(c));
}

export function findNonPillTalkChips(html) {
  const bad = [];
  for (const m of html.matchAll(/class=["'](talk-chip-(?:book|copy)[^"']*)["']/g)) {
    if (!/\bpill-btn\b/.test(m[1]) || !/\bpill-btn--(filled|outline)\b/.test(m[1])) {
      bad.push(m[1]);
    }
  }
  return bad;
}

export function hasRetiredBtnSelectors(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return /(^|[\s,}])\.btn(-primary|-secondary|-outline|-ghost|-glass)?\s*[,{:]/m.test(clean);
}

export function validatePillButtonHeights(css) {
  const problems = [];
  if (!/\.pill-btn \{[^}]*--pill-h: 48px/.test(css)) problems.push('missing base --pill-h: 48px');
  if (!/@media \(min-width: 600px\) \{\s*\.pill-btn \{\s*--pill-h: 44px/.test(css)) problems.push('missing 600px --pill-h: 44px');
  if (!/@media \(min-width: 1024px\) \{\s*\.pill-btn \{\s*--pill-h: 40px/.test(css)) problems.push('missing 1024px --pill-h: 40px');
  return problems;
}

export function hasPlaceholderHashLink(html) {
  return /href=(["'])#\1/.test(html);
}

export function findTypedArrowLinks(html) {
  const hits = [];
  for (const m of html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/g)) {
    if (/[→↗←]/.test(m[1])) hits.push(m[1].trim().slice(0, 60));
  }
  return hits;
}

export function validateOutsideLinkArrows(css) {
  const problems = [];
  if (!/a\[href\^="http"\]:not\(\[href\*="jayptl\.me"\]\):not\(:has\(\.arrow\)\)::after \{[^}]*mask:/.test(css)) {
    problems.push('missing drawn line arrow mask on external links');
  }
  if (!/\.glass-nav a\[href\^="http"\][^{]*::after \{[^}]*content: " ↗"/.test(css)) {
    problems.push('missing navbar external arrow');
  }
  return problems;
}

export function hasForcedSvgHeightReset(css) {
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (/height:\s*auto\s*!important/.test(m[2])) {
      const selectors = m[1].replace(/\/\*[\s\S]*?\*\//g, '').split(',').map((s) => s.trim());
      if (selectors.includes('svg')) return true;
    }
  }
  return false;
}

export function validateHiddenAttributeReset(css) {
  return /\[hidden\] \{\s*display: none !important;/.test(css);
}

export function validateSectionHeadingDoodleHeight(css) {
  return /\.section-head \.doodle \{[^}]*height: 0\.42em/.test(css);
}

export function validateStepperDots(rawCss) {
  const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const problems = [];
  const baseGapMatch = css.match(/(?:^|\n)\.stepper-dots\s*\{[^}]*gap:\s*(\d+)px/);
  if (!baseGapMatch) return ['base .stepper-dots rule must define a pixel gap'];
  const gap = Number(baseGapMatch[1]);
  if (gap < 16) problems.push(`expected .stepper-dots base gap >= 16px for 24px pitch, got ${gap}px`);

  const baseDotMatch = css.match(/(?:^|\n)\.stepper-dot\s*\{([^}]*)\}/);
  if (!baseDotMatch) return [...problems, 'base .stepper-dot rule must exist'];
  const dotSizeMatch = baseDotMatch[1].match(/width:\s*(\d+)px[\s\S]*height:\s*(\d+)px/);
  const borderMatch = baseDotMatch[1].match(/border:\s*(\d+)px/);
  if (!dotSizeMatch || !borderMatch) return [...problems, '.stepper-dot must define pixel width, height, and border'];
  const dotWidth = Number(dotSizeMatch[1]);
  const dotHeight = Number(dotSizeMatch[2]);
  const borderWidth = Number(borderMatch[1]);
  const paddingBoxW = dotWidth - 2 * borderWidth;
  const paddingBoxH = dotHeight - 2 * borderWidth;

  const baseAfterMatch = css.match(/(?:^|\n)\.stepper-dot::after\s*\{[^}]*inset:\s*(-?\d+)px(?:\s+(-?\d+)px)?/);
  if (!baseAfterMatch) {
    problems.push('base .stepper-dot::after must define pixel inset');
  } else {
    const baseInsetY = Number(baseAfterMatch[1]);
    const baseInsetX = Number(baseAfterMatch[2] ?? baseAfterMatch[1]);
    const baseHitW = paddingBoxW - 2 * baseInsetX;
    const baseHitH = paddingBoxH - 2 * baseInsetY;
    const baseBorderOutsetX = -baseInsetX - borderWidth;
    if (baseHitW < 24 || baseHitH < 24) {
      problems.push(`base hit area must be >= 24x24px, got ${baseHitW}x${baseHitH}px`);
    }
    if (baseBorderOutsetX * 2 > gap) {
      problems.push(`base ::after horizontal outset (${baseBorderOutsetX}px each side) overlaps across ${gap}px gap`);
    }
  }

  const phoneMediaMatch = css.match(/@media\s*\(max-width:\s*599\.98px\)\s*\{([\s\S]*?)\n\}/);
  if (!phoneMediaMatch) {
    problems.push('phone media query for .stepper-dot::after must exist');
  } else {
    if (/\.stepper-dots\s*\{/.test(phoneMediaMatch[1])) {
      problems.push('phone media query should not duplicate base .stepper-dots gap');
    }
    const phoneAfterMatch = phoneMediaMatch[1].match(/\.stepper-dot::after\s*\{[^}]*inset:\s*(-?\d+)px\s+(-?\d+)px/);
    if (!phoneAfterMatch) {
      problems.push('phone .stepper-dot::after must define vertical and horizontal insets');
    } else {
      const phoneInsetY = Number(phoneAfterMatch[1]);
      const phoneInsetX = Number(phoneAfterMatch[2]);
      const phoneHitW = paddingBoxW - 2 * phoneInsetX;
      const phoneHitH = paddingBoxH - 2 * phoneInsetY;
      const phoneBorderOutsetX = -phoneInsetX - borderWidth;
      if (phoneHitW !== 24) problems.push(`phone hit area width must be 24px, got ${phoneHitW}px`);
      if (phoneHitH !== 44) problems.push(`phone hit area height must be 44px, got ${phoneHitH}px`);
      if (phoneBorderOutsetX * 2 > gap) {
        problems.push(`phone ::after horizontal outset (${phoneBorderOutsetX}px each side) overlaps across ${gap}px gap`);
      }
    }
  }
  return problems;
}

export function validateDisabledPillTokens(rawCss) {
  const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const problems = [];
  const match = css.match(/\.pill-btn:disabled,\s*\.pill-btn\[aria-disabled="true"\]\s*\{([^}]*)\}/);
  if (!match) return ['missing disabled pill rule in css/components/buttons.css'];
  const body = match[1];
  const opMatch = body.match(/opacity\s*:\s*([0-9.]+)/);
  if (opMatch && Number(opMatch[1]) < 1) {
    problems.push(`.pill-btn:disabled must not use sub-1 opacity, got ${opMatch[1]}`);
  }
  if (!/background\s*:\s*var\(--theme-surface-secondary\)/.test(body)) {
    problems.push('.pill-btn:disabled must use var(--theme-surface-secondary)');
  }
  if (!/color\s*:\s*var\(--sf-text-dim\)/.test(body)) {
    problems.push('.pill-btn:disabled must use var(--sf-text-dim)');
  }
  if (!/border-color\s*:\s*var\(--theme-border-strong\)/.test(body)) {
    problems.push('.pill-btn:disabled must use var(--theme-border-strong)');
  }
  if (!/\.pill-btn\.pill-btn--quiet:disabled,\s*\.pill-btn\.pill-btn--quiet\[aria-disabled="true"\]\s*\{[^}]*background\s*:\s*transparent[^}]*border-color\s*:\s*transparent/.test(css)) {
    problems.push('.pill-btn--quiet:disabled must keep background and border transparent');
  }
  return problems;
}

test('tiers: stylesheets use only the four screen tiers, legacy counts only go down', () => {
  const problems = [];
  for (const file of walk('css', '.css')) {
    if (NAVBAR_OWNED.has(file)) continue;
    const n = offTier(src(file));
    const allowed = (LEGACY[file] || 0) + (NAVBAR_RULES[file] || 0);
    if (n > allowed) problems.push(`${file}: ${n} off-tier width queries (allowed ${allowed})`);
  }
  assert.deepEqual(problems, []);
});

test('tiers: the ratchet list has no stale entries', () => {
  for (const [file, allowed] of Object.entries(LEGACY)) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} no longer exists, drop it`);
    const n = offTier(src(file));
    assert.ok(n <= allowed, `${file} grew to ${n}`);
    assert.ok(n > 0, `${file} is fully on tiers now, delete its line from LEGACY`);
  }
});

/* ---- One button family -------------------------------------------------- */

test('buttons: no page uses the retired .btn family', () => {
  for (const page of PAGES) {
    const retired = findRetiredBtnClasses(src(page));
    assert.deepEqual(retired, [], `${page} still uses ${retired.join(', ')}`);
  }
});

test('buttons: every page talk chip is built from the pill family', () => {
  for (const page of PAGES) {
    const bad = findNonPillTalkChips(src(page));
    assert.deepEqual(bad, [], `${page}: ${bad.join(', ')}`);
  }
});

test('buttons: no stylesheet defines the retired .btn selectors any more', () => {
  for (const file of walk('css', '.css')) {
    assert.equal(hasRetiredBtnSelectors(src(file)), false, `${file} still styles .btn`);
  }
});

test('buttons: heights step 48 / 44 / 40 across the tiers', () => {
  assert.deepEqual(validatePillButtonHeights(src('css/components/buttons.css')), []);
});

/* ---- Arrows and SVG sizing ---------------------------------------------- */

test('links: no page ships a placeholder link to "#"', () => {
  for (const page of PAGES) {
    assert.equal(hasPlaceholderHashLink(src(page)), false, `${page} has a link to "#" that goes nowhere`);
  }
});

test('arrows: no link carries a typed arrow character', () => {
  for (const page of PAGES) {
    const hits = findTypedArrowLinks(src(page));
    assert.deepEqual(hits, [], `${page}: typed arrow in link "${hits[0]}"`);
  }
});

test('arrows: outside links draw the line arrow, the navbar keeps its own', () => {
  assert.deepEqual(validateOutsideLinkArrows(src('css/base/typography.css')), []);
});

test('svg sizing: the reset never forces inline SVG heights again', () => {
  assert.equal(hasForcedSvgHeightReset(src('css/base/reset.css')), false, 'svg is back in the forced height rule');
});

test('hidden: the reset makes the hidden attribute beat any component display', () => {
  assert.equal(validateHiddenAttributeReset(src('css/base/reset.css')), true);
});

test('svg sizing: section heading doodles have a real height', () => {
  assert.equal(validateSectionHeadingDoodleHeight(src('css/components/section-heading.css')), true);
});

test('stepper dots: 24px pitch and non-overlapping 24px (44px on phones) hit areas', () => {
  assert.deepEqual(validateStepperDots(src('css/components/scroll-reveal.css')), []);
});

test('buttons: disabled pills use semantic surface tokens at full opacity', () => {
  assert.deepEqual(validateDisabledPillTokens(src('css/components/buttons.css')), []);
});

/* ---- Negative controls for static CSS and HTML guards ------------------- */

test('ui-system, negative control: offTier catches Level 4 range queries and off-tier min/max queries', () => {
  assert.equal(offTier('@media (width < 768px) { .a { display: none; } }'), 1);
  assert.equal(offTier('@media (width >= 900px) { .a { display: block; } }'), 1);
  assert.equal(offTier('@media (600px <= width < 900px) { .a { display: grid; } }'), 1);
  assert.equal(offTier('@media (max-width: 768px) { .a { display: none; } }'), 1);
  assert.equal(offTier('@media (min-width: 40rem) { .a { display: none; } }'), 1);
  assert.equal(offTier('@media (min-width: 600px) { .a { display: flex; } }'), 0);
  assert.equal(offTier('@media (max-width: 1023.98px) { .a { display: flex; } }'), 0);

  // Direct and reversed native ranges at every canonical edge, including
  // cumulative upper bounds. A window of several tiers is already allowed.
  for (const edge of [600, 1024, 1440]) {
    for (const q of [`width < ${edge}px`, `${edge}px > width`, `width >= ${edge}px`, `${edge}px <= width`]) {
      assert.equal(offTier(`@media (${q}) { .a { display: flex; } }`), 0, q);
    }
    for (const q of [`width > ${edge}px`, `${edge}px < width`, `width <= ${edge}px`, `${edge}px >= width`]) {
      assert.equal(offTier(`@media (${q}) { .a { display: flex; } }`), 1, q);
    }
  }
  assert.equal(offTier('@media (600px <= width < 1024px) { .a { display: flex; } }'), 0);
  assert.equal(offTier('@media (600px <= width < 1440px) { .a { display: flex; } }'), 0);
  assert.equal(offTier('@media (width < 1024.0px) { .a { display: flex; } }'), 0);
});

test('ui-system, negative control: retired .btn classes/selectors and non-pill talk chips are caught', () => {
  assert.deepEqual(findRetiredBtnClasses('<a class="btn btn-primary">Go</a>'), ['btn', 'btn-primary']);
  assert.equal(hasRetiredBtnSelectors('.btn-primary:hover { opacity: 0.9; }'), true);
  assert.equal(hasRetiredBtnSelectors('.pill-btn { height: 48px; }'), false);
  assert.deepEqual(findNonPillTalkChips('<a class="talk-chip-book">Book</a>'), ['talk-chip-book']);
  assert.deepEqual(findNonPillTalkChips('<a class="talk-chip-book pill-btn pill-btn--filled">Book</a>'), []);
  assert.ok(validatePillButtonHeights('.pill-btn { --pill-h: 48px; }').length === 2);
});

test('ui-system, negative control: placeholder links (single and double quotes), typed arrows, and SVG resets are caught', () => {
  assert.equal(hasPlaceholderHashLink('<a href="#">Nowhere</a>'), true);
  assert.equal(hasPlaceholderHashLink("<a href='#'>Nowhere</a>"), true);
  assert.equal(hasPlaceholderHashLink('<a href="#work">Work</a>'), false);

  assert.deepEqual(findTypedArrowLinks('<a href="/about">About →</a>'), ['About →']);
  assert.deepEqual(findTypedArrowLinks('<a href="/about">About</a>'), []);
  assert.equal(validateOutsideLinkArrows('a { color: inherit; }').length, 2);

  assert.equal(hasForcedSvgHeightReset('img, svg { max-width: 100%; height: auto !important; }'), true);
  assert.equal(hasForcedSvgHeightReset('img { max-width: 100%; height: auto !important; }'), false);
  assert.equal(validateHiddenAttributeReset('[hidden] { display: none; }'), false);
  assert.equal(validateSectionHeadingDoodleHeight('.section-head .doodle { height: auto; }'), false);
});

test('ui-system, negative control: overlapping stepper dots and sub-1 disabled pill opacity are caught', () => {
  const overlappingStepper = `
.stepper-dots { gap: 8px; }
.stepper-dot { width: 8px; height: 8px; border: 1px solid currentColor; }
.stepper-dot::after { inset: -12px; }
@media (max-width: 599.98px) {
  .stepper-dot::after { inset: -19px -12px; }
}
`;
  const stepperProblems = validateStepperDots(overlappingStepper);
  assert.ok(stepperProblems.some((p) => p.includes('gap >= 16px')));
  assert.ok(stepperProblems.some((p) => p.includes('overlaps across 8px gap')));

  const badDisabled = `
    .pill-btn:disabled, .pill-btn[aria-disabled="true"] {
      opacity: 0.45;
      background: var(--theme-surface-secondary);
      color: var(--sf-text-dim);
      border-color: var(--theme-border-strong);
    }
  `;
  const disabledProblems = validateDisabledPillTokens(badDisabled);
  assert.ok(disabledProblems.some((p) => p.includes('sub-1 opacity')));
  assert.ok(disabledProblems.some((p) => p.includes('--quiet:disabled')));
});

test('case-study: inline code uses --theme-bg-secondary to preserve 4.5:1 contrast in dark mode', () => {
  const css = src('css/pages/case-study.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const match = css.match(/(?:^|\n)\.case-body code\s*\{([^}]*)\}/);
  assert.ok(match, 'missing .case-body code rule in css/pages/case-study.css');
  assert.match(match[1], /background\s*:\s*var\(--theme-bg-secondary\)/, '.case-body code must use var(--theme-bg-secondary)');
  assert.doesNotMatch(match[1], /var\(--theme-surface-tertiary\)/, '.case-body code must not use --theme-surface-tertiary');
  assert.match(match[1], /border\s*:\s*var\(--theme-surface-border\)/, '.case-body code must keep var(--theme-surface-border)');
});

/* ---- Ink Status and press states (happy-dom) --------------------------- */

const GLOBALS = ['window', 'document', 'requestAnimationFrame', 'setTimeout', 'clearTimeout', 'Promise'];

function makeWindow() {
  const window = new Window({ url: 'https://jayptl.me/', innerWidth: 1280, innerHeight: 800 });
  const frames = [];
  window.requestAnimationFrame = (cb) => { frames.push(cb); return frames.length; };
  window.setTimeout = setTimeout;
  window.clearTimeout = clearTimeout;
  window.Promise = Promise;
  const flush = () => { for (let i = 0; i < 3; i++) frames.splice(0).forEach((cb) => cb(0)); };
  return { window, document: window.document, flush };
}

function run(win, rel) {
  const fn = new Function(...GLOBALS, src(rel));
  fn(...GLOBALS.map((name) => {
    const v = win[name];
    return typeof v === 'function' && !/^[A-Z]/.test(name) ? v.bind(win) : v;
  }));
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function pointer(win, type, el, x = 10, y = 10) {
  const e = new win.PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: x, clientY: y });
  el.dispatchEvent(e);
}

function setup(html) {
  const { window, document, flush } = makeWindow();
  document.body.innerHTML = html;
  run(window, 'js/components/ink-status.js');
  run(window, 'js/components/press-state.js');
  const btn = document.querySelector('.pill-btn');
  btn.getBoundingClientRect = () => ({ left: 0, top: 0, right: 120, bottom: 40, width: 120, height: 40 });
  return { window, document, flush, btn };
}

test('ink status: builds the loop, check and cross, and switches state', () => {
  const { window, document } = makeWindow();
  run(window, 'js/components/ink-status.js');
  const mark = window.InkStatus.make();
  document.body.appendChild(mark);
  assert.equal(mark.querySelectorAll('.ink-loop, .ink-check, .ink-cross').length, 3);
  assert.equal(mark.getAttribute('aria-hidden'), 'true');
  window.InkStatus.set(mark, 'loading');
  assert.ok(mark.classList.contains('is-loading'));
  window.InkStatus.set(mark, 'ok');
  assert.ok(mark.classList.contains('is-ok') && !mark.classList.contains('is-loading'));
  window.InkStatus.set(mark, 'idle');
  assert.equal(mark.getAttribute('class'), 'ink-status');
});

test('press: a pill shows pressed while held and clicks on release', () => {
  const { window, btn } = setup('<button class="pill-btn pill-btn--filled" type="button">Go</button>');
  let clicks = 0;
  btn.addEventListener('click', () => clicks++);
  pointer(window, 'pointerdown', btn);
  assert.ok(btn.classList.contains('is-pressed'));
  pointer(window, 'pointerup', btn);
  assert.ok(!btn.classList.contains('is-pressed'));
  btn.click();
  assert.equal(clicks, 1);
});

test('press: sliding off the pill cancels, the click never fires', () => {
  const { window, btn } = setup('<button class="pill-btn pill-btn--filled" type="button">Go</button>');
  let clicks = 0;
  btn.addEventListener('click', () => clicks++);
  pointer(window, 'pointerdown', btn);
  pointer(window, 'pointermove', btn, 200, 10);
  assert.ok(!btn.classList.contains('is-pressed'));
  pointer(window, 'pointerup', btn, 200, 10);
  btn.click();
  assert.equal(clicks, 0);
});

test('press: two-step confirm arms on first click, announces via InkStatus, and confirms on second click', async () => {
  const { document, btn } = setup('<button class="pill-btn pill-btn--outline" type="button" data-hold-confirm data-confirm-label="Confirm cancellation?">Cancel this call</button>');
  let clicks = 0;
  btn.addEventListener('click', () => clicks++);

  btn.click();
  assert.equal(clicks, 0, 'first click arms without firing destructive listener');
  assert.ok(btn.classList.contains('is-armed'), 'armed class is set');
  assert.equal(btn.getAttribute('data-confirm-armed'), 'true');
  assert.equal(btn.textContent.trim(), 'Confirm cancellation?');
  await wait(45);
  const live = document.getElementById('inkStatusLive');
  assert.ok(live && live.textContent.includes('Confirm cancellation?'), 'armed state is announced in polite live region');

  btn.click();
  assert.equal(clicks, 1, 'second click while armed fires the destructive listener once');
  assert.ok(!btn.classList.contains('is-armed'), 'armed class is cleared after confirm');
  assert.equal(btn.textContent.trim(), 'Cancel this call', 'original label is restored');
});

test('press: two-step confirm works with keyboard Enter/Space and disarms on Escape, blur, or outside click', () => {
  const { window, document, btn } = setup(
    '<div><button class="pill-btn pill-btn--outline" type="button" data-hold-confirm><span>Clear all data</span></button><button id="other" type="button">Other</button></div>'
  );
  const other = document.getElementById('other');
  let clicks = 0;
  btn.addEventListener('click', () => clicks++);

  // Arm via keyboard Enter + click (standard button activation)
  btn.focus();
  btn.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  btn.click();
  btn.dispatchEvent(new window.KeyboardEvent('keyup', { key: 'Enter', bubbles: true, cancelable: true }));
  assert.equal(clicks, 0);
  assert.ok(btn.classList.contains('is-armed'));
  assert.equal(btn.querySelector('span:not(.gel-shadow):not(.gel-body)').textContent, 'Confirm: Clear all data');
  assert.ok(btn.querySelector(':scope > .gel-body'), 'gel layers remain intact across label swap');

  // Escape disarms and restores original label
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.ok(!btn.classList.contains('is-armed'));
  assert.equal(btn.textContent.trim(), 'Clear all data');
  assert.equal(clicks, 0);

  // Arm again, then move focus away (focusout) -> disarms
  btn.click();
  assert.ok(btn.classList.contains('is-armed'));
  btn.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true, relatedTarget: other }));
  assert.ok(!btn.classList.contains('is-armed'));
  assert.equal(btn.textContent.trim(), 'Clear all data');

  // Arm again, then click outside -> disarms
  btn.click();
  assert.ok(btn.classList.contains('is-armed'));
  pointer(window, 'pointerdown', other);
  other.click();
  assert.ok(!btn.classList.contains('is-armed'));
  assert.equal(btn.textContent.trim(), 'Clear all data');

  // Arm and confirm via Space without any hold delay
  btn.focus();
  btn.dispatchEvent(new window.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
  btn.dispatchEvent(new window.KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true }));
  btn.click();
  assert.equal(clicks, 0, 'first Space arms');
  assert.ok(btn.classList.contains('is-armed'));
  btn.dispatchEvent(new window.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
  btn.dispatchEvent(new window.KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true }));
  btn.click();
  assert.equal(clicks, 1, 'second Space confirms');
});

test('press: keyboard repeat and multi-click do not satisfy two separate activations', () => {
  const { window, btn } = setup('<button class="pill-btn pill-btn--outline" data-hold-confirm type="button">Cancel call</button>');
  let confirmations = 0;
  btn.addEventListener('click', () => confirmations++);
  btn.focus();
  btn.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  btn.click();
  assert.ok(btn.classList.contains('is-armed'));
  const repeat = new window.KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
  btn.dispatchEvent(repeat);
  assert.equal(repeat.defaultPrevented, true, 'must suppress native repeat click');
  assert.equal(confirmations, 0);
  btn.dispatchEvent(new window.KeyboardEvent('keyup', { key: 'Enter', bubbles: true, cancelable: true }));
  const dbl = new window.MouseEvent('click', { detail: 2, bubbles: true, cancelable: true });
  btn.dispatchEvent(dbl);
  assert.equal(dbl.defaultPrevented, true, 'multi-click cannot confirm');
  assert.equal(confirmations, 0);
  assert.ok(btn.classList.contains('is-armed'));
  btn.click();
  assert.equal(confirmations, 1, 'distinct activation does confirm');
});

test('press: explicitly choosing Keep by keyboard disarms, returns focus and never executes', () => {
  const { window, document, btn } = setup('<div data-confirm-group><button class="pill-btn pill-btn--outline" data-hold-confirm type="button">Cancel call</button><button id="keep" class="pill-btn pill-btn--quiet" data-confirm-disarm type="button">Keep my call</button></div>');
  const keep = document.getElementById('keep');
  let confirmations = 0;
  btn.addEventListener('click', () => confirmations++);
  btn.focus();
  btn.click();
  assert.ok(btn.classList.contains('is-armed'));
  btn.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true, relatedTarget: keep }));
  assert.ok(btn.classList.contains('is-armed'), 'Tab to explicit keep must not hide it');
  keep.focus();
  keep.click();
  assert.equal(confirmations, 0);
  assert.ok(!btn.classList.contains('is-armed'));
  assert.equal(document.activeElement, btn);
});

test('press: disabled pills never press or click', () => {
  const { window, btn } = setup('<button class="pill-btn pill-btn--filled" type="button" aria-disabled="true">Full</button>');
  let clicks = 0;
  btn.addEventListener('click', () => clicks++);
  pointer(window, 'pointerdown', btn);
  assert.ok(!btn.classList.contains('is-pressed'));
  btn.click();
  assert.equal(clicks, 0);
});

test('press: busy locks the width, runs the ink and settles to success or error', async () => {
  const { window, btn } = setup('<button class="pill-btn pill-btn--filled" type="button">Book it</button>');
  const p = window.PillPress.busy(btn, new Promise((r) => setTimeout(r, 20)));
  assert.equal(btn.getAttribute('aria-busy'), 'true');
  assert.equal(btn.style.width, '120px');
  const ink = btn.querySelector('.ink-status');
  assert.ok(ink.classList.contains('is-loading'));
  await p;
  assert.equal(btn.getAttribute('aria-busy'), null);
  assert.ok(btn.classList.contains('is-ok'));
  assert.ok(ink.classList.contains('is-ok'));
  const q = window.PillPress.busy(btn, Promise.reject(new Error('no')));
  await q.catch(() => {});
  assert.ok(btn.classList.contains('is-bad'));
});
