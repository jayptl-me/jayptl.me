// Unit tests for ScrollRevealComponent inert management and destroy() cleanup:
// - lockBodyScroll() marks below-hero sections and sibling footer.site-footer inert
// - unlockBodyScroll() and destroy() restore inert state on hero-owned elements
// - Elements already marked inert by another component stay inert after unlock/destroy
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scrollRevealSrc = fs.readFileSync(path.join(root, 'js/components/scroll-reveal.js'), 'utf8');

function setupScrollReveal({ hash = '', preInertFooter = false, preInertSection = false } = {}) {
  const url = `https://jayptl.me/${hash}`;
  const window = new Window({ url, innerWidth: 1280, innerHeight: 800 });
  const document = window.document;

  window.matchMedia = () => ({
    matches: false,
    media: '',
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {}
  });
  window.scrollTo = () => {};
  window.requestAnimationFrame = () => 1;
  window.cancelAnimationFrame = () => {};
  window.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  // Prevent pending initial-load animation timers from lingering after tests finish
  const scheduled = [];
  window.setTimeout = (cb, ms) => {
    const id = scheduled.length + 1;
    scheduled.push({ id, cb, ms });
    return id;
  };
  window.clearTimeout = () => {};

  document.body.innerHTML = `
    <div id="consentBanner" role="dialog">Consent</div>
    <main>
      <section class="hero" id="home">
        <div class="text-reveal-container">
          <div class="text-reveal-list">
            <div class="text-reveal-item">WHO AM I?</div>
            <div class="text-reveal-item">BUILDER</div>
          </div>
        </div>
        <div id="bottomScrollHint"></div>
      </section>
      <section id="intro" class="introduction-section">
        <a href="#work">Intro link</a>
      </section>
      <section id="work">
        <a href="/projects">Work link</a>
      </section>
    </main>
    <footer class="site-footer">
      <a href="mailto:hello@jayptl.me">hello@jayptl.me</a>
      <a href="/projects">Projects</a>
    </footer>
  `;

  const hero = document.querySelector('main > section.hero');
  const intro = document.getElementById('intro');
  const work = document.getElementById('work');
  const footer = document.querySelector('footer.site-footer');
  const consentBanner = document.getElementById('consentBanner');

  if (preInertFooter) {
    footer.setAttribute('inert', '');
    footer.setAttribute('data-nav-inert', '');
  }
  if (preInertSection) {
    work.inert = true;
    work.setAttribute('data-other-inert', '');
  }

  const moduleShim = { exports: {} };
  const fn = new Function(
    'window', 'document', 'history', 'performance', 'IntersectionObserver',
    'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame',
    'module',
    scrollRevealSrc
  );
  fn(
    window, document, window.history, window.performance, window.IntersectionObserver,
    window.setTimeout, window.clearTimeout, window.requestAnimationFrame, window.cancelAnimationFrame,
    moduleShim
  );

  const ScrollRevealComponent = moduleShim.exports;
  assert.equal(typeof ScrollRevealComponent, 'function', 'ScrollRevealComponent should be exported');
  const component = new ScrollRevealComponent();

  return { window, document, component, hero, intro, work, footer, consentBanner };
}

test('scroll-reveal: lockBodyScroll marks below-hero sections and sibling footer inert, unlockBodyScroll restores them', () => {
  const { document, component, hero, intro, work, footer, consentBanner } = setupScrollReveal();

  assert.equal(component._scrollLocked, true);
  assert.equal(hero.hasAttribute('inert'), false, 'hero section stays interactive');
  assert.equal(consentBanner.hasAttribute('inert'), false, 'unrelated body dialogs stay interactive');

  for (const el of [intro, work, footer]) {
    assert.equal(el.hasAttribute('inert'), true, `${el.tagName}#${el.id || el.className} should be inert when locked`);
    assert.equal(el.hasAttribute('data-hero-inert'), true, `${el.tagName}#${el.id || el.className} should carry data-hero-inert`);
  }

  component.unlockBodyScroll();

  assert.equal(component._scrollLocked, false);
  assert.equal(document.documentElement.classList.contains('lock-scroll'), false);
  assert.equal(document.body.classList.contains('lock-scroll'), false);

  for (const el of [intro, work, footer]) {
    assert.equal(el.hasAttribute('inert'), false, `${el.tagName}#${el.id || el.className} should not be inert after unlock`);
    assert.equal(el.hasAttribute('data-hero-inert'), false, `${el.tagName}#${el.id || el.className} should drop data-hero-inert`);
  }
});

test('scroll-reveal: destroy unlocks scroll and clears inert state on footer and below-hero sections', () => {
  const { document, component, intro, work, footer } = setupScrollReveal();

  assert.equal(component._scrollLocked, true);
  assert.equal(footer.hasAttribute('inert'), true);
  assert.equal(intro.hasAttribute('inert'), true);
  assert.equal(work.hasAttribute('inert'), true);

  component.destroy();

  assert.equal(component._scrollLocked, false);
  assert.equal(document.documentElement.classList.contains('lock-scroll'), false);
  assert.equal(document.body.classList.contains('lock-scroll'), false);
  assert.equal(document.body.style.overflow, '');

  for (const el of [intro, work, footer]) {
    assert.equal(el.hasAttribute('inert'), false, `${el.tagName}#${el.id || el.className} should not stay inert after destroy`);
    assert.equal(el.hasAttribute('data-hero-inert'), false, `${el.tagName}#${el.id || el.className} should not keep data-hero-inert after destroy`);
  }
});

test('scroll-reveal: unlockBodyScroll and destroy preserve inert state owned by other components', () => {
  const { component, intro, work, footer } = setupScrollReveal({
    preInertFooter: true,
    preInertSection: true
  });

  // intro was unlocked beforehand, so ScrollRevealComponent owns it
  assert.equal(intro.hasAttribute('inert'), true);
  assert.equal(intro.hasAttribute('data-hero-inert'), true);

  // footer (attribute-locked) and work (property-locked) were already inert, so hero does not claim them
  assert.equal(footer.hasAttribute('inert'), true);
  assert.equal(footer.hasAttribute('data-hero-inert'), false);
  assert.equal(work.inert, true);
  assert.equal(work.hasAttribute('data-hero-inert'), false);

  component.unlockBodyScroll();

  assert.equal(intro.hasAttribute('inert'), false, 'hero-owned section is restored');
  assert.equal(intro.hasAttribute('data-hero-inert'), false);
  assert.equal(footer.hasAttribute('inert'), true, 'footer owned by another component stays inert');
  assert.equal(footer.hasAttribute('data-nav-inert'), true);
  assert.equal(work.inert, true, 'section owned by another component stays inert');
  assert.equal(work.hasAttribute('data-other-inert'), true);

  // Re-lock and destroy should also preserve external inert ownership
  component.lockBodyScroll();
  assert.equal(intro.hasAttribute('data-hero-inert'), true);
  assert.equal(footer.hasAttribute('data-hero-inert'), false);
  assert.equal(work.hasAttribute('data-hero-inert'), false);

  component.destroy();
  assert.equal(intro.hasAttribute('inert'), false);
  assert.equal(footer.hasAttribute('inert'), true);
  assert.equal(work.inert, true);
});
