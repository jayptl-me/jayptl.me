// The audio HUD panel shows what the engine will actually do. Weather
// ambience is audible only in the light theme (sound-manager.js,
// canPlayAmbience), so a dark-theme visitor must never see its row claim On,
// and every row must flip its own preference and no other (owner's report,
// 5 Dec 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const component = fs.readFileSync(path.join(root, 'js/components/audio-toggle.js'), 'utf8');

const DEFAULT_PREFS = { master: true, ambience: false, bed: false, motifs: false, level: 'low' };

function setup({ theme = 'light', prefs = {} } = {}) {
  const window = new Window({ url: 'https://jayptl.me/' });
  const document = window.document;
  // The shipped script takes its immediate init path, as it does when deferred.
  Object.defineProperty(document, 'readyState', { get: () => 'complete', configurable: true });
  document.documentElement.setAttribute('data-theme', theme);
  // The minimal shell the mount expects: the island nav and its controls.
  document.body.innerHTML = ''
    + '<nav id="glassNav"><div class="nav-controls">'
    + '<button type="button" class="theme-toggle">Theme</button>'
    + '</div></nav>';

  const state = Object.assign({}, DEFAULT_PREFS, prefs);
  const calls = [];
  window.SoundManager = {
    getPrefs: () => Object.assign({}, state),
    setMasterEnabled(on) { calls.push(['master', on]); state.master = on; return on; },
    setBedEnabled(on) { calls.push(['bed', on]); state.bed = on; return on; },
    setAmbienceEnabled(on) { calls.push(['ambience', on]); state.ambience = on; return on; },
    setMotifsEnabled(on) { calls.push(['motifs', on]); state.motifs = on; return on; },
    setVolumeLevel(level) { calls.push(['level', level]); state.level = level; return level; }
  };

  new Function('window', 'document', 'CustomEvent', 'setInterval', 'clearInterval', component)(
    window, document, window.CustomEvent, setInterval, clearInterval);

  const byId = (id) => document.getElementById(id);
  return {
    window,
    document,
    state,
    calls,
    btn: byId('audioToggle'),
    panel: byId('audioPanel'),
    master: byId('audioMasterSwitch'),
    ambience: byId('audioAmbienceSwitch'),
    bed: byId('audioBedSwitch'),
    motif: byId('audioMotifSwitch')
  };
}

test('audio panel: the detail rows wait for the master switch', (t) => {
  const env = setup({ prefs: { master: false } });
  t.after(() => env.window.close());
  assert.equal(env.bed.disabled, true, 'bed with sound off');
  assert.equal(env.ambience.disabled, true, 'ambience with sound off');
  assert.equal(env.motif.disabled, true, 'motifs with sound off');
});

test('audio panel: each row flips only its own preference', (t) => {
  const env = setup();
  t.after(() => env.window.close());
  // Open the panel so the click path matches a visit.
  env.panel.hidden = false;

  env.bed.click();
  assert.deepEqual(env.calls, [['bed', true]], 'the bed switch touched another setter');
  assert.equal(env.state.bed, true);

  env.ambience.click();
  assert.deepEqual(env.calls, [['bed', true], ['ambience', true]], 'the ambience switch touched another setter');
  assert.equal(env.state.ambience, true);

  env.motif.click();
  assert.deepEqual(env.calls, [['bed', true], ['ambience', true], ['motifs', true]], 'the motif switch touched another setter');
  assert.equal(env.state.motifs, true);

  // A second click flips the same pref back, still touching nothing else.
  env.bed.click();
  assert.deepEqual(env.calls[3], ['bed', false]);
  assert.equal(env.calls.length, 4);
});

test('audio panel: weather ambience cannot claim On in the dark theme', (t) => {
  const env = setup({ theme: 'dark', prefs: { master: true, ambience: true } });
  t.after(() => env.window.close());
  assert.equal(env.ambience.getAttribute('aria-checked'), 'false', 'dark row claims checked');
  assert.equal(env.ambience.textContent, 'Off', 'dark row says On');
  assert.equal(env.ambience.classList.contains('is-on'), false, 'dark row keeps the lit style');
  assert.equal(env.ambience.disabled, true, 'dark row can be clicked');
});

test('audio panel: weather ambience shows On in the light theme', (t) => {
  const env = setup({ theme: 'light', prefs: { master: true, ambience: true } });
  t.after(() => env.window.close());
  assert.equal(env.ambience.getAttribute('aria-checked'), 'true');
  assert.equal(env.ambience.textContent, 'On');
  assert.ok(env.ambience.classList.contains('is-on'));
  assert.equal(env.ambience.disabled, false);
});

test('audio panel: a row disabled under focus hands the keyboard on', (t) => {
  const env = setup({ theme: 'light', prefs: { master: true, ambience: true } });
  t.after(() => env.window.close());
  // Open the panel the way a visit does, then walk to the ambience row.
  env.btn.click();
  assert.equal(env.panel.hidden, false, 'the panel did not open');
  try { env.ambience.focus({ preventScroll: true }); } catch { /* noop */ }
  assert.equal(env.document.activeElement, env.ambience, 'the ambience row did not take focus');

  // Switching to dark disables that row under the visitor's focus.
  env.document.documentElement.setAttribute('data-theme', 'dark');
  env.window.dispatchEvent(new env.window.CustomEvent('themechange'));

  assert.equal(env.ambience.disabled, true, 'the dark row stayed enabled');
  // A browser drops a disabled element's focus to the body; this harness keeps
  // it on the row. Either way the keyboard must land on the master switch.
  assert.equal(env.document.activeElement, env.master, 'the keyboard was left on the disabled ambience row');
});

test('audio panel: with the master off, the keyboard lands on the one switch still usable', (t) => {
  const env = setup({ theme: 'light', prefs: { master: true, ambience: false } });
  t.after(() => env.window.close());
  env.btn.click();
  assert.equal(env.panel.hidden, false, 'the panel did not open');
  try { env.bed.focus({ preventScroll: true }); } catch { /* noop */ }
  assert.equal(env.document.activeElement, env.bed, 'the bed row did not take focus');

  // The master switch can be turned off from another surface (the nav's sound
  // button); every detail row then disables under the visitor's focus, and the
  // master switch itself is the control that can undo it.
  env.window.SoundManager.setMasterEnabled(false);
  env.window.dispatchEvent(new env.window.CustomEvent('soundchange'));

  assert.equal(env.bed.disabled, true, 'the bed row stayed enabled');
  assert.equal(env.document.activeElement, env.master, 'the keyboard stayed on a disabled row');
});

test('audio panel: themechange re-syncs the ambience row without a remount', (t) => {
  const env = setup({ theme: 'light', prefs: { master: true, ambience: true } });
  t.after(() => env.window.close());
  const row = env.ambience;
  assert.equal(row.getAttribute('aria-checked'), 'true');

  env.document.documentElement.setAttribute('data-theme', 'dark');
  env.window.dispatchEvent(new env.window.CustomEvent('themechange'));
  assert.equal(env.document.getElementById('audioAmbienceSwitch'), row, 'the row was rebuilt instead of re-synced');
  assert.equal(row.getAttribute('aria-checked'), 'false');
  assert.equal(row.textContent, 'Off');
  assert.equal(row.classList.contains('is-on'), false);
  assert.equal(row.disabled, true);

  // The stored pref survives: back in light the row returns to On.
  env.document.documentElement.setAttribute('data-theme', 'light');
  env.window.dispatchEvent(new env.window.CustomEvent('themechange'));
  assert.equal(row.getAttribute('aria-checked'), 'true');
  assert.equal(row.textContent, 'On');
  assert.ok(row.classList.contains('is-on'));
  assert.equal(row.disabled, false);
});
