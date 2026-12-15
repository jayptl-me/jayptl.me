// Recording an interaction cue must survive older Safari. `bake` decides
// whether an event is a material one, and the first cut asked with
// Object.hasOwn, which only exists from Safari 15.4. On anything older the
// call threw inside bake's try, the throw was swallowed, and the whole
// session's recordings were marked failed: every visitor on an older
// iOS/macOS Safari silently lost the cues. A behaviour test, not a text
// scan: the component is loaded with an Object that has no hasOwn, as those
// browsers have it, and a real recording must still be kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const component = fs.readFileSync(path.join(root, 'js/components/sound-manager.js'), 'utf8');
const PREFS_KEY = 'jayptl.sound.prefs.v1';

/* ---- Recording audio stub ------------------------------------------- */
// The same shape tests/sound.test.mjs uses: every node, connection, start,
// stop and automation is kept, and a recording hands back a buffer. It is a
// stub and says so; nothing here listens.
class Param {
  constructor(value) { this.value = value; this.events = []; }
  setValueAtTime(v, t) { this.events.push({ kind: 'set', v, t }); return this; }
  linearRampToValueAtTime(v, t) { this.events.push({ kind: 'lin', v, t }); return this; }
  exponentialRampToValueAtTime(v, t) {
    if (!(Math.abs(v) > 0)) throw new RangeError('exponential ramp to zero');
    this.events.push({ kind: 'exp', v, t });
    return this;
  }
  setTargetAtTime(v, t, c) { this.events.push({ kind: 'target', v, t, c }); return this; }
  setValueCurveAtTime(arr, t, d) { this.events.push({ kind: 'curve', v: Math.max(...arr), t, d }); return this; }
  cancelScheduledValues(t) { this.events = this.events.filter((e) => e.t < t); return this; }
  cancelAndHoldAtTime(t) { return this.cancelScheduledValues(t); }
}

function fakeAudio() {
  function node(kind, extra) {
    return Object.assign({
      kind,
      outputs: [],
      connect(dest) { this.outputs.push(dest); return dest; },
      disconnect() { this.outputs = []; }
    }, extra);
  }
  function source(kind, extra) {
    return node(kind, Object.assign({
      start(t = 0) { this.startAt = t; },
      stop(t = 0) { this.stopAt = t; }
    }, extra));
  }
  class FakeAudioContext {
    constructor() {
      this.state = 'running';
      this.currentTime = 0;
      this.sampleRate = 24000;
      this.destination = node('destination');
    }
    createGain() { return node('gain', { gain: new Param(1) }); }
    createOscillator() { return source('osc', { type: 'sine', frequency: new Param(0), detune: new Param(0) }); }
    createBufferSource() { return source('noise', { buffer: null, loop: false }); }
    createStereoPanner() { return node('panner', { pan: new Param(0) }); }
    createBiquadFilter() {
      return node('filter', { type: 'lowpass', frequency: new Param(350), Q: new Param(1), gain: new Param(0) });
    }
    createDynamicsCompressor() {
      return node('compressor', {
        threshold: new Param(-24), knee: new Param(30), ratio: new Param(12),
        attack: new Param(0.003), release: new Param(0.25)
      });
    }
    createBuffer(channels, length, sampleRate) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { length, sampleRate, numberOfChannels: channels, getChannelData: (i) => data[i] };
    }
    resume() { this.state = 'running'; return Promise.resolve(); }
  }
  // A recording context: builds the same graph, then hands back a buffer.
  class FakeOfflineAudioContext extends FakeAudioContext {
    startRendering() {
      return Promise.resolve({ recording: true, length: this.length, sampleRate: this.sampleRate });
    }
  }
  return { Ctor: FakeAudioContext, Offline: FakeOfflineAudioContext };
}

/* ---- Harness -------------------------------------------------------- */

// `objectHasOwn: false` loads the component with a shadowed Object that has
// no hasOwn method, exactly what an older Safari offers. Only the component's
// own scope sees it; the test realm keeps the real Object.
function load({ objectHasOwn = true } = {}) {
  const window = new Window({ url: 'https://jayptl.me/' });
  Object.defineProperty(window.document, 'readyState', { get: () => 'complete', configurable: true });
  window.document.documentElement.setAttribute('data-theme', 'light');
  window.localStorage.setItem(PREFS_KEY, JSON.stringify({ master: true, bed: false, motifs: false, level: 'low' }));
  const audio = fakeAudio();
  window.AudioContext = audio.Ctor;
  window.OfflineAudioContext = audio.Offline;
  window.requestIdleCallback = (fn) => setTimeout(fn, 0);
  window.matchMedia = (query) => ({
    matches: false, media: query,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}
  });
  const object = objectHasOwn ? Object : new Proxy(Object, {
    get: (target, key) => (key === 'hasOwn' ? undefined : Reflect.get(target, key))
  });
  new Function('window', fs.readFileSync(path.join(root, 'js/components/site-motion.js'), 'utf8'))(window);
  const fn = new Function(
    'window', 'document', 'navigator', 'location', 'localStorage', 'performance',
    'CustomEvent', 'setTimeout', 'clearTimeout', 'Math', 'console', 'Object',
    component);
  fn(window, window.document, window.navigator, window.location, window.localStorage,
    window.performance, window.CustomEvent, setTimeout, clearTimeout, Math, console, object);
  return { window, audio, sm: window.SoundManager };
}

const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

test('bake keeps its recording when the browser has no Object.hasOwn', async () => {
  const env = load({ objectHasOwn: false });
  const scheduled = env.sm.bake('felt', 'press');
  assert.equal(scheduled, true, 'bake gave up before recording anything');
  assert.equal(env.sm.bakeFailed, false, 'bake marked the whole session as failed');
  await settle(10);
  assert.ok(env.sm.baked['felt|press'], 'the press recording was never kept');
});

test('a modern browser with Object.hasOwn bakes the same way', async () => {
  const env = load({ objectHasOwn: true });
  assert.equal(env.sm.bake('felt', 'press'), true, 'bake refused on a modern browser');
  assert.equal(env.sm.bakeFailed, false, 'bake failed on a modern browser');
  await settle(10);
  assert.ok(env.sm.baked['felt|press'], 'no recording on a modern browser');
});
