// Behavioral and teardown regression tests for interactive widgets:
// js/components/beyond-toys.js, js/components/pointer-play.js,
// js/components/scroll-stack.js, and js/components/featured-work.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const GLOBALS = [
  'window', 'document', 'navigator', 'location', 'history', 'performance',
  'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle',
  'IntersectionObserver', 'MutationObserver', 'DOMParser', 'Event',
  'CustomEvent', 'MouseEvent', 'KeyboardEvent', 'PointerEvent',
  'Element', 'HTMLElement', 'Node', 'localStorage', 'console',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createMockCtx() {
  const calls = [];
  const noop = (name) => (...args) => { calls.push([name, args]); };
  return {
    calls,
    strokeStyle: '',
    fillStyle: '',
    lineCap: '',
    lineWidth: 1,
    globalAlpha: 1,
    setTransform: noop('setTransform'),
    clearRect: noop('clearRect'),
    beginPath: noop('beginPath'),
    moveTo: noop('moveTo'),
    lineTo: noop('lineTo'),
    stroke: noop('stroke'),
    ellipse: noop('ellipse'),
    arc: noop('arc'),
    setLineDash: noop('setLineDash'),
    strokeRect: noop('strokeRect'),
    fillRect: noop('fillRect')
  };
}

function createEnv({
  html = '<!doctype html><html><body></body></html>',
  innerWidth = 1280,
  innerHeight = 800,
  reducedMotion = false,
  finePointer = true
} = {}) {
  const window = new Window({ url: 'https://jayptl.me/about', innerWidth, innerHeight });
  const document = window.document;
  document.documentElement.innerHTML = new window.DOMParser()
    .parseFromString(html, 'text/html').documentElement.innerHTML;

  window.matchMedia = (query) => ({
    matches: query.includes('prefers-reduced-motion: reduce')
      ? reducedMotion
      : (query.includes('pointer: fine') || query.includes('hover: hover')) && finePointer,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => false
  });

  const consoleErrors = [];
  const asyncErrors = [];
  window.console = {
    ...console,
    error: (...args) => { consoleErrors.push(args); }
  };

  let rafSeq = 0;
  const rafQueue = new Map();
  let rafScheduledCount = 0;
  window.requestAnimationFrame = (cb) => {
    const id = ++rafSeq;
    rafScheduledCount += 1;
    rafQueue.set(id, cb);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    rafQueue.delete(id);
  };

  const flushRaf = (now = 16) => {
    const entries = Array.from(rafQueue.entries());
    rafQueue.clear();
    for (const [, cb] of entries) {
      try {
        cb(now);
      } catch (err) {
        asyncErrors.push(err);
      }
    }
  };

  const activeTimeouts = new Set();
  window.setTimeout = (fn, delay = 0) => {
    const id = setTimeout(() => {
      activeTimeouts.delete(id);
      try {
        fn();
      } catch (err) {
        asyncErrors.push(err);
      }
    }, delay);
    activeTimeouts.add(id);
    return id;
  };
  window.clearTimeout = (id) => {
    activeTimeouts.delete(id);
    clearTimeout(id);
  };

  const activeIntervals = new Set();
  window.setInterval = (fn, delay = 0) => {
    const id = setInterval(() => {
      try {
        fn();
      } catch (err) {
        asyncErrors.push(err);
      }
    }, delay);
    activeIntervals.add(id);
    return id;
  };
  window.clearInterval = (id) => {
    activeIntervals.delete(id);
    clearInterval(id);
  };

  // Provide a deterministic IntersectionObserver that immediately reports intersecting
  const ioInstances = [];
  window.IntersectionObserver = class MockIntersectionObserver {
    constructor(cb) {
      this.cb = cb;
      this.disconnected = false;
      this.targets = [];
      ioInstances.push(this);
    }
    observe(target) {
      this.targets.push(target);
      this.cb([{ target, isIntersecting: true }]);
    }
    disconnect() {
      this.disconnected = true;
    }
  };

  window.scrollTo = () => {};

  if (!window.PointerEvent) {
    window.PointerEvent = class PointerEvent extends window.MouseEvent {
      constructor(type, init = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
      }
    };
  }

  const cleanup = () => {
    for (const id of activeTimeouts) clearTimeout(id);
    activeTimeouts.clear();
    for (const id of activeIntervals) clearInterval(id);
    activeIntervals.clear();
    rafQueue.clear();
  };

  const args = GLOBALS.map((name) => {
    const value = window[name];
    return typeof value === 'function' && !/^[A-Z]/.test(name) ? value.bind(window) : value;
  });

  const run = (rel) => new Function(...GLOBALS, src(rel))(...args);

  return {
    window,
    document,
    run,
    flushRaf,
    cleanup,
    consoleErrors,
    asyncErrors,
    activeTimeouts,
    activeIntervals,
    ioInstances,
    getRafCount: () => rafScheduledCount
  };
}

test('beyond-toys: sizeCanvas handles null 2D context without throwing during mount', () => {
  const env = createEnv({
    html: `<!doctype html><html><body>
      <div class="toy" data-toy="ball"><canvas></canvas><span class="toy-live"></span></div>
      <div class="toy" data-toy="snake"><canvas></canvas><span class="toy-live"></span><span class="toy-score"></span><button class="toy-play">Play</button></div>
    </body></html>`
  });
  try {
    for (const canvas of env.document.querySelectorAll('canvas')) {
      canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 240, height: 160, right: 240, bottom: 160 });
      canvas.getContext = () => null;
    }

    env.run('js/components/mount.js');
    env.run('js/components/beyond-toys.js');

    assert.equal(env.consoleErrors.length, 0, `expected no mount errors when getContext('2d') returns null, got: ${env.consoleErrors.map((e) => String(e[1] || e[0])).join('; ')}`);
  } finally {
    env.cleanup();
  }
});

test('beyond-toys: ball and snake remove canvas and play button listeners on destroy and guard setPointerCapture', () => {
  const env = createEnv({
    html: `<!doctype html><html><body>
      <div class="toy" data-toy="ball"><canvas tabindex="0"></canvas><span class="toy-live"></span></div>
      <div class="toy" data-toy="snake"><canvas tabindex="0"></canvas><span class="toy-live"></span><span class="toy-score"></span><button class="toy-play">Play</button></div>
    </body></html>`
  });
  try {
    const ballHost = env.document.querySelector('[data-toy="ball"]');
    const ballCanvas = ballHost.querySelector('canvas');
    const ballLive = ballHost.querySelector('.toy-live');
    const snakeHost = env.document.querySelector('[data-toy="snake"]');
    const snakeCanvas = snakeHost.querySelector('canvas');
    const playBtn = snakeHost.querySelector('.toy-play');

    for (const canvas of [ballCanvas, snakeCanvas]) {
      canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 240, height: 160, right: 240, bottom: 160 });
      canvas.getContext = () => createMockCtx();
      canvas.setPointerCapture = undefined;
    }

    env.run('js/components/mount.js');
    env.run('js/components/beyond-toys.js');

    // While mounted, pointerdown without setPointerCapture must not throw
    assert.doesNotThrow(() => {
      ballCanvas.dispatchEvent(new env.window.PointerEvent('pointerdown', { clientX: 50, clientY: 50, pointerId: 1 }));
      ballCanvas.dispatchEvent(new env.window.PointerEvent('pointerup', { clientX: 90, clientY: 40, pointerId: 1 }));
    });
    assert.equal(ballLive.textContent, 'Flicked');

    // Unmount both hosts via Mount.scan
    ballHost.remove();
    snakeHost.remove();
    env.window.Mount.scan();

    const rafBefore = env.getRafCount();
    ballLive.textContent = '';
    ballCanvas.dispatchEvent(new env.window.KeyboardEvent('keydown', { key: 'ArrowUp', cancelable: true }));
    ballCanvas.dispatchEvent(new env.window.PointerEvent('pointerdown', { clientX: 50, clientY: 50, pointerId: 2 }));
    ballCanvas.dispatchEvent(new env.window.PointerEvent('pointerup', { clientX: 90, clientY: 40, pointerId: 2 }));

    assert.equal(env.getRafCount(), rafBefore, 'ball destroy must remove canvas pointer/key listeners so no new rAF is scheduled');
    assert.equal(ballLive.textContent, '', 'ball destroy must prevent post-teardown pointerup from mutating live region');

    playBtn.textContent = 'Play';
    playBtn.dispatchEvent(new env.window.MouseEvent('click', { bubbles: true }));
    snakeCanvas.dispatchEvent(new env.window.KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    snakeCanvas.dispatchEvent(new env.window.PointerEvent('pointerdown', { clientX: 30, clientY: 30, pointerId: 3 }));

    assert.equal(playBtn.textContent, 'Play', 'snake destroy must remove play button and canvas listeners');
    assert.equal(env.activeIntervals.size, 0, 'snake destroy must prevent post-teardown listeners from starting intervals');
  } finally {
    env.cleanup();
  }
});

test('beyond-toys: saber cancels its 120ms ignite timeout on destroy', async () => {
  const env = createEnv({
    html: `<!doctype html><html><body>
      <div><button data-toy="saber">Listen</button><span class="toy-note" hidden></span></div>
    </body></html>`
  });
  try {
    let master = false;
    let igniteCalls = 0;
    env.window.SoundManager = {
      getPrefs: () => ({ master }),
      setMasterEnabled: (val) => { master = val; },
      playLightsaberIgnite: () => { igniteCalls += 1; }
    };

    env.run('js/components/mount.js');
    env.run('js/components/beyond-toys.js');

    const btn = env.document.querySelector('[data-toy="saber"]');
    // First click arms, second click enables sound and schedules 120ms ignite timeout
    btn.dispatchEvent(new env.window.MouseEvent('click', { bubbles: true }));
    btn.dispatchEvent(new env.window.MouseEvent('click', { bubbles: true }));

    // Unmount immediately before 120ms elapses
    btn.remove();
    env.window.Mount.scan();

    await sleep(170);
    assert.equal(igniteCalls, 0, 'saber destroy must clear the pending 120ms ignite timeout');
  } finally {
    env.cleanup();
  }
});

test('pointer-play: zero-size tilt and pull hosts do not write NaNdeg/NaNpx or schedule rAF', () => {
  const env = createEnv({
    html: `<!doctype html><html><body>
      <div data-tilt></div>
      <button data-pull>CTA</button>
    </body></html>`
  });
  try {
    const tilt = env.document.querySelector('[data-tilt]');
    const pull = env.document.querySelector('[data-pull]');
    for (const el of [tilt, pull]) {
      el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 });
    }

    env.run('js/components/mount.js');
    env.run('js/components/pointer-play.js');

    const rafBefore = env.getRafCount();
    tilt.dispatchEvent(new env.window.PointerEvent('pointerenter', { clientX: 0, clientY: 0 }));
    tilt.dispatchEvent(new env.window.PointerEvent('pointermove', { clientX: 0, clientY: 0 }));
    pull.dispatchEvent(new env.window.PointerEvent('pointerenter', { clientX: 0, clientY: 0 }));
    pull.dispatchEvent(new env.window.PointerEvent('pointermove', { clientX: 0, clientY: 0 }));
    env.flushRaf(32);

    assert.equal(env.getRafCount(), rafBefore, 'zero-size hosts must not schedule requestAnimationFrame');
    assert.equal(tilt.style.getPropertyValue('--tilt-x').includes('NaN'), false, '--tilt-x must never be NaNdeg');
    assert.equal(tilt.style.getPropertyValue('--tilt-y').includes('NaN'), false, '--tilt-y must never be NaNdeg');
    assert.equal(pull.style.getPropertyValue('--pull-x').includes('NaN'), false, '--pull-x must never be NaNpx');
    assert.equal(pull.style.getPropertyValue('--pull-y').includes('NaN'), false, '--pull-y must never be NaNpx');
  } finally {
    env.cleanup();
  }
});

test('scroll-stack and featured-work: destroy clears pending resizeTimer and prevents duplicate hover listeners on refresh', async () => {
  const env = createEnv({
    html: `<!doctype html><html><body>
      <section id="scrollStackContainer">
        <div id="scrollStackStage">
          <div id="scrollStackViewport">
            <div id="scrollStackTrack">
              <article class="scroll-stack-card"></article>
              <article class="scroll-stack-card"></article>
            </div>
          </div>
          <span id="scrollStackReadout"></span>
          <div id="scrollStackMeterFill"></div>
          <button class="scroll-stack-pill"></button>
          <button class="scroll-stack-pill"></button>
        </div>
      </section>
      <div id="workGrid">
        <article class="work-card"></article>
      </div>
    </body></html>`
  });
  try {
    let hoverSounds = 0;
    env.window.SoundManager = {
      playTickSound: () => {},
      playHoverSound: () => { hoverSounds += 1; }
    };

    env.run('js/components/scroll-stack.js');
    env.window.dispatchEvent(new env.window.Event('resize'));
    env.window.scrollStack.destroy();

    await sleep(150);
    assert.deepEqual(env.asyncErrors, [], 'scrollStack.destroy() must cancel pending resizeTimer so it does not throw on null container');

    env.run('js/components/featured-work.js');
    env.window.FeaturedWorkRefresh();
    const card = env.document.querySelector('.work-card');
    card.dispatchEvent(new env.window.MouseEvent('mouseenter', { bubbles: false }));

    assert.equal(hoverSounds, 1, 'FeaturedWorkRefresh must tear down previous listeners so hover fires playHoverSound once');
  } finally {
    env.cleanup();
  }
});

test('beyond-toys negative controls & edge cases: valid 2D context mounts ball/snake, null-context resize is safe, and mounted saber ignites after 120ms', async () => {
  const env = createEnv({
    html: `<!doctype html><html><body>
      <div class="toy" data-toy="ball"><canvas tabindex="0"></canvas><span class="toy-live"></span></div>
      <div class="toy" data-toy="snake"><canvas tabindex="0"></canvas><span class="toy-live"></span><span class="toy-score"></span><button class="toy-play">Play</button></div>
      <div><button data-toy="saber">Listen</button><span class="toy-note" hidden></span></div>
    </body></html>`
  });
  try {
    const ballCanvas = env.document.querySelector('[data-toy="ball"] canvas');
    const snakeCanvas = env.document.querySelector('[data-toy="snake"] canvas');
    const snakePlay = env.document.querySelector('[data-toy="snake"] .toy-play');
    const snakeScore = env.document.querySelector('[data-toy="snake"] .toy-score');
    const saberBtn = env.document.querySelector('[data-toy="saber"]');
    const saberNote = env.document.querySelector('.toy-note');

    const ballCtx = createMockCtx();
    const snakeCtx = createMockCtx();
    let ballNullOnResize = false;
    let snakeNullOnResize = false;

    ballCanvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 240, height: 160, right: 240, bottom: 160 });
    ballCanvas.getContext = () => (ballNullOnResize ? null : ballCtx);
    snakeCanvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 240, height: 160, right: 240, bottom: 160 });
    snakeCanvas.getContext = () => (snakeNullOnResize ? null : snakeCtx);

    let master = false;
    let igniteCalls = 0;
    env.window.SoundManager = {
      getPrefs: () => ({ master }),
      setMasterEnabled: (val) => { master = val; },
      playLightsaberIgnite: () => { igniteCalls += 1; },
      playReleaseSound: () => {},
      playTickSound: () => {},
      playDropSound: () => {},
      playSuccessSound: () => {}
    };

    env.run('js/components/mount.js');
    env.run('js/components/beyond-toys.js');

    // Valid 2D context mounts ball and snake and draws immediately
    assert.ok(ballCtx.calls.some(([name]) => name === 'setTransform'), 'ball sizes and draws when 2D context is valid');
    assert.ok(snakeCtx.calls.some(([name]) => name === 'fillRect'), 'snake sizes and draws when 2D context is valid');
    assert.match(snakeScore.textContent, /^score 0 .* best \d+$/);

    // Snake play button still starts game normally
    snakePlay.dispatchEvent(new env.window.MouseEvent('click', { bubbles: true }));
    assert.equal(snakePlay.textContent, 'Playing');
    assert.equal(env.activeIntervals.size, 1);

    // Resizing when getContext('2d') later returns null must not throw
    ballNullOnResize = true;
    snakeNullOnResize = true;
    assert.doesNotThrow(() => {
      env.window.dispatchEvent(new env.window.Event('resize'));
    });

    // Mounted saber still arms on click 1 and ignites after 120ms on click 2
    saberBtn.dispatchEvent(new env.window.MouseEvent('click', { bubbles: true }));
    assert.equal(saberBtn.getAttribute('data-armed'), 'true');
    assert.equal(igniteCalls, 0);

    saberBtn.dispatchEvent(new env.window.MouseEvent('click', { bubbles: true }));
    assert.equal(master, true);
    assert.equal(saberNote.textContent, 'sound on');
    await sleep(170);
    assert.equal(igniteCalls, 1, 'mounted saber must still ignite after 120ms');
  } finally {
    env.cleanup();
  }
});

test('pointer-play negative controls & edge cases: non-zero tilt/pull write finite values and pointerleave on zero-size host does not throw', () => {
  const env = createEnv({
    html: `<!doctype html><html><body>
      <div data-tilt id="tiltOk"></div>
      <button data-pull id="pullOk">CTA</button>
      <div data-tilt id="tiltZero"></div>
    </body></html>`
  });
  try {
    const tiltOk = env.document.getElementById('tiltOk');
    const pullOk = env.document.getElementById('pullOk');
    const tiltZero = env.document.getElementById('tiltZero');

    tiltOk.getBoundingClientRect = () => ({ left: 10, top: 20, width: 200, height: 100, right: 210, bottom: 120 });
    pullOk.getBoundingClientRect = () => ({ left: 0, top: 0, width: 120, height: 48, right: 120, bottom: 48 });
    tiltZero.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 });

    env.run('js/components/mount.js');
    env.run('js/components/pointer-play.js');

    tiltOk.dispatchEvent(new env.window.PointerEvent('pointerenter', { clientX: 160, clientY: 95 }));
    tiltOk.dispatchEvent(new env.window.PointerEvent('pointermove', { clientX: 160, clientY: 95 }));
    pullOk.dispatchEvent(new env.window.PointerEvent('pointerenter', { clientX: 90, clientY: 36 }));
    pullOk.dispatchEvent(new env.window.PointerEvent('pointermove', { clientX: 90, clientY: 36 }));
    env.flushRaf(32);

    const tiltX = tiltOk.style.getPropertyValue('--tilt-x');
    const tiltY = tiltOk.style.getPropertyValue('--tilt-y');
    const pullX = pullOk.style.getPropertyValue('--pull-x');
    const pullY = pullOk.style.getPropertyValue('--pull-y');

    assert.match(tiltX, /^-?\d+\.\d+deg$/, `expected finite --tilt-x, got ${tiltX}`);
    assert.match(tiltY, /^-?\d+\.\d+deg$/, `expected finite --tilt-y, got ${tiltY}`);
    assert.match(pullX, /^-?\d+\.\d+px$/, `expected finite --pull-x, got ${pullX}`);
    assert.match(pullY, /^-?\d+\.\d+px$/, `expected finite --pull-y, got ${pullY}`);
    assert.notEqual(tiltX, '0.00deg');
    assert.notEqual(pullX, '0.00px');

    // Firing pointerleave on a zero-size host must not throw or produce NaN
    assert.doesNotThrow(() => {
      tiltZero.dispatchEvent(new env.window.PointerEvent('pointerenter', { clientX: 0, clientY: 0 }));
      tiltZero.dispatchEvent(new env.window.PointerEvent('pointermove', { clientX: 0, clientY: 0 }));
      tiltZero.dispatchEvent(new env.window.PointerEvent('pointerleave', { clientX: 0, clientY: 0 }));
    });
    assert.equal(tiltZero.style.getPropertyValue('--tilt-x'), '0.00deg');
    assert.equal(tiltZero.style.getPropertyValue('--tilt-y'), '0.00deg');
  } finally {
    env.cleanup();
  }
});

test('scroll-stack and featured-work negative controls & idempotent destroy: active resize works and repeated/early destroy is a safe no-op', async () => {
  const env = createEnv({
    html: `<!doctype html><html><body>
      <section id="scrollStackContainer">
        <div id="scrollStackStage">
          <div id="scrollStackViewport">
            <div id="scrollStackTrack">
              <article class="scroll-stack-card"></article>
              <article class="scroll-stack-card"></article>
            </div>
          </div>
          <span id="scrollStackReadout"></span>
          <div id="scrollStackMeterFill"></div>
          <button class="scroll-stack-pill"></button>
          <button class="scroll-stack-pill"></button>
        </div>
      </section>
      <div id="workGrid">
        <article class="work-card"></article>
      </div>
    </body></html>`,
    innerWidth: 1280,
    innerHeight: 800
  });
  try {
    let hoverSounds = 0;
    env.window.SoundManager = {
      playTickSound: () => {},
      playHoverSound: () => { hoverSounds += 1; }
    };

    env.run('js/components/scroll-stack.js');
    const container = env.document.getElementById('scrollStackContainer');
    assert.equal(container.classList.contains('is-scroll-driven'), true, 'desktop viewport activates scroll-driven mode');

    // Active ScrollStack responds to resize and switches to mobile mode under breakpoint
    env.window.innerWidth = 600;
    env.window.dispatchEvent(new env.window.Event('resize'));
    await sleep(150);
    assert.equal(container.classList.contains('is-scroll-driven'), false, 'active ScrollStack handles resize into mobile mode');
    assert.deepEqual(env.asyncErrors, []);

    // Calling destroy() before any new timer and calling destroy() multiple times is a safe no-op
    assert.doesNotThrow(() => {
      env.window.scrollStack.destroy();
      env.window.scrollStack.destroy();
      env.window.scrollStack.checkMode();
      env.window.scrollStack.queueMobileStack();
    });

    // FeaturedWork: refresh multiple times, verify hover toggles class and fires playHoverSound once
    env.run('js/components/featured-work.js');
    env.window.FeaturedWorkRefresh();
    env.window.FeaturedWorkRefresh();

    const card = env.document.querySelector('.work-card');
    card.dispatchEvent(new env.window.MouseEvent('mouseenter', { bubbles: false }));
    assert.equal(hoverSounds, 1, 'refreshed FeaturedWork fires playHoverSound once per mouseenter');
    assert.equal(card.classList.contains('work-card--hover'), true);

    card.dispatchEvent(new env.window.MouseEvent('mouseleave', { bubbles: false }));
    assert.equal(card.classList.contains('work-card--hover'), false);

    // Repeated destroy() on FeaturedWork is a safe no-op and removes listeners
    assert.doesNotThrow(() => {
      env.window.FeaturedWorkInstance.destroy();
      env.window.FeaturedWorkInstance.destroy();
    });
    await sleep(200);
    card.dispatchEvent(new env.window.MouseEvent('mouseenter', { bubbles: false }));
    assert.equal(hoverSounds, 1, 'destroyed FeaturedWork does not fire hover sounds');
    assert.equal(card.classList.contains('work-card--hover'), false);
  } finally {
    env.cleanup();
  }
});
