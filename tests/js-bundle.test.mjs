import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { Window } from 'happy-dom';

const require = createRequire(import.meta.url);
const {
  SHELL_BUNDLE_URL,
  AUDIO_BUNDLE_URL,
  PAGE_BUNDLE_PREFIX,
  SHELL_SCRIPTS,
  LAZY_SHELL_SCRIPTS,
  AUDIO_SCRIPTS,
  bundleShellJs,
  rewriteHtmlScripts,
  bundleJsInDist
} = require('../scripts/js-bundle.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

function fixture(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'js-bundle-'));
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(dir, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  return dir;
}

function localJsRefs(html) {
  const refs = [];
  const re = /<script\b[^>]*\bsrc=["'](\/js\/[^"']+\.js)["'][^>]*>/gi;
  let match;
  while ((match = re.exec(html))) refs.push(match[1]);
  return refs;
}

const ALL_BUILT_PAGES = [
  'index.html',
  'pages/about.html',
  'pages/ai.html',
  'pages/book.html',
  'pages/changelog.html',
  'pages/colophon.html',
  'pages/contact.html',
  'pages/design-system.html',
  'pages/now.html',
  'pages/privacy.html',
  'pages/resume.html',
  'pages/uses.html',
  'pages/projects/index.html',
  'pages/projects/aviz-health.html',
  'pages/projects/genuinest.html',
  'pages/projects/swalook.html',
  'pages/projects/vini-tini.html',
  'pages/404.html',
  'pages/500.html',
  '404.html',
  '500.html',
  'about/index.html',
  'projects/index.html',
  'projects/aviz-health/index.html',
  'colophon/index.html'
];

test('js bundle: concatenates scripts in deterministic dependency order', (t) => {
  const dir = fixture({
    'js/a.js': "(function () {\n  'use strict';\n  window.__order.push('a');\n})()",
    'js/b.js': "(function () {\n  'use strict';\n  window.__order.push('b');\n})();",
    'js/c.js': "(function () {\n  'use strict';\n  window.__order.push('c');\n})();"
  });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const result = bundleShellJs(dir, ['/js/a.js', '/js/b.js', '/js/c.js']);
  assert.equal(result.included.length, 3);
  assert.ok(result.js.indexOf('js/a.js') < result.js.indexOf('js/b.js'));
  assert.ok(result.js.indexOf('js/b.js') < result.js.indexOf('js/c.js'));

  const window = { __order: [] };
  new Function('window', result.js)(window);
  assert.deepEqual(window.__order, ['a', 'b', 'c']);
});

test('js bundle: a missing source script fails the build', (t) => {
  const dir = fixture({});
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.throws(() => bundleShellJs(dir, ['/js/missing.js']), /cannot read/i);
});

test('js bundle: rewrites shared deferred scripts while preserving sync, per-page, and external scripts', () => {
  const html = [
    '<head>',
    '    <script src="/js/theme-detection.js"></script>',
    '</head>',
    '<body>',
    '    <script>window.__inline = 1;</script>',
    '    <script defer src="/js/components/scroll-reveal.js"></script>',
    '    <script defer src="/js/components/navbar.js"></script>',
    '    <script defer src="/js/components/particle-text.js"></script>',
    '    <script defer src="https://static.cloudflareinsights.com/beacon.min.js"></script>',
    '    <script defer src="/js/components/mount.js"></script>',
    '    <script defer src="/js/components/footer-landscape.js"></script>',
    '    <script defer src="/js/main.js"></script>',
    '</body>'
  ].join('\n');

  const scripts = [
    '/js/components/navbar.js',
    '/js/components/mount.js',
    '/js/components/footer-landscape.js'
  ];
  const result = rewriteHtmlScripts(html, { scripts, bundleUrl: SHELL_BUNDLE_URL });

  assert.equal(result.matched, 3);
  assert.equal(result.removed, 2);
  assert.equal(result.html.match(/\/js\/shell\.bundle\.js/g)?.length, 1);
  assert.ok(result.html.includes('<script src="/js/theme-detection.js"></script>'));
  assert.ok(result.html.includes('<script>window.__inline = 1;</script>'));
  assert.ok(result.html.includes('<script defer src="/js/components/scroll-reveal.js"></script>'));
  assert.ok(result.html.includes('<script defer src="/js/components/particle-text.js"></script>'));
  assert.ok(result.html.includes('https://static.cloudflareinsights.com/beacon.min.js'));
  assert.ok(result.html.includes('<script defer src="/js/main.js"></script>'));
  assert.ok(!result.html.includes('/js/components/navbar.js'));
  assert.ok(!result.html.includes('/js/components/mount.js'));
  assert.ok(!result.html.includes('/js/components/footer-landscape.js'));
  assert.ok(
    result.html.indexOf('/js/shell.bundle.js') < result.html.indexOf('/js/components/particle-text.js'),
    'shell bundle replaces the first shared script so it runs before per-page scripts'
  );
});

test('js bundle: bundleJsInDist writes bundle and skips HTML files without shared scripts', (t) => {
  const dir = fixture({
    'js/a.js': "(function () { 'use strict'; })();",
    'js/b.js': "(function () { 'use strict'; })();",
    'dist/index.html': '<body><script defer src="/js/a.js"></script><script defer src="/js/b.js"></script></body>',
    'dist/verification.html': 'google-site-verification: abc'
  });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const stats = bundleJsInDist({
    root: dir,
    distDir: path.join(dir, 'dist'),
    scripts: ['/js/a.js', '/js/b.js']
  });

  assert.equal(stats.scripts, 2);
  assert.equal(stats.pages, 1);
  assert.equal(stats.removedTags, 1);
  assert.ok(fs.existsSync(path.join(dir, 'dist/js/shell.bundle.js')));
  assert.equal(
    fs.readFileSync(path.join(dir, 'dist/index.html'), 'utf8'),
    '<body><script defer src="/js/shell.bundle.js"></script></body>'
  );
  assert.equal(
    fs.readFileSync(path.join(dir, 'dist/verification.html'), 'utf8'),
    'google-site-verification: abc'
  );
});

test('js bundle: per-page bundling concatenates 2+ remaining scripts in order, deduplicates mirrors, and leaves 0-1 unchanged', (t) => {
  const dir = fixture({
    'js/shell.js': "(function () { window.__log.push('shell'); })();",
    'js/one.js': "(function () { window.__log.push('one'); })()",
    'js/two.js': "(function () { window.__log.push('two'); })();",
    'js/solo.js': "(function () { window.__log.push('solo'); })();",
    'dist/about/index.html': [
      '<head><script src="/js/theme-detection.js"></script></head>',
      '<body>',
      '  <script>window.__inline = true;</script>',
      '  <script defer src="/js/shell.js"></script>',
      '  <script defer src="/js/one.js"></script>',
      '  <script defer src="https://static.cloudflareinsights.com/beacon.min.js"></script>',
      '  <script defer src="/js/two.js"></script>',
      '</body>'
    ].join('\n'),
    'dist/pages/about.html': [
      '<body>',
      '  <script defer src="/js/shell.js"></script>',
      '  <script defer src="/js/one.js"></script>',
      '  <script defer src="/js/two.js"></script>',
      '</body>'
    ].join('\n'),
    'dist/solo/index.html': [
      '<body>',
      '  <script defer src="/js/shell.js"></script>',
      '  <script defer src="/js/solo.js"></script>',
      '</body>'
    ].join('\n'),
    'dist/shell-only/index.html': '<body><script defer src="/js/shell.js"></script></body>'
  });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const stats = bundleJsInDist({
    root: dir,
    distDir: path.join(dir, 'dist'),
    scripts: ['/js/shell.js']
  });

  assert.equal(stats.pageBundles, 1, 'identical script lists across mirrors must share 1 page bundle');
  assert.equal(stats.pageBundlePages, 2, 'both mirrors must be rewritten to the shared page bundle');

  const aboutHtml = fs.readFileSync(path.join(dir, 'dist/about/index.html'), 'utf8');
  const mirrorHtml = fs.readFileSync(path.join(dir, 'dist/pages/about.html'), 'utf8');
  const soloHtml = fs.readFileSync(path.join(dir, 'dist/solo/index.html'), 'utf8');
  const shellOnlyHtml = fs.readFileSync(path.join(dir, 'dist/shell-only/index.html'), 'utf8');

  const aboutRefs = localJsRefs(aboutHtml);
  const mirrorRefs = localJsRefs(mirrorHtml);
  assert.equal(aboutRefs.length, 3, 'about keeps sync theme-detection, shell bundle, and 1 page bundle');
  assert.equal(aboutRefs[0], '/js/theme-detection.js');
  assert.equal(aboutRefs[1], SHELL_BUNDLE_URL);
  assert.ok(aboutRefs[2].startsWith(PAGE_BUNDLE_PREFIX), `expected page bundle under ${PAGE_BUNDLE_PREFIX}, got ${aboutRefs[2]}`);
  assert.equal(mirrorRefs[1], aboutRefs[2], 'clean-URL mirror must reference the same deduplicated page bundle');
  assert.ok(aboutHtml.includes('<script>window.__inline = true;</script>'), 'inline scripts stay untouched');
  assert.ok(aboutHtml.includes('https://static.cloudflareinsights.com/beacon.min.js'), 'external scripts stay untouched');
  assert.ok(
    aboutHtml.indexOf(aboutRefs[2]) < aboutHtml.indexOf('https://static.cloudflareinsights.com/beacon.min.js'),
    'page bundle replaces the first remaining script tag'
  );

  // Execute the generated page bundle and verify exact document order.
  const bundleCode = fs.readFileSync(path.join(dir, 'dist', aboutRefs[2].replace(/^\//, '')), 'utf8');
  const window = { __log: [] };
  new Function('window', bundleCode)(window);
  assert.deepEqual(window.__log, ['one', 'two']);

  // Single-script and shell-only pages remain unchanged.
  assert.deepEqual(localJsRefs(soloHtml), [SHELL_BUNDLE_URL, '/js/solo.js']);
  assert.deepEqual(localJsRefs(shellOnlyHtml), [SHELL_BUNDLE_URL]);
});

test('js bundle: real SHELL_SCRIPTS list keeps shell-lazy.js and mount.js in dependency order and excludes lazy modules', () => {
  assert.equal(SHELL_SCRIPTS.length, 24);
  assert.equal(LAZY_SHELL_SCRIPTS.length, 5);
  assert.deepEqual(AUDIO_SCRIPTS, [
    '/js/components/sound-manager.js',
    '/js/components/audio-score.js'
  ]);

  const mountIdx = SHELL_SCRIPTS.indexOf('/js/components/mount.js');
  assert.ok(mountIdx >= 0, 'mount.js must be in SHELL_SCRIPTS');

  const dialogFocusIdx = SHELL_SCRIPTS.indexOf('/js/components/dialog-focus.js');
  const lazyIdx = SHELL_SCRIPTS.indexOf('/js/components/shell-lazy.js');
  const analyticsIdx = SHELL_SCRIPTS.indexOf('/js/components/analytics.js');
  const audioToggleIdx = SHELL_SCRIPTS.indexOf('/js/components/audio-toggle.js');
  assert.ok(dialogFocusIdx >= 0, 'dialog-focus.js must be in SHELL_SCRIPTS');
  assert.ok(lazyIdx > dialogFocusIdx, 'shell-lazy.js must come after dialog-focus.js in SHELL_SCRIPTS');
  assert.ok(lazyIdx < analyticsIdx, 'shell-lazy.js must come before analytics.js in SHELL_SCRIPTS');
  assert.ok(lazyIdx < audioToggleIdx, 'shell-lazy.js must come before audio-toggle.js in SHELL_SCRIPTS');

  for (const lazyScript of LAZY_SHELL_SCRIPTS) {
    assert.ok(
      !SHELL_SCRIPTS.includes(lazyScript),
      `${lazyScript} must stay extracted from SHELL_SCRIPTS`
    );
  }

  const mounted = [
    '/js/components/footer-landscape.js',
    '/js/components/arrive.js',
    '/js/components/ink-mark.js',
    '/js/components/edge-blur.js',
    '/js/components/control-dock.js',
    '/js/components/view-counter.js'
  ];
  for (const script of mounted) {
    const idx = SHELL_SCRIPTS.indexOf(script);
    assert.ok(idx > mountIdx, `${script} must come after mount.js in SHELL_SCRIPTS`);
  }
  assert.ok(
    !SHELL_SCRIPTS.includes('/js/theme-detection.js'),
    'theme-detection.js must remain synchronous in <head>, never in the deferred shell bundle'
  );
  assert.ok(
    !SHELL_SCRIPTS.includes('/js/components/api-status.js'),
    'api-status.js is colophon-only and must not be in SHELL_SCRIPTS'
  );
  assert.ok(
    !SHELL_SCRIPTS.includes('/js/components/featured-work.js'),
    'retired featured-work.js must not be in SHELL_SCRIPTS'
  );
});

test('js bundle: built dist/js/shell.bundle.js and dist/js/audio.bundle.js preserve order and exclude extracted lazy modules', () => {
  const bundlePath = path.join(dist, 'js/shell.bundle.js');
  assert.ok(fs.existsSync(bundlePath), 'dist/js/shell.bundle.js must exist after build');
  const built = fs.readFileSync(bundlePath, 'utf8');
  assert.ok(built.length > 50000, 'shell.bundle.js should contain the core shell scripts');

  // Verify Mount is defined before footer-landscape registers with it (survives Terser minification).
  const mountDef = built.indexOf('window.Mount=');
  const mountDefUnminified = built.indexOf('window.Mount =');
  const mountPos = mountDef !== -1 ? mountDef : mountDefUnminified;
  const footerPos = built.indexOf('footer-landscape');
  assert.ok(mountPos >= 0, 'shell.bundle.js must define window.Mount');
  assert.ok(footerPos > mountPos, 'window.Mount must precede footer-landscape in dist/js/shell.bundle.js');

  // Regression guard: none of the five extracted lazy modules may be bundled into shell.bundle.js.
  const forbiddenSignatures = [
    { name: 'sound-manager.js', pattern: /\/assets\/audio\/pond-loop\.m4a/ },
    { name: 'audio-score.js', pattern: /data-audio-motif/ },
    { name: 'consent-banner.js', pattern: /consent-settings-dialog-overlay/ },
    { name: 'command-deck.js', pattern: /deck-panel/ },
    { name: 'custom-cursor.js', pattern: /cursor-follower/ }
  ];
  for (const { name, pattern } of forbiddenSignatures) {
    assert.ok(
      !pattern.test(built),
      `dist/js/shell.bundle.js must not inline extracted lazy module ${name}`
    );
  }

  // Secondary audio bundle must exist and include sound-manager.js before audio-score.js.
  const audioBundlePath = path.join(dist, AUDIO_BUNDLE_URL.replace(/^\//, ''));
  assert.ok(fs.existsSync(audioBundlePath), 'dist/js/audio.bundle.js must exist after build');
  const audioBuilt = fs.readFileSync(audioBundlePath, 'utf8');
  const smPos = audioBuilt.indexOf('/assets/audio/pond-loop.m4a');
  const scorePos = audioBuilt.indexOf('data-audio-motif');
  assert.ok(smPos >= 0, 'dist/js/audio.bundle.js must contain sound-manager.js');
  assert.ok(scorePos > smPos, 'sound-manager.js must precede audio-score.js in dist/js/audio.bundle.js');
});

test('js bundle: every built HTML page loads shell.bundle.js once and no bundled or lazy-stripped script separately', () => {
  const bundledOrLazySet = new Set([...SHELL_SCRIPTS, ...LAZY_SHELL_SCRIPTS]);
  for (const rel of ALL_BUILT_PAGES) {
    const full = path.join(dist, rel);
    assert.ok(fs.existsSync(full), `expected ${rel} in dist/`);
    const html = fs.readFileSync(full, 'utf8');
    const refs = localJsRefs(html);

    const bundleCount = refs.filter((src) => src === SHELL_BUNDLE_URL).length;
    assert.equal(bundleCount, 1, `${rel} must load ${SHELL_BUNDLE_URL} exactly once`);

    const leaked = refs.filter((src) => bundledOrLazySet.has(src));
    assert.deepEqual(leaked, [], `${rel} must not separately request bundled or lazy-extracted shell scripts`);
    assert.ok(!refs.includes(AUDIO_BUNDLE_URL), `${rel} must not eagerly request ${AUDIO_BUNDLE_URL}`);

    assert.ok(!refs.includes('/js/components/featured-work.js'), `${rel} must not request featured-work.js`);
    assert.ok(!refs.includes('/js/performance.js'), `${rel} must not request dead performance.js`);
    if (rel === 'pages/colophon.html' || rel === 'colophon/index.html') {
      const pageBundleRef = refs.find((src) => src.startsWith(PAGE_BUNDLE_PREFIX));
      assert.ok(pageBundleRef, `${rel} must load a per-page bundle under ${PAGE_BUNDLE_PREFIX}`);
      const pageBundleBody = fs.readFileSync(path.join(dist, pageBundleRef.replace(/^\//, '')), 'utf8');
      assert.ok(pageBundleBody.includes('api-status'), `${rel} page bundle must include api-status.js`);
    } else {
      assert.ok(!refs.includes('/js/components/api-status.js'), `${rel} must not request api-status.js`);
    }
  }
});

test('js bundle: local JS request counts match budget targets on canonical pages', () => {
  assert.ok(!fs.existsSync(path.join(dist, 'js/performance.js')), 'dead js/performance.js must not ship in dist');
  const expected = [
    { file: 'index.html', jsCount: 2 },
    { file: 'design-system/index.html', jsCount: 2 },
    { file: 'about/index.html', jsCount: 2 },
    { file: 'projects/index.html', jsCount: 2 },
    { file: 'resume/index.html', jsCount: 2 },
    { file: 'colophon/index.html', jsCount: 2 },
    { file: 'now/index.html', jsCount: 2 },
    { file: 'privacy/index.html', jsCount: 2 },
    { file: 'projects/aviz-health/index.html', jsCount: 2 },
    { file: 'projects/genuinest/index.html', jsCount: 2 },
    { file: 'projects/swalook/index.html', jsCount: 2 },
    { file: 'projects/vini-tini/index.html', jsCount: 2 },
    { file: 'ai/index.html', jsCount: 1 },
    { file: 'book/index.html', jsCount: 2 },
    { file: 'changelog/index.html', jsCount: 2 },
    { file: 'contact/index.html', jsCount: 2 },
    { file: 'uses/index.html', jsCount: 2 },
    { file: '404.html', jsCount: 2 },
    { file: '500.html', jsCount: 2 }
  ];
  for (const { file, jsCount } of expected) {
    const html = fs.readFileSync(path.join(dist, file), 'utf8');
    const refs = localJsRefs(html);
    assert.equal(refs.length, jsCount, `${file} expected ${jsCount} local JS scripts, got ${refs.length}: ${refs.join(', ')}`);
  }

  // Verify clean-URL mirrors share the exact same deduplicated page bundle URL.
  const aboutClean = localJsRefs(fs.readFileSync(path.join(dist, 'about/index.html'), 'utf8'));
  const aboutMirror = localJsRefs(fs.readFileSync(path.join(dist, 'pages/about.html'), 'utf8'));
  assert.deepEqual(aboutClean, aboutMirror, 'dist/about/index.html and dist/pages/about.html must share the same page bundle');
});

test('js bundle: PageRouter skips already-loaded shell.bundle.js and loads at most 1 missing page bundle', async () => {
  const routerSrc = fs.readFileSync(path.join(root, 'js/components/page-router.js'), 'utf8');
  const projectsHtml = fs.readFileSync(path.join(dist, 'projects/index.html'), 'utf8');
  const aboutHtml = fs.readFileSync(path.join(dist, 'about/index.html'), 'utf8');

  const window = new Window({ url: 'https://jayptl.me/projects' });
  const document = window.document;
  document.documentElement.innerHTML = new window.DOMParser()
    .parseFromString(projectsHtml, 'text/html').documentElement.innerHTML;

  const run = new Function('window', 'document', 'DOMParser', 'fetch', 'navigator', routerSrc);
  run(window, document, window.DOMParser, async () => ({ ok: false }), window.navigator);

  const appended = [];
  const originalAppend = document.body.appendChild.bind(document.body);
  document.body.appendChild = (node) => {
    if (node && node.tagName === 'SCRIPT') {
      appended.push(node.getAttribute('src'));
      // Resolve load immediately so loadMissingScripts settles without waiting for timeout.
      queueMicrotask(() => { if (typeof node.onload === 'function') node.onload(); });
      return node;
    }
    return originalAppend(node);
  };

  const parsedAbout = new window.DOMParser().parseFromString(aboutHtml, 'text/html');
  await window.PageRouter.loadMissingScripts(parsedAbout);

  assert.ok(!appended.includes(SHELL_BUNDLE_URL), 'PageRouter must skip already-loaded shell.bundle.js');
  assert.equal(appended.length, 1, `PageRouter must load exactly 1 missing page bundle, got: ${appended.join(', ')}`);
  assert.ok(appended[0].startsWith(PAGE_BUNDLE_PREFIX), `expected page bundle under ${PAGE_BUNDLE_PREFIX}, got ${appended[0]}`);

  const aboutBundle = fs.readFileSync(path.join(dist, appended[0].replace(/^\//, '')), 'utf8');
  assert.ok(aboutBundle.includes('beyond-toys'), 'about page bundle must contain beyond-toys.js');
  assert.ok(aboutBundle.includes('now-playing'), 'about page bundle must contain now-playing.js');
  assert.ok(aboutBundle.includes('lab-folder'), 'about page bundle must contain lab-folder.js');
});
