// Route head parity and selected-theme chrome regressions. No hard lengths,
// copy rewrites, date stamps, or platform-specific installation claims.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { Window } from 'happy-dom';

const require = createRequire(import.meta.url);
const { HTML_FILES, ERROR_PAGES } = require('../scripts/routes.js');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const COLORS = ['#ffffff', '#000000'];
const QUERIES = ['(prefers-color-scheme: light)', '(prefers-color-scheme: dark)'];

function offlineWindow() {
  return new Window({
    url: 'http://127.0.0.1/',
    settings: { disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true, disableCSSFileLoading: true, disableIframePageLoading: true },
  });
}

function validateHead(html, { errorPage = false } = {}) {
  const window = offlineWindow();
  try {
    const document = new window.DOMParser().parseFromString(html, 'text/html');
    const problems = [];
    const manifest = [...document.head.querySelectorAll('link[rel="manifest"]')];
    if (manifest.length !== 1 || manifest[0].getAttribute('href') !== '/site.webmanifest') problems.push('manifest parity');
    const names = [...document.head.querySelectorAll('meta[property="og:site_name"]')];
    if (names.length !== 1 || names[0].getAttribute('content') !== 'Jay Patel') problems.push('site-name parity');
    const theme = [...document.head.querySelectorAll('meta[name="theme-color"]')];
    if (theme.length !== 2 || QUERIES.some((media, i) => theme.filter(tag =>
      tag.getAttribute('media') === media && tag.getAttribute('content') === COLORS[i]).length !== 1
    )) problems.push('light/dark theme-color parity');
    if (document.head.querySelector('meta[name="title"]')) problems.push('obsolete duplicate meta title');
    if (errorPage) {
      if (document.head.querySelector('link[rel="canonical"],meta[property="og:url"]')) problems.push('error page gained canonical URL');
      if (!document.head.querySelector('meta[name="robots"]')?.getAttribute('content')?.includes('noindex')) problems.push('error page lost noindex');
    }
    return problems;
  } finally { window.close(); }
}

for (const file of HTML_FILES) {
  test(`head parity: ${file}`, () => {
    assert.deepEqual(validateHead(read(file), { errorPage: ERROR_PAGES.includes(file) }), []);
  });
}

test('head parity checks reject missing, duplicate and incorrect head metadata', () => {
  const tags = '<link rel="manifest" href="/site.webmanifest"><meta property="og:site_name" content="Jay Patel"><meta name="theme-color" media="(prefers-color-scheme: light)" content="#ffffff"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#000000">';
  const html = (head) => `<html><head>${head}</head><body></body></html>`;
  assert.deepEqual(validateHead(html(tags)), []);
  assert.ok(validateHead(html(tags.replace('<link rel="manifest" href="/site.webmanifest">', ''))).includes('manifest parity'));
  assert.ok(validateHead(html(tags + '<meta property="og:site_name" content="Jay Patel">')).includes('site-name parity'));
  assert.ok(validateHead(html(tags.replace('#000000', '#ff0000'))).includes('light/dark theme-color parity'));
  assert.ok(validateHead(html(tags + '<meta name="title" content="old">')).includes('obsolete duplicate meta title'));
  assert.ok(validateHead(html(tags + '<link rel="canonical" href="/">'), { errorPage: true }).includes('error page gained canonical URL'));
});

test('manifest keeps black launch fallback, standalone identity and neutral chrome; public role matches resume', () => {
  const manifest = JSON.parse(read('site.webmanifest'));
  assert.equal(manifest.background_color, '#000000');
  assert.equal(manifest.theme_color, '#000000');
  assert.equal(manifest.name, 'Jay Patel Portfolio');
  assert.equal(manifest.short_name, 'Jay Patel');
  assert.equal(manifest.id, '/');
  assert.equal(manifest.start_url, '/?source=pwa');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  const role = JSON.parse(read('assets/resumes/resume.json')).basics.label;
  assert.equal(read('humans.txt').match(/^Role:\s*(.+)$/m)?.[1], role);
});

function runtimeEnvironment({ stored, dark = false, noJs = false, metaFault = null }) {
  const window = offlineWindow();
  const document = window.document;
  document.head.innerHTML = '<meta name="theme-color" media="(prefers-color-scheme: light)" content="#ffffff"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#000000">';
  if (noJs) document.documentElement.classList.add('no-js');
  if (stored) window.localStorage.setItem('user-theme-preference', stored);
  const listeners = [];
  window.matchMedia = (query) => ({
    get matches() { return query.includes('prefers-color-scheme: dark') && dark; },
    addEventListener(type, cb) {
      if (type === 'change' && query.includes('prefers-color-scheme: dark')) listeners.push(cb);
    },
  });
  // The no-transition test deliberately avoids mocked animation/timing effects.
  document.startViewTransition = undefined;
  const originalSelector = document.querySelectorAll;
  if (metaFault === 'missing') document.querySelectorAll = undefined;
  if (metaFault === 'throw') document.querySelectorAll = function(selector) {
    if (selector === 'meta[name="theme-color"]') throw new Error('synthetic blocked chrome selector');
    return originalSelector.call(this, selector);
  };
  new Function('window', 'document', 'localStorage', 'CustomEvent', read('js/components/theme-toggle.js'))(
    window, document, window.localStorage, window.CustomEvent
  );
  const bootstrap = {
    js: document.documentElement.classList.contains('js'),
    noJs: document.documentElement.classList.contains('no-js'),
    theme: document.documentElement.getAttribute('data-theme'),
    colors: [...document.head.querySelectorAll('meta[name="theme-color"]')].map(tag => tag.getAttribute('content'))
  };
  if (metaFault === 'missing') document.querySelectorAll = originalSelector;
  document.dispatchEvent(new window.Event('DOMContentLoaded'));
  return {
    window, document, bootstrap,
    colors: () => [...document.head.querySelectorAll('meta[name="theme-color"]')].map(tag => tag.getAttribute('content')),
    media: () => [...document.head.querySelectorAll('meta[name="theme-color"]')].map(tag => tag.getAttribute('media')),
    osTheme(value) {
      dark = value;
      for (const listener of listeners) listener({ matches: dark });
    },
  };
}

test('selected-theme browser chrome follows saved override and manual toggle independent of OS media', () => {
  const env = runtimeEnvironment({ stored: 'dark', dark: false });
  try {
    assert.equal(env.document.documentElement.getAttribute('data-theme'), 'dark');
    assert.deepEqual(env.colors(), ['#000000', '#000000']);
    env.window.themeManager.toggleTheme();
    assert.equal(env.document.documentElement.getAttribute('data-theme'), 'light');
    assert.deepEqual(env.colors(), ['#ffffff', '#ffffff']);
    env.osTheme(true);
    assert.deepEqual(env.colors(), ['#ffffff', '#ffffff'], 'explicit preference wins');
    assert.deepEqual(env.media(), QUERIES, 'no-JS source media selectors stay present');
  } finally { env.window.close(); }
});

test('selected-theme browser chrome follows OS change when no preference was stored', () => {
  const env = runtimeEnvironment({ dark: false });
  try {
    assert.deepEqual(env.colors(), ['#ffffff', '#ffffff']);
    env.osTheme(true);
    assert.deepEqual(env.colors(), ['#000000', '#000000']);
  } finally { env.window.close(); }
});

test('blocked head script restores essential JS/theme before optional chrome metadata; real DOM and restricted controls', () => {
  const cases = [
    { metaFault: null, expectedColors: ['#000000', '#000000'] },
    { metaFault: 'missing', expectedColors: ['#ffffff', '#000000'] },
    { metaFault: 'throw', expectedColors: ['#ffffff', '#000000'] },
  ];
  for (const { metaFault, expectedColors } of cases) {
    const env = runtimeEnvironment({ stored: 'dark', dark: false, noJs: true, metaFault });
    try {
      assert.deepEqual(env.bootstrap, { js: true, noJs: false, theme: 'dark', colors: expectedColors }, 'essential fallback independent of optional meta lookup: ' + metaFault);
      assert.equal(env.window.themeManager.getCurrentTheme(), 'dark');
      env.window.themeManager.toggleTheme();
      assert.equal(env.document.documentElement.getAttribute('data-theme'), 'light');
      if (metaFault !== 'throw') assert.deepEqual(env.colors(), ['#ffffff', '#ffffff']);
    } finally { env.window.close(); }
  }
});
