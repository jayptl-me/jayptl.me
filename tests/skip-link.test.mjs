// Automated tests for WCAG 2.2 SC 2.4.1 (Bypass Blocks) & SC 2.4.3 (Focus Order):
// - All 19 source HTML templates and built dist/ pages contain a single <main id="main-content">
// - #skipToContent remains unhidden when #glassNav is hidden during the home intro stepper
// - Activating #skipToContent on / releases the stepper, unlocks scroll, reveals #glassNav,
//   and moves keyboard focus to #intro (or #main-content fallback)
// - releaseToTarget() respects prefers-reduced-motion: reduce and data-motion="reduce" immediately
// - Subpages and router-swapped <main> targets receive focus on skip-link activation
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const navbarSrc = fs.readFileSync(path.join(root, 'js/components/navbar.js'), 'utf8');
const scrollRevealSrc = fs.readFileSync(path.join(root, 'js/components/scroll-reveal.js'), 'utf8');
const navbarCss = fs.readFileSync(path.join(root, 'css/components/navbar.css'), 'utf8');

const pages = [
  'index.html',
  ...fs.readdirSync(path.join(root, 'pages')).filter((f) => f.endsWith('.html')).map((f) => 'pages/' + f),
  ...fs.readdirSync(path.join(root, 'pages/projects')).filter((f) => f.endsWith('.html')).map((f) => 'pages/projects/' + f)
];

const stripNonMarkup = (html) => html
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/<script[\s\S]*?<\/script>/gi, '')
  .replace(/<style[\s\S]*?<\/style>/gi, '');

function checkMainContentId(html) {
  const cleaned = stripNonMarkup(html);
  const mainTags = cleaned.match(/<main\b[^>]*>/gi) || [];
  if (mainTags.length !== 1) {
    return `expected 1 <main>, found ${mainTags.length}`;
  }
  if (!/\bid=(?:"main-content"|'main-content'|main-content)(?=[\s>])/i.test(mainTags[0])) {
    return `<main> missing id="main-content" (${mainTags[0]})`;
  }
  return null;
}

function setupEnvironment({
  bodyHtml = '<main id="main-content"><section id="intro"><h1>Intro</h1></section></main>',
  reducedMotionMedia = false,
  dataMotion = null,
  loadScrollReveal = false
} = {}) {
  const window = new Window({
    url: 'https://jayptl.me/',
    innerWidth: 1280,
    innerHeight: 800
  });
  const document = window.document;
  if (dataMotion) {
    document.documentElement.setAttribute('data-motion', dataMotion);
  }
  document.body.innerHTML = bodyHtml;

  window.setTimeout = setTimeout;
  window.clearTimeout = clearTimeout;
  window.setInterval = setInterval;
  window.clearInterval = clearInterval;
  window.scrollTo = () => {};
  window.requestAnimationFrame = () => 0;
  window.cancelAnimationFrame = () => {};

  window.matchMedia = (query) => ({
    matches:
      (query.includes('prefers-reduced-motion: reduce') && reducedMotionMedia) ||
      query.includes('pointer: fine') ||
      query.includes('hover: hover'),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false
  });

  const navShim = {
    platform: 'Linux x86_64',
    userAgentData: { platform: 'Linux x86_64' }
  };

  // Run navbar.js
  const runNavbar = new Function(
    'window',
    'document',
    'navigator',
    'MutationObserver',
    navbarSrc
  );
  runNavbar(window, document, navShim, window.MutationObserver);

  if (loadScrollReveal) {
    class FakeIntersectionObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    const runScrollReveal = new Function(
      'window',
      'document',
      'navigator',
      'history',
      'IntersectionObserver',
      'HTMLElement',
      'Element',
      'CustomEvent',
      scrollRevealSrc
    );
    runScrollReveal(
      window,
      document,
      navShim,
      window.history,
      FakeIntersectionObserver,
      window.HTMLElement,
      window.Element,
      window.CustomEvent
    );
    document.dispatchEvent(new window.Event('DOMContentLoaded'));
  }

  return {
    window,
    document,
    nav: document.getElementById('glassNav'),
    skip: document.getElementById('skipToContent')
  };
}

test('skip-link: all 19 source HTML templates have a single <main id="main-content">', () => {
  assert.equal(pages.length, 19);
  const problems = [];
  for (const p of pages) {
    const html = fs.readFileSync(path.join(root, p), 'utf8');
    const err = checkMainContentId(html);
    if (err) problems.push(`${p}: ${err}`);
  }
  assert.deepEqual(problems, []);
});

test('skip-link: all 19 built dist/ pages have a single <main id="main-content">', () => {
  const distDir = path.join(root, 'dist');
  assert.equal(fs.existsSync(distDir), true, 'dist/ must exist before running tests');
  const problems = [];
  for (const p of pages) {
    const distPath = path.join(distDir, p);
    assert.equal(fs.existsSync(distPath), true, `missing built file dist/${p}`);
    const html = fs.readFileSync(distPath, 'utf8');
    const err = checkMainContentId(html);
    if (err) problems.push(`dist/${p}: ${err}`);
  }
  assert.deepEqual(problems, []);
});

test('skip-link, negative control: missing id="main-content" is caught', () => {
  assert.match(checkMainContentId('<main class="about-page"></main>'), /missing id="main-content"/);
  assert.equal(checkMainContentId('<main id="main-content" class="about-page"></main>'), null);
  assert.equal(checkMainContentId('<main id=main-content class=about-page></main>'), null);
});

test('skip-link: #skipToContent stays unhidden when #glassNav is hidden during home stepper', () => {
  const { window, document, nav, skip } = setupEnvironment({
    bodyHtml: `
      <main id="main-content">
        <div class="text-reveal-container"><div class="text-reveal-list"><div class="text-reveal-item">Hi</div></div></div>
        <section id="intro"><h2>Intro</h2></section>
      </main>
    `
  });

  assert.ok(skip, '#skipToContent must be inserted');
  assert.equal(document.body.firstElementChild, skip, '#skipToContent must be the first element in body');
  assert.equal(skip.hidden, false, '#skipToContent must not be hidden while stepper is active');
  assert.equal(nav.getAttribute('aria-hidden'), 'true', '#glassNav remains hidden while stepper is active');

  window.setNavbarAccessibility(nav, false);
  assert.equal(skip.hidden, false, 'hiding #glassNav must never hide #skipToContent');
});

test('skip-link: activating #skipToContent on / releases stepper and focuses #intro immediately under prefers-reduced-motion', () => {
  const { window, document, nav, skip } = setupEnvironment({
    bodyHtml: `
      <main id="main-content">
        <div class="text-reveal-container">
          <div class="text-reveal-list" id="textRevealList">
            <div class="text-reveal-item">Step 1</div>
          </div>
        </div>
        <section id="intro"><h2>Intro</h2></section>
      </main>
    `,
    reducedMotionMedia: true,
    loadScrollReveal: true
  });

  const overlay = document.querySelector('.text-reveal-container');
  const intro = document.getElementById('intro');
  let scrolled = null;
  intro.scrollIntoView = (opts) => { scrolled = opts; };

  assert.equal(overlay.classList.contains('released'), false);
  document.body.classList.add('lock-scroll');

  skip.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));

  assert.equal(overlay.classList.contains('released'), true, 'stepper must release immediately under reduced motion');
  assert.equal(document.body.classList.contains('lock-scroll'), false, 'body scroll must unlock');
  assert.equal(nav.classList.contains('visible'), true, '#glassNav must become visible');
  assert.equal(nav.getAttribute('aria-hidden'), null, '#glassNav must become accessible');
  assert.equal(intro.getAttribute('tabindex'), '-1');
  assert.equal(document.activeElement, intro, 'focus must move to #intro');
  assert.equal(scrolled?.behavior, 'auto', 'reduced motion must avoid smooth scroll');
});

test('skip-link: releaseToTarget respects data-motion="reduce" immediately without timers', () => {
  const { window, document, skip } = setupEnvironment({
    bodyHtml: `
      <main id="main-content">
        <div class="text-reveal-container">
          <div class="text-reveal-list" id="textRevealList">
            <div class="text-reveal-item">Step 1</div>
          </div>
        </div>
        <section id="intro"><h2>Intro</h2></section>
      </main>
    `,
    reducedMotionMedia: false,
    dataMotion: 'reduce',
    loadScrollReveal: true
  });

  const overlay = document.querySelector('.text-reveal-container');
  const intro = document.getElementById('intro');
  intro.scrollIntoView = () => {};

  skip.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));

  assert.equal(overlay.classList.contains('released'), true);
  assert.equal(document.activeElement, intro);
});

test('skip-link: activating #skipToContent on / without reduced motion releases stepper after transition and focuses #intro', async () => {
  const { window, document, nav, skip } = setupEnvironment({
    bodyHtml: `
      <main id="main-content">
        <div class="text-reveal-container">
          <div class="text-reveal-list" id="textRevealList">
            <div class="text-reveal-item">Step 1</div>
          </div>
        </div>
        <section id="intro"><h2>Intro</h2></section>
      </main>
    `,
    reducedMotionMedia: false,
    loadScrollReveal: true
  });

  const overlay = document.querySelector('.text-reveal-container');
  const intro = document.getElementById('intro');
  intro.scrollIntoView = () => {};

  skip.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((resolve) => setTimeout(resolve, 450));

  assert.equal(overlay.classList.contains('released'), true);
  assert.equal(nav.classList.contains('visible'), true);
  assert.equal(document.activeElement, intro);
});

test('skip-link: subpages and router-swapped <main> receive focus on activation', () => {
  const { window, document, skip } = setupEnvironment({
    bodyHtml: '<main id="main-content" class="about-page"><h1>About</h1></main>'
  });

  const initialMain = document.getElementById('main-content');
  let scrolled = false;
  initialMain.scrollIntoView = () => { scrolled = true; };

  skip.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(initialMain.getAttribute('tabindex'), '-1');
  assert.equal(document.activeElement, initialMain);
  assert.equal(scrolled, true);

  // Simulate page-router.js swapping <main>
  const swappedMain = document.createElement('main');
  swappedMain.id = 'main-content';
  swappedMain.className = 'projects-page';
  let swappedScrolled = false;
  swappedMain.scrollIntoView = () => { swappedScrolled = true; };
  initialMain.parentNode.replaceChild(swappedMain, initialMain);

  skip.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(swappedMain.getAttribute('tabindex'), '-1');
  assert.equal(document.activeElement, swappedMain);
  assert.equal(swappedScrolled, true);
});

test('skip-link: navbar.css removes .skip-link[hidden] and preserves z-index above stepper', () => {
  assert.equal(/\.skip-link\[hidden\]/.test(navbarCss), false, '.skip-link[hidden] must be removed');
  assert.match(navbarCss, /\.skip-link\s*\{[\s\S]*?z-index:\s*var\(--z-tooltip\)/);
});
