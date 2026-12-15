// Tests for the sound manager and the audio score: one quiet felt family
// in both themes (D-140, D-144 to D-146), recordings made once and
// replayed (D-128), identical repeats (D-142); scroll, ticks and the stepper stay
// silent; page changes, sections, hover by intent and the hero nano loop make
// calm sounds (D-192, D-194, D-207). The audio engine is a recording
// stub: every node, connection, start, stop and automation event is kept
// so the graph can be checked without sound.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const SM = 'js/components/sound-manager.js';
const AS = 'js/components/audio-score.js';
const ROUTER = 'js/components/page-router.js';

const GLOBALS = [
  'window', 'document', 'navigator', 'location', 'localStorage', 'performance',
  'CustomEvent', 'setTimeout', 'clearTimeout', 'fetch', 'Math', 'console'
];

// Only what the visitor does makes a sound.
const VOICED = ['press', 'release', 'select', 'pick', 'drop', 'success', 'themeDark', 'themeLight'];
// Scroll, ticks and the hero stepper stay silent (D-146, kept by D-192).
const SILENT = ['tick', 'stepDown', 'stepUp', 'stepperEnter', 'stepperExit'];
// Calm events (D-192, D-194, D-207): soft, low, quieter than a press.
const CALM = ['riser', 'arrive', 'leave', 'hover', 'nanoSearch', 'nanoForm', 'nanoWonder', 'nanoQuestion', 'nanoRelease'];

// Every public voice the site called before D-73, with its argument.
const LEGACY = [
  ['playSelectSound'], ['playHoverSound'], ['playLightsaberIgnite'],
  ['playLightsaberRetract'], ['playStepUp'], ['playStepDown'],
  ['playStepperEnter'], ['playStepperExit'], ['playRiser'], ['playMotif', 'intro']
];
const LEGACY_VOICED = [['playSelectSound'], ['playLightsaberIgnite'], ['playLightsaberRetract'], ['playRiser']];
const LEGACY_SILENT = LEGACY.filter((c) => !LEGACY_VOICED.some((v) => v[0] === c[0]));

const PREFS_KEY = 'jayptl.sound.prefs.v1';

/* ---- Recording audio stub ------------------------------------------- */

class Param {
  constructor(value) { this.value = value; this.events = []; }
  setValueAtTime(v, t) { this.events.push({ kind: 'set', v, t }); return this; }
  linearRampToValueAtTime(v, t) { this.events.push({ kind: 'lin', v, t }); return this; }
  exponentialRampToValueAtTime(v, t) {
    // Browsers throw here too.
    if (!(Math.abs(v) > 0)) throw new RangeError('exponential ramp to zero');
    this.events.push({ kind: 'exp', v, t });
    return this;
  }
  setTargetAtTime(v, t, c) { this.events.push({ kind: 'target', v, t, c }); return this; }
  setValueCurveAtTime(arr, t, d) {
    this.events.push({ kind: 'curve', v: Math.max(...arr), t, d });
    return this;
  }
  cancelScheduledValues(t) { this.events = this.events.filter((e) => e.t < t); return this; }
  cancelAndHoldAtTime(t) { return this.cancelScheduledValues(t); }
  // Loudest value the param takes. A first setValueAtTime replaces the
  // starting value, so the starting value counts only without one.
  peak() {
    const values = this.events.map((e) => Math.abs(e.v));
    if (!this.events.length || this.events[0].kind !== 'set') values.push(Math.abs(this.value));
    return Math.max(...values);
  }
}

function fakeAudio({ state = 'running' } = {}) {
  const contexts = [];
  function node(ctx, kind, extra) {
    const n = Object.assign({
      kind,
      born: ctx.currentTime,
      outputs: [],
      connect(dest) { this.outputs.push(dest); return dest; },
      disconnect() { this.outputs = []; }
    }, extra);
    ctx.nodes.push(n);
    return n;
  }
  function source(ctx, kind, extra) {
    return node(ctx, kind, Object.assign({
      startAt: null,
      stopAt: null,
      start(t = 0, offset = 0) { this.startAt = t; this.offset = offset; },
      stop(t = 0) { this.stopAt = t; }
    }, extra));
  }
  class FakeAudioContext {
    constructor() {
      this.state = state;
      this.currentTime = 0;
      this.sampleRate = 4000;
      this.nodes = [];
      this.resumeCalls = 0;
      this.destination = node(this, 'destination');
      contexts.push(this);
    }
    createGain() { return node(this, 'gain', { gain: new Param(1) }); }
    createOscillator() {
      return source(this, 'osc', { type: 'sine', frequency: new Param(0), detune: new Param(0) });
    }
    createBufferSource() { return source(this, 'noise', { buffer: null, loop: false }); }
    createStereoPanner() { return node(this, 'panner', { pan: new Param(0) }); }
    createBiquadFilter() {
      return node(this, 'filter', { type: 'lowpass', frequency: new Param(350), Q: new Param(1), gain: new Param(0) });
    }
    createDynamicsCompressor() {
      return node(this, 'compressor', {
        threshold: new Param(-24), knee: new Param(30), ratio: new Param(12),
        attack: new Param(0.003), release: new Param(0.25)
      });
    }
    createBuffer(channels, length, sampleRate) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      const buf = { length, sampleRate, numberOfChannels: channels, getChannelData: (channel) => data[channel] };
      this.buffers = (this.buffers || []).concat([buf]);
      return buf;
    }
    decodeAudioData(data) {
      // The pond loop decodes to 14 s of quiet stereo; the tag tells it apart
      // from the synthesized needles buffer in an assertion.
      const length = 14 * 24000;
      const pcm = new Float32Array(length).fill(0.25);
      return Promise.resolve({
        pond: true, length, sampleRate: 24000, numberOfChannels: 2,
        getChannelData: () => pcm, source: data
      });
    }
    resume() {
      this.resumeCalls++;
      return Promise.resolve().then(() => { this.state = 'running'; });
    }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
  }
  // A recording context: builds the same graph, then hands back a buffer.
  const offline = [];
  class FakeOfflineAudioContext extends FakeAudioContext {
    constructor(channels, length, sampleRate) {
      super();
      contexts.pop();
      offline.push(this);
      this.length = length;
      this.sampleRate = sampleRate;
      this.renders = 0;
    }
    startRendering() {
      this.renders++;
      return Promise.resolve({ recording: true, length: this.length, sampleRate: this.sampleRate, from: this });
    }
  }
  return { Ctor: FakeAudioContext, Offline: FakeOfflineAudioContext, contexts, offline };
}

/* ---- Harness -------------------------------------------------------- */

function run(win, rel, math) {
  const fn = new Function(...GLOBALS, src(rel));
  fn(...GLOBALS.map((name) => {
    if (name === 'Math') return math;
    if (name === 'console') return console;
    if (name === 'setTimeout') return setTimeout;
    if (name === 'clearTimeout') return clearTimeout;
    const v = win[name];
    return typeof v === 'function' && !/^[A-Z]/.test(name) ? v.bind(win) : v;
  }));
}

function setup({
  theme = 'light', system = 'light', reduced = false, state = 'running',
  prefs = { master: true, bed: false, motifs: true, level: 'low' },
  random = 0.5, score = false, record = false
} = {}) {
  const window = new Window({ url: 'https://jayptl.me/' });
  const motion = new window.EventTarget();
  Object.defineProperty(motion, 'matches', { get: () => reduced });
  window.matchMedia = (query) => ({
    matches: query.includes('reduce') ? reduced
      : query.includes('prefers-color-scheme: dark') ? system === 'dark' : false,
    media: query,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}
  });
  const matchMedia = window.matchMedia;
  window.matchMedia = (query) => query.includes('reduce') ? motion : matchMedia(query);
  // Scripts take their immediate init path, as they do when deferred.
  Object.defineProperty(window.document, 'readyState', { get: () => 'complete', configurable: true });
  if (theme) window.document.documentElement.setAttribute('data-theme', theme);
  if (prefs) window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  const audio = fakeAudio({ state });
  window.AudioContext = audio.Ctor;
  // The pond loop is the one file the sound manager fetches. Every URL is
  // recorded so a test can prove a visitor who never opted in downloads it.
  const fetches = [];
  window.fetch = (url) => {
    fetches.push(String(url));
    return Promise.resolve({
      ok: true,
      status: 200,
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(8))
    });
  };
  if (record) {
    window.OfflineAudioContext = audio.Offline;
    window.requestIdleCallback = (fn) => setTimeout(fn, 0);
  } else {
    delete window.OfflineAudioContext;
  }
  const math = random === null
    ? Math
    : Object.assign(Object.create(Math), { random: typeof random === 'function' ? random : () => random });
  run(window, 'js/components/site-motion.js', math);
  run(window, SM, math);
  if (score) run(window, AS, math);
  return {
    window,
    document: window.document,
    sm: window.SoundManager,
    audio,
    fetches,
    setReduced(value) {
      reduced = value;
      motion.dispatchEvent(new window.Event('change'));
    },
    ctx: () => audio.contexts[0]
  };
}

const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const isSource = (n) => n.kind === 'osc' || n.kind === 'noise';
const mark = (env) => (env.ctx() ? env.ctx().nodes.length : 0);
const since = (env, m) => (env.ctx() ? env.ctx().nodes.slice(m) : []);
const sources = (nodes) => nodes.filter(isSource);
const samples = (node) => node.buffer?.sampleRate === 24000 ? node.buffer.getChannelData(0) : null;
const oscs = (nodes) => nodes.filter((n) => n.kind === 'osc');
const cents = (a, b) => 1200 * Math.log2(a / b);

function startFreq(osc) {
  const first = osc.frequency.events.find((e) => e.kind === 'set');
  return first ? first.v : osc.frequency.value;
}

function freqValues(osc) {
  const values = osc.frequency.events.map((e) => e.v);
  if (osc.frequency.value > 0) values.push(osc.frequency.value);
  return values.filter((v) => v > 0);
}

// Loudest gain from a source to the speakers: the product of every gain
// node's peak along the loudest path.
function pathGain(n) {
  if (n.kind === 'destination') return 1;
  const own = n.kind === 'gain' ? n.gain.peak() : 1;
  const outs = n.outputs.filter((o) => o && o.kind);
  if (!outs.length) return 0;
  return own * Math.max(...outs.map(pathGain));
}

// The first automated gain downstream of a source: its envelope.
function envelopeOf(srcNode) {
  const queue = [...srcNode.outputs];
  const seen = new Set();
  while (queue.length) {
    const n = queue.shift();
    if (!n || !n.kind || seen.has(n)) continue;
    seen.add(n);
    if (n.kind === 'gain' && n.gain.events.length) return n.gain;
    queue.push(...n.outputs);
  }
  return null;
}

function tailProblems(nodes, label) {
  const problems = [];
  sources(nodes).forEach((s, i) => {
    const name = `${label} source ${i}`;
    const clip = samples(s);
    if (clip) {
      if (clip[0] !== 0 || clip.at(-1) !== 0) problems.push(`${name}: sample begins or ends above zero`);
      return;
    }
    const env = envelopeOf(s);
    if (!env) { problems.push(`${name}: no envelope`); return; }
    const ev = env.events;
    const peak = env.peak();
    const under = (v) => (20 * Math.log10(Math.abs(v) / peak)).toFixed(1);
    const last = ev[ev.length - 1];
    if (last.v !== 0) {
      problems.push(`${name}: is cut while still ${under(last.v)} dB under its peak, not silent`);
      return;
    }
    const before = ev[ev.length - 2];
    if (!before || Math.abs(before.v) > peak * 1.001e-3) {
      problems.push(`${name}: falls only to ${under(before ? before.v : peak)} dB under its peak before it is zeroed`);
    }
    if (s.stopAt === null || last.t > s.stopAt + 1e-9) {
      problems.push(`${name}: stops at ${s.stopAt} before its tail ends at ${last.t}`);
    }
  });
  return problems;
}

function pointer(env, el, type, init = {}) {
  const Ctor = env.window.PointerEvent || env.window.MouseEvent;
  el.dispatchEvent(new Ctor(type, Object.assign({ bubbles: true, cancelable: true, button: 0, pointerId: 1 }, init)));
}

// Plays one legacy method or one new event, a few seconds after the last.
function playOne(env, call) {
  const c = env.ctx();
  c.currentTime += 3;
  const m = mark(env);
  if (typeof call === 'string') env.sm.play(call, { i: 3, name: 'work' });
  else env.sm[call[0]](call[1]);
  return since(env, m);
}

/* ---- Engine fixes, each written failing first ------------------------- */

test('sound fix: the volume is applied once, at the master gain', async () => {
  const env = setup();
  env.sm.setMasterEnabled(true);
  const low = env.sm.masterVolume;
  let m = mark(env);
  env.sm.playSelectSound();
  await settle();
  const peakLow = Math.max(...sources(since(env, m)).map(pathGain));

  env.sm.setVolumeLevel('med');
  const med = env.sm.masterVolume;
  m = mark(env);
  env.sm.playSelectSound();
  await settle();
  const peakMed = Math.max(...sources(since(env, m)).map(pathGain));

  assert.ok(med > low, 'Med is louder than Low');
  const moved = peakMed / peakLow;
  assert.ok(Math.abs(moved - med / low) < 1e-9,
    `Low to Med moved the voice by ${moved.toFixed(3)}x; applied once it is ${(med / low).toFixed(3)}x`);
});

test('sound fix: no voice is cut before its tail, in either palette', () => {
  const problems = [];
  ['light', 'dark'].forEach((theme) => {
    const env = setup({ theme });
    env.sm.setMasterEnabled(true);
    LEGACY_VOICED.forEach((call) => problems.push(...tailProblems(playOne(env, call), `${theme} ${call[0]}`)));
    if (typeof env.sm.play === 'function') {
      VOICED.forEach((name) => {
        const nodes = playOne(env, name);
        if (!sources(nodes).length) problems.push(`${theme} ${name}: played nothing`);
        problems.push(...tailProblems(nodes, `${theme} ${name}`));
      });
    }
  });
  assert.deepEqual(problems, []);
});

function setupRouteCue(t, options = {}) {
  const env = setup({ score: true });
  const { window, document } = env;
  t.after(() => window.close());
  const phases = [];
  const assigns = [];
  env.sm.setMasterEnabled(true);
  env.sm.playRiser = () => phases.push('riser');
  document.body.innerHTML = `<main><a href="${options.href || '/about'}">About</a></main>`;
  // Happy DOM's Location.assign would really navigate; record it instead so a
  // reload fallback can be inspected. Test scaffolding, not a router seam.
  window.location.assign = (url) => { assigns.push(String(url)); };
  const fetchPage = options.fetch
    ? (...args) => { phases.push('fetch'); return options.fetch(...args); }
    : async () => {
        phases.push('fetch');
        return { ok: true, text: async () => '<html><body><main>About</main></body></html>' };
      };
  const runRouter = new Function(
    'window', 'document', 'history', 'DOMParser', 'CustomEvent', 'fetch', 'setTimeout', 'clearTimeout', src(ROUTER)
  );
  runRouter(
    window, document, window.history, window.DOMParser, window.CustomEvent, fetchPage,
    window.setTimeout.bind(window), window.clearTimeout.bind(window)
  );
  // Let a rejected link reach all handlers without letting Happy DOM navigate.
  window.addEventListener('click', (event) => event.preventDefault());
  window.addEventListener('page:ready', () => phases.push('ready'));
  const ready = new Promise((resolve) => window.addEventListener('page:ready', resolve, { once: true }));
  return { window, document, phases, ready, assigns };
}

test('score: a same-tab route plays one riser after the fetch', { timeout: 2000 }, async (t) => {
  const { window, document, phases, ready } = setupRouteCue(t);
  const anchor = document.querySelector('a');
  for (const click of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
    anchor.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, ...click }));
    assert.deepEqual(phases, [], 'browser-owned clicks must stay silent');
  }
  anchor.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  anchor.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.deepEqual(phases, ['fetch'], 'only the first accepted click starts a fetch; the cue waits for it');
  await ready;
  assert.deepEqual(phases, ['fetch', 'riser', 'ready'], 'the riser lands after the fetch and before page ready');
  assert.equal(phases.filter((p) => p === 'riser').length, 1, 'exactly one riser');
});

test('score: a history-driven route plays one riser after the fetch', { timeout: 2000 }, async (t) => {
  const { window, phases, ready } = setupRouteCue(t);
  window.history.replaceState({ y: 20 }, '', '/projects');
  window.dispatchEvent(new window.PopStateEvent('popstate', { state: { y: 20 } }));
  assert.deepEqual(phases, ['fetch'], 'the fetch starts first; the cue waits for the decision');
  await ready;
  assert.deepEqual(phases, ['fetch', 'riser', 'ready'], 'one riser after the fetch, before page ready');
  assert.equal(phases.filter((p) => p === 'riser').length, 1, 'exactly one riser on a history route');
});

test('score: a route that will reload plays no cue', { timeout: 2000 }, async (t) => {
  // /resume.md is a non-HTML target: the router cannot swap it and reloads.
  // The cue must not promise a swap the client will not make.
  const nonHtml = () => Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => 'application/json' },
    text: async () => '{}'
  });
  const { window, phases, assigns } = setupRouteCue(t, { href: '/resume.md', fetch: nonHtml });
  window.history.replaceState({ y: 0 }, '', '/resume.md');
  window.dispatchEvent(new window.PopStateEvent('popstate', { state: { y: 0 } }));
  await settle(20);
  assert.deepEqual(phases.filter((p) => p === 'riser'), [],
    'a navigation that will reload must not promise a client-side swap');
  assert.equal(assigns.length, 1, 'the reload fallback runs once');
  assert.ok(assigns[0].endsWith('/resume.md'), `reloads to the requested URL, got ${assigns[0]}`);
});

test('sound: copying the email plays the tap and a separate confirmation', async () => {
  const env = setup();
  env.sm.setMasterEnabled(true);
  env.document.body.innerHTML = '<button class="talk-chip-copy pill-btn" type="button" data-copy="x">Copy email</button>';
  const btn = env.document.querySelector('button');
  const c = env.ctx();
  c.currentTime = 1;
  const m = mark(env);
  pointer(env, btn, 'pointerdown');
  c.currentTime = 1.1;
  pointer(env, btn, 'pointerup');
  await settle();
  const heard = sources(since(env, m)).length;

  c.currentTime = 1.2;
  const m2 = mark(env);
  // What js/components/talk-chip.js:157-158 does once the copy succeeds.
  env.sm.playSuccessSound();
  await settle();
  const after = sources(since(env, m2));
  assert.ok(heard > 0, 'the press gesture is heard');
  assert.equal(after.length, 1);
  assert.equal(samples(after[0])?.length, 3264, 'the copy success did not play the confirmation sample');
});

test('sound fix: the first sound after the context was paused still plays', async () => {
  const env = setup();
  env.sm.setMasterEnabled(true);
  const c = env.ctx();
  c.state = 'suspended';
  const m = mark(env);
  env.sm.playSelectSound();
  await settle();
  assert.ok(c.resumeCalls > 0, 'the context was asked to resume');
  assert.ok(sources(since(env, m)).length > 0, 'the first sound after the pause was dropped');
});

test('sound: a sound whose resume lands too late is skipped, not burst out later', async () => {
  const env = setup();
  env.sm.setMasterEnabled(true);
  const c = env.ctx();
  c.state = 'suspended';
  c.resume = () => new Promise((resolve) => setTimeout(() => { c.state = 'running'; resolve(); }, 450));
  const m = mark(env);
  env.sm.playPressSound();
  await settle(500);
  assert.equal(sources(since(env, m)).length, 0);
});

test('sound fix: the press sound lands on pointer down and the release on let go', async () => {
  const env = setup({ theme: 'light' });
  env.sm.setMasterEnabled(true);
  env.document.body.innerHTML = '<button class="btn" type="button">Go</button>';
  const btn = env.document.querySelector('button');
  const c = env.ctx();
  c.currentTime = 3;
  let m = mark(env);
  pointer(env, btn, 'pointerdown');
  await settle();
  const down = since(env, m);
  assert.ok(sources(down).length > 0, 'nothing plays on pointer down');
  assert.equal(samples(sources(down)[0])?.length, 1896, 'pointer down did not play the press sample');

  c.currentTime = 3.1;
  m = mark(env);
  pointer(env, btn, 'pointerup');
  await settle();
  const up = since(env, m);
  assert.equal(sources(up).length, 1, 'let go should only play the release');
  assert.equal(samples(sources(up)[0])?.length, 1632, 'let go did not play the release sample');
});

test('sound: a cancelled press plays no release, and only the primary button presses', async () => {
  const env = setup();
  env.sm.setMasterEnabled(true);
  env.document.body.innerHTML = '<button class="btn" type="button">Go</button>';
  const btn = env.document.querySelector('button');
  const c = env.ctx();
  c.currentTime = 5;
  pointer(env, btn, 'pointerdown');
  pointer(env, btn, 'pointercancel');
  c.currentTime = 5.2;
  let m = mark(env);
  pointer(env, btn, 'pointerup');
  await settle();
  assert.equal(sources(since(env, m)).length, 0, 'a cancelled press still released');

  await settle(130);
  c.currentTime = 6;
  m = mark(env);
  pointer(env, btn, 'pointerdown', { button: 2 });
  await settle();
  assert.equal(sources(since(env, m)).length, 0, 'a right click pressed');
});

const PENTATONIC = new Set([0, 3, 5, 7, 10]); // A C D E G above A
function on432(f) {
  return [1, 2.76, 3.98, 5.4].some((ratio) => {
    const c = cents(f / ratio, 432);
    const semis = Math.round(c / 100);
    return Math.abs(c - semis * 100) < 1 && PENTATONIC.has(((semis % 12) + 12) % 12);
  });
}

test('sound fix: pitched voices use the 432 Hz tuning, with no A of the 440 tuning anywhere', () => {
  const offTable = [];
  const on440 = [];
  ['light', 'dark'].forEach((theme) => {
    const env = setup({ theme });
    env.sm.setMasterEnabled(true);
    const pitched = [['playSuccessSound'], ['playLightsaberIgnite'], ['playLightsaberRetract']];
    const calls = pitched.concat(VOICED);
    calls.forEach((call) => {
      const label = `${theme} ${typeof call === 'string' ? call : call[0]}`;
      oscs(playOne(env, call)).forEach((o) => {
        const steady = !o.frequency.events.some((e) => e.kind === 'exp' || e.kind === 'curve');
        if (steady && !on432(startFreq(o))) offTable.push(`${label}: ${startFreq(o).toFixed(2)} Hz`);
      });
    });
    LEGACY_VOICED.map((c) => c).concat(VOICED).forEach((call) => {
      const label = `${theme} ${typeof call === 'string' ? call : call[0]}`;
      oscs(playOne(env, call)).forEach((o) => freqValues(o).forEach((f) => {
        const off = cents(f, 440);
        if (Math.abs(off - Math.round(off / 1200) * 1200) < 5) on440.push(`${label}: ${f.toFixed(2)} Hz`);
      }));
    });
  });
  assert.deepEqual(offTable, [], 'steady pitches off the 432 pentatonic table');
  assert.deepEqual(on440, [], 'pitches on the A of the 440 tuning');
});

test('sound fix: repeats are identical, no per-play detune or level move (D-142)', async () => {
  const env = setup({ random: null });
  env.sm.setMasterEnabled(true);
  const firsts = [];
  for (let i = 0; i < 3; i++) {
    const nodes = playOne(env, ['playSelectSound']);
    await settle();
    firsts.push(sources(nodes).map((node) => ({ pcm: samples(node), gain: pathGain(node) })));
  }
  assert.equal(firsts[0].length, 2, 'select includes both the press and release');
  assert.ok(firsts[0].every(({ pcm }) => pcm?.some((sample) => sample !== 0)));
  assert.deepEqual(firsts[1], firsts[0]);
  assert.deepEqual(firsts[2], firsts[0]);
});

/* ---- Palettes follow the theme --------------------------------------- */

function pressBody(env) {
  const source = sources(playOne(env, 'press'))[0];
  const pcm = samples(source);
  return { pcm, peak: Math.max(...pcm.map(Math.abs)) * pathGain(source) };
}

test('sound: each theme plays its approved Wood and cotton press level', () => {
  const env = setup({ theme: 'light' });
  env.sm.setMasterEnabled(true);
  const light = pressBody(env);
  env.document.documentElement.setAttribute('data-theme', 'dark');
  const dark = pressBody(env);
  assert.notDeepEqual(dark.pcm, light.pcm);
  assert.ok(Math.abs(light.peak - 0.0158) < 1e-8, 'light should match its audition level at Low');
  assert.ok(Math.abs(dark.peak - 0.0158 * 0.89) < 1e-8, 'dark should match its audition level at Low');

  const sys = setup({ theme: null, system: 'dark' });
  sys.sm.setMasterEnabled(true);
  assert.deepEqual(pressBody(sys).pcm, dark.pcm, 'no data-theme follows the system scheme');

  // The theme toggle asks for the theme sound in the same frame it picks
  // the theme; the attribute lands a frame later inside the view transition.
  const flip = setup({ theme: 'light' });
  flip.sm.setMasterEnabled(true);
  flip.window.themeManager = { userPreference: 'dark' };
  assert.deepEqual(pressBody(flip).pcm, dark.pcm, 'the chosen theme wins over a lagging attribute');
});

test('sound: the weather loop follows the theme, needles in light and the pond in dark', async (t) => {
  const env = setup({ theme: 'light' });
  t.after(() => env.window.close());
  env.sm.setMasterEnabled(true);
  const markOptIn = mark(env);
  env.sm.setAmbienceEnabled(true);
  const ctx = env.ctx();
  const loops = () => ctx.nodes.filter((node) => node.loop && node.buffer?.numberOfChannels === 2);
  const running = () => loops().filter((node) => node.stopAt === null);
  const [light] = loops();
  assert.ok(light, 'opting in starts the stereo needles loop');
  assert.equal(light.buffer.length / light.buffer.sampleRate, 14);
  assert.equal(env.sm.getPrefs().bed, false, 'ambience did not enable the tone');
  assert.ok(light.buffer.getChannelData(0).some((sample) => sample !== 0));
  assert.ok(light.buffer.getChannelData(0).some((sample, i) => sample !== light.buffer.getChannelData(1)[i]));
  assert.equal(sources(since(env, markOptIn)).length, 1);
  assert.deepEqual(env.fetches, [], 'light ambience downloaded the dark pond');
  env.window.dispatchEvent(new env.window.CustomEvent('page:ready'));
  assert.equal(loops().length, 1, 'routing restarted ambience');

  // Jay's pick, row 11 A (5 Dec): dark plays the pond draft, opt-in only.
  env.document.documentElement.setAttribute('data-theme', 'dark');
  env.window.dispatchEvent(new env.window.CustomEvent('themechange'));
  assert.equal(light.stopAt, null, 'the dark flip stopped the light loop instead of crossing over');
  assert.deepEqual(env.fetches, ['/assets/audio/pond-loop.m4a'], 'the dark flip did not fetch the pond once');
  assert.equal(ctx.nodes.filter((node) => node.loop).length, 1, 'dark started a loop before the pond was decoded');
  await settle();
  const [pond] = loops().filter((node) => node !== light);
  assert.ok(pond, 'dark never started the pond loop');
  assert.equal(pond.buffer.pond, true, 'dark is not playing the pond buffer');
  assert.equal(pond.buffer, env.sm.pondBuffer, 'dark did not use the decoded pond buffer');
  assert.ok(light.stopAt > ctx.currentTime, 'the light loop needs a fade, not a cut');
  assert.equal(running().length, 1, 'more than one loop runs after the flip');

  // Back to light crosses over to the same needles buffer, not a new render.
  env.document.documentElement.setAttribute('data-theme', 'light');
  env.window.dispatchEvent(new env.window.CustomEvent('themechange'));
  await settle();
  const [back] = loops().filter((node) => node !== light && node !== pond);
  assert.ok(back, 'the return to light started no loop');
  assert.equal(back.buffer, light.buffer, 'the light loop was rendered again');
  assert.equal(running().length, 1, 'more than one loop runs after the return');
  assert.ok(pond.stopAt > ctx.currentTime, 'the pond loop needs a fade on the way back');
  assert.equal(env.fetches.length, 1, 'the pond was fetched more than once');

  env.sm.setMasterEnabled(false);
  assert.ok(back.stopAt !== null, 'the master did not stop ambience');
});

test('sound: reduced motion keeps opted-in weather silent', (t) => {
  const env = setup({ reduced: true });
  t.after(() => env.window.close());
  env.sm.setMasterEnabled(true);
  env.sm.setAmbienceEnabled(true);
  assert.equal(env.sm.getPrefs().ambience, true);
  assert.equal(env.ctx().nodes.some((node) => node.loop), false);
  env.setReduced(false);
  const loop = env.ctx().nodes.find((node) => node.loop);
  assert.ok(loop, 'turning reduced motion off did not restore opted-in ambience');
  env.setReduced(true);
  assert.equal(loop.stopAt, env.ctx().currentTime);

  // The same holds in dark, where the pond would otherwise start.
  const dark = setup({ reduced: true, theme: 'dark' });
  t.after(() => dark.window.close());
  dark.sm.setMasterEnabled(true);
  dark.sm.setAmbienceEnabled(true);
  assert.equal(dark.ctx().nodes.some((node) => node.loop), false, 'reduced motion started the dark pond');
  assert.deepEqual(dark.fetches, [], 'reduced motion downloaded the pond');
});

test('sound: in dark a hidden tab still pauses the pond loop', async (t) => {
  const env = setup({ theme: 'dark' });
  t.after(() => env.window.close());
  env.sm.setMasterEnabled(true);
  env.sm.setAmbienceEnabled(true);
  await settle();
  const loops = () => env.ctx().nodes.filter((node) => node.loop);
  assert.equal(loops().length, 1, 'the dark opt-in did not start the pond loop');
  assert.equal(loops()[0].buffer.pond, true, 'the dark opt-in started the light loop');
  Object.defineProperty(env.document, 'hidden', { configurable: true, value: true });
  env.document.dispatchEvent(new env.window.Event('visibilitychange'));
  assert.equal(loops()[0].stopAt, env.ctx().currentTime, 'a hidden tab kept the pond playing');
});

test('sound: hiding and reopening the tab pauses weather without the Serene bed', (t) => {
  const env = setup({ theme: 'light' });
  t.after(() => env.window.close());
  env.sm.setMasterEnabled(true);
  env.sm.setAmbienceEnabled(true);
  const loops = () => env.ctx().nodes.filter((node) => node.loop);
  const document = env.document;
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  document.dispatchEvent(new env.window.Event('visibilitychange'));
  assert.equal(loops()[0].stopAt, env.ctx().currentTime);
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  document.dispatchEvent(new env.window.Event('visibilitychange'));
  assert.equal(loops().length, 2);
  assert.equal(env.sm.bedPlaying, false);
});

test('sound: restoring weather preferences does not autoplay', (t) => {
  const env = setup({ prefs: { master: true, ambience: true, bed: false, motifs: false, level: 'low' } });
  t.after(() => env.window.close());
  assert.equal(env.sm.getPrefs().ambience, true);
  assert.equal(env.ctx(), undefined);
  env.sm.init();
  env.window.dispatchEvent(new env.window.CustomEvent('themechange'));
  assert.equal(env.ctx().nodes.some((node) => node.loop), false);
});

test('sound: a dark visitor who never opted in downloads and plays nothing', async (t) => {
  const env = setup({ theme: 'dark', prefs: { master: true, ambience: false, bed: false, motifs: false, level: 'low' } });
  t.after(() => env.window.close());
  env.sm.init();
  env.window.dispatchEvent(new env.window.CustomEvent('themechange'));
  await settle();
  assert.equal(env.ctx().nodes.some((node) => node.loop), false, 'dark played a loop without an opt-in');
  assert.deepEqual(env.fetches, [], 'dark downloaded the pond without an opt-in');
});

test('sound: a late resume starts the pond, never the light loop, after switching to dark', async (t) => {
  const env = setup({ state: 'suspended' });
  t.after(() => env.window.close());
  env.sm.init();
  const ctx = env.ctx();
  let resume;
  ctx.resume = () => new Promise((resolve) => {
    resume = () => {
      ctx.state = 'running';
      resolve();
    };
  });
  env.sm.setAmbienceEnabled(true);
  env.document.documentElement.setAttribute('data-theme', 'dark');
  env.window.dispatchEvent(new env.window.CustomEvent('themechange'));
  assert.equal(ctx.nodes.some((node) => node.loop), false, 'a theme flip started a loop before the resume');
  resume();
  await settle();
  await settle();
  const loops = ctx.nodes.filter((node) => node.loop);
  assert.equal(loops.length, 1, 'the late resume did not start exactly the pond loop');
  assert.equal(loops[0].buffer.pond, true, 'the late resume started the light loop in dark');
});

test('sound: the next eligible gesture retries weather after a rejected resume', async (t) => {
  const env = setup({ state: 'suspended' });
  t.after(() => env.window.close());
  env.sm.init();
  const ctx = env.ctx();
  const resume = ctx.resume.bind(ctx);
  ctx.resume = () => Promise.reject(new Error('first resume denied'));
  env.sm.setAmbienceEnabled(true);
  await settle();
  assert.equal(ctx.nodes.some((node) => node.loop), false);

  ctx.resume = resume;
  const click = new env.window.MouseEvent('click', { bubbles: true });
  Object.defineProperty(click, 'isTrusted', { value: true });
  env.document.dispatchEvent(click);
  await settle();
  assert.equal(ctx.nodes.filter((node) => node.loop).length, 1);
});

test('sound: a theme flip keeps the bed playing, moved to the night felt', async () => {
  const env = setup({ theme: 'light', prefs: { master: true, bed: true, motifs: false, level: 'low' } });
  env.sm.setMasterEnabled(true);
  await settle();
  assert.equal(env.sm.bedPlaying, true);
  assert.equal(env.sm.bedNodes && env.sm.bedNodes.palette, 'felt');
  env.document.documentElement.setAttribute('data-theme', 'dark');
  env.window.dispatchEvent(new env.window.CustomEvent('themechange', { detail: { theme: 'dark' } }));
  await settle();
  assert.equal(env.sm.bedPlaying, true);
  assert.equal(env.sm.bedNodes && env.sm.bedNodes.palette, 'feltNight');
});

test('sound: ticks, scroll and the hero stepper still make no sound (D-146, kept by D-192)', async () => {
  const problems = [];
  ['light', 'dark'].forEach((theme) => {
    const env = setup({ theme });
    env.sm.setMasterEnabled(true);
    SILENT.forEach((name) => {
      if (sources(playOne(env, name)).length) problems.push(`${theme} ${name}`);
    });
    LEGACY_SILENT.forEach((call) => {
      if (sources(playOne(env, call)).length) problems.push(`${theme} ${call[0]}`);
    });
    if (sources(playOne(env, ['playTickSound'])).length) problems.push(`${theme} playTickSound`);
  });
  assert.deepEqual(problems, [], 'these played a sound');
});

test('sound: page changes, sections, hover and the nano loop stay quieter than a press', async () => {
  const env = setup();
  env.sm.setMasterEnabled(true);
  const peak = (nodes) => Math.max(...sources(nodes).map((source) => {
    const pcm = samples(source);
    return pathGain(source) * (pcm ? Math.max(...pcm.map(Math.abs)) : 1);
  }));
  const press = peak(playOne(env, 'press'));
  const problems = [];
  CALM.forEach((name) => {
    const nodes = playOne(env, name);
    if (!sources(nodes).length) problems.push(`${name}: silent`);
    else if (peak(nodes) >= press) problems.push(`${name}: as loud as a press`);
    tailProblems(nodes, name).forEach((p) => problems.push(p));
  });
  assert.deepEqual(problems, []);
});

test('sound: under reduced motion the calm sounds stay silent, presses still answer (D-138)', () => {
  const env = setup({ reduced: true });
  env.sm.setMasterEnabled(true);
  assert.equal(env.sm.playRiser(), false);
  assert.equal(env.sm.playMotif('arrive', 'intro'), false);
  assert.equal(env.sm.playNano('form'), false);
  assert.equal(env.sm.playHoverSound(), false);
  assert.ok(sources(playOne(env, 'press')).length > 0);
});

test('sound: section sounds follow the calm limits (D-129)', () => {
  const env = setup();
  env.sm.setMasterEnabled(true);
  const played = [];
  const real = env.sm.play.bind(env.sm);
  env.sm.play = (name, o, p) => { played.push(name); return real(name, o, p); };
  env.sm.playMotif('arrive', 'intro');
  env.sm.playMotif('leave', 'intro'); // within 0.35 s of the last: dropped
  env.sm.playMotif('arrive', 'now');  // also within the gap
  assert.deepEqual(played, ['arrive']);
  env.sm.motifs.last -= 400;
  env.sm.playMotif('arrive', 'intro'); // the same section within 1.5 s: dropped
  assert.deepEqual(played, ['arrive']);
  env.sm.playMotif('arrive', 'now');
  assert.deepEqual(played, ['arrive', 'arrive']);
  assert.equal(env.sm.playMotif('hello', 'now'), false, 'only arrive and leave');
});

test('sound: arrival motifs stay silent until the visitor switches Motifs on (row 13, pick A)', () => {
  // Nothing stored: the real default, not the helper's.
  const env = setup({ prefs: null });
  assert.equal(env.sm.getPrefs().motifs, false, 'the Motifs row must default to Off');
  env.sm.setMasterEnabled(true);
  const played = [];
  const real = env.sm.play.bind(env.sm);
  env.sm.play = (name, o, p) => { played.push(name); return real(name, o, p); };
  assert.equal(env.sm.playMotif('arrive', 'intro'), false, 'a section sounded with Motifs off');
  assert.deepEqual(played, [], 'Motifs was off and a motif still played');

  assert.equal(env.sm.setMotifsEnabled(true), true);
  assert.equal(env.sm.playMotif('arrive', 'intro'), true, 'Motifs on refused the section sound');
  assert.deepEqual(played, ['arrive']);

  assert.equal(env.sm.setMotifsEnabled(false), false);
  // Push the calm clocks back so only the pref can refuse it.
  env.sm.motifs.last -= 5000;
  env.sm.motifs.scrollAt -= 5000;
  assert.equal(env.sm.playMotif('arrive', 'other'), false, 'Motifs off again still played a section');
  assert.deepEqual(played, ['arrive'], 'Motifs was off again and a motif still played');
});

test('sound: hover plays only after the pointer settles, never on fast travel (Balanced, D-194)', async () => {
  const env = setup();
  env.sm.setMasterEnabled(true);
  const played = [];
  const real = env.sm.play.bind(env.sm);
  env.sm.play = (name, o, p) => { played.push(name); return real(name, o, p); };
  const I = env.sm.intent;
  assert.ok(I, 'intent watcher not running');
  I.pointerType = 'mouse';
  // Fast travel: samples inside the window, 600 px in 100 ms.
  const now = () => env.window.performance.now();
  I.samples = [{ x: 0, y: 0, t: now() }, { x: 600, y: 0, t: now() + 100 }];
  const keepSpeed = I.speed;
  I.speed = () => 6000;
  env.sm.playHoverSound();
  await settle(360);
  assert.deepEqual(played, [], 'a flick played a hover');
  // Settled: no recent movement.
  I.speed = keepSpeed;
  I.samples = [];
  env.sm.playHoverSound();
  await settle(360);
  assert.deepEqual(played, ['hover']);
  // Within 1.2 s of the last: silent.
  env.sm.playHoverSound();
  await settle(360);
  assert.deepEqual(played, ['hover']);
  // Touch never plays.
  I.pointerType = 'touch';
  assert.equal(env.sm.playHoverSound(), false);
});

test('sound: the nano loop has a sound per stage, and "?" sounds like a question', () => {
  const env = setup();
  env.sm.setMasterEnabled(true);
  const played = [];
  const real = env.sm.play.bind(env.sm);
  env.sm.play = (name, o, p) => { played.push(name); return real(name, o, p); };
  ['search', 'form', 'drift', 'question', 'release'].forEach((s) => env.sm.playNano(s));
  assert.deepEqual(played, ['nanoSearch', 'nanoForm', 'nanoWonder', 'nanoQuestion', 'nanoRelease']);
  assert.equal(env.sm.playNano('bogus'), false);
});

test('sound: the bed sits on the Om pitch, C#3 136.07 Hz, with its octave (D-192)', async () => {
  const env = setup({ prefs: { master: true, bed: true, motifs: false, level: 'low' } });
  const m = mark(env);
  env.sm.setMasterEnabled(true);
  env.sm.startBed();
  await settle();
  const freqs = oscs(since(env, m)).map(startFreq);
  assert.ok(freqs.some((f) => Math.abs(cents(f, 136.07)) < 15), `no C#3 in ${freqs.map((f) => f.toFixed(1))}`);
  assert.ok(freqs.some((f) => Math.abs(cents(f, 272.14)) < 15), 'no C#4 octave');
});

test('score: a section crossing the middle of the screen plays arrive, then leave', async () => {
  const seen = [];
  const env = setup({ score: false });
  const IO = class {
    constructor(cb, opts) { this.cb = cb; this.opts = opts || {}; seen.push(this); }
    observe(el) { this.el = el; }
    disconnect() {}
  };
  env.window.IntersectionObserver = IO;
  const hadIO = 'IntersectionObserver' in globalThis;
  const prevIO = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = IO;
  env.document.body.innerHTML = '<section id="intro"></section><section id="selected-work"></section>';
  env.sm.setMasterEnabled(true);
  const calls = [];
  env.sm.playMotif = (kind, key) => { calls.push(kind + ':' + key); return true; };
  run(env.window, AS, Math);
  const line = seen.find((o) => o.opts.rootMargin === '-50% 0px -50% 0px');
  assert.ok(line, 'no middle-line observer');
  const intro = env.document.querySelector('#intro');
  line.cb([{ isIntersecting: false, target: intro }]); // the first report: never a leave
  line.cb([{ isIntersecting: true, target: intro }]);
  line.cb([{ isIntersecting: false, target: intro }]);
  if (hadIO) globalThis.IntersectionObserver = prevIO; else delete globalThis.IntersectionObserver;
  assert.deepEqual(calls, ['arrive:intro', 'leave:intro']);
});

/* ---- Kept behaviour --------------------------------------------------- */

test('sound kept: with the master switch off nothing plays and no context is made', () => {
  const env = setup({ prefs: { master: false, bed: true, motifs: true, level: 'med' } });
  LEGACY.forEach((call) => env.sm[call[0]](call[1]));
  VOICED.concat(SILENT).forEach((name) => env.sm.play(name));
  env.sm.startBed();
  env.document.body.innerHTML = '<button class="btn">Go</button>';
  pointer(env, env.document.querySelector('button'), 'pointerdown');
  pointer(env, env.document.querySelector('button'), 'pointerup');
  assert.equal(env.audio.contexts.length, 0);
});

test('sound kept: turning the master off mutes every voice and stops the bed', async () => {
  const env = setup({ prefs: { master: true, bed: true, motifs: true, level: 'low' } });
  env.sm.setMasterEnabled(true);
  await settle();
  assert.equal(env.sm.bedPlaying, true);
  env.sm.toggleMute();
  assert.equal(env.sm.bedPlaying, false);
  const m = mark(env);
  LEGACY.forEach((call) => env.sm[call[0]](call[1]));
  await settle();
  assert.equal(sources(since(env, m)).length, 0);
});

test('sound fix: reduced motion keeps the bed silent but presses still answer (D-138)', async () => {
  const env = setup({ reduced: true, prefs: { master: true, bed: true, motifs: true, level: 'low' } });
  env.sm.setMasterEnabled(true);
  env.document.body.innerHTML = '<button class="btn">Go</button>';
  let m = mark(env);
  env.sm.playRiser();
  env.sm.playMotif('intro');
  env.sm.startBed();
  await settle();
  assert.equal(sources(since(env, m)).length, 0, 'the riser, a motif or the bed played');
  assert.equal(env.sm.bedPlaying, false);
  env.ctx().currentTime = 2;
  m = mark(env);
  pointer(env, env.document.querySelector('button'), 'pointerdown');
  await settle();
  assert.ok(sources(since(env, m)).length > 0, 'a press under reduced motion was silent');
});

/* ---- Record once, replay (D-128) --------------------------------------- */

test('sound fix: switching sound on makes no noise up front, and noise is half a second', async () => {
  const env = setup();
  env.sm.setMasterEnabled(true);
  const c = env.ctx();
  assert.equal((c.buffers || []).length, 0, 'switch-on built noise buffers before any sound needed them');
  playOne(env, ['playSelectSound']);
  const made = c.buffers || [];
  assert.ok(made.length > 0, 'a played press made no noise');
  made.forEach((b) => assert.ok(b.length <= c.sampleRate * 0.5, `a noise buffer is ${b.length / c.sampleRate} s long`));
});

test('sound fix: each voiced event is recorded once per theme after switch-on, then replayed as one buffer', async () => {
  const env = setup({ record: true });
  env.sm.setMasterEnabled(true);
  for (let i = 0; i < 100 && (env.sm.bakeQueue.length || Object.keys(env.sm.baking).length || env.sm.bakeTimer); i++) await settle(10);
  const renders = env.audio.offline.reduce((n, o) => n + o.renders, 0);
  assert.equal(renders, (VOICED.length + CALM.length) * 2, `${renders} recordings for ${VOICED.length + CALM.length} events in 2 themes`);

  const c = env.ctx();
  c.currentTime = 3;
  let m = mark(env);
  env.sm.playPressSound();
  await settle();
  const played = since(env, m);
  assert.equal(sources(played).length, 1, 'a recorded press built more than one source');
  assert.equal(oscs(played).length, 0, 'a recorded press still built oscillators');
  assert.ok(sources(played)[0].buffer && sources(played)[0].buffer.recording, 'the press did not play its recording');

  c.currentTime = 4;
  m = mark(env);
  env.sm.playPressSound();
  await settle();
  const again = env.audio.offline.reduce((n, o) => n + o.renders, 0);
  assert.equal(again, renders, 'a second press recorded again');
  assert.equal(sources(since(env, m))[0].buffer, sources(played)[0].buffer, 'the second press used a different recording');
});

test('sound: a press leans gently toward where it was tapped (D-141)', async () => {
  const env = setup({ record: true });
  env.sm.setMasterEnabled(true);
  for (let i = 0; i < 100 && (env.sm.bakeQueue.length || Object.keys(env.sm.baking).length || env.sm.bakeTimer); i++) await settle(10);
  Object.defineProperty(env.window, 'innerWidth', { value: 1000, configurable: true });
  env.document.body.innerHTML = '<button class="btn" type="button">Go</button>';
  const c = env.ctx();
  c.currentTime = 5;
  const m = mark(env);
  pointer(env, env.document.querySelector('button'), 'pointerdown', { clientX: 1000 });
  await settle();
  const pan = since(env, m).find((n) => n.kind === 'panner');
  assert.ok(pan, 'the press was not placed');
  assert.ok(pan.pan.value > 0.25 && pan.pan.value <= 0.3, `a tap at the right edge panned ${pan.pan.value}`);
});

test('sound kept: the public voices older callers use are all still there', () => {
  const env = setup();
  [
    'getPrefs', 'setMasterEnabled', 'setBedEnabled', 'setMotifsEnabled', 'setVolumeLevel',
    'playSelectSound', 'playHoverSound', 'playLightsaberIgnite', 'playLightsaberRetract',
    'playStepUp', 'playStepDown', 'playStepperEnter', 'playStepperExit', 'playStepperArm',
    'playRiser', 'startBed', 'stopBed', 'setBedScene', 'playMotif', 'toggleMute',
    'setVolume', 'prefersReducedMotion', 'init', 'warmup'
  ].forEach((name) => assert.equal(typeof env.sm[name], 'function', name));
});

test('sound fix: under reduced motion a tap on a pill or sticker still answers (D-138)', async () => {
  const env = setup({ reduced: true, score: true });
  env.sm.setMasterEnabled(true);
  env.document.body.innerHTML = '<button class="sticker" type="button">s</button>';
  env.ctx().currentTime = 3;
  const m = mark(env);
  env.document.querySelector('button').dispatchEvent(new env.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await settle();
  assert.ok(sources(since(env, m)).length > 0, 'a sticker tap under reduced motion was silent');
});

test('sound fix: a returning visitor with sound already on gets the recordings on first gesture', async () => {
  const env = setup({ record: true, prefs: { master: true, bed: false, motifs: false, level: 'low' } });
  env.document.dispatchEvent(new env.window.MouseEvent('mousemove', { bubbles: true }));
  for (let i = 0; i < 100 && (env.sm.bakeQueue.length || Object.keys(env.sm.baking).length || env.sm.bakeTimer); i++) await settle(10);
  const renders = env.audio.offline.reduce((n, o) => n + o.renders, 0);
  assert.equal(renders, (VOICED.length + CALM.length) * 2, `a returning visitor got ${renders} recordings`);
});

test('sound fix: a press leans toward the tap before its recording is ready too', async () => {
  const env = setup();
  env.sm.setMasterEnabled(true);
  Object.defineProperty(env.window, 'innerWidth', { value: 1000, configurable: true });
  env.document.body.innerHTML = '<button class="btn" type="button">Go</button>';
  env.ctx().currentTime = 5;
  const m = mark(env);
  pointer(env, env.document.querySelector('button'), 'pointerdown', { clientX: 0 });
  await settle();
  const pan = since(env, m).find((n) => n.kind === 'panner');
  assert.ok(pan && pan.pan.value < -0.25, 'a live press at the left edge was not placed left');
});

test('sound: a failed recording is not retried on every tap', async () => {
  const env = setup({ record: true });
  env.window.OfflineAudioContext = class { constructor() { throw new Error('unsupported rate'); } };
  env.sm.setMasterEnabled(true);
  await settle(50);
  let tries = 0;
  env.window.OfflineAudioContext = class { constructor() { tries++; throw new Error('unsupported rate'); } };
  for (let i = 0; i < 5; i++) { env.ctx().currentTime += 1; env.sm.playPressSound(); }
  await settle(50);
  assert.equal(tries, 0, `a broken recorder was tried ${tries} more times`);
});

test('sound fix: dragging a sticker plays pick and drop, not a select on top', async () => {
  const env = setup({ score: true });
  env.sm.setMasterEnabled(true);
  env.document.body.innerHTML = '<button class="sticker" type="button">s</button>';
  let selects = 0;
  const orig = env.sm.playSelectSound;
  env.sm.playSelectSound = function () { const r = orig.apply(this, arguments); if (r !== false) selects++; return r; };
  env.ctx().currentTime = 2;
  env.sm.playPickSound();
  env.ctx().currentTime = 2.3;
  env.sm.playDropSound();
  env.document.querySelector('button').dispatchEvent(new env.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await settle();
  assert.equal(selects, 0, 'the click that ends a drag voiced a select too');
});

test('sound fix: switching sound off stops the recording queue', async () => {
  const env = setup({ record: true });
  env.window.requestIdleCallback = (fn) => setTimeout(fn, 40);
  env.sm.setMasterEnabled(true);
  env.sm.setMasterEnabled(false);
  await settle(120);
  const renders = env.audio.offline.reduce((n, o) => n + o.renders, 0);
  assert.equal(env.sm.bakeQueue.length, 0, 'the queue survived switch-off');
  assert.equal(renders, 0, `${renders} recordings were made after sound was switched off`);
});

test('sound: in dark mode a recorded press plays the night recording, not the light one', async () => {
  const env = setup({ record: true, theme: 'dark' });
  env.sm.setMasterEnabled(true);
  for (let i = 0; i < 100 && (env.sm.bakeQueue.length || Object.keys(env.sm.baking).length || env.sm.bakeTimer); i++) await settle(10);
  env.ctx().currentTime = 3;
  const m = mark(env);
  env.sm.playPressSound();
  await settle();
  const src = sources(since(env, m))[0];
  assert.equal(src.buffer, env.sm.baked['feltNight|press'], 'dark played a recording other than the night press');
  assert.notEqual(env.sm.baked['feltNight|press'], env.sm.baked['felt|press']);
});
