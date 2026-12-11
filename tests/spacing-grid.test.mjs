// CI ratchet enforcing the 8pt spacing grid across css/**/*.css and
// pages/design-system.html. Modeled on the LEGACY ratchet in tests/ui-system.test.mjs.
// Use --space-* tokens from css/base/variables.css instead of raw off-8pt pixel values.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

const EXCLUDED_STYLESHEETS = new Set([
  'css/base/reset.css',
  'css/base/noscript.css',
  'css/components/scroll-stack.css'
]);

const DESIGN_SYSTEM_HTML = 'pages/design-system.html';

const SPACING_PROP_RE =
  /^(?:padding(?:-(?:top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?|margin(?:-(?:top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?|(?:row-|column-)?gap|scroll-margin(?:-(?:top|right|bottom|left|inline|block))?)$/;

// Ratchet: files with remaining raw off-8pt-grid spacing declarations.
// Counts may only decrease; delete each entry once it reaches 0.
const LEGACY_OFF_GRID_SPACING = {
  'css/components/api-status.css': 3,
  'css/components/audio-toggle.css': 6,
  'css/components/buttons.css': 2,
  'css/components/cards.css': 1,
  'css/components/command-deck.css': 13,
  'css/components/commit-field.css': 7,
  'css/components/consent-banner.css': 4,
  'css/components/control-dock.css': 2,
  'css/components/custom-scrollbar.css': 1,
  'css/components/hud.css': 2,
  'css/components/navbar.css': 52,
  'css/components/overlap-deck.css': 3,
  'css/components/particle-text.css': 1,
  'css/components/playful.css': 7,
  'css/components/pointer-play.css': 1,
  'css/components/resume-sheet.css': 3,
  'css/components/role-ledger.css': 8,
  'css/components/scroll-reveal.css': 6,
  'css/components/section-heading.css': 2,
  'css/components/ship-status.css': 5,
  'css/components/stack-chip.css': 1,
  'css/components/sticker.css': 5,
  'css/components/stretch-rail.css': 3,
  'css/components/surface.css': 2,
  'css/components/talk-chip.css': 4,
  'css/components/theme-toggle.css': 2,
  'css/components/time-rail.css': 1,
  'css/components/way-back.css': 1,
  'css/pages/404.css': 1,
  'css/pages/about.css': 11,
  'css/pages/case-study.css': 7,
  'css/pages/home.css': 5,
  'css/pages/projects.css': 27,
  'css/pages/resume.css': 7,
  'css/pages/slash.css': 7,
  'css/utilities/display.css': 1,
  'css/utilities/glass.css': 1,
  'css/utilities/icons.css': 1,
  'css/utilities/text.css': 1
};

function hasOffGridPx(value) {
  for (const m of value.matchAll(/(-?\d+(?:\.\d+)?)px\b/gi)) {
    const n = Math.abs(parseFloat(m[1]));
    if (n !== 0 && n % 8 !== 0) return true;
  }
  return false;
}

export function findOffGridSpacing(cssText) {
  const clean = cssText.replace(/\/\*[\s\S]*?\*\//g, '');
  const hits = [];
  for (const m of clean.matchAll(/([a-z-]+)\s*:\s*([^;{}]+)(?:;|\})/gi)) {
    const prop = m[1].toLowerCase();
    const value = m[2].trim();
    if (SPACING_PROP_RE.test(prop) && hasOffGridPx(value)) {
      hits.push(`${prop}: ${value}`);
    }
  }
  return hits;
}

function extractInlineStyles(html) {
  return [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)]
    .map((m) => m[1])
    .join('\n');
}

function offGridForFile(file) {
  const content = src(file);
  const css = file.endsWith('.html') ? extractInlineStyles(content) : content;
  return findOffGridSpacing(css);
}

test('spacing grid: scanner flags raw off-8pt-grid px and allows tokens and 8pt multiples', () => {
  assert.deepEqual(
    findOffGridSpacing(`
      .good {
        padding: var(--space-4) var(--space-6);
        margin: 0 16px -8px;
        gap: var(--space-1);
        scroll-margin-top: calc(var(--space-16) + var(--space-12));
      }
    `),
    []
  );
  assert.deepEqual(
    findOffGridSpacing(`
      .bad {
        padding: 10px 16px;
        margin-top: -6px;
        gap: 12px;
        scroll-margin-top: 110px;
      }
    `),
    ['padding: 10px 16px', 'margin-top: -6px', 'gap: 12px', 'scroll-margin-top: 110px']
  );
});

test('spacing grid: stylesheets and design-system.html use --space-* tokens or 8pt multiples', () => {
  const files = [
    ...walk('css', '.css').filter((f) => !EXCLUDED_STYLESHEETS.has(f)),
    DESIGN_SYSTEM_HTML
  ];
  const problems = [];
  for (const file of files) {
    const hits = offGridForFile(file);
    const allowed = LEGACY_OFF_GRID_SPACING[file] || 0;
    if (hits.length > allowed) {
      problems.push(
        `${file}: ${hits.length} off-8pt-grid spacing declarations (allowed ${allowed}). ` +
          `Use --space-* tokens from css/base/variables.css. Found: ${hits.slice(0, 5).join('; ')}`
      );
    }
  }
  assert.deepEqual(problems, []);
});

test('spacing grid: the ratchet list has no stale or zero-count entries', () => {
  for (const [file, allowed] of Object.entries(LEGACY_OFF_GRID_SPACING)) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} no longer exists, drop it`);
    const n = offGridForFile(file).length;
    assert.ok(n <= allowed, `${file} grew to ${n} (allowed ${allowed})`);
    assert.ok(n > 0, `${file} is fully on the 8pt grid now, delete its line from LEGACY_OFF_GRID_SPACING`);
  }
});
