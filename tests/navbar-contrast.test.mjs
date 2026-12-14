// Guard WCAG 2.2 SC 1.4.3 Contrast (Minimum) on light-mode navbar CTA
// (.nav-cta-btn) and mobile highlight pill (.mobile-social-pill.highlight).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function parseHex(hex) {
  const clean = hex.trim().replace(/^#/, '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function luminance([r, g, b]) {
  const chan = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
}

function contrastRatio(fgHex, bgHex) {
  const l1 = Math.max(luminance(parseHex(fgHex)), luminance(parseHex(bgHex)));
  const l2 = Math.min(luminance(parseHex(fgHex)), luminance(parseHex(bgHex)));
  return (l1 + 0.05) / (l2 + 0.05);
}

function ruleBody(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  return m ? m[1] : '';
}

test('navbar contrast: light-mode .nav-cta-btn and .mobile-social-pill.highlight use --theme-primary gradient stops', () => {
  const css = read('css/components/navbar.css');

  const desktopCta = ruleBody(css, 'html[data-theme="light"] .nav-cta-btn');
  assert.ok(desktopCta, 'html[data-theme="light"] .nav-cta-btn rule must exist');
  assert.match(desktopCta, /background:\s*linear-gradient\(135deg,\s*var\(--theme-primary\)\s*0%,\s*var\(--theme-primary-hover\)\s*100%\)/);
  assert.match(desktopCta, /color:\s*var\(--white\)/);
  assert.ok(!/background:[^;]*var\(--primary-500\)/.test(desktopCta), '.nav-cta-btn must not use low-contrast --primary-500 background');

  const mobileHighlight = ruleBody(css, 'html[data-theme="light"] .mobile-social-pill.highlight');
  assert.ok(mobileHighlight, 'html[data-theme="light"] .mobile-social-pill.highlight rule must exist');
  assert.match(mobileHighlight, /background:\s*linear-gradient\(135deg,\s*var\(--theme-primary\),\s*var\(--theme-primary-hover\)\)/);
  assert.match(mobileHighlight, /color:\s*var\(--white\)/);
  assert.ok(!/background:[^;]*var\(--primary-500\)/.test(mobileHighlight), '.mobile-social-pill.highlight must not use low-contrast --primary-500 background');
});

test('navbar contrast: resolved light-mode CTA stops pass WCAG 2.2 AA (>= 4.5:1) against white text', () => {
  const themeCss = read('css/base/theme.css');
  const varsCss = read('css/base/variables.css');

  assert.match(themeCss, /:root\s*\{[\s\S]*?--theme-primary:\s*var\(--primary-800\)/);
  assert.match(themeCss, /:root\s*\{[\s\S]*?--theme-primary-hover:\s*var\(--primary-900\)/);
  assert.match(themeCss, /html\[data-theme="light"\]\s*\{[\s\S]*?--theme-primary:\s*var\(--primary-800\)/);
  assert.match(themeCss, /html\[data-theme="light"\]\s*\{[\s\S]*?--theme-primary-hover:\s*var\(--primary-900\)/);

  const primary800 = varsCss.match(/--primary-800:\s*(#[0-9a-fA-F]{6})/)?.[1];
  const primary900 = varsCss.match(/--primary-900:\s*(#[0-9a-fA-F]{6})/)?.[1];
  assert.ok(primary800 && primary900, 'missing --primary-800 or --primary-900 in variables.css');

  const startRatio = contrastRatio('#ffffff', primary800);
  const endRatio = contrastRatio('#ffffff', primary900);

  assert.ok(startRatio >= 4.5, `expected --theme-primary start stop >= 4.5:1, got ${startRatio.toFixed(2)}:1`);
  assert.ok(endRatio >= 4.5, `expected --theme-primary-hover end stop >= 4.5:1, got ${endRatio.toFixed(2)}:1`);
});

test('navbar contrast, negative control: old --primary-500 stop fails 4.5:1 against white text', () => {
  const varsCss = read('css/base/variables.css');
  const primary500 = varsCss.match(/--primary-500:\s*(#[0-9a-fA-F]{6})/)?.[1];
  assert.ok(primary500, 'missing --primary-500 in variables.css');

  const oldRatio = contrastRatio('#ffffff', primary500);
  assert.ok(oldRatio < 4.5, `expected old --primary-500 stop < 4.5:1, got ${oldRatio.toFixed(2)}:1`);
});
