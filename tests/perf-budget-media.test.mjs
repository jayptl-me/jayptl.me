// The perf budget now counts published media bytes, so the pond loop the
// dark theme plays (Jay's pick, row 11 A, 5 Dec) is inside a measured gate
// instead of invisible to it. These run against scripts/perf-budget.js, not
// dist, so they hold before a build.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {
  mediaBytesIn, MEDIA_CEILING, MEDIA_MEASURED
} = require('../scripts/perf-budget.js');

test('perf budget: media bytes sums only audio and video files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perf-media-'));
  try {
    fs.mkdirSync(path.join(dir, 'audio'));
    fs.writeFileSync(path.join(dir, 'audio', 'pond-loop.m4a'), Buffer.alloc(100));
    fs.writeFileSync(path.join(dir, 'audio', 'other.mp3'), Buffer.alloc(40));
    fs.writeFileSync(path.join(dir, 'kept.wav'), Buffer.alloc(10));
    // Not media: never counted, however large.
    fs.writeFileSync(path.join(dir, 'style.css'), Buffer.alloc(999));
    fs.writeFileSync(path.join(dir, 'shot.png'), Buffer.alloc(999));
    assert.equal(mediaBytesIn(dir), 150, 'only media bytes are summed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('perf budget: a missing assets directory counts zero media bytes', () => {
  assert.equal(mediaBytesIn(path.join(root, 'no-such-assets-dir')), 0);
});

test('perf budget: the ceiling covers the shipped pond with stated headroom', () => {
  // The published asset's real size must equal the recorded measurement, so a
  // swapped or re-encoded file without a re-measured ceiling fails here.
  const size = fs.statSync(path.join(root, 'assets/audio/pond-loop.m4a')).size;
  assert.equal(size, MEDIA_MEASURED, 're-measure and restate the ceiling when the pond file changes');
  assert.ok(MEDIA_CEILING > size, 'the ceiling leaves headroom above the measured size');
  assert.ok(MEDIA_CEILING - size >= Math.round(size * 0.1), 'at least 10% headroom');
  assert.ok(MEDIA_CEILING <= Math.ceil(size * 1.5), 'the headroom is bounded, not an invented round number');
});
