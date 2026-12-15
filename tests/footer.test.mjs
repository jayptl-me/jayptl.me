// The shared footer: one per page, the same on every page, links grouped by
// what a visitor is looking for, and only what belongs in a footer (owner's
// pick "A, grouped columns", 16 Nov 2026). Leftovers moved where they work:
// Reset stickers beside the stickers, Preferred Source on the colophon, API
// status on the colophon's uptime section (already there).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const pages = ['index.html',
  ...fs.readdirSync(path.join(root, 'pages')).filter((f) => f.endsWith('.html')).map((f) => 'pages/' + f),
  ...fs.readdirSync(path.join(root, 'pages/projects')).filter((f) => f.endsWith('.html')).map((f) => 'pages/projects/' + f)];

function footerOf(html) {
  const window = new Window({ url: 'https://jayptl.me/' });
  window.document.write(html);
  return window.document;
}

test('footer: exactly one site footer on every page, never one inside main', () => {
  for (const f of pages) {
    const doc = footerOf(read(f));
    assert.equal(doc.querySelectorAll('footer.site-footer, .site-footer').length, 1, f + ' has more than one site footer');
    // A page's own content footer (.page-footer on About) is fine; a second site footer is not.
    assert.equal(doc.querySelectorAll('main .site-footer, main footer[class^="site-footer"]').length, 0, f + ' has a site footer inside main');
  }
});

test('footer: the same markup on every page', () => {
  const block = (html) => {
    const s = html.indexOf('<footer class="site-footer">');
    return html.slice(s, html.indexOf('</footer>', s) + 9).replace(/\s+/g, ' ');
  };
  const first = block(read(pages[0]));
  // assert.ok, not assert.equal: a diff of two long one-line footers runs
  // node out of memory instead of failing (seen 2026-11-16).
  const differ = pages.filter((f) => block(read(f)) !== first);
  assert.ok(differ.length === 0, 'footer differs from the home page footer on: ' + differ.join(', '));
});

test('footer: three labelled groups that link every page a visitor needs', () => {
  const doc = footerOf(read('index.html'));
  const groups = [...doc.querySelectorAll('.site-footer .site-footer-group')];
  assert.deepEqual(groups.map((g) => g.querySelector('.site-footer-group-label').textContent.trim()), ['Work', 'Me', 'Talk']);
  const hrefs = (el) => [...el.querySelectorAll('a')].map((a) => a.getAttribute('href'));
  assert.deepEqual(groups.map(hrefs), [['/projects', '/resume', '/changelog'], ['/about', '/now', '/uses', '/ai'], ['/contact', '/book']]);
  // Search engines find every page from any page (the 10 Nov indexing fix).
  const all = hrefs(doc.querySelector('.site-footer'));
  for (const p of ['/projects', '/resume', '/changelog', '/about', '/now', '/uses', '/ai', '/contact', '/book', '/privacy', '/colophon']) {
    assert.ok(all.includes(p), 'footer links ' + p);
  }
  assert.ok(all.includes('mailto:hello@jayptl.me'));
  assert.equal(doc.querySelector('.site-footer .site-footer-meta').textContent.trim(), 'hello@jayptl.me');
  // The bottom bar carries Home (a static link to "/" for crawlers; the
  // navbar is drawn by script), the small print and the reads count.
  const bar = doc.querySelector('.site-footer .site-footer-bar');
  assert.deepEqual(hrefs(bar).filter((h) => h !== '/changelog'), ['/', '/privacy', '/colophon']);
  assert.ok(bar.querySelector('#footerUpdated'), 'updated date stays');
  assert.ok(bar.querySelector('[data-component="view-count"]'), 'reads count stays');
});

test('footer: what moved out lives where it works', () => {
  for (const f of pages) {
    const foot = footerOf(read(f)).querySelector('.site-footer');
    for (const sel of ['#resetStickers', '.preferred-source-link', '[data-component="api-dot"]']) {
      // ok(), not equal(element, null): printing a page element on failure runs node out of memory.
      assert.ok(foot.querySelector(sel) === null, f + ' footer still holds ' + sel);
    }
  }
  const home = footerOf(read('index.html'));
  const reset = home.getElementById('resetStickers');
  assert.ok(reset && reset.closest('.home-section--sticker'), 'Reset stickers sits beside the stickers');
  const colophon = footerOf(read('pages/colophon.html'));
  assert.ok(colophon.querySelector('main a.preferred-source-link[href^="https://www.google.com/preferences/source"]'), 'Preferred Source on the colophon');
  assert.ok(colophon.querySelector('main #uptime'), 'API uptime stays on the colophon');
});

test('footer: every new class has a style rule', () => {
  const css = read('css/pages/home.css');
  for (const cls of ['site-footer-grid', 'site-footer-brand', 'site-footer-nav', 'site-footer-group', 'site-footer-group-label', 'site-footer-bar']) {
    assert.match(css, new RegExp('\\.' + cls + '\\b'), `home.css styles .${cls}`);
  }
});

test('odometer: screen readers and copied text get the number, never the reels', async () => {
  const window = new Window({ url: 'https://jayptl.me/' });
  window.document.body.innerHTML = '<span id="v" data-odometer></span>';
  new Function('window', read('js/components/site-motion.js'))(window);
  new Function('window', 'document', 'requestAnimationFrame', read('js/components/digit-odometer.js'))(
    window, window.document, (f) => setTimeout(f, 0));
  const el = window.document.getElementById('v');
  window.DigitOdometer.set(el, 12345);
  const sr = el.querySelector('.sr-only');
  assert.ok(sr !== null, 'the number is real hidden text, not only an aria-label on a span');
  assert.equal(sr && sr.textContent, '12,345');
  assert.equal(el.querySelector('.odo-face').getAttribute('aria-hidden'), 'true');
  window.DigitOdometer.set(el, 7);
  assert.equal(el.querySelectorAll('.sr-only').length, 1, 'one hidden number, updated in place');
  assert.equal(el.querySelector('.sr-only').textContent, '7');
  assert.match(read('css/components/digit-odometer.css'), /\.odo-face\s*\{[^}]*user-select:\s*none/, 'copying skips the 0-9 reels');
  // A counter whose hidden number went missing gets it back, never a crash.
  el.querySelector('.sr-only').remove();
  window.DigitOdometer.set(el, 42);
  assert.equal(el.querySelector('.sr-only') && el.querySelector('.sr-only').textContent, '42');
});

test('footer: the small labels pass AA in light mode', () => {
  const css = read('css/pages/home.css');
  assert.match(css, /\.site-footer-group-label \{[^}]*color: var\(--primary-800\)/, 'light labels use the 800 blue');
  assert.match(css, /html\[data-theme="dark"\] \.site-footer-group-label \{\s*color: var\(--theme-primary\)/, 'dark labels keep the turquoise primary');
});

test('footer: every page puts the full landscape before the links', () => {
  for (const file of pages) {
    const doc = footerOf(read(file));
    const footer = doc.querySelector('footer.site-footer');
    const scene = footer.firstElementChild;
    assert.ok(scene.matches('figure[data-component="footer-landscape"]'), file);
    assert.equal(scene.nextElementSibling.className, 'site-footer-inner', file);
    const images = [...scene.querySelectorAll('img[data-plate]')];
    assert.deepEqual(images.map((img) => img.dataset.plate), ['light', 'dark'], file);
    for (const img of images) {
      assert.equal(img.getAttribute('loading'), 'lazy', file);
      assert.ok(img.getAttribute('alt')?.trim(), file);
    }
    assert.equal(scene.querySelector('canvas').getAttribute('width'), '1100', file);
    assert.equal(scene.querySelector('button, figcaption'), null, file);
    const scripts = [...doc.querySelectorAll('script[src]')];
    const mount = scripts.findIndex((script) => script.getAttribute('src') === '/js/components/mount.js');
    const landscape = scripts.findIndex((script) => script.getAttribute('src') === '/js/components/footer-landscape.js');
    assert.ok(mount >= 0 && landscape > mount, file);
    assert.ok(scripts[landscape].hasAttribute('defer'), file);
  }
});

// ---------------------------------------------------------------------------
// The landscape engine's behaviour, not only its markup (review 2026-12-05).
// Each condition is read from js/components/footer-landscape.js, not assumed:
//   canAnimate       :186   active && visible && !reduce.matches && !document.hidden
//   stop()           :188-195  cancels the frame and clears lastPaint, previous
//   tick time base   :724-740  elapsed += min(100, now - (lastPaint ?? now))
//   single loop      :742-752  a frame is requested only when frame === undefined
//   observer         :759-765  visible = entry.isIntersecting
//   reduced motion   :281, :337-338  no wildlife sheet; poster() instead of the loop
//   decode failure   :311-317  stop(), canvas hidden, data-ready dropped, no throw
// There is no location.protocol check in the engine (grep 'protocol' in js/
// finds only consent-banner.js:508), so a file:// fallback cannot be guarded
// here; the decode failure below is the engine's one static fallback.
// A fake 2d context and a hand-cranked requestAnimationFrame keep it cheap.
// ---------------------------------------------------------------------------
const ENGINE = read('js/components/footer-landscape.js');
const FIGURE = [
  '<footer class="site-footer">',
  '<figure class="footer-landscape" data-component="footer-landscape" data-wildlife-sheet="/assets/footer-wildlife.webp">',
  '<div class="footer-landscape-view">',
  '<img data-plate="light" alt="Himalaya" width="768" height="512" loading="lazy" src="/assets/footer-himalaya.jpg">',
  '<img data-plate="dark" alt="Monsoon" width="768" height="512" loading="lazy" src="/assets/footer-monsoon.jpg">',
  '<canvas width="1100" height="733" role="img" hidden></canvas>',
  '</div>',
  '</figure>',
  '<div class="print-impression" aria-hidden="true"><pre data-print="light"></pre><pre data-print="dark"></pre></div>',
  '</footer>',
].join('');

function media(query, matches) {
  const listeners = [];
  return {
    media: query,
    matches,
    addEventListener: (_type, fn) => listeners.push(fn),
    removeEventListener: (_type, fn) => {
      const i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    },
    set(next) {
      this.matches = next;
      listeners.slice().forEach((fn) => fn({ matches: next }));
    },
  };
}

function fakeContext(canvas, log, sampleData) {
  return {
    canvas,
    draws: [],
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: '',
    textBaseline: '',
    save() {}, restore() {}, setTransform() {}, translate() {}, scale() {}, rotate() {},
    beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {},
    arc() {}, ellipse() {}, rect() {},
    clip() { log.clips++; },
    stroke() {}, fill() {},
    clearRect() {}, fillRect() {}, strokeRect() {},
    fillText() { log.fillTexts++; },
    strokeText() {},
    measureText: (t) => ({ width: String(t).length * 4 }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    drawImage(...args) { this.draws.push(args); log.draws++; },
    getImageData(x, y, w, h) {
      log.getImageData++;
      log.getImageDataCalls.push({ canvas: this.canvas, x, y, w, h });
      const data = new Uint8ClampedArray(Math.max(0, w * h * 4));
      if (sampleData) sampleData(this.canvas, x, y, w, h, data);
      return { width: w, height: h, data };
    },
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(Math.max(0, w * h * 4)) }),
    putImageData() { log.putImageData++; },
  };
}

// Mounts the real engine on the real footer markup with stubbed browser APIs.
// Nothing runs until report()/setHidden() moves the state the engine watches.
function mountEngine({ reduced = false, failPlate = () => false, sampleData } = {}) {
  const window = new Window({ url: 'https://jayptl.me/' });
  const document = window.document;
  document.body.innerHTML = FIGURE;
  const log = { draws: 0, fillTexts: 0, clips: 0, putImageData: 0, getImageData: 0, getImageDataCalls: [] };
  const contexts = [];
  window.HTMLCanvasElement.prototype.getContext = function () {
    if (!this._ctx) { this._ctx = fakeContext(this, log, sampleData); contexts.push(this._ctx); }
    return this._ctx;
  };
  const frames = new Map();
  let nextFrame = 1;
  const stats = { requests: 0, cancels: 0 };
  window.requestAnimationFrame = (cb) => { stats.requests++; frames.set(nextFrame, cb); return nextFrame++; };
  window.cancelAnimationFrame = (id) => { stats.cancels++; frames.delete(id); };
  const reduce = media('(prefers-reduced-motion: reduce)', reduced);
  const dark = media('(prefers-color-scheme: dark)', false);
  window.matchMedia = (q) => (String(q).indexOf('reduce') >= 0 ? reduce : dark);
  let hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  class FakeImage {
    constructor() { this.naturalWidth = 768; this.naturalHeight = 512; this.src = ''; }
    decode() {
      if (failPlate(this.src)) return Promise.reject(new Error('decode failed'));
      return Promise.resolve(this);
    }
  }
  const observers = [];
  window.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; observers.push(this); }
    observe(el) { this.element = el; }
    disconnect() { this.disconnected = true; }
    unobserve() {}
  };
  let registered;
  window.Mount = { register: (_name, def) => { registered = def; } };
  new Function('window', read('js/components/site-motion.js'))(window);
  new Function('window', 'document', 'requestAnimationFrame', 'cancelAnimationFrame',
    'matchMedia', 'IntersectionObserver', 'Image', ENGINE)(
    window, document, window.requestAnimationFrame, window.cancelAnimationFrame,
    window.matchMedia, window.IntersectionObserver, FakeImage);
  const host = document.querySelector('figure[data-component="footer-landscape"]');
  registered.mount(host);
  const canvas = host.querySelector('canvas');
  const display = canvas.getContext('2d');
  const pending = () => frames.size;
  // Calls every queued frame with the given clock value (the engine re-queues).
  const step = (now) => {
    const due = [...frames.values()];
    frames.clear();
    due.forEach((cb) => cb(now));
    return due.length;
  };
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const report = (isIntersecting) => observers.forEach((o) => o.callback([{ isIntersecting, target: o.element }]));
  const setHidden = (value) => {
    hidden = value;
    document.dispatchEvent(new window.Event('visibilitychange'));
  };
  // What the site does when the theme flips: set data-theme, fire themechange.
  const setTheme = (next) => {
    document.documentElement.setAttribute('data-theme', next);
    window.dispatchEvent(new window.Event('themechange'));
  };
  const stage = () => contexts.find((c) => c.canvas.width === 1100 && c.canvas.height === 426);
  const clearDraws = () => {
    log.draws = 0;
    log.fillTexts = 0;
    log.clips = 0;
    log.putImageData = 0;
    log.getImageData = 0;
    log.getImageDataCalls.length = 0;
    contexts.forEach((c) => { c.draws.length = 0; });
  };
  // The four drifting cloud banks are the only 5-argument stage draw, and their
  // x is a pure function of the engine's elapsed time.
  const mistX = () => stage().draws.filter((a) => a.length === 5).map((a) => a[1]);
  return {
    window, document, host, canvas, display, contexts, stats, reduce, observers,
    report, step, flush, setHidden, setTheme, pending, clearDraws, mistX, log,
  };
}

test('footer landscape: one loop, and re-entering the state never starts a second', async () => {
  const s = mountEngine();
  s.report(true);
  await s.flush();
  assert.equal(s.stats.requests, 1, 'the engine requested the first frame ' + s.stats.requests + ' times');
  assert.equal(s.pending(), 1, s.pending() + ' frames queued after one mount');
  assert.equal(s.host.dataset.motionRunning, 'ambient');
  s.step(1016);
  assert.equal(s.pending(), 1, s.pending() + ' frames queued after one tick');
  s.step(1058);
  const requests = s.stats.requests;
  // What a re-render or a resize does: the same mount re-selects and re-syncs.
  s.report(true);
  s.report(true);
  s.document.dispatchEvent(new s.window.Event('visibilitychange'));
  s.document.dispatchEvent(new s.window.Event('visibilitychange'));
  assert.equal(s.pending(), 1, s.pending() + ' loops are queued after repeated resyncs');
  assert.equal(s.stats.requests, requests, 'a resync asked for another loop');
});

test('footer landscape: hidden stops the loop and the clock resumes where it stopped', async () => {
  const s = mountEngine();
  s.report(true);
  await s.flush();
  s.step(1000);
  s.step(1042);
  s.clearDraws();
  s.step(1084);
  const before = s.mistX();
  assert.equal(before.length, 4, 'expected four cloud banks, saw ' + before.length);
  s.setHidden(true);
  assert.equal(s.pending(), 0, 'the loop kept running while the tab was hidden');
  assert.equal(s.host.hasAttribute('data-motion-running'), false);
  s.setHidden(false);
  assert.equal(s.pending(), 1, 'the loop did not resume when the tab came back');
  s.clearDraws();
  s.step(200000);
  assert.deepEqual(s.mistX(), before, 'the time base jumped by the hidden duration');
});

test('footer landscape: off screen stops the loop and the clock resumes where it stopped', async () => {
  const s = mountEngine();
  s.report(true);
  await s.flush();
  s.step(1000);
  s.step(1042);
  s.clearDraws();
  s.step(1084);
  const before = s.mistX();
  assert.equal(before.length, 4, 'expected four cloud banks, saw ' + before.length);
  s.report(false);
  assert.equal(s.pending(), 0, 'the loop kept running while the footer was off screen');
  assert.equal(s.host.hasAttribute('data-motion-running'), false);
  s.report(true);
  assert.equal(s.pending(), 1, 'the loop did not resume when the footer scrolled back');
  s.clearDraws();
  s.step(200000);
  assert.deepEqual(s.mistX(), before, 'the time base jumped by the off-screen duration');
});

test('footer landscape: reduced motion never starts the loop and keeps the poster', async () => {
  const s = mountEngine({ reduced: true });
  s.report(true);
  await s.flush();
  assert.equal(s.stats.requests, 0, 'reduced motion requested ' + s.stats.requests + ' animation frames');
  assert.equal(s.host.hasAttribute('data-ready'), true, 'the poster never became ready');
  assert.equal(s.canvas.hidden, false, 'the poster canvas stayed hidden');
  assert.ok(s.display.draws.length > 0, 'no static render was painted');
  // Lifting the preference starts the loop, so the media listener is wired.
  s.reduce.set(false);
  assert.equal(s.pending(), 1, 'lifting reduced motion did not start the loop');
});

test('footer landscape: a plate that will not decode never throws and never claims ready', async () => {
  const s = mountEngine({ failPlate: () => true });
  s.report(true);
  await s.flush();
  assert.equal(s.stats.requests, 0, 'a failed plate still started ' + s.stats.requests + ' animation frames');
  assert.equal(s.host.hasAttribute('data-ready'), false, 'a failed plate still reported ready');
  assert.equal(s.pending(), 0, 'a failed plate left a loop queued');
});

test('footer landscape: a plate that fails on a theme change puts the photograph back', async () => {
  // Light decodes on first load; only the dark plate rejects, the way a lazy
  // image that 404s after the theme flips does.
  const s = mountEngine({ failPlate: (src) => /monsoon/.test(String(src)) });
  s.report(true);
  await s.flush();
  assert.equal(s.canvas.hidden, false, 'the light plate never arrived, so this proves nothing');
  assert.equal(s.host.hasAttribute('data-ready'), true, 'the light plate never arrived, so this proves nothing');
  s.setTheme('dark');
  await s.flush();
  assert.equal(s.canvas.hidden, true, 'the stale light canvas stayed over the photograph');
  assert.equal(s.host.hasAttribute('data-ready'), false, 'a failed plate still reported ready');
  assert.equal(s.pending(), 0, 'the loop kept running over a plate that never loaded');
  assert.equal(s.host.hasAttribute('data-motion-running'), false, 'the loop kept its running flag');
});

// ---------------------------------------------------------------------------
// Two defects a read of the engine found (review 2026-12-06), and the four
// assertions that stop them drifting back. Each reads the engine source.
//   poseRate           :14      one named constant the stepper shares
//   loopSeconds        :15      60 s
//   compose()          :200-229 ink (:226) drawn after the scene art (:208)
//   oscillator periods :446,623 the sub-motion periods divide loopSeconds
// ---------------------------------------------------------------------------
test('footer landscape: the pose cadence is one named constant the stepper shares', () => {
  const def = ENGINE.match(/const poseRate = ([0-9]*\.?[0-9]+);/);
  assert.ok(def, 'poseRate is declared once as a constant');
  const rate = Number(def[1]);
  assert.ok(Number.isFinite(rate) && rate > 0, 'poseRate is a positive number, saw ' + def[1]);
  // The stepping reads the constant, so the cadence cannot be duplicated as a literal.
  assert.match(ENGINE, /frames\[Math\.floor\(time \* poseRate\) % frames\.length\]/,
    'poseAt steps by poseRate, never a hard-coded rate');
  // Several pose changes a second is what makes the wildlife read as moving.
  assert.ok(rate >= 4, 'poseRate ' + rate + ' is slower than several steps a second');
  // And it is bounded above by the painter: the canvas paints at 24 fps
  // (js/components/footer-landscape.js:728, `now-lastPaint>=1000/24`), so a pose
  // rate at or past half of that aliases against the paint gate. Without this
  // bound a future cadence of 24 or 60 passes the lower bound and stutters.
  // Read the gate through a tolerant matcher, and fail clearly if it is gone:
  // the old literal /\now-lastPaint>=1000\/([0-9.]+)/ turned a reformatted
  // expression (e.g. `1000 / 24`) into NaN and a red for the wrong reason.
  const fpsGate = ENGINE.match(/now-lastPaint\s*>=\s*1000\s*\/\s*([0-9.]+)/);
  assert.ok(fpsGate,
    'the paint gate (now-lastPaint >= 1000 / fps) is not found in the tick, so the 24 fps bound cannot be read');
  const fps = Number(fpsGate[1]);
  assert.equal(fps, 24, 'the paint gate is 24 fps, read from the tick, saw ' + fps);
  assert.ok(rate <= fps / 2, 'poseRate ' + rate + ' aliases against the ' + fps + ' fps paint gate');
  // swimCycle itself, not only its rate: one distinct pose per step. The old
  // 16-slot cycle repeated each of the four poses four times and passed every
  // cadence assertion above, so the cycle's own contents are pinned here.
  const cycle = ENGINE.match(/const swimCycle = \[([^\]]*)\];/);
  assert.ok(cycle, 'swimCycle is declared as a literal array');
  assert.deepEqual(cycle[1].split(',').map((n) => Number(n.trim())), [0, 1, 2, 3],
    'swimCycle steps each of the four poses exactly once, saw [' + cycle[1] + ']');
});

test('footer landscape: the swimming duck stepper passes swimCycle, not merely defines it', () => {
  // The cadence test above pins swimCycle's contents and poseAt's shape, but a
  // stepper rewritten to poseAt(wingCycle, time), or to an inline literal, keeps
  // every one of those assertions green while the duck replays the wrong cycle
  // (review 2026-12-06). So the call site that feeds duckFrames is read itself.
  const call = ENGINE.match(/const index = poseAt\(([^)]*),\s*time\)[\s\S]{0,160}?paintedPose\(\s*duckFrames\[index\]/);
  assert.ok(call,
    'the swim stepper indexes duckFrames from a const index = poseAt(..., time) call');
  assert.equal(call[1].trim(), 'swimCycle',
    'the swimming duck stepper must step swimCycle, not ' + JSON.stringify(call[1].trim()));
  // The index is poseAt's 0-3 plus a +4 foreshortened offset (:636), so the pose
  // table must hold eight rows or a foreshortened duck indexes past the end.
  const table = ENGINE.match(/const duckFrames = \[([\s\S]*?)\];/);
  assert.ok(table, 'duckFrames is a declared array literal');
  const rows = (table[1].match(/\[\s*\d/g) || []).length;
  assert.equal(rows, 8,
    'duckFrames holds 8 poses so 0-3 (swimCycle) and 4-7 (+4 foreshortened) both land, saw ' + rows);
});

test('footer landscape: the loop is 60 seconds', () => {
  assert.match(ENGINE, /const loopSeconds = 60;/, 'loopSeconds is 60');
});

test('footer landscape: the ink is painted after the scene art in compose()', () => {
  const start = ENGINE.indexOf('function compose(');
  const end = ENGINE.indexOf('function makeResponsiveInk(');
  assert.ok(start >= 0 && end > start, 'compose() sits before makeResponsiveInk()');
  const body = ENGINE.slice(start, end);
  const scene = body.indexOf('paint.drawImage(scene.full');
  const ink = body.indexOf('paint.drawImage(makeResponsiveInk(');
  assert.ok(scene >= 0, 'compose() draws the scene art');
  assert.ok(ink >= 0, 'compose() draws the ink');
  assert.ok(ink > scene, 'the ink is drawn after the scene art; drawn under it, it vanishes');
});

test('footer landscape: every oscillator period divides the 60 s loop', () => {
  const loop = Number((ENGINE.match(/const loopSeconds = ([0-9]+);/) || [])[1]);
  assert.equal(loop, 60, 'loopSeconds is 60, saw ' + loop);
  // Periods measured on the loop clock: numeric periods handed to wave() when
  // its argument rides the loop clock, plus time modulos like `time % 2.5`.
  // A wave whose argument is a derived window (flight, swim) is off the seam,
  // so its inner period need not divide the loop; the window's own period does.
  const periods = new Set();
  const loopClock = /\btime\b|\bt\b|waterPhase/;
  for (const m of ENGINE.matchAll(/\bwave\(\s*([^,]+?)\s*,\s*([0-9]*\.?[0-9]+)\s*\)/g)) {
    if (loopClock.test(m[1])) periods.add(Number(m[2]));
  }
  for (const m of ENGINE.matchAll(/(?:\btime\b|\(\s*t\s*[+\-][^()]*\))\s*%\s*([0-9]*\.?[0-9]+)/g)) {
    periods.add(Number(m[1]));
  }
  // Periods held in arrays are periods too, and the collector above reads only
  // literals: the pond-drop cycle (js/components/footer-landscape.js:87, used at
  // :673) and the roof-edge phases (:696) were both unchecked, so 7.5 -> 7.3
  // snapped at the seam with this test green.
  for (const m of ENGINE.matchAll(/period:\s*\[([0-9.,\s]+)\]/g)) {
    for (const v of m[1].split(',')) if (v.trim()) periods.add(Number(v.trim()));
  }
  // Scalar periods on the same objects, e.g. the four pavilion drops at :90-91.
  for (const m of ENGINE.matchAll(/period:\s*([0-9]*\.?[0-9]+)\b/g)) {
    periods.add(Number(m[1]));
  }
  // A numeric array indexed in place, e.g. `[1.2,1.5,2,2.4,3][i]` at :696.
  for (const m of ENGINE.matchAll(/\[([0-9][0-9.,\s]*)\]\s*\[/g)) {
    for (const v of m[1].split(',')) if (v.trim()) periods.add(Number(v.trim()));
  }
  assert.ok(periods.size >= 2, 'found only ' + periods.size + ' oscillator periods');
  const snaps = [...periods].filter((p) => {
    const cycles = loop / p;
    return Math.abs(cycles - Math.round(cycles)) > 1e-9;
  });
  assert.deepEqual(snaps, [],
    'these periods do not divide the ' + loop + ' s loop, so they snap at the seam: ' + snaps.join(', '));
});

test('footer landscape: makeResponsiveInk uses a one-time glyph atlas and avoids per-tick fillText loops', async () => {
  let tickIndex = 0;
  const s = mountEngine({
    sampleData(canvas, _x, y, w, h, data) {
      if (canvas.width !== 158) return;
      for (let r = 0; r < h; r++) {
        const row = y + r;
        for (let c = 0; c < w; c++) {
          const idx = (r * w + c) * 4;
          const moving = row >= 35 && row <= 65 && c >= 40 && c <= 90;
          const v = moving ? ((row * 7 + c * 13 + tickIndex * 3) & 255) : ((row * 5 + c * 11) & 255);
          data[idx] = v;
          data[idx + 1] = Math.min(255, v + 20);
          data[idx + 2] = v;
          data[idx + 3] = 255;
        }
      }
    },
  });
  s.report(true);
  await s.flush();
  // One-time glyph atlas: 8 non-space coarseInk chars x 16 inkTones = 128 fillText calls.
  assert.equal(s.log.fillTexts, 128, 'expected 128 one-time glyph atlas fillText calls, saw ' + s.log.fillTexts);
  const initialReads = s.log.getImageDataCalls.filter((c) => c.canvas.width === 158);
  assert.equal(initialReads.length, 1, 'initial render reads the sample grid once');
  assert.equal(initialReads[0].y, 0, 'initial render starts at row 0 to ink top margin');
  assert.equal(initialReads[0].h, initialReads[0].canvas.height, 'initial render covers full sample height');

  // Step 120 simulated frames (5 s at 24 FPS) in light theme.
  s.step(1000);
  s.clearDraws();
  let now = 1042;
  for (let i = 0; i < 120; i++) {
    tickIndex = i + 1;
    s.step(now);
    now += 42;
  }
  assert.equal(s.log.fillTexts, 0, 'animated light ticks must not call fillText(), saw ' + s.log.fillTexts);
  const lightReads = s.log.getImageDataCalls.filter((c) => c.canvas.width === 158);
  assert.ok(lightReads.length > 0, 'expected animated ink readbacks during 5 s light run');
  for (const read of lightReads) {
    assert.ok(read.h < read.canvas.height,
      'animated ink readback should only scan the stage band, saw ' + read.h + '/' + read.canvas.height);
  }

  // Switch to dark theme and step 120 simulated frames (5 s at 24 FPS) in dark theme.
  s.setTheme('dark');
  await s.flush();
  // Finish the 980 ms transition first.
  s.step(now);
  now += 1050;
  s.step(now);
  s.clearDraws();
  for (let i = 0; i < 120; i++) {
    tickIndex = i + 121;
    s.step(now);
    now += 42;
  }
  assert.equal(s.log.fillTexts, 0, 'animated dark ticks must not call fillText(), saw ' + s.log.fillTexts);
  assert.ok(s.log.clips <= 120, 'rain() should clip lakeEdge at most once per frame, saw ' + s.log.clips + ' clips over 120 frames');
});

test('footer landscape: drawSwitch batches incoming reveal into one clipped drawImage and avoids double compose', async () => {
  const s = mountEngine();
  s.report(true);
  await s.flush();
  s.step(1000);
  s.setTheme('dark');
  await s.flush();

  // Mid-transition at 420 ms (~43% progress): outgoing is snapshotted once, incoming is drawn once through one clip path.
  s.clearDraws();
  s.step(1042);
  s.clearDraws();
  s.step(1462);
  assert.ok(s.display.draws.length <= 2,
    'expected at most 2 display.drawImage calls (outgoing snapshot + single clipped incoming), saw ' + s.display.draws.length);
  const stageReads = s.log.getImageDataCalls.filter((c) => c.canvas.width === 158);
  assert.ok(stageReads.length <= 1, 'drawSwitch should compose only the incoming theme, saw ' + stageReads.length + ' ink scans');
});

test('footer landscape: static poster populates the full 1100x733 ink layer', async () => {
  const s = mountEngine({ reduced: true });
  s.report(true);
  await s.flush();
  const posterReads = s.log.getImageDataCalls.filter((c) => c.canvas.width === 158);
  assert.equal(posterReads.length, 1, 'poster() reads the sample grid once');
  assert.equal(posterReads[0].y, 0, 'poster() reads from row 0');
  assert.equal(posterReads[0].h, posterReads[0].canvas.height, 'poster() populates the full ink height');
  assert.equal(s.log.fillTexts, 128, 'poster() uses the one-time glyph atlas');
});
