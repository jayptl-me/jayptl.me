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
