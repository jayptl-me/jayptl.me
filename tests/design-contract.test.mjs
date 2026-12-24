// Drift guards for the root DESIGN.md contract, live CSS token layers,
// and the /design-system visual showcase (pages/design-system.html).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const TIER_EDGES = new Set([
  'min:600',
  'max:599.98',
  'min:1024',
  'max:1023.98',
  'min:1440',
  'max:1439.98'
]);

function extractCssVarHex(css, varName) {
  const escaped = varName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}:\\s*(#[0-9a-fA-F]{3,8})\\b`));
  return match ? match[1].toLowerCase() : null;
}

/* ---- Root DESIGN.md presence and governance sections -------------------- */

test('design-contract: root DESIGN.md exists with required governance sections', () => {
  const contractPath = path.join(root, 'DESIGN.md');
  assert.ok(fs.existsSync(contractPath), 'Root DESIGN.md must exist');

  const md = src('DESIGN.md');
  const requiredMarkers = [
    /Light blue ramp/i,
    /Dark turquoise ramp/i,
    /Semantic `--theme-\*` tokens/i,
    /Shared `--sf-\*` surface tokens/i,
    /8pt spacing grid/i,
    /--space-0/,
    /--space-32/,
    /Hairline borders/i,
    /\.sf-card[\s\S]*20px/i,
    /\.pill-btn/,
    /599\.98.*600.*1023\.98.*1024.*1439\.98.*1440/,
    /4\.5:1/,
    /24x24/,
    /stroke-width="1\.5"/,
    /prefers-reduced-motion:\s*reduce/i
  ];

  for (const pattern of requiredMarkers) {
    assert.match(md, pattern, `DESIGN.md is missing required contract rule: ${pattern}`);
  }
});

test('design-contract: DESIGN.md is excluded from dist/ in scripts/build.js', () => {
  const buildScript = src('scripts/build.js');
  assert.match(buildScript, /exclude:\s*\[[\s\S]*?'DESIGN\.md'[\s\S]*?\]/, 'scripts/build.js must exclude DESIGN.md');

  const distCopy = path.join(root, 'dist', 'DESIGN.md');
  assert.ok(!fs.existsSync(distCopy), 'DESIGN.md must never be published into dist/');
});

/* ---- Live CSS token parity ---------------------------------------------- */

test('design-contract: documented hex tokens in DESIGN.md match live CSS definitions', () => {
  const md = src('DESIGN.md').toLowerCase();
  const variablesCss = src('css/base/variables.css');
  const themeCss = src('css/base/theme.css');
  const surfaceCss = src('css/components/surface.css');

  const primaryStops = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900'];
  for (const stop of primaryStops) {
    const token = `--primary-${stop}`;
    const hex = extractCssVarHex(variablesCss, token);
    assert.ok(hex, `Expected ${token} hex definition in css/base/variables.css`);
    assert.match(
      md,
      new RegExp(`\\\`${token}\\\`[^\\n]*\\\`${hex}\\\``),
      `DESIGN.md must document ${token} as ${hex}`
    );
  }

  const accentStops = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900'];
  for (const stop of accentStops) {
    const token = `--accent-${stop}`;
    const hex = extractCssVarHex(variablesCss, token);
    assert.ok(hex, `Expected ${token} hex definition in css/base/variables.css`);
    assert.match(
      md,
      new RegExp(`\\\`${token}\\\`[^\\n]*\\\`${hex}\\\``),
      `DESIGN.md must document ${token} as ${hex}`
    );
  }

  const darkInkHand = extractCssVarHex(themeCss, '--ink-hand');
  assert.equal(darkInkHand, '#b3f4f8', 'css/base/theme.css dark --ink-hand must be #b3f4f8');
  assert.ok(md.includes(darkInkHand), `DESIGN.md must document dark --ink-hand ${darkInkHand}`);

  const lightMuted = extractCssVarHex(themeCss, '--theme-text-muted');
  assert.ok(lightMuted && md.includes(lightMuted), `DESIGN.md must document light --theme-text-muted ${lightMuted}`);
  assert.ok(md.includes('#a3a3a3'), 'DESIGN.md must document dark --theme-text-muted #a3a3a3');

  const lightBezel = extractCssVarHex(surfaceCss, '--sf-bezel');
  assert.ok(lightBezel && md.includes(lightBezel), `DESIGN.md must document light --sf-bezel ${lightBezel}`);
  assert.ok(md.includes('#05080d'), 'DESIGN.md must document dark --sf-bezel #05080d');
  assert.ok(md.includes('#ff8a80'), 'DESIGN.md must document dark --sf-bad #ff8a80');
  assert.match(surfaceCss, /\.sf-card\s*\{[^}]*border-radius:\s*20px;/, 'surface.css .sf-card 20px exception must match DESIGN.md');
});

/* ---- pages/design-system.html parity and layout hygiene ----------------- */

test('design-contract: pages/design-system.html syncs copy, swatches, and component notes', () => {
  const html = src('pages/design-system.html');
  const variablesCss = src('css/base/variables.css');
  const themeCss = src('css/base/theme.css');

  assert.match(html, /DESIGN\.md/, 'pages/design-system.html must reference root DESIGN.md');
  assert.ok(!/single source of truth/i.test(html), 'pages/design-system.html must not claim to be the single source of truth');
  assert.ok(!/dossier\s*04/i.test(html), 'pages/design-system.html must not cite missing dossier 04');
  assert.ok(!/scroll-stack/i.test(html), 'pages/design-system.html must not cite retired scroll-stack');
  assert.match(html, /overlap-deck/, 'pages/design-system.html must reference overlap-deck');
  assert.match(html, /id="ds-contract"[^>]*>Contract law</, 'pages/design-system.html must include the Contract law section');

  const primary700 = extractCssVarHex(variablesCss, '--primary-700');
  const primary800 = extractCssVarHex(variablesCss, '--primary-800');
  const darkInkHand = extractCssVarHex(themeCss, '--ink-hand');

  assert.match(
    html,
    new RegExp(`background:${primary700}[^>]*><\\/span><span class="meta"><b>700<\\/b>${primary700}`),
    `Light blue 700 swatch must match css/base/variables.css (${primary700})`
  );
  assert.match(
    html,
    new RegExp(`background:${primary800}[^>]*><\\/span><span class="meta"><b>800<\\/b>${primary800}`),
    `Light blue 800 swatch must match css/base/variables.css (${primary800})`
  );
  assert.match(
    html,
    new RegExp(`background:${darkInkHand}[^>]*><\\/span><span class="meta"><b>ink<\\/b>${darkInkHand}`),
    `Dark ink swatch must match css/base/theme.css (${darkInkHand})`
  );
  assert.ok(!/#123b42/i.test(html), 'Stale dark ink hex #123b42 must be removed from pages/design-system.html');
  assert.match(html, /17\.2:1/, 'Dark handwriting ink note must document 17.2:1 contrast');
});

test('design-contract: pages/design-system.html uses only defined --space-* tokens and 8pt spacing', () => {
  const variablesCss = src('css/base/variables.css');
  const html = src('pages/design-system.html');

  const definedSpaces = new Set(
    [...variablesCss.matchAll(/(--space-[a-z0-9-]+)\s*:/g)].map((m) => m[1])
  );

  const undefinedTokens = [];
  for (const match of html.matchAll(/var\(\s*(--space-[a-z0-9-]+)/g)) {
    if (!definedSpaces.has(match[1])) {
      undefinedTokens.push(match[1]);
    }
  }
  assert.deepEqual(undefinedTokens, [], `Undefined --space-* tokens in pages/design-system.html: ${undefinedTokens.join(', ')}`);

  const offGridMatches = [...html.matchAll(/(?:margin|padding|gap)\s*:\s*[^;"'}]*\b(?:6px|10px|14px|18px)\b/g)].map(
    (m) => m[0]
  );
  assert.deepEqual(offGridMatches, [], `Off-grid spacing literals found in pages/design-system.html: ${offGridMatches.join('; ')}`);
});

test('design-contract: pages/design-system.html uses only canonical screen-tier breakpoints', () => {
  const html = src('pages/design-system.html');
  const offTier = [];

  for (const media of html.matchAll(/@media[^{]*\{/g)) {
    for (const [, kind, value, unit] of media[0].matchAll(/(min|max)-width:\s*([0-9.]+)(px|em|rem)/g)) {
      if (unit !== 'px' || !TIER_EDGES.has(`${kind}:${value}`)) {
        offTier.push(`${kind}-width: ${value}${unit}`);
      }
    }
  }
  assert.deepEqual(offTier, [], `Off-tier breakpoints in pages/design-system.html: ${offTier.join(', ')}`);
});

test('design-contract: contrast claims distinguish the black reference from measured composites', () => {
  const md = src('DESIGN.md');
  const html = src('pages/design-system.html');
  assert.match(md, /17\.2:1.*against `#000000`/);
  assert.match(md, /token checks alone do not prove WCAG conformance/i);
  assert.match(html, /Target WCAG AA for normal text in both themes; check actual backgrounds/);
  assert.doesNotMatch(html, /Every text and ink pair passes WCAG AA/i);
  assert.doesNotMatch(md, /17\.2:1[^\n]*over dark surfaces/);
});
