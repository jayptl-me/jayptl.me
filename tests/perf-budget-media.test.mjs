// The perf budget now counts published media bytes, so the pond loop the
// dark theme plays (Jay's pick, row 11 A, 5 Dec) is inside a measured gate
// instead of invisible to it. These run against scripts/perf-budget.js, not
// dist, so they hold before a build. The last test here reads the shipped file
// and the comment in js/components/sound-manager.js that describes it, because
// a provenance comment is a claim and claims are tested.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {
  mediaBytesIn, MEDIA_WARN, MEDIA_CEILING, MEDIA_MEASURED,
  MEDIA_FLOOR_WARN, MEDIA_FLOOR_CEILING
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

test('perf budget: one owner, the shipped bytes, sets both media lines', () => {
  // The published asset's real size must equal the recorded measurement, and
  // the lines are derived from it, so a swapped or re-encoded file fails here,
  // and a hand-edited threshold fails here too: this test compares a fact on
  // disk to the gate's constants, never two constants to each other.
  const size = fs.statSync(path.join(root, 'assets/audio/pond-loop.m4a')).size;
  assert.equal(size, MEDIA_MEASURED,
    'the shipped pond file changed size: re-measure it and say why it moved. Do not simply restate MEDIA_MEASURED - '
    + 'the derived lines are capped by the 180,000 / 217,000 floor, so a bigger file no longer buys a bigger gate');
  assert.equal(MEDIA_WARN, Math.min(MEDIA_FLOOR_WARN, Math.round(size * 1.1)),
    'the warn line is 10% over the measured bytes, capped by the floor, derived not set by hand');
  assert.equal(MEDIA_CEILING, Math.min(MEDIA_FLOOR_CEILING, Math.round(size * 1.5)),
    'the fail line is 50% over the measured bytes, capped by the floor, derived not set by hand');
  assert.ok(MEDIA_WARN < MEDIA_CEILING, 'the warn line sits below the fail line');
});

test('perf budget: media lines cannot ratchet up with a re-measure (regression between runs)', () => {
  // The tautology the board warned about (TASKS.md:130): when warn and fail are
  // derived only from the latest measurement, every re-measure lifts them and a
  // file that grows between two runs is never caught. The hand-set pair this file
  // shipped before it learned to derive is the absolute floor now, so the derived
  // values may sit at or under it and never above.
  assert.ok(MEDIA_FLOOR_WARN === 180000 && MEDIA_FLOOR_CEILING === 217000,
    'the floor is the hand-set pair the gate shipped at d0ce197: 180,000 warn / 217,000 fail');
  assert.ok(MEDIA_WARN <= MEDIA_FLOOR_WARN,
    'the derived warn line ' + MEDIA_WARN + ' rose past the floor ' + MEDIA_FLOOR_WARN);
  assert.ok(MEDIA_CEILING <= MEDIA_FLOOR_CEILING,
    'the derived fail line ' + MEDIA_CEILING + ' rose past the floor ' + MEDIA_FLOOR_CEILING);
  // A file that grew 60% between two runs would want a ceiling above the floor.
  // That is exactly the growth this cap must keep failing, so the test proves the
  // cap is load-bearing rather than decoration.
  const grown = Math.round(MEDIA_MEASURED * 1.6);
  assert.ok(Math.round(grown * 1.5) > MEDIA_FLOOR_CEILING,
    'a 60% growth between runs must still exceed the floor, otherwise nothing is being guarded');
});

// ---------------------------------------------------------------------------
// The provenance comment above POND_URL (js/components/sound-manager.js:51-60)
// is a claim about the shipped bytes. It went stale when the pond file was
// re-cut on 6 Dec: the old sha256 and the old RMS stayed beside code that ships
// the new file. So the claim is read back and compared to measurements of
// assets/audio/pond-loop.m4a, never to a second copy of the number.
// ---------------------------------------------------------------------------
const POND = path.join(root, 'assets/audio/pond-loop.m4a');
const SOUND = path.join(root, 'js/components/sound-manager.js');
// The pair this comment carried when it was written, keyed to its sha256. Used
// only where no decoder exists, so the numbers still cannot drift apart.
const RECORDED = {
  sha256: '60554b4f9e56b69fba38e6cfad80519346b09f0f449d37c400233f4a037e710d',
  rms: -69.8,
  peak: -46.1
};

function pondClaim() {
  const src = fs.readFileSync(SOUND, 'utf8');
  const at = src.indexOf('var POND_URL');
  assert.ok(at > 0, 'sound-manager.js declares POND_URL');
  const comment = src.slice(Math.max(0, at - 1200), at);
  const sha = comment.match(/\b([0-9a-f]{64})\b/);
  const level = comment.match(/RMS (-?[0-9.]+) \/ peak (-?[0-9.]+) dBFS/);
  const bytes = comment.match(/([0-9][0-9,]*) bytes/);
  const seconds = comment.match(/([0-9]+\.[0-9]+) s,/);
  assert.ok(sha && level && bytes && seconds,
    'the comment above POND_URL names the sha256, the bytes, the duration and the RMS/peak it is quoting');
  return {
    sha256: sha[1],
    rms: Number(level[1]),
    peak: Number(level[2]),
    bytes: Number(bytes[1].replace(/,/g, '')),
    seconds: Number(seconds[1])
  };
}

function pondSeconds(buf) {
  // mvhd: version+flags(4), created(4), modified(4), timescale(4), duration(4).
  const at = buf.indexOf('mvhd');
  assert.ok(at > 0, 'the shipped encode carries an mvhd box');
  return buf.readUInt32BE(at + 20) / buf.readUInt32BE(at + 16);
}

function decodedLevels(file) {
  // Only a decoder turns AAC into samples, so RMS and peak are read off the
  // decoded stream with ffmpeg (instabox has it; mini-arm and compute-mini do
  // not). Where it is absent the comment is held to RECORDED instead.
  if (spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' }).status !== 0) return null;
  const run = spawnSync('ffmpeg',
    ['-hide_banner', '-nostats', '-i', file, '-af', 'volumedetect', '-f', 'null', '-'],
    { encoding: 'utf8' });
  const text = String(run.stderr || '');
  const rms = text.match(/mean_volume:\s*(-?[0-9.]+) dB/);
  const peak = text.match(/max_volume:\s*(-?[0-9.]+) dB/);
  return rms && peak ? { rms: Number(rms[1]), peak: Number(peak[1]) } : null;
}

test('audio: the pond comment states what the shipped encode actually measures', () => {
  const claim = pondClaim();
  const bytes = fs.readFileSync(POND);
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  assert.equal(claim.sha256, sha, 'the comment quotes a sha256 the shipped pond file does not have');
  assert.equal(claim.bytes, bytes.length, 'the comment quotes a size the shipped pond file does not have');
  assert.equal(claim.seconds, pondSeconds(bytes), 'the comment quotes a duration the shipped encode does not have');
  const measured = decodedLevels(POND);
  if (measured) {
    assert.ok(Math.abs(claim.rms - measured.rms) <= 0.5,
      'the comment says RMS ' + claim.rms + ' dBFS, the shipped encode measures ' + measured.rms + ' dBFS');
    assert.ok(Math.abs(claim.peak - measured.peak) <= 0.5,
      'the comment says peak ' + claim.peak + ' dBFS, the shipped encode measures ' + measured.peak + ' dBFS');
  } else {
    assert.deepEqual({ sha256: sha, rms: claim.rms, peak: claim.peak }, RECORDED,
      'no decoder here, so the comment must still match the pair recorded beside this sha256');
  }
});
