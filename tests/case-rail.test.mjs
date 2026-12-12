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
