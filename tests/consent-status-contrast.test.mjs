// Guard WCAG 2.2 SC 1.4.3 Contrast (Minimum) on the Privacy Settings dialog's
// "Not set" status badge (.consent-status-value.not-set) in light and dark themes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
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
    1,
  ];
}

function parseColor(str) {
  const trimmed = str.trim();
  if (trimmed.startsWith('#')) return parseHex(trimmed);
  const m = trimmed.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/);
  if (!m) throw new Error(`Unsupported color format: ${str}`);
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
}

function blend(fg, bg) {
  const a = fg[3];
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
    1,
  ];
}

function luminance([r, g, b]) {
  const chan = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
}

function contrastRatio(fgStr, bgStr, backdropStr) {
  const fg = parseColor(fgStr);
  let bg = parseColor(bgStr);
  if (bg[3] < 1) {
    bg = blend(bg, parseColor(backdropStr || '#ffffff'));
  }
  const l1 = Math.max(luminance(fg), luminance(bg));
  const l2 = Math.min(luminance(fg), luminance(bg));
  return (l1 + 0.05) / (l2 + 0.05);
}

function ruleBody(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  return m ? m[1] : '';
}

test('consent status badge: .not-set uses --theme-primary for color and border on --primary-50', () => {
  const css = read('css/components/consent-banner.css');
  const notSet = ruleBody(css, '.consent-status-value.not-set');
  assert.ok(notSet, '.consent-status-value.not-set rule must exist');
  assert.match(notSet, /background:\s*var\(--primary-50\)/);
  assert.match(notSet, /color:\s*var\(--theme-primary\)/);
  assert.match(notSet, /border-color:\s*color-mix\(in oklab,\s*var\(--theme-primary\),\s*transparent 80%\)/);
  assert.ok(!/var\(--primary-700\)/.test(notSet), '.not-set must not use low-contrast --primary-700');

  const accepted = ruleBody(css, '.consent-status-value.accepted');
  assert.match(accepted, /background:\s*var\(--success-50\)/);
  assert.match(accepted, /color:\s*var\(--success-700\)/);

  const declined = ruleBody(css, '.consent-status-value.declined');
  assert.match(declined, /background:\s*var\(--warning-50\)/);
  assert.match(declined, /color:\s*var\(--warning-700\)/);
});

test('consent status badge: resolved token pairs pass WCAG 2.2 AA (>= 4.5:1) in light and dark themes', () => {
  const themeCss = read('css/base/theme.css');
  const varsCss = read('css/base/variables.css');
  const bannerCss = read('css/components/consent-banner.css');

  // Verify semantic mappings exist in theme.css
  assert.match(themeCss, /:root\s*\{[\s\S]*?--theme-primary:\s*var\(--primary-800\)/);
  assert.match(themeCss, /html\[data-theme="light"\]\s*\{[\s\S]*?--theme-primary:\s*var\(--primary-800\)/);
  assert.match(themeCss, /html\[data-theme="dark"\]\s*\{[\s\S]*?--theme-primary:\s*var\(--accent-400\)/);
  assert.match(themeCss, /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{[\s\S]*?:root\s*\{[\s\S]*?--theme-primary:\s*var\(--accent-400\)/);

  const primary50Light = varsCss.match(/--primary-50:\s*(#[0-9a-fA-F]{3,6})/)?.[1];
  const primary800Light = varsCss.match(/--primary-800:\s*(#[0-9a-fA-F]{3,6})/)?.[1];
  const accent400 = varsCss.match(/--accent-400:\s*(#[0-9a-fA-F]{3,6})/)?.[1];
  const primary50Dark = varsCss.match(/html\[data-theme="dark"\][\s\S]*?--primary-50:\s*(rgba\([^)]+\))/)?.[1];
  // Dark surface is a theme token alias (var(--neutral-800) in theme.css),
  // not a hex literal in consent-banner.css; resolve the alias in variables.css.
  const darkSurfaceToken = themeCss.match(/html\[data-theme="dark"\][\s\S]*?--theme-surface-secondary:\s*var\((--[a-z0-9-]+)\)/)?.[1];
  const darkSurface = darkSurfaceToken
    ? varsCss.match(new RegExp(`${darkSurfaceToken}:\\s*(#[0-9a-fA-F]{3,6})`))?.[1]
    : (themeCss.match(/html\[data-theme="dark"\][\s\S]*?--theme-surface-secondary:\s*(#[0-9a-fA-F]{3,6})/)?.[1]
      || bannerCss.match(/html\[data-theme="dark"\][\s\S]*?--theme-surface-secondary:\s*(#[0-9a-fA-F]{3,6})/)?.[1]);

  assert.ok(primary50Light && primary800Light && accent400 && primary50Dark && darkSurface);

  const lightRatio = contrastRatio(primary800Light, primary50Light);
  const darkRatio = contrastRatio(accent400, primary50Dark, darkSurface);
  const darkFallbackRatio = contrastRatio(accent400, primary50Dark, '#343a40');

  assert.ok(lightRatio >= 4.5, `expected light mode contrast >= 4.5:1, got ${lightRatio.toFixed(2)}:1`);
  assert.ok(darkRatio >= 4.5, `expected dark mode contrast >= 4.5:1, got ${darkRatio.toFixed(2)}:1`);
  assert.ok(darkFallbackRatio >= 4.5, `expected dark fallback contrast >= 4.5:1, got ${darkFallbackRatio.toFixed(2)}:1`);
});

test('consent status badge, negative control: old --primary-700 pairing fails 4.5:1 in both themes', () => {
  const lightOld = contrastRatio('#1976d2', '#e3f2fd');
  const darkOld = contrastRatio('#008190', 'rgba(38, 201, 216, 0.07)', '#23272f');
  assert.ok(lightOld < 4.5, `expected old light contrast < 4.5:1, got ${lightOld.toFixed(2)}:1`);
  assert.ok(darkOld < 4.5, `expected old dark contrast < 4.5:1, got ${darkOld.toFixed(2)}:1`);
});

test('consent off-state switch and confirmation toast: token pairs pass WCAG 2.2 contrast in light and dark themes', () => {
  const themeCss = read('css/base/theme.css');
  const varsCss = read('css/base/variables.css');
  const bannerCss = read('css/components/consent-banner.css');

  // Verify off-state switch and toast rules use semantic tokens
  const allBodies = (css, selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return [...css.matchAll(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 'g'))].map((m) => m[1]).join('\n');
  };
  const switchRule = allBodies(bannerCss, '.consent-switch');
  const handleRule = allBodies(bannerCss, '.consent-switch .switch-handle');
  const toastRule = allBodies(bannerCss, '.consent-confirmation-toast');
  assert.match(switchRule, /border:\s*1px solid var\(--theme-text-muted\)/);
  assert.match(handleRule, /background:\s*var\(--theme-text-muted\)/);
  assert.match(toastRule, /background:\s*var\(--theme-primary\)/);
  assert.match(toastRule, /color:\s*var\(--theme-text-inverse\)/);
  assert.match(toastRule, /z-index:\s*var\(--z-notification\)/);

  // Resolve light/dark tokens
  const white = varsCss.match(/--white:\s*(#[0-9a-fA-F]{3,6})/)?.[1];
  const neutral100 = varsCss.match(/--neutral-100:\s*(#[0-9a-fA-F]{3,6})/)?.[1];
  const neutral800 = varsCss.match(/--neutral-800:\s*(#[0-9a-fA-F]{3,6})/)?.[1];
  const neutral900 = varsCss.match(/--neutral-900:\s*(#[0-9a-fA-F]{3,6})/)?.[1];
  const primary800 = varsCss.match(/--primary-800:\s*(#[0-9a-fA-F]{3,6})/)?.[1];
  const accent400 = varsCss.match(/--accent-400:\s*(#[0-9a-fA-F]{3,6})/)?.[1];
  const mutedLight = themeCss.match(/:root\s*\{[\s\S]*?--theme-text-muted:\s*(#[0-9a-fA-F]{3,6})/)?.[1];
  const mutedDark = themeCss.match(/html\[data-theme="dark"\][\s\S]*?--theme-text-muted:\s*(#[0-9a-fA-F]{3,6})/)?.[1];

  assert.ok(white && neutral100 && neutral800 && neutral900 && primary800 && accent400 && mutedLight && mutedDark);

  // Off-state switch non-text contrast (SC 1.4.11 >= 3.0:1)
  const lightBorderVsRow = contrastRatio(mutedLight, neutral100);
  const lightHandleVsTrack = contrastRatio(mutedLight, white);
  const darkBorderVsRow = contrastRatio(mutedDark, neutral800);
  const darkHandleVsTrack = contrastRatio(mutedDark, neutral900);

  assert.ok(lightBorderVsRow >= 3.0, `light switch border-vs-row expected >= 3.0:1, got ${lightBorderVsRow.toFixed(2)}:1`);
  assert.ok(lightHandleVsTrack >= 3.0, `light switch handle-vs-track expected >= 3.0:1, got ${lightHandleVsTrack.toFixed(2)}:1`);
  assert.ok(darkBorderVsRow >= 3.0, `dark switch border-vs-row expected >= 3.0:1, got ${darkBorderVsRow.toFixed(2)}:1`);
  assert.ok(darkHandleVsTrack >= 3.0, `dark switch handle-vs-track expected >= 3.0:1, got ${darkHandleVsTrack.toFixed(2)}:1`);

  // Confirmation toast text contrast (SC 1.4.3 >= 4.5:1)
  const lightToast = contrastRatio(white, primary800);
  const darkToast = contrastRatio(neutral900, accent400);

  assert.ok(lightToast >= 4.5, `light toast contrast expected >= 4.5:1, got ${lightToast.toFixed(2)}:1`);
  assert.ok(darkToast >= 4.5, `dark toast contrast expected >= 4.5:1, got ${darkToast.toFixed(2)}:1`);
});

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function waitForPort(port, timeoutMs = 5000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    function attempt() {
      const sock = net.createConnection({ host: '127.0.0.1', port });
      sock.once('connect', () => {
        sock.destroy();
        resolve();
      });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for server on port ${port}`));
        } else {
          setTimeout(attempt, 100);
        }
      });
    }
    attempt();
  });
}

function findPlaywrightPython() {
  const candidates = ['/opt/jules/playwright/bin/python', 'python3'];
  for (const bin of candidates) {
    if (bin.startsWith('/') && !fs.existsSync(bin)) continue;
    try {
      execFileSync(bin, ['-c', 'import playwright.sync_api'], { stdio: 'ignore' });
      return bin;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

test('consent status badge (Playwright): Not set badge contrast >= 4.5:1 in light and dark themes', async (t) => {
  const pyBin = findPlaywrightPython();
  if (!pyBin) {
    t.skip('Playwright runtime not installed in this environment');
    return;
  }

  const distPrivacy = path.join(root, 'dist', 'pages', 'privacy.html');
  assert.ok(fs.existsSync(distPrivacy), 'dist/ must be built before running browser contrast check');

  const port = await findFreePort();
  const server = spawn(process.execPath, [path.join(root, 'scripts', 'server.js')], {
    cwd: root,
    env: { ...process.env, PORT: String(port) },
    stdio: 'ignore',
  });

  try {
    await waitForPort(port);
    const script = `
import json, sys
from playwright.sync_api import sync_playwright

port = int(sys.argv[1])
JS = """
() => {
  const el = document.querySelector('#consent-settings-dialog .consent-status-value.not-set');
  if (!el) return null;
  function parseColor(str) {
    const m = str.match(/rgba?\\\\((\\\\d+(?:\\\\.\\\\d+)?),\\\\s*(\\\\d+(?:\\\\.\\\\d+)?),\\\\s*(\\\\d+(?:\\\\.\\\\d+)?)(?:,\\\\s*(\\\\d+(?:\\\\.\\\\d+)?))?\\\\)/);
    if (!m) return null;
    return [parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]), m[4] === undefined ? 1 : parseFloat(m[4])];
  }
  function blend(fg, bg) {
    const a = fg[3];
    return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1];
  }
  function effectiveBg(node) {
    const layers = [];
    let cur = node;
    while (cur && cur.nodeType === 1) {
      const c = parseColor(getComputedStyle(cur).backgroundColor);
      if (c && c[3] > 0) layers.push(c);
      cur = cur.parentElement;
    }
    let acc = [255, 255, 255, 1];
    for (let i = layers.length - 1; i >= 0; i--) acc = blend(layers[i], acc);
    return acc;
  }
  function lum([r, g, b]) {
    const chan = [r, g, b].map(v => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
  }
  const cs = getComputedStyle(el);
  const fg = parseColor(cs.color);
  const bg = effectiveBg(el);
  function ratio(a, b) {
    const l1 = Math.max(lum(a), lum(b));
    const l2 = Math.min(lum(a), lum(b));
    return Number(((l1 + 0.05) / (l2 + 0.05)).toFixed(2));
  }
  const sw = document.querySelector('#consent-settings-dialog #analyticsSwitch');
  const row = document.querySelector('#consent-settings-dialog .consent-toggle-row');
  const handle = sw ? sw.querySelector('.switch-handle') : null;
  const swCs = sw ? getComputedStyle(sw) : null;
  const handleCs = handle ? getComputedStyle(handle) : null;
  const toast = document.querySelector('.consent-confirmation-toast');
  const toastCs = toast ? getComputedStyle(toast) : null;
  return {
    text: el.textContent.trim(),
    color: cs.color,
    ratio: ratio(fg, bg),
    switchBorderRatio: sw && row ? ratio(parseColor(swCs.borderColor), effectiveBg(row)) : null,
    switchHandleRatio: sw && handle ? ratio(parseColor(handleCs.backgroundColor), effectiveBg(sw)) : null,
    toastRatio: toast ? ratio(parseColor(toastCs.color), parseColor(toastCs.backgroundColor)) : null,
    toastRole: toast ? toast.getAttribute('role') : null,
    toastLive: toast ? toast.getAttribute('aria-live') : null,
  };
}
"""
out = {}
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    for name, scheme, override in [
        ('light', 'light', None),
        ('dark', 'dark', None),
        ('dark_os_light_override', 'dark', 'light'),
    ]:
        ctx = browser.new_context(viewport={'width': 1280, 'height': 800}, color_scheme=scheme)
        page = ctx.new_page()
        page.goto(f'http://127.0.0.1:{port}/privacy', wait_until='networkidle')
        if override:
            page.evaluate(f"document.documentElement.setAttribute('data-theme', '{override}')")
        page.click('#privacySettingsBtn')
        page.wait_for_selector('#consent-settings-dialog .consent-status-value.not-set', state='visible')
        page.evaluate("window.consentBanner.showConfirmation('Analytics disabled.')")
        page.wait_for_selector('.consent-confirmation-toast.is-visible', state='visible')
        out[name] = page.evaluate(JS)
        ctx.close()
    browser.close()
print(json.dumps(out))
`;
    const stdout = execFileSync(pyBin, ['-c', script, String(port)], { encoding: 'utf8' });
    const res = JSON.parse(stdout);
    for (const [mode, info] of Object.entries(res)) {
      assert.ok(info, `${mode}: .consent-status-value.not-set not found`);
      assert.equal(info.text, 'Not set');
      assert.ok(info.ratio >= 4.5, `${mode}: expected badge contrast >= 4.5:1, got ${info.ratio}:1 (${info.color})`);
      assert.ok(info.switchBorderRatio >= 3.0, `${mode}: expected off-state switch border contrast >= 3.0:1, got ${info.switchBorderRatio}:1`);
      assert.ok(info.switchHandleRatio >= 3.0, `${mode}: expected off-state switch handle contrast >= 3.0:1, got ${info.switchHandleRatio}:1`);
      assert.ok(info.toastRatio >= 4.5, `${mode}: expected toast contrast >= 4.5:1, got ${info.toastRatio}:1`);
      assert.equal(info.toastRole, 'status', `${mode}: toast must have role="status"`);
      assert.equal(info.toastLive, 'polite', `${mode}: toast must have aria-live="polite"`);
    }
  } finally {
    server.kill('SIGTERM');
  }
});
