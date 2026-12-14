// Nanotech hero loop (D-204, D-207): the hero's particles search, build
// "LOOKING FOR", wonder, build "JAY", then "?", and let go, forever. Calm and
// cheap: fine dust, no shadowBlur, four fills per frame, and a word that holds
// still stops the drawing loop until the next stage. Reduced motion keeps the
// static "LOOKING FOR JAY?". A fake canvas stands in for the browser's.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = fs.readFileSync(path.join(root, 'js/components/particle-text.js'), 'utf8');
const HOME = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

function setup({ reduced = false, loop = 'LOOKING FOR|JAY|?', width = 800, height = 300, taint = false } = {}) {
  const window = new Window({ url: 'https://jayptl.me/', innerWidth: 1280, innerHeight: 800 });
  const document = window.document;
  let clock = 1000;
  window.performance.now = () => clock;
  const frames = [];
  const timers = [];
  window.requestAnimationFrame = (cb) => { frames.push(cb); return frames.length; };
  window.cancelAnimationFrame = () => { frames.length = 0; };
  window.setTimeout = (cb, ms) => { timers.push({ cb, at: clock + ms }); return timers.length; };
  window.clearTimeout = (id) => { if (timers[id - 1]) timers[id - 1].cb = null; };
  window.matchMedia = (q) => ({ matches: /reduce/.test(q) ? reduced : false, media: q, addEventListener() {}, removeEventListener() {} });
  delete window.ResizeObserver;
  delete window.IntersectionObserver;
  const log = { fills: 0, arcs: 0, clears: 0, shadow: [], perFrame: [], styles: [], readbacks: [] };
  const rect = { width, height };
  const ctx = (canvas) => ({
    canvas, set fillStyle(v) { log.styles.push(v); }, get fillStyle() { return ''; }, globalAlpha: 1, font: '', textAlign: '', textBaseline: '',
    set shadowBlur(v) { log.shadow.push(v); }, get shadowBlur() { return 0; }, shadowColor: '',
    setTransform() {}, clearRect() { log.clears++; log.perFrame.push({ fills: 0, arcs: 0 }); },
    beginPath() {}, moveTo() {}, closePath() {},
    arc() { log.arcs++; const f = log.perFrame[log.perFrame.length - 1]; if (f) f.arcs++; },
    fill() { log.fills++; const f = log.perFrame[log.perFrame.length - 1]; if (f) f.fills++; },
    fillRect() { const f = log.perFrame[log.perFrame.length - 1]; if (f) f.arcs++; },
    fillText() {},
    measureText: (t) => ({ width: String(t).length * 30, actualBoundingBoxLeft: 0, actualBoundingBoxRight: String(t).length * 30, actualBoundingBoxAscent: 40, actualBoundingBoxDescent: 10 }),
    getImageData: (x, y, w, h) => {
      log.readbacks.push({ x, y, w, h, area: w * h });
      if (taint) throw new Error('SecurityError: tainted canvas');
      // A solid block in the middle stands in for the glyphs.
      const data = new Uint8ClampedArray(w * h * 4);
      for (let yy = Math.floor(h * 0.3); yy < Math.floor(h * 0.7); yy++) for (let xx = Math.floor(w * 0.3); xx < Math.floor(w * 0.7); xx++) data[(yy * w + xx) * 4 + 3] = 255;
      return { data };
    }
  });
  window.HTMLCanvasElement.prototype.getContext = function () { return this._ctx || (this._ctx = ctx(this)); };
  document.body.innerHTML = `<div class="particle-text" data-particle-text="LOOKING FOR JAY?" ${loop ? `data-pt-loop="${loop}"` : ''} data-pt-manual style="font-size:64px"><canvas class="particle-text__canvas"></canvas></div>`;
  const host = document.querySelector('.particle-text');
  host.getBoundingClientRect = () => ({ width: rect.width, height: rect.height, top: 0, left: 0, right: rect.width, bottom: rect.height });
  const fn = new Function('window', 'document', 'performance', 'requestAnimationFrame', 'IntersectionObserver', 'ResizeObserver', SRC);
  fn(window, document, window.performance, window.requestAnimationFrame, undefined, undefined);
  const inst = window.ParticleText.of(host);
  const step = (ms = 16, n = 1) => {
    for (let i = 0; i < n; i++) {
      clock += ms;
      timers.forEach((t) => { if (t.cb && t.at <= clock) { const cb = t.cb; t.cb = null; cb(); } });
      frames.splice(0).forEach((cb) => cb(clock));
    }
  };
  return { window, host, inst, log, rect, step, frames, timers, tick: () => clock };
}

const settle = () => new Promise((r) => setTimeout(r, 20));

test('hero markup: the loop words are on the hero particle text', () => {
  assert.ok(/data-particle-text="LOOKING FOR JAY\?" data-pt-loop="LOOKING FOR\|JAY\|\?"/.test(HOME));
});

test('loop: stages run search, LOOKING FOR, wonder, JAY, ?, let go', async () => {
  const s = setup();
  await settle();
  assert.ok(s.inst.loopOn, 'loop not on after build');
  const names = s.inst.loopState.stages.map((st) => st.mode + (st.mode === 'form' ? ':' + s.inst.opts.loop[st.word] : ''));
  assert.deepEqual(names, ['search', 'form:LOOKING FOR', 'drift', 'form:JAY', 'form:?', 'release']);
});

test('loop: each frame draws in four fills, no glow, fine dust', async () => {
  const s = setup();
  await settle();
  s.inst.replay();
  s.step(16, 30);
  const frames = s.log.perFrame.filter((f) => f.arcs > 0);
  assert.ok(frames.length > 10, `only ${frames.length} drawn frames`);
  assert.ok(frames.every((f) => f.fills === 4), `fills per frame: ${[...new Set(frames.map((f) => f.fills))]}`);
  assert.ok(!s.log.shadow.some((v) => v > 0), 'shadowBlur used');
  const bad = s.log.styles.filter((v) => v.startsWith('rgba(') && !/^rgba\(\d+,\d+,\d+,[0-9.]+\)$/.test(v));
  assert.ok(bad.length === 0, `invalid fill colour: ${bad[0]}`);
  assert.ok(s.log.styles.some((v) => /^rgba\(\d+,\d+,\d+,/.test(v)), 'no rgba fill used');
  assert.ok(s.inst.particles.every((p) => p.size >= 0.8 && p.size <= 1.8), 'particles are not fine dust');
});

test('loop: a word that holds still stops drawing and sleeps to the next stage', async () => {
  const s = setup();
  await settle();
  s.inst.replay();
  // Run into the first form stage, then watch it frame by frame until it rests.
  s.step(16, Math.ceil(4300 / 16));
  const L = s.inst.loopState;
  assert.equal(L.stages[L.si].mode, 'form');
  const formIndex = L.si;
  let slept = false;
  for (let i = 0; i < Math.ceil(4500 / 16) && L.si === formIndex; i++) {
    s.step(16, 1);
    if (s.frames.length === 0 && s.timers.some((t) => t.cb)) { slept = true; break; }
  }
  assert.ok(slept, 'the formed word never stopped drawing within its stage');
  const drawnBefore = s.log.clears;
  s.step(16, 20);
  assert.equal(s.log.clears, drawnBefore, 'drew while sleeping');
});

test('loop: pause clears the sleep timer', async () => {
  const s = setup();
  await settle();
  s.inst.replay();
  s.step(16, Math.ceil(4300 / 16));
  for (let i = 0; i < 300 && !s.timers.some((t) => t.cb); i++) s.step(16, 1);
  s.inst.pause();
  assert.equal(s.timers.filter((t) => t.cb).length, 0);
});

test('loop: reduced motion keeps the static full text, no loop', async () => {
  const s = setup({ reduced: true });
  await settle();
  assert.equal(s.inst.loopOn, false);
  assert.ok(s.inst.formed);
});

test('loop, negative control: without data-pt-loop the old gather runs', async () => {
  const s = setup({ loop: null });
  await settle();
  assert.equal(s.inst.loopOn, false);
});

test('loop: at 10 frames a second the word still forms before its stage ends', async () => {
  const s = setup();
  await settle();
  s.inst.replay();
  const L = s.inst.loopState;
  // Search stage at 10 fps, then into the first word.
  for (let i = 0; i < 80 && L.stages[L.si].mode !== 'form'; i++) s.step(100, 1);
  assert.equal(L.stages[L.si].mode, 'form');
  const formIndex = L.si;
  const end = L.start + L.stages[L.si].ms;
  while (s.tick() + 100 < end - 300 && L.si === formIndex) s.step(100, 1);
  const off = s.inst.particles.map((p) => Math.hypot(p.x - p.targetX, p.y - p.targetY));
  const mean = off.reduce((a, b) => a + b, 0) / off.length;
  assert.ok(mean < 2, `mean distance from the letters ${mean.toFixed(1)} px at a slow frame rate`);
});

test('loop: light mode draws dense, strong ink so the pattern reads (owner, 16 Nov)', async () => {
  const s = setup();
  await settle();
  s.inst.replay();
  s.step(16, 10);
  const alphas = s.log.styles.filter((v) => v.startsWith('rgba(')).map((v) => parseFloat(v.split(',')[3]));
  assert.ok(alphas.length && Math.min(...alphas) >= 0.8, `faint ink in light mode: ${Math.min(...alphas)}`);
});

test('loop: skips discarded full-text readback and crops word readbacks below W * H', async () => {
  const s = setup({ width: 1440, height: 800 });
  await settle();
  assert.equal(s.log.readbacks.length, 3, `expected 3 getImageData calls, got ${s.log.readbacks.length}`);
  const hostArea = 1440 * 800;
  for (const r of s.log.readbacks) {
    assert.ok(r.area > 0 && r.area < hostArea, `expected cropped readback area < ${hostArea}, got ${r.w}x${r.h} (${r.area})`);
  }
});

test('loop: cropped word sampling preserves centered host target coordinates', async () => {
  const W = 1440;
  const H = 800;
  const s = setup({ width: W, height: H });
  await settle();
  assert.equal(s.inst.loopTargets.length, 3);
  for (const targets of s.inst.loopTargets) {
    let sx = 0;
    let sy = 0;
    const count = targets.length / 2;
    for (let i = 0; i < targets.length; i += 2) {
      sx += targets[i];
      sy += targets[i + 1];
    }
    const meanX = sx / count;
    const meanY = sy / count;
    assert.ok(Math.abs(meanX - W / 2) < 6, `word meanX ${meanX.toFixed(1)} drifted from ${W / 2}`);
    assert.ok(Math.abs(meanY - H / 2) < 6, `word meanY ${meanY.toFixed(1)} drifted from ${H / 2}`);
  }
});

test('resize: debounces rapid events and skips unchanged dimensions', async () => {
  const s = setup({ width: 1440, height: 800 });
  await settle();
  assert.equal(s.log.readbacks.length, 3);

  // Unchanged floored dimensions and dpr should not trigger a rebuild.
  s.rect.width = 1440.4;
  s.rect.height = 800.9;
  s.inst.onResize();
  s.step(200, 1);
  await settle();
  assert.equal(s.log.readbacks.length, 3, 'rebuilt despite unchanged floored dimensions');

  // Multiple rapid resize events should coalesce into a single rebuild after 150ms.
  s.rect.width = 1200;
  s.rect.height = 700;
  s.inst.onResize();
  s.step(50, 1);
  s.rect.width = 1024;
  s.rect.height = 640;
  s.inst.onResize();
  s.step(100, 1);
  await settle();
  assert.equal(s.log.readbacks.length, 3, 'rebuilt before 150ms debounce elapsed');

  s.step(60, 1);
  await settle();
  assert.equal(s.log.readbacks.length, 6, 'expected exactly one debounced rebuild (3 readbacks)');
  assert.equal(s.inst.width, 1024);
  assert.equal(s.inst.height, 640);
});

test('resize: destroy clears pending resize timer and removes fallback window listener', async () => {
  const s = setup({ width: 1440, height: 800 });
  await settle();
  s.rect.width = 900;
  s.rect.height = 500;
  s.inst.onResize();
  s.inst.destroy();
  s.step(200, 1);
  await settle();
  assert.equal(s.log.readbacks.length, 3, 'pending resize timer fired after destroy');

  // Dispatching a window resize event after destroy should not schedule another timer.
  s.window.dispatchEvent(new s.window.Event('resize'));
  s.step(200, 1);
  await settle();
  assert.equal(s.log.readbacks.length, 3, 'window resize fallback listener remained attached after destroy');
});

test('loop: tainted canvas releases host back to fallback text', async () => {
  const s = setup({ taint: true });
  await settle();
  assert.equal(s.inst.loopOn, false);
  assert.equal(s.host.hasAttribute('data-pt-mounted'), false);
});

