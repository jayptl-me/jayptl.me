// Unit tests for the asset publish policy in scripts/asset-policy.js. These
// run against the policy itself, not dist, so they hold even before a build.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ships } = require('../scripts/asset-policy.js');

test('asset policy: whole directories that are meant to ship', () => {
  assert.ok(ships('fonts/space-grotesk-400.woff2'));
  assert.ok(ships('resumes/fde.pdf'));
  assert.ok(ships('resumes/resume.json'));
  assert.ok(ships('data/commits.json'));
});

test('asset policy: named root files ship, unnamed ones do not', () => {
  assert.ok(ships('favicon.ico'));
  assert.ok(ships('android-chrome-512x512.png'));
  assert.ok(ships('logo-1024.png'));
  assert.ok(ships('doodle-sprite.svg'));
  // icon-sprite.svg sits at the root of assets/ and no page references it.
  assert.equal(ships('icon-sprite.svg'), false);
});

test('asset policy: project imagery is per filename, not per folder', () => {
  assert.ok(ships('case-studies/aviz-health/hero.jpg'));
  assert.ok(ships('case-studies/aviz-health/cover-desktop-480.jpg'));
  assert.ok(ships('case-studies/aviz-health/cover-desktop-480.avif'));
  assert.ok(ships('case-studies/aviz-health/cover-desktop-960.webp'));
  assert.ok(ships('projects/thhiya/cover-phone.jpg'));
  assert.ok(ships('projects/thhiya/cover-phone-150.avif'));
  assert.ok(ships('projects/thhiya/cover-phone-300.webp'));
  assert.ok(ships('projects/whyknot/card-cover-360.avif'));
  assert.ok(ships('projects/whyknot/card-cover-720.webp'));
  // The same folders hold review screenshots that no page links.
  assert.equal(ships('case-studies/aviz-health/gallery/desktop-01.jpg'), false);
  assert.equal(ships('case-studies/aviz-health/08-admin-verify-partners.png'), false);
  assert.equal(ships('case-studies/swalook-crm/05-crm-billing-demo.webp'), false);
  assert.equal(ships('case-studies/aviz-health/cover-desktop.png'), false);
  assert.equal(ships('projects/whyknot/notes.txt'), false);
});

test('asset policy: the dark theme audio file ships, and only what is named', () => {
  assert.ok(ships('audio/pond-loop.m4a'));
  // The folder is not a hole: a backup or a stray file beside it stays home.
  assert.equal(ships('audio/pond-loop.m4a.bak'), false);
  assert.equal(ships('audio/'), false);
  assert.equal(ships('audio'), false);
});

test('asset policy: a new folder stays unpublished until it is named', () => {
  // Negative control for the whole file. The old build copied assets/
  // wholesale, so anything dropped in went public without anyone deciding it.
  assert.equal(ships('screenshots/yesterday/desktop-01.png'), false);
  assert.equal(ships('icons/home.svg'), false);
  assert.equal(ships(''), false);
  assert.equal(ships('   '), false);
});

test('asset policy: the pond loop ships by its exact name, not its folder', () => {
  // Jay's pick, row 11 A (5 Dec): the dark theme plays this one file, fetched
  // lazily and opt-in only. It ships; any sibling file in the same folder does
  // not, and the folder itself is never opened wholesale.
  assert.ok(ships('audio/pond-loop.m4a'));
  assert.equal(ships('audio/pond-loop.wav'), false, 'the source WAV must never ship');
  assert.equal(ships('audio/other-loop.m4a'), false, 'the audio folder must not ship wholesale');
});
