// CSS radius policy guard: enforces semantic radius tokens, <= 12px max
// surface radii, and CTA-only pill shapes across all active stylesheets.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const SKIPPED_FILES = new Set([
  'css/components/navbar.css',
  'css/components/scroll-stack.css'
]);

const CTA_PILL_SELECTORS = new Set([
  '.pill-btn',
  '.talk-chip--nav .talk-chip-copy'
]);

// True circular form controls and indicators that use --rounded-full / 9999px
// for standard circles and toggle switches rather than pill badges.
const CIRCULAR_CONTROL_ALLOWLIST = new Set([
  '.radio-mark',
  '.radio-mark::after',
  '.toggle-track',
  '.toggle-thumb',
  '.consent-switch',
  '.stepper-dot',
  '.stepper-dot::after'
]);

// Known token pixel equivalents (assuming 1rem = 16px).
const TOKEN_PX = {
  '--rounded-none': 0,
  '--rounded-xs': 1,
  '--rounded-sm': 2,
  '--rounded': 4,
  '--rounded-md': 6,
  '--rounded-lg': 8,
  '--rounded-xl': 12,
  '--rounded-2xl': 16,
  '--rounded-3xl': 24,
  '--rounded-full': 9999,
  '--rounded-pill': 800,
  '--radius-card': 12,
  '--radius-panel': 8,
  '--radius-badge': 6,
  '--radius-cta-pill': 9999,
  '--radius-xl': 12
};

// Dynamic or non-surface radius variables allowed as-is.
const DYNAMIC_RADIUS_VARS = new Set([
  '--rsheet-r',
  '--scrollbar-thumb-radius'
]);

function getActiveStylesheets() {
  const active = new Set();
  const mainCss = src('css/main.css');
  for (const m of mainCss.matchAll(/@import\s+['"]([^'"]+)['"]\s*;/g)) {
    const rel = path.posix.join('css', m[1]);
    if (!SKIPPED_FILES.has(rel)) active.add(rel);
  }
  const pagesDir = path.join(root, 'css', 'pages');
  for (const entry of fs.readdirSync(pagesDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.css')) {
      const rel = path.posix.join('css/pages', entry.name);
      if (!SKIPPED_FILES.has(rel)) active.add(rel);
    }
  }
  return [...active].sort();
}

function splitRadiusTokens(value) {
  const tokens = [];
  let depth = 0;
  let current = '';
  for (const ch of value.trim()) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if ((ch === ' ' || ch === '\t' || ch === '\n' || ch === '/') && depth === 0) {
      if (current) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current) tokens.push(current);
  return tokens;
}

function parseRadiusTokenPx(token) {
  const t = token.replace(/!important$/i, '').trim();
  if (!t || t === '0' || t === 'inherit' || t === 'initial' || t === 'unset' || t === 'none') {
    return { kind: 'ok', px: 0 };
  }
  if (t === '50%') {
    return { kind: 'circle', px: 0 };
  }
  const pxMatch = t.match(/^([0-9]*\.?[0-9]+)px$/);
  if (pxMatch) {
    const px = Number(pxMatch[1]);
    return { kind: px >= 999 ? 'pill' : 'length', px };
  }
  const remMatch = t.match(/^([0-9]*\.?[0-9]+)rem$/);
  if (remMatch) {
    const px = Number(remMatch[1]) * 16;
    return { kind: px >= 500 ? 'pill' : 'length', px };
  }
  const varMatch = t.match(/^var\(\s*(--[a-z0-9-]+)(?:\s*,[^)]+)?\)$/i);
  if (varMatch) {
    const name = varMatch[1];
    if (DYNAMIC_RADIUS_VARS.has(name)) {
      return { kind: 'ok', px: 0 };
    }
    if (Object.hasOwn(TOKEN_PX, name)) {
      const px = TOKEN_PX[name];
      return { kind: px >= 500 ? 'pill' : 'length', px, varName: name };
    }
  }
  return { kind: 'unknown', px: 0 };
}

test('radius tokens: css/base/variables.css defines the four semantic radius tokens', () => {
  const varsCss = src('css/base/variables.css');
  assert.match(varsCss, /--radius-card:\s*var\(--rounded-xl\)\s*;/);
  assert.match(varsCss, /--radius-panel:\s*var\(--rounded-lg\)\s*;/);
  assert.match(varsCss, /--radius-badge:\s*var\(--rounded-md\)\s*;/);
  assert.match(varsCss, /--radius-cta-pill:\s*var\(--rounded-full\)\s*;/);
});

test('radius policy: CTA pills use var(--radius-cta-pill)', () => {
  const buttonsCss = src('css/components/buttons.css');
  assert.match(buttonsCss, /\.pill-btn\s*\{[^}]*border-radius:\s*var\(--radius-cta-pill\)\s*;/);

  const talkChipCss = src('css/components/talk-chip.css');
  assert.match(talkChipCss, /\.talk-chip--nav\s+\.talk-chip-copy\s*\{[^}]*border-radius:\s*var\(--radius-cta-pill\)\s*;/);
});

test('radius policy: active stylesheets enforce <= 12px surfaces and CTA-only pills', () => {
  const files = getActiveStylesheets();
  assert.ok(files.length > 0, 'expected active stylesheets to scan');

  const violations = [];

  for (const rel of files) {
    const css = src(rel);
    const ast = postcss.parse(css, { from: rel });

    ast.walkDecls(/^border-(?:(?:top|bottom)-(?:left|right)-)?radius$/, (decl) => {
      const rule = decl.parent;
      const selectors = rule && rule.type === 'rule'
        ? rule.selectors.map((s) => s.trim())
        : ['<unknown>'];
      const line = decl.source?.start?.line ?? 0;
      const tokens = splitRadiusTokens(decl.value);

      for (const token of tokens) {
        const parsed = parseRadiusTokenPx(token);

        if (parsed.kind === 'pill') {
          const allCta = selectors.every((s) => CTA_PILL_SELECTORS.has(s));
          const allAllowlisted = selectors.every((s) => CIRCULAR_CONTROL_ALLOWLIST.has(s));

          if (allCta) {
            if (parsed.varName !== '--radius-cta-pill') {
              violations.push(`${rel}:${line} (${selectors.join(', ')}): CTA pill must use var(--radius-cta-pill), got "${decl.value}"`);
            }
          } else if (!allAllowlisted) {
            violations.push(`${rel}:${line} (${selectors.join(', ')}): non-CTA pill radius "${decl.value}" is forbidden`);
          }
        } else if (parsed.kind === 'length' && parsed.px > 12) {
          violations.push(`${rel}:${line} (${selectors.join(', ')}): border-radius "${decl.value}" (${parsed.px}px) exceeds 12px max`);
        }
      }
    });
  }

  assert.deepEqual(violations, [], `CSS radius policy violations:\n${violations.join('\n')}`);
});
