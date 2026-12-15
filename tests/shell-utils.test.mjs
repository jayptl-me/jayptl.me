// Unit tests for js/components/shell-utils.js shared helpers:
// stepperHolds, isHomeDocument, isMac, soundOn, playSound, and copyText.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shellUtilsSrc = fs.readFileSync(path.join(root, 'js/components/shell-utils.js'), 'utf8');

function setup({ platform = 'Linux x86_64', userAgentData = undefined, navigatorOverride = null } = {}) {
  const window = new Window({ url: 'https://jayptl.me/' });
  const document = window.document;
  const nav = navigatorOverride || {
    platform,
    userAgentData: userAgentData !== undefined ? userAgentData : { platform }
  };
  const run = new Function('window', 'document', 'navigator', shellUtilsSrc);
  run(window, document, nav);
  return { window, document, navigator: nav, run };
}

test('shell-utils: exposes all six helpers and guards against duplicate initialization', () => {
  const { window, document, navigator, run } = setup();
  const first = window.ShellUtils;
  assert.ok(first, 'window.ShellUtils is defined');
  for (const fn of ['stepperHolds', 'isHomeDocument', 'isMac', 'soundOn', 'playSound', 'copyText']) {
    assert.equal(typeof first[fn], 'function', `${fn} is a function`);
  }
  run(window, document, navigator);
  assert.strictEqual(window.ShellUtils, first, 'second load keeps existing window.ShellUtils');
});

test('shell-utils: stepperHolds reflects .text-reveal-container released state', () => {
  const { window, document } = setup();
  assert.equal(window.ShellUtils.stepperHolds(), false, 'false when no overlay exists');

  const overlay = document.createElement('div');
  overlay.className = 'text-reveal-container';
  document.body.appendChild(overlay);
  assert.equal(window.ShellUtils.stepperHolds(), true, 'true while overlay is unreleased');

  overlay.classList.add('released');
  assert.equal(window.ShellUtils.stepperHolds(), false, 'false once overlay is released');
});

test('shell-utils: isHomeDocument detects preloader or reveal container on default or passed doc', () => {
  const { window, document } = setup();
  assert.equal(window.ShellUtils.isHomeDocument(), false, 'false on empty document');

  const pre = document.createElement('div');
  pre.id = 'preloader';
  document.body.appendChild(pre);
  assert.equal(window.ShellUtils.isHomeDocument(), true, 'true when #preloader exists');

  const parser = new window.DOMParser();
  const aboutDoc = parser.parseFromString('<html><body><main>About</main></body></html>', 'text/html');
  const homeRevealDoc = parser.parseFromString('<html><body><div class="text-reveal-container"></div></body></html>', 'text/html');
  assert.equal(window.ShellUtils.isHomeDocument(aboutDoc), false);
  assert.equal(window.ShellUtils.isHomeDocument(homeRevealDoc), true);

  const throwingDoc = {
    getElementById() { throw new Error('boom'); },
    querySelector() { throw new Error('boom'); }
  };
  assert.equal(window.ShellUtils.isHomeDocument(throwingDoc), false, 'returns false if doc methods throw');
});

test('shell-utils: isMac detects Apple platforms from userAgentData and navigator.platform safely', () => {
  assert.equal(setup({ platform: 'macOS' }).window.ShellUtils.isMac(), true);
  assert.equal(setup({ platform: 'iPhone', userAgentData: null }).window.ShellUtils.isMac(), true);
  assert.equal(setup({ platform: 'iPad', userAgentData: null }).window.ShellUtils.isMac(), true);
  assert.equal(setup({ platform: 'Linux x86_64' }).window.ShellUtils.isMac(), false);
  assert.equal(setup({ platform: 'Win32', userAgentData: null }).window.ShellUtils.isMac(), false);

  const throwingNav = {};
  Object.defineProperty(throwingNav, 'userAgentData', { get() { throw new Error('denied'); } });
  assert.equal(setup({ navigatorOverride: throwingNav }).window.ShellUtils.isMac(), false);
});

test('shell-utils: soundOn reads SoundManager.getPrefs().master safely', () => {
  const { window } = setup();
  assert.equal(window.ShellUtils.soundOn(), false, 'false when SoundManager is absent');

  // Even if raw prefs.master is true, soundOn uses getPrefs().master.
  window.SoundManager = {
    prefs: { master: true },
    getPrefs() { return { master: false }; }
  };
  assert.equal(window.ShellUtils.soundOn(), false, 'reads getPrefs().master rather than prefs.master');

  window.SoundManager.getPrefs = () => ({ master: true });
  assert.equal(window.ShellUtils.soundOn(), true);

  window.SoundManager.getPrefs = () => { throw new Error('broken'); };
  assert.equal(window.ShellUtils.soundOn(), false, 'swallows errors from getPrefs');
});

test('shell-utils: playSound maps cue names and forwards arguments without throwing', () => {
  const { window } = setup();
  assert.equal(window.ShellUtils.playSound('select'), false, 'false when SoundManager is absent');

  const calls = [];
  window.SoundManager = {
    playSelectSound() { calls.push(['select']); },
    playTickSound() { calls.push(['tick']); },
    playPickSound() { calls.push(['pick']); },
    playDropSound() { calls.push(['drop']); },
    playReleaseSound() { calls.push(['release']); },
    playSuccessSound() { calls.push(['success']); },
    playRiser() { calls.push(['riser']); },
    playHoverSound(el) { calls.push(['hover', el]); },
    playMotif(phase, name) { calls.push(['motif', phase, name]); },
    playLightsaberIgnite() { calls.push(['saber']); },
    playBroken() { throw new Error('audio failed'); }
  };

  assert.equal(window.ShellUtils.playSound('select'), true);
  assert.equal(window.ShellUtils.playSound('tick'), true);
  assert.equal(window.ShellUtils.playSound('pick'), true);
  assert.equal(window.ShellUtils.playSound('drop'), true);
  assert.equal(window.ShellUtils.playSound('release'), true);
  assert.equal(window.ShellUtils.playSound('success'), true);
  assert.equal(window.ShellUtils.playSound('riser'), true);
  assert.equal(window.ShellUtils.playSound('hover', 'btn'), true);
  assert.equal(window.ShellUtils.playSound('motif', 'arrive', 'work'), true);
  assert.equal(window.ShellUtils.playSound('lightsaberIgnite'), true);
  assert.equal(window.ShellUtils.playSound('playSelectSound'), true);
  assert.equal(window.ShellUtils.playSound('nonexistent'), false);
  assert.equal(window.ShellUtils.playSound('playBroken'), false, 'catches throwing sound methods');

  assert.deepEqual(calls, [
    ['select'],
    ['tick'],
    ['pick'],
    ['drop'],
    ['release'],
    ['success'],
    ['riser'],
    ['hover', 'btn'],
    ['motif', 'arrive', 'work'],
    ['saber'],
    ['select']
  ]);
});

test('shell-utils: copyText uses clipboard API and falls back to textarea when writeText rejects', async () => {
  const env1 = setup({
    navigatorOverride: {
      platform: 'Linux',
      clipboard: { writeText: async (value) => { env1.copied = value; } }
    }
  });
  const ok1 = await env1.window.ShellUtils.copyText('hello@jayptl.me');
  assert.equal(ok1, true);
  assert.equal(env1.copied, 'hello@jayptl.me');
  assert.equal(env1.document.querySelectorAll('textarea').length, 0);

  // Async rejection must fall back to temporary textarea + execCommand('copy').
  let fallbackValue = null;
  const env2 = setup({
    navigatorOverride: {
      platform: 'Linux',
      clipboard: { writeText: () => Promise.reject(new Error('permission denied')) }
    }
  });
  env2.document.execCommand = (cmd) => {
    assert.equal(cmd, 'copy');
    const area = env2.document.querySelector('textarea');
    assert.ok(area, 'temporary textarea is attached during execCommand');
    fallbackValue = area.value;
    return true;
  };
  const ok2 = await env2.window.ShellUtils.copyText('fallback@jayptl.me');
  assert.equal(ok2, true, 'resolves true when textarea fallback succeeds after rejection');
  assert.equal(fallbackValue, 'fallback@jayptl.me');
  assert.equal(env2.document.querySelectorAll('textarea').length, 0, 'cleans up temporary textarea');

  // Missing clipboard API and throwing execCommand must resolve false and clean up.
  const env3 = setup({ navigatorOverride: { platform: 'Linux' } });
  env3.document.execCommand = () => { throw new Error('blocked'); };
  const ok3 = await env3.window.ShellUtils.copyText('blocked@jayptl.me');
  assert.equal(ok3, false);
  assert.equal(env3.document.querySelectorAll('textarea').length, 0, 'cleans up temporary textarea even on throw');
});
