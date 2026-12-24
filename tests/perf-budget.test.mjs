// The perf budget counts what a browser must fetch. Until 5 Dec 2026 it
// counted only css, js and images, so the dark theme's pond loop was invisible
// to it and a 1.3 MB WAV would have shipped unmeasured: the media ceilings
// never fired. These run the real gate against a throwaway dist.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { MEDIA_CEILING, MEDIA_WARN, IMG_CEILING, IMG_WARN } = require('../scripts/perf-budget.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(root, 'scripts/perf-budget.js');
const PAGES = ['index.html', 'projects/index.html', 'about/index.html', 'projects/aviz-health/index.html'];

function fakeDist(mediaBytes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perf-budget-'));
  const write = (rel, body) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  };
  for (const page of PAGES) {
    write(`dist/${page}`, '<link rel="stylesheet" href="/css/a.css"><script src="/js/a.js"></script>');
  }
  write('dist/css/a.css', "@font-face{font-family:a;src:url('/assets/fonts/a.woff2')}");
  write('dist/js/a.js', '');
  write('dist/assets/fonts/a.woff2', Buffer.alloc(1024));
  if (mediaBytes) write('dist/assets/audio/pond-loop.m4a', Buffer.alloc(mediaBytes));
  return dir;
}

function run(dir) {
  const result = spawnSync(process.execPath, [script], { cwd: dir, encoding: 'utf8' });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
}

test('perf budget: a short audio loop inside the ceiling passes and is counted', (t) => {
  const dir = fakeDist(120000);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { code, out } = run(dir);
  assert.equal(code, 0, out);
  assert.match(out, /audio in dist: 1 file\(s\), 120000 bytes/);
  assert.match(out, /PERF_BUDGET_PASS/);
});

test('perf budget: media over the derived fail line turns the gate red', (t) => {
  // One byte over the line derived from the shipped measurement, so the gate
  // fails on a grown file alone: no human edits either threshold.
  const size = MEDIA_CEILING + 1;
  const dir = fakeDist(size);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { code, out } = run(dir);
  assert.equal(code, 1, 'an oversized audio file did not fail the gate');
  assert.match(out, new RegExp(`\\[FAIL\\] media ${size} bytes over ${MEDIA_CEILING}`));
  assert.match(out, /PERF_BUDGET_FAIL/);
});

test('perf budget, warn band: media over the warn ceiling still passes but says so', (t) => {
  const size = MEDIA_WARN + 10000;
  const dir = fakeDist(size);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { code, out } = run(dir);
  assert.equal(code, 0, out);
  assert.match(out, new RegExp(`\\[WARN\\] media ${size} bytes over ${MEDIA_WARN}`));
  assert.match(out, /PERF_BUDGET_WARN/);
});

test('perf budget, negative control: with no media folder the same dist is silent', (t) => {
  const dir = fakeDist(0);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { code, out } = run(dir);
  assert.equal(code, 0, out);
  assert.doesNotMatch(out, /audio in dist/);
  assert.match(out, /PERF_BUDGET_PASS/);
});

test('perf budget: imgBytes over the fail ceiling causes exit code 1', (t) => {
  const dir = fakeDist(0);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const size = IMG_CEILING.home + 1;
  fs.mkdirSync(path.join(dir, 'dist/assets/img'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'dist/assets/img/hero.avif'), Buffer.alloc(size));
  fs.writeFileSync(
    path.join(dir, 'dist/index.html'),
    '<link rel="stylesheet" href="/css/a.css"><script src="/js/a.js"></script><img src="/assets/img/hero.avif">'
  );
  const { code, out } = run(dir);
  assert.equal(code, 1, 'an oversized image payload did not fail the gate');
  assert.match(out, new RegExp(`\\[FAIL\\] home: images ${size} bytes over ${IMG_CEILING.home}`));
  assert.match(out, /PERF_BUDGET_FAIL/);
});

test('perf budget: picture elements measure preferred AVIF source bytes alongside fallback img bytes', (t) => {
  const dir = fakeDist(0);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const avifSize = Math.floor(IMG_WARN.home * 0.5);
  const jpgSize = IMG_CEILING.home + 50000;
  fs.mkdirSync(path.join(dir, 'dist/assets/img'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'dist/assets/img/deck-640.avif'), Buffer.alloc(Math.floor(avifSize / 2)));
  fs.writeFileSync(path.join(dir, 'dist/assets/img/deck-1600.avif'), Buffer.alloc(avifSize));
  fs.writeFileSync(path.join(dir, 'dist/assets/img/deck-1040.jpg'), Buffer.alloc(jpgSize));
  fs.writeFileSync(
    path.join(dir, 'dist/index.html'),
    '<link rel="stylesheet" href="/css/a.css"><script src="/js/a.js"></script>'
    + '<picture><source type="image/avif" srcset="/assets/img/deck-640.avif 640w, /assets/img/deck-1600.avif 1600w">'
    + '<img src="/assets/img/deck-1040.jpg"></picture>'
  );
  const { code, out } = run(dir);
  assert.equal(code, 0, out);
  assert.match(out, new RegExp(`home\\s+\\d+\\s+\\d+\\s+\\d+\\s+${avifSize}\\s+${jpgSize}`));
  assert.match(out, /PERF_BUDGET_PASS/);
});

function fakeDistWithFonts({ omitPreload = false, extraUnknownPreload = false, dropSizeAdjust = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perf-budget-fonts-'));
  const write = (rel, body) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  };
  const basePreloads =
    '<link rel="preload" href="/assets/fonts/plex-sans-400.woff2" as="font" type="font/woff2" crossorigin>' +
    '<link rel="preload" href="/assets/fonts/space-grotesk-400.woff2" as="font" type="font/woff2" crossorigin>';
  const homeExtra =
    '<link rel="preload" href="/css/main.css" as="style">' +
    '<link rel="preload" href="/assets/fonts/audiowide-400.woff2" as="font" type="font/woff2" crossorigin>';
  const unknown = extraUnknownPreload
    ? '<link rel="preload" href="/assets/fonts/missing-900.woff2" as="font" type="font/woff2" crossorigin>'
    : '';

  for (const page of PAGES) {
    const isHome = page === 'index.html';
    const preloads = omitPreload && !isHome ? '' : `${isHome ? homeExtra : ''}${basePreloads}${unknown}`;
    write(
      `dist/${page}`,
      `<!DOCTYPE html><html><head><meta charset="UTF-8">${preloads}<link rel="stylesheet" href="/css/main.css"></head><body><script src="/js/a.js"></script></body></html>`
    );
  }

  const fallbacks = [
    ['space-grotesk-fallback', '--font-space-grotesk', "'space-grotesk', 'space-grotesk-fallback', sans-serif"],
    ['plex-sans-fallback', '--font-plex-sans', "'plex-sans', 'plex-sans-fallback', sans-serif"],
    ['plex-mono-fallback', '--font-plex-mono', "'plex-mono', 'plex-mono-fallback', monospace"],
    ['audiowide-fallback', '--font-audiowide', "'audiowide', 'audiowide-fallback', sans-serif"],
    ['architects-daughter-fallback', '--font-architects-daughter', "'architects-daughter', 'architects-daughter-fallback', cursive"]
  ];
  const fallbackCss = fallbacks
    .map(([name], i) => {
      const sa = dropSizeAdjust && i === 0 ? '' : 'size-adjust:100%;';
      return `@font-face{font-family:'${name}';src:local('Arial');${sa}ascent-override:95%;descent-override:25%;line-gap-override:0%}`;
    })
    .join('\n');
  const tokensCss = `:root{${fallbacks.map(([, tok, val]) => `${tok}:${val};`).join('')}}`;
  const mainCss = [
    "@font-face{font-family:'plex-sans';src:url('/assets/fonts/plex-sans-400.woff2')}",
    "@font-face{font-family:'space-grotesk';src:url('/assets/fonts/space-grotesk-400.woff2')}",
    "@font-face{font-family:'audiowide';src:url('/assets/fonts/audiowide-400.woff2')}",
    fallbackCss,
    tokensCss
  ].join('\n');
  write('dist/css/main.css', mainCss);
  write('dist/js/a.js', '');
  write('dist/assets/fonts/plex-sans-400.woff2', Buffer.from('a'.repeat(1024)));
  write('dist/assets/fonts/space-grotesk-400.woff2', Buffer.from('b'.repeat(1024)));
  write('dist/assets/fonts/audiowide-400.woff2', Buffer.from('c'.repeat(1024)));
  return dir;
}

test('perf budget: valid font preloads and metric fallbacks pass', (t) => {
  const dir = fakeDistWithFonts();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { code, out } = run(dir);
  assert.equal(code, 0, out);
  assert.match(out, /PERF_BUDGET_PASS/);
});

test('perf budget: missing font preload, unknown preloaded font, or missing fallback metric fails the gate', (t) => {
  const missing = fakeDistWithFonts({ omitPreload: true });
  t.after(() => fs.rmSync(missing, { recursive: true, force: true }));
  const r1 = run(missing);
  assert.equal(r1.code, 1, r1.out);
  assert.match(r1.out, /missing required font preload/);

  const unknown = fakeDistWithFonts({ extraUnknownPreload: true });
  t.after(() => fs.rmSync(unknown, { recursive: true, force: true }));
  const r2 = run(unknown);
  assert.equal(r2.code, 1, r2.out);
  assert.match(r2.out, /missing-900\.woff2 is not declared in dist\/css\/main\.css/);

  const noMetric = fakeDistWithFonts({ dropSizeAdjust: true });
  t.after(() => fs.rmSync(noMetric, { recursive: true, force: true }));
  const r3 = run(noMetric);
  assert.equal(r3.code, 1, r3.out);
  assert.match(r3.out, /missing size-adjust descriptor/);
});
