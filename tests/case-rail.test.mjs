// Case-study numbered side-rail: hidden below 1024px (WCAG 2.2 SC 2.5.8) and
// scrollspy gated to desktop viewports via matchMedia('(min-width: 1024px)').
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '');

test('case-rail CSS: hides .case-body .case-rail below 1024px and enables flex at 1024px+', () => {
  const css = stripComments(src('css/pages/case-study.css'));
  const mediaStart = css.indexOf('@media (min-width: 1024px)');
  assert.ok(mediaStart > 0, 'expected @media (min-width: 1024px) block');

  // Verify base rule before the 1024px rail media query hides .case-rail.
  const railComment = src('css/pages/case-study.css').indexOf('Numbered side-rail');
  const railSection = stripComments(src('css/pages/case-study.css').slice(railComment));
  const railMediaIdx = railSection.indexOf('@media (min-width: 1024px)');
  assert.ok(railMediaIdx > 0, 'expected @media (min-width: 1024px) in side-rail section');

  const beforeMedia = railSection.slice(0, railMediaIdx);
  const insideMedia = railSection.slice(railMediaIdx);

  assert.match(
    beforeMedia,
    /\.case-body\s+\.case-rail\s*\{[^}]*display\s*:\s*none\b/,
    '.case-body .case-rail must be display: none by default'
  );
  assert.match(
    beforeMedia,
    /\.case-body\s+\.case-rail\s+a\s*\{[^}]*text-decoration\s*:\s*none\b/,
    '.case-body .case-rail a keeps text-decoration: none outside media query'
  );
  assert.match(
    insideMedia,
    /\.case-body\s+\.case-rail\s*\{[^}]*display\s*:\s*flex\b/,
    '.case-body .case-rail must enable display: flex at 1024px+'
  );
});

function createCaseStudyWindow(initialDesktop) {
  const win = new Window({ url: 'https://jayptl.me/projects/aviz-health' });
  const scrollListeners = new Set();
  const mqlListeners = new Set();
  let matches = initialDesktop;

  const origAdd = win.addEventListener.bind(win);
  const origRemove = win.removeEventListener.bind(win);
  win.addEventListener = (type, fn, opts) => {
    if (type === 'scroll') scrollListeners.add(fn);
    return origAdd(type, fn, opts);
  };
  win.removeEventListener = (type, fn, opts) => {
    if (type === 'scroll') scrollListeners.delete(fn);
    return origRemove(type, fn, opts);
  };

  const mql = {
    media: '(min-width: 1024px)',
    get matches() {
      return matches;
    },
    addEventListener(type, fn) {
      if (type === 'change') mqlListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === 'change') mqlListeners.delete(fn);
    },
  };

  win.matchMedia = (query) => {
    if (query === '(min-width: 1024px)') return mql;
    return { matches: false, addEventListener() {}, removeEventListener() {} };
  };

  win.document.body.innerHTML = `
    <svg id="doodleSprite"></svg>
    <article class="case-body">
      <nav class="case-rail" aria-label="Sections">
        <a href="#cs-01">01</a>
        <a href="#cs-02">02</a>
      </nav>
      <section class="case-section" id="cs-01"></section>
      <section class="case-section" id="cs-02"></section>
    </article>
  `;

  const s1 = win.document.getElementById('cs-01');
  const s2 = win.document.getElementById('cs-02');
  s1.getBoundingClientRect = () => ({ top: 100 });
  s2.getBoundingClientRect = () => ({ top: 600 });

  const fn = new Function('window', 'document', 'requestAnimationFrame', src('js/components/doodle.js'));
  fn(win, win.document, (cb) => { cb(0); return 1; });

  return {
    win,
    scrollListeners,
    mqlListeners,
    setDesktop(next) {
      matches = next;
      for (const listener of [...mqlListeners]) {
        listener({ matches: next, media: mql.media });
      }
    },
  };
}

test('case-rail JS: does not bind scroll listener below 1024px, toggles across 1024px, and cleans up on re-init', () => {
  const { win, scrollListeners, mqlListeners, setDesktop } = createCaseStudyWindow(false);

  assert.equal(scrollListeners.size, 0, 'no scroll listener below 1024px');
  assert.equal(mqlListeners.size, 1, 'media-query change listener attached');

  // Cross into desktop width
  setDesktop(true);
  assert.equal(scrollListeners.size, 1, 'scroll listener attached at >= 1024px');
  const firstLink = win.document.querySelector('.case-rail a[href="#cs-01"]');
  assert.ok(firstLink.classList.contains('active'), 'first link activated on desktop');
  assert.ok(firstLink.style.getPropertyValue('--read') !== '', '--read progress set on desktop');

  // Repeated desktop event does not duplicate scroll listener
  setDesktop(true);
  assert.equal(scrollListeners.size, 1, 'scroll listener is not duplicated');

  // Cross back below 1024px
  setDesktop(false);
  assert.equal(scrollListeners.size, 0, 'scroll listener detached below 1024px');

  // Re-init cleans up old listeners without leaking
  setDesktop(true);
  assert.equal(scrollListeners.size, 1);
  win.Doodle.init();
  assert.equal(mqlListeners.size, 1, 'previous media-query listener removed on re-init');
  assert.equal(scrollListeners.size, 1, 'single scroll listener after desktop re-init');
});

test('case-rail JS: binds scroll listener immediately when initialized at >= 1024px', () => {
  const { scrollListeners, mqlListeners } = createCaseStudyWindow(true);
  assert.equal(scrollListeners.size, 1, 'scroll listener attached immediately on desktop');
  assert.equal(mqlListeners.size, 1, 'media-query change listener attached');
});

function createInstrumentedCaseStudyWindow(options = {}) {
  const {
    initialDesktop = true,
    sectionCount = 7,
    sectionTops = [200, 700, 1200, 1700, 2200, 2700, 3200],
    lastSectionHeight = 400,
    withResizeObserver = false,
  } = options;

  const win = new Window({ url: 'https://jayptl.me/projects/aviz-health' });
  const listeners = {
    scroll: new Set(),
    resize: new Set(),
    load: new Set(),
  };
  const fonts = new win.EventTarget();
  // Leave ready unresolved to isolate the explicit late-font event.
  fonts.ready = new Promise(() => {});
  Object.defineProperty(win.document, 'fonts', { value: fonts, configurable: true });
  const mqlListeners = new Set();
  let matches = initialDesktop;
  let scrollY = 0;

  Object.defineProperty(win, 'scrollY', {
    configurable: true,
    get() {
      return scrollY;
    },
    set(val) {
      scrollY = val;
    },
  });

  const origAdd = win.addEventListener.bind(win);
  const origRemove = win.removeEventListener.bind(win);
  win.addEventListener = (type, fn, opts) => {
    if (listeners[type]) listeners[type].add(fn);
    return origAdd(type, fn, opts);
  };
  win.removeEventListener = (type, fn, opts) => {
    if (listeners[type]) listeners[type].delete(fn);
    return origRemove(type, fn, opts);
  };

  const mql = {
    media: '(min-width: 1024px)',
    get matches() {
      return matches;
    },
    addEventListener(type, fn) {
      if (type === 'change') mqlListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === 'change') mqlListeners.delete(fn);
    },
  };

  win.matchMedia = (query) => {
    if (query === '(min-width: 1024px)') return mql;
    return { matches: false, addEventListener() {}, removeEventListener() {} };
  };

  const linksHtml = Array.from({ length: sectionCount }, (_, i) => {
    const num = String(i + 1).padStart(2, '0');
    return `<a href="#cs-${num}">${num}</a>`;
  }).join('');
  const sectionsHtml = Array.from({ length: sectionCount }, (_, i) => {
    const num = String(i + 1).padStart(2, '0');
    return `<section class="case-section" id="cs-${num}"></section>`;
  }).join('');

  win.document.body.innerHTML = `
    <svg id="doodleSprite"></svg>
    <header class="case-hero">Hero</header>
    <article class="case-body">
      <nav class="case-rail" aria-label="Sections">${linksHtml}</nav>
      ${sectionsHtml}
    </article>
  `;

  const tops = [...sectionTops];
  let lastHeight = lastSectionHeight;
  let rectReads = 0;
  let heightReads = 0;

  for (let i = 0; i < sectionCount; i++) {
    const num = String(i + 1).padStart(2, '0');
    const el = win.document.getElementById(`cs-${num}`);
    const idx = i;
    el.getBoundingClientRect = () => {
      rectReads += 1;
      return { top: tops[idx] - scrollY };
    };
    Object.defineProperty(el, 'offsetHeight', {
      configurable: true,
      get() {
        heightReads += 1;
        return idx === sectionCount - 1 ? lastHeight : 500;
      },
    });
  }

  let nextRafId = 1;
  const pendingFrames = new Map();
  let rafCalls = 0;
  const cancelledRafIds = [];

  const rafStub = (cb) => {
    rafCalls += 1;
    const id = nextRafId++;
    pendingFrames.set(id, cb);
    return id;
  };
  const cancelRafStub = (id) => {
    cancelledRafIds.push(id);
    pendingFrames.delete(id);
  };
  win.requestAnimationFrame = rafStub;
  win.cancelAnimationFrame = cancelRafStub;

  const resizeObservers = [];
  win.ResizeObserver = undefined;
  if (withResizeObserver) {
    win.ResizeObserver = class MockResizeObserver {
      constructor(cb) {
        this.cb = cb;
        this.observed = [];
        this.observationOptions = [];
        this.disconnected = false;
        resizeObservers.push(this);
      }
      observe(target, options) {
        this.observed.push(target);
        this.observationOptions.push(options);
      }
      disconnect() {
        this.disconnected = true;
      }
    };
  }

  const fn = new Function(
    'window',
    'document',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    src('js/components/doodle.js')
  );
  fn(win, win.document, rafStub, cancelRafStub);

  return {
    win,
    listeners,
    mqlListeners,
    resizeObservers,
    fonts,
    getCounts: () => ({ rectReads, heightReads, rafCalls, pendingCount: pendingFrames.size }),
    resetCounts: () => {
      rectReads = 0;
      heightReads = 0;
      rafCalls = 0;
    },
    cancelledRafIds,
    flushFrames: () => {
      const entries = [...pendingFrames.entries()];
      pendingFrames.clear();
      for (const [, cb] of entries) cb(0);
    },
    setScrollY: (y) => {
      scrollY = y;
    },
    setSectionTops: (nextTops, nextLastHeight = lastHeight) => {
      for (let i = 0; i < nextTops.length; i++) tops[i] = nextTops[i];
      lastHeight = nextLastHeight;
    },
    setDesktop: (next) => {
      matches = next;
      for (const listener of mqlListeners) {
        listener({ matches: next, media: mql.media });
      }
    },
  };
}

test('case-rail JS: performs zero geometry reads on scroll and throttles updates to one rAF per frame', () => {
  const env = createInstrumentedCaseStudyWindow({ initialDesktop: true, sectionCount: 7, withResizeObserver: true });

  // Initial attach measures once (7 getBoundingClientRect + 1 offsetHeight on last section)
  const initCounts = env.getCounts();
  assert.equal(initCounts.rectReads, 7, 'initial attach measures all 7 sections once');
  assert.equal(initCounts.heightReads, 1, 'initial attach reads offsetHeight only for last section');

  env.resetCounts();

  // Fire multiple scroll events within a single frame
  env.setScrollY(600);
  env.win.dispatchEvent(new env.win.Event('scroll'));
  env.setScrollY(810);
  env.win.dispatchEvent(new env.win.Event('scroll'));
  env.setScrollY(1310); // pos = 1450 -> #cs-03 (top 1200, end 1700 -> (1450-1200)/500 = 0.500)
  env.win.dispatchEvent(new env.win.Event('scroll'));

  const beforeFlush = env.getCounts();
  assert.equal(beforeFlush.rectReads, 0, 'zero getBoundingClientRect calls during scroll events');
  assert.equal(beforeFlush.heightReads, 0, 'zero offsetHeight calls during scroll events');
  assert.equal(beforeFlush.rafCalls, 1, 'at most one requestAnimationFrame scheduled per frame');
  assert.equal(beforeFlush.pendingCount, 1, 'single pending frame queued');

  // Flush the frame
  env.flushFrames();

  const afterFlush = env.getCounts();
  assert.equal(afterFlush.rectReads, 0, 'zero getBoundingClientRect calls during scroll frame');
  assert.equal(afterFlush.heightReads, 0, 'zero offsetHeight calls during scroll frame');

  const thirdLink = env.win.document.querySelector('.case-rail a[href="#cs-03"]');
  assert.ok(thirdLink.classList.contains('active'), '#cs-03 activated from cached offsets');
  assert.equal(thirdLink.style.getPropertyValue('--read'), '0.500', '--read computed accurately from cached offsets');

  // Scroll into last section (#cs-07: top 3200, end 3600)
  env.setScrollY(3260); // pos = 3400 -> (3400-3200)/400 = 0.500
  env.win.dispatchEvent(new env.win.Event('scroll'));
  env.flushFrames();

  assert.equal(env.getCounts().rectReads, 0, 'still zero getBoundingClientRect calls on last section scroll');
  assert.equal(env.getCounts().heightReads, 0, 'still zero offsetHeight calls on last section scroll');
  const lastLink = env.win.document.querySelector('.case-rail a[href="#cs-07"]');
  assert.ok(lastLink.classList.contains('active'), '#cs-07 activated on last section');
  assert.equal(lastLink.style.getPropertyValue('--read'), '0.500', '--read uses cached last-section height');
});

test('case-rail JS: refreshes cached offsets on resize and cleans up all listeners, observers, and pending rAF on detach and re-init', () => {
  const env = createInstrumentedCaseStudyWindow({
    initialDesktop: true,
    sectionCount: 7,
    withResizeObserver: true,
  });

  assert.equal(env.listeners.scroll.size, 1, 'scroll listener attached');
  assert.equal(env.listeners.resize.size, 1, 'resize listener attached');
  assert.equal(env.listeners.load.size, 1, 'load listener attached');
  assert.equal(env.resizeObservers.length, 1, 'ResizeObserver attached to .case-body');
  assert.equal(env.resizeObservers[0].disconnected, false, 'ResizeObserver active');

  // Simulate layout shift and resize event
  env.resetCounts();
  env.setSectionTops([200, 1000, 2000, 3000, 4000, 5000, 6000], 800);
  env.setScrollY(1360); // pos = 1500 -> #cs-02 (top 1000, end 2000 -> 0.500)
  env.win.dispatchEvent(new env.win.Event('resize'));
  env.flushFrames();

  const resizeCounts = env.getCounts();
  assert.equal(resizeCounts.rectReads, 7, 'resize refreshes cached section tops');
  assert.equal(resizeCounts.heightReads, 1, 'resize refreshes cached last-section height');
  const secondLink = env.win.document.querySelector('.case-rail a[href="#cs-02"]');
  assert.ok(secondLink.classList.contains('active'), '#cs-02 active after resize remeasure');
  assert.equal(secondLink.style.getPropertyValue('--read'), '0.500', '--read reflects refreshed offsets');

  // Queue a scroll frame, then cross below 1024px to verify pending rAF cancellation and full detach
  env.win.dispatchEvent(new env.win.Event('scroll'));
  assert.equal(env.getCounts().pendingCount, 1, 'pending rAF queued before detach');
  env.setDesktop(false);

  assert.equal(env.cancelledRafIds.length, 1, 'pending rAF cancelled on detachCaseRailScroll');
  assert.equal(env.listeners.scroll.size, 0, 'scroll listener removed on detach');
  assert.equal(env.listeners.resize.size, 0, 'resize listener removed on detach');
  assert.equal(env.listeners.load.size, 0, 'load listener removed on detach');
  assert.equal(env.resizeObservers[0].disconnected, true, 'ResizeObserver disconnected on detach');

  // Re-attach on desktop and re-init via window.Doodle.init() to ensure no leaks
  env.setDesktop(true);
  assert.equal(env.listeners.scroll.size, 1);
  assert.equal(env.listeners.resize.size, 1);
  assert.equal(env.listeners.load.size, 1);
  assert.equal(env.resizeObservers.length, 2);

  env.win.Doodle.init();
  assert.equal(env.mqlListeners.size, 1, 'single media-query listener after re-init');
  assert.equal(env.listeners.scroll.size, 1, 'single scroll listener after re-init');
  assert.equal(env.listeners.resize.size, 1, 'single resize listener after re-init');
  assert.equal(env.listeners.load.size, 1, 'single load listener after re-init');
  assert.equal(env.resizeObservers[1].disconnected, true, 'previous ResizeObserver disconnected on re-init');
  assert.equal(env.resizeObservers[2].disconnected, false, 'new ResizeObserver active after re-init');
});

test('case-rail JS: observes preceding flow boxes and sections and refreshes after late media or font loads', () => {
  const env = createInstrumentedCaseStudyWindow({ withResizeObserver: true });
  const observer = env.resizeObservers[0];
  assert.ok(observer.observed.includes(env.win.document.querySelector('.case-hero')));
  assert.ok(observer.observed.includes(env.win.document.querySelector('#cs-03')));
  assert.ok(observer.observationOptions.every(options => options?.box === 'border-box'),
    'padding growth must invalidate cached position even when content size stays constant');
  env.setSectionTops([500, 1000, 1500, 2000, 2500, 3000, 3500]);
  env.setScrollY(1110); // position 1250, midway through the second section.
  observer.cb([{ target: env.win.document.querySelector('.case-hero') }]);
  env.flushFrames();
  const second = env.win.document.querySelector('.case-rail a[href="#cs-02"]');
  assert.ok(second.classList.contains('active'));
  assert.equal(second.style.getPropertyValue('--read'), '0.500');
  env.setSectionTops([500, 1100, 1600, 2100, 2600, 3100, 3600]);
  env.win.dispatchEvent(new env.win.Event('load'));
  env.flushFrames();
  assert.equal(second.style.getPropertyValue('--read'), '0.300');
  env.setSectionTops([500, 1150, 1650, 2150, 2650, 3150, 3650]);
  env.fonts.dispatchEvent(new env.win.Event('loadingdone'));
  env.flushFrames();
  assert.equal(second.style.getPropertyValue('--read'), '0.200');
  env.setDesktop(false);
  env.resetCounts();
  env.fonts.dispatchEvent(new env.win.Event('loadingdone'));
  assert.equal(env.getCounts().pendingCount, 0, 'detached font listener cannot schedule work');
  env.setDesktop(true);
  env.resetCounts();
  observer.cb([]);
  assert.equal(env.getCounts().pendingCount, 0, 'detached observer cannot schedule work after reattach');
});

test('case-rail JS: if ResizeObserver is unavailable, scroll still measures current geometry', () => {
  const env = createInstrumentedCaseStudyWindow({ withResizeObserver: false });
  env.resetCounts();
  env.setSectionTops([500, 1000, 1500, 2000, 2500, 3000, 3500]);
  env.setScrollY(1110);
  env.win.dispatchEvent(new env.win.Event('scroll'));
  env.flushFrames();
  assert.equal(env.getCounts().rectReads, 7);
  const second = env.win.document.querySelector('.case-rail a[href="#cs-02"]');
  assert.ok(second.classList.contains('active'));
  assert.equal(second.style.getPropertyValue('--read'), '0.500');
});

test('case-rail JS: transformed article motion invalidates rect cache until settled (no hot reads afterward)', () => {
  const env = createInstrumentedCaseStudyWindow({ withResizeObserver: true });
  const body = env.win.document.querySelector('.case-body');
  const second = env.win.document.querySelector('.case-rail a[href="#cs-02"]');
  const motion = (target, type, propertyName = 'transform') => {
    const event = new env.win.Event(type, { bubbles: true });
    Object.defineProperty(event, 'propertyName', { value: propertyName });
    target.dispatchEvent(event);
  };
  motion(body, 'transitionrun');
  env.setSectionTops([214, 714, 1214, 1714, 2214, 2714, 3214]);
  env.setScrollY(579); // current translated second-section start + 5px
  env.win.dispatchEvent(new env.win.Event('scroll'));
  env.flushFrames();
  assert.ok(second.classList.contains('active'));
  assert.equal(second.style.getPropertyValue('--read'), '0.010');

  // Ending transform does not produce a ResizeObserver notification.
  env.setSectionTops([200, 700, 1200, 1700, 2200, 2700, 3200]);
  motion(body, 'transitionend');
  env.flushFrames();
  assert.equal(second.style.getPropertyValue('--read'), '0.038');
  env.resetCounts();
  env.setScrollY(565);
  env.win.dispatchEvent(new env.win.Event('scroll'));
  env.flushFrames();
  assert.equal(second.style.getPropertyValue('--read'), '0.010');
  assert.equal(env.getCounts().rectReads, 0, 'settled scroll remains cached');

  // Irrelevant child or opacity transitions must not remeasure.
  env.resetCounts();
  motion(second, 'transitionrun');
  motion(second, 'transitionend');
  motion(body, 'transitionrun', 'opacity');
  motion(body, 'transitionend', 'opacity');
  assert.equal(env.getCounts().pendingCount, 0);
  env.setDesktop(false);
  motion(body, 'transitionend');
  assert.equal(env.getCounts().pendingCount, 0, 'motion listener is released on detach');
});
