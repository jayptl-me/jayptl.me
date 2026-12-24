// Unit tests for ScrollRevealComponent inert management, keyboard guards, stepping/release, and destroy() cleanup:
// - lockBodyScroll() marks below-hero sections and sibling footer.site-footer inert
// - unlockBodyScroll() and destroy() restore inert state on hero-owned elements
// - Elements already marked inert by another component stay inert after unlock/destroy
// - handleKeyboard() skips editable controls and open dialogs and guards detached instances
// - destroy() clears initial-load and release timers and guards PixelSwap onComplete
// - destroy() removes window hashchange and resize listeners
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scrollRevealSrc = fs.readFileSync(path.join(root, 'js/components/scroll-reveal.js'), 'utf8');

function setupScrollReveal({
  hash = '',
  preInertFooter = false,
  preInertSection = false,
  pixelSwap = null
} = {}) {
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
  let nextRaf = 1;
  const pendingRafs = new Map(), allRafs = [];
  window.requestAnimationFrame = cb => { const id=nextRaf++, entry={id,cb,ran:false,cleared:false}; pendingRafs.set(id,entry); allRafs.push(entry); return id; };
  window.cancelAnimationFrame = id => { const entry=pendingRafs.get(id); if (entry) entry.cleared=true; pendingRafs.delete(id); };
  function flushRafs({includeCleared=false}={}) {
    for (const entry of includeCleared ? allRafs.filter(e=>!e.ran) : [...pendingRafs.values()]) {
      if(entry.ran || (!includeCleared && entry.cleared)) continue;
      entry.ran=true;pendingRafs.delete(entry.id);entry.cb(0);
    }
  }
  window.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  if (pixelSwap) {
    window.PixelSwap = pixelSwap;
  }

  // Track scheduled and active timers so tests can assert cleanup and flush callbacks
  let nextTimerId = 1;
  const activeTimers = new Map();
  const allTimers = [];
  window.setTimeout = (cb, ms = 0) => {
    const id = nextTimerId++;
    const entry = { id, cb, ms, cleared: false, ran: false };
    activeTimers.set(id, entry);
    allTimers.push(entry);
    return id;
  };
  window.clearTimeout = (id) => {
    const entry = activeTimers.get(id);
    if (entry) {
      entry.cleared = true;
      activeTimers.delete(id);
    }
  };

  function flushTimers({ includeCleared = false } = {}) {
    const list = includeCleared
      ? allTimers.filter(t => !t.ran)
      : Array.from(activeTimers.values());
    for (const entry of list) {
      if (entry.ran) continue;
      if (!includeCleared && entry.cleared) continue;
      entry.ran = true;
      activeTimers.delete(entry.id);
      entry.cb();
    }
  }

  function getActiveTimers() {
    return Array.from(activeTimers.values());
  }

  // Track window event listeners added/removed by ScrollRevealComponent
  const windowListeners = [];
  const origAddEventListener = window.addEventListener.bind(window);
  const origRemoveEventListener = window.removeEventListener.bind(window);
  const normalizeCapture = (options) =>
    Boolean(typeof options === 'boolean' ? options : options && options.capture);

  window.addEventListener = (type, listener, options) => {
    windowListeners.push({ type, listener, capture: normalizeCapture(options) });
    return origAddEventListener(type, listener, options);
  };
  window.removeEventListener = (type, listener, options) => {
    const capture = normalizeCapture(options);
    const idx = windowListeners.findIndex(
      (entry) => entry.type === type && entry.listener === listener && entry.capture === capture
    );
    if (idx !== -1) {
      windowListeners.splice(idx, 1);
    }
    return origRemoveEventListener(type, listener, options);
  };

  function getWindowListeners(type) {
    return type ? windowListeners.filter((entry) => entry.type === type) : [...windowListeners];
  }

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

  return {
    window,
    document,
    component,
    hero,
    intro,
    work,
    footer,
    consentBanner,
    flushTimers,
    getActiveTimers,
    getWindowListeners,
    getActiveRafs:()=>[...pendingRafs.values()],
    flushRafs
  };
}

function dispatchKey(window, target, key) {
  const event = new window.KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true
  });
  target.dispatchEvent(event);
  return event;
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

function parseHex(hex) {
  const clean = hex.trim().replace(/^#/, '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function blendRgb(fg, bg, alpha) {
  return [
    fg[0] * alpha + bg[0] * (1 - alpha),
    fg[1] * alpha + bg[1] * (1 - alpha),
    fg[2] * alpha + bg[2] * (1 - alpha),
  ];
}

function relativeLuminance([r, g, b]) {
  const chan = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
}

function contrastRatioHex(fgHex, bgHex, opacity = 1) {
  const bg = parseHex(bgHex);
  const fg = opacity < 1 ? blendRgb(parseHex(fgHex), bg, opacity) : parseHex(fgHex);
  const l1 = Math.max(relativeLuminance(fg), relativeLuminance(bg));
  const l2 = Math.min(relativeLuminance(fg), relativeLuminance(bg));
  return (l1 + 0.05) / (l2 + 0.05);
}

function stripCssComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '');
}

function extractRuleBody(css, selector, { topLevel = false } = {}) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const prefix = topLevel ? '(?:^|\\n)' : '(?:^|\\n)\\s*';
  const m = css.match(new RegExp(`${prefix}${escaped}\\s*\\{([^}]*)\\}`));
  return m ? m[1] : '';
}

function extractMediaBlock(css, query) {
  const needle = `@media ${query}`;
  const idx = css.indexOf(needle);
  if (idx === -1) return '';
  const open = css.indexOf('{', idx);
  if (open === -1) return '';
  let depth = 1;
  let pos = open + 1;
  while (pos < css.length && depth > 0) {
    if (css[pos] === '{') depth += 1;
    else if (css[pos] === '}') depth -= 1;
    pos += 1;
  }
  return css.slice(open + 1, pos - 1);
}

test('scroll-reveal: .stepper-scroll-hint uses full opacity and semantic tokens in light and dark themes', () => {
  const css = stripCssComments(fs.readFileSync(path.join(root, 'css/components/scroll-reveal.css'), 'utf8'));

  const baseHint = extractRuleBody(css, '.stepper-scroll-hint', { topLevel: true });
  assert.ok(baseHint, '.stepper-scroll-hint rule must exist');
  assert.match(baseHint, /opacity:\s*1\s*;/);
  assert.match(baseHint, /color:\s*var\(--hud-label,\s*var\(--theme-text-secondary\)\)\s*;/);

  const finalHint = extractRuleBody(css, '.stepper-scroll-hint.is-final', { topLevel: true });
  assert.ok(finalHint, '.stepper-scroll-hint.is-final rule must exist');
  assert.match(finalHint, /opacity:\s*1\s*;/);
  assert.match(finalHint, /color:\s*var\(--theme-primary-hover,\s*var\(--primary-900\)\)\s*;/);

  const lightMedia = extractMediaBlock(css, '(prefers-color-scheme: light)');
  const lightMediaHint = extractRuleBody(lightMedia, '.stepper-scroll-hint');
  assert.match(lightMediaHint, /color:\s*var\(--hud-label\)\s*;/);

  const lightExplicitHint = extractRuleBody(css, 'html[data-theme="light"] .stepper-scroll-hint');
  assert.match(lightExplicitHint, /color:\s*var\(--hud-label\)\s*;/);

  const lightExplicitFinal = extractRuleBody(css, 'html[data-theme="light"] .stepper-scroll-hint.is-final');
  assert.match(lightExplicitFinal, /color:\s*var\(--theme-primary-hover,\s*var\(--primary-900\)\)\s*;/);

  const darkExplicitHint = extractRuleBody(css, 'html[data-theme="dark"] .stepper-scroll-hint');
  assert.match(darkExplicitHint, /color:\s*var\(--theme-text-secondary\)\s*;/);

  const darkExplicitFinal = extractRuleBody(css, 'html[data-theme="dark"] .stepper-scroll-hint.is-final');
  assert.match(darkExplicitFinal, /color:\s*var\(--accent-400\)\s*;/);

  // No scroll-hint rule should regress back to --primary-700
  const hintRules = [baseHint, finalHint, lightMediaHint, lightExplicitHint, lightExplicitFinal];
  for (const body of hintRules) {
    assert.doesNotMatch(body, /var\(--primary-700\)/);
  }
});

test('scroll-reveal: resolved scroll hint token pairs pass WCAG 2.2 AA (>= 4.5:1) in light and dark themes', () => {
  const themeCss = stripCssComments(fs.readFileSync(path.join(root, 'css/base/theme.css'), 'utf8'));
  const varsCss = stripCssComments(fs.readFileSync(path.join(root, 'css/base/variables.css'), 'utf8'));

  // Verify semantic mappings in theme.css
  assert.match(themeCss, /:root\s*\{[\s\S]*?--hud-label:\s*var\(--primary-800\)/);
  assert.match(themeCss, /:root\s*\{[\s\S]*?--theme-primary-hover:\s*var\(--primary-900\)/);
  assert.match(themeCss, /html\[data-theme="light"\]\s*\{[\s\S]*?--hud-label:\s*var\(--primary-800\)/);
  assert.match(themeCss, /html\[data-theme="light"\]\s*\{[\s\S]*?--theme-primary-hover:\s*var\(--primary-900\)/);
  assert.match(themeCss, /html\[data-theme="dark"\]\s*\{[\s\S]*?--theme-text-secondary:\s*var\(--neutral-300\)/);

  const primary800 = varsCss.match(/--primary-800:\s*(#[0-9a-fA-F]{3,6})/)?.[1];
  const primary900 = varsCss.match(/--primary-900:\s*(#[0-9a-fA-F]{3,6})/)?.[1];
  const neutral300 = varsCss.match(/--neutral-300:\s*(#[0-9a-fA-F]{3,6})/)?.[1];
  const accent400 = varsCss.match(/--accent-400:\s*(#[0-9a-fA-F]{3,6})/)?.[1];

  assert.ok(primary800 && primary900 && neutral300 && accent400, 'required base tokens must resolve');

  const lightInitial = contrastRatioHex(primary800, '#ffffff', 1);
  const lightFinal = contrastRatioHex(primary900, '#ffffff', 1);
  const lightInitialActive = contrastRatioHex(primary800, '#ffffff', 0.9);
  const lightFinalActive = contrastRatioHex(primary900, '#ffffff', 0.9);
  const darkInitial = contrastRatioHex(neutral300, '#000000', 1);
  const darkFinal = contrastRatioHex(accent400, '#000000', 1);

  assert.ok(lightInitial >= 4.5, `expected light initial contrast >= 4.5:1, got ${lightInitial.toFixed(2)}:1`);
  assert.ok(lightFinal >= 4.5, `expected light final contrast >= 4.5:1, got ${lightFinal.toFixed(2)}:1`);
  assert.ok(lightInitialActive >= 4.5, `expected light :active initial contrast >= 4.5:1, got ${lightInitialActive.toFixed(2)}:1`);
  assert.ok(lightFinalActive >= 4.5, `expected light :active final contrast >= 4.5:1, got ${lightFinalActive.toFixed(2)}:1`);
  assert.ok(darkInitial >= 4.5, `expected dark initial contrast >= 4.5:1, got ${darkInitial.toFixed(2)}:1`);
  assert.ok(darkFinal >= 4.5, `expected dark final contrast >= 4.5:1, got ${darkFinal.toFixed(2)}:1`);
});

test('scroll-reveal: handleKeyboard ignores navigation keys inside inputs, textareas, selects, contenteditable, and open dialogs', () => {
  const { window, document, component } = setupScrollReveal();
  component.lastStepTime = 0;

  const formHost = document.createElement('div');
  formHost.innerHTML = `
    <input id="searchInput" type="text" />
    <textarea id="bioInput"></textarea>
    <select id="topicSelect"><option value="a">A</option></select>
    <div id="editableBox" contenteditable="true"><span id="editableChild">Hi</span></div>
    <div id="commandDeck" role="dialog" aria-modal="true">
      <input id="deckInput" type="text" />
      <button id="deckBtn" type="button">Run</button>
    </div>
    <dialog id="nativeDialog" open><button id="dialogBtn" type="button">Close</button></dialog>
  `;
  document.body.appendChild(formHost);

  const targets = [
    document.getElementById('searchInput'),
    document.getElementById('bioInput'),
    document.getElementById('topicSelect'),
    document.getElementById('editableBox'),
    document.getElementById('editableChild'),
    document.getElementById('deckInput'),
    document.getElementById('deckBtn'),
    document.getElementById('dialogBtn')
  ];
  const keys = [' ', 'ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End'];

  for (const target of targets) {
    for (const key of keys) {
      const ev = dispatchKey(window, target, key);
      assert.equal(
        ev.defaultPrevented,
        false,
        `key "${key}" on #${target.id} should not call preventDefault()`
      );
      assert.equal(component.currentIndex, 0, `key "${key}" on #${target.id} should not step hero`);
    }
  }
});

test('scroll-reveal: handleKeyboard handles non-element targets and detached instances safely', () => {
  const { component } = setupScrollReveal();
  component.lastStepTime = 0;

  let prevented = false;
  assert.doesNotThrow(() => {
    component.handleKeyboard({
      key: 'ArrowDown',
      target: { notAnElement: true },
      preventDefault() {
        prevented = true;
      }
    });
  });
  assert.equal(prevented, true, 'non-element target still allows normal hero keyboard stepping');
  assert.equal(component.currentIndex, 1);

  component.destroy();
  assert.doesNotThrow(() => {
    component.handleKeyboard({
      key: 'ArrowDown',
      target: null,
      preventDefault() {}
    });
  }, 'detached instance should fail safely in handleKeyboard()');
});

test('scroll-reveal: destroy during releaseToTarget fade cancels timers and throws no TypeError', () => {
  const { component, work, flushTimers, getActiveTimers } = setupScrollReveal();
  const container = component.container;
  let scrolledIntoView = false;
  work.scrollIntoView = () => {
    scrolledIntoView = true;
  };

  component.releaseToTarget(work);
  assert.equal(component._releasing, true);
  assert.ok(getActiveTimers().some((t) => t.ms === 350), 'releaseToTarget should schedule 350ms fade timer');

  component.destroy();

  assert.equal(
    getActiveTimers().filter((t) => t.ms === 350 || t.ms === 500).length,
    0,
    'destroy() should cancel pending initial-load and releaseToTarget timers'
  );
  assert.doesNotThrow(() => {
    flushTimers({ includeCleared: true });
  }, 'firing pending/captured timers after destroy() must not throw TypeError');
  assert.equal(container.classList.contains('released'), false, 'detached container must not be mutated after destroy()');
  assert.equal(scrolledIntoView, false, 'target scrollIntoView must not run after destroy()');
});

test('scroll-reveal: destroy during stepDown fade cancels timers and throws no TypeError', () => {
  const { component, flushTimers, getActiveTimers } = setupScrollReveal();
  const container = component.container;

  // Move to final item and trigger fade release
  component.currentIndex = component.items.length - 1;
  component.stepDown();
  assert.equal(component._releasing, true);
  assert.ok(getActiveTimers().some((t) => t.ms === 420), 'stepDown fade release should schedule 420ms timer');

  component.destroy();

  assert.equal(
    getActiveTimers().filter((t) => t.ms === 420 || t.ms === 500).length,
    0,
    'destroy() should cancel pending initial-load and stepDown fade timers'
  );
  assert.doesNotThrow(() => {
    flushTimers({ includeCleared: true });
  }, 'firing pending/captured timers after destroy() must not throw TypeError');
  assert.equal(container.classList.contains('released'), false, 'detached container must not be mutated after destroy()');
});

test('scroll-reveal: destroy during PixelSwap release guards onComplete callback', () => {
  let capturedOnComplete = null;
  const pixelSwap = {
    dissolve(_el, opts) {
      capturedOnComplete = opts.onComplete;
    },
    reveal() {}
  };
  const { component, work } = setupScrollReveal({ pixelSwap });
  const container = component.container;
  let scrolledIntoView = false;
  work.scrollIntoView = () => {
    scrolledIntoView = true;
  };

  component.releaseToTarget(work);
  assert.equal(typeof capturedOnComplete, 'function', 'PixelSwap.dissolve should receive onComplete');

  component.destroy();

  assert.doesNotThrow(() => {
    capturedOnComplete();
  }, 'PixelSwap onComplete firing after destroy() must not throw TypeError');
  assert.equal(container.classList.contains('released'), false, 'detached container must not be mutated');
  assert.equal(scrolledIntoView, false, 'onFinish must not run after destroy()');
});

test('scroll-reveal: destroy removes window hashchange, resize, and scroll listeners', () => {
  const { component, getWindowListeners } = setupScrollReveal();

  assert.equal(getWindowListeners('hashchange').length, 1, 'hashchange listener should be registered');
  assert.equal(getWindowListeners('resize').length, 2, 'both resize listeners should be registered');
  assert.equal(getWindowListeners('scroll').length, 1, 'scroll trigger listener should be registered');

  component.destroy();

  assert.equal(getWindowListeners('hashchange').length, 0, 'destroy() must remove window hashchange listener');
  assert.equal(getWindowListeners('resize').length, 0, 'destroy() must remove all window resize listeners');
  assert.equal(getWindowListeners('scroll').length, 0, 'destroy() must remove window scroll listener');
});

test('scroll-reveal: keyboard stepping, armed release on last item, and releaseToTarget behavior', () => {
  const { window, document, component, work, flushTimers } = setupScrollReveal();
  const container = component.container;

  // Flush initial load timer so item 0 is revealed
  flushTimers();
  assert.equal(component.currentIndex, 0);
  assert.equal(component.items[0].classList.contains('active'), true);

  // Step down with ArrowDown: 0 -> 1
  component.lastStepTime = 0;
  const downEv = dispatchKey(window, document.body, 'ArrowDown');
  assert.equal(downEv.defaultPrevented, true);
  assert.equal(component.currentIndex, 1);
  assert.equal(component.items[1].classList.contains('active'), true);
  flushTimers(); // clear cooldown locks

  // Step up with ArrowUp: 1 -> 0
  component.lastStepTime = 0;
  const upEv = dispatchKey(window, document.body, 'ArrowUp');
  assert.equal(upEv.defaultPrevented, true);
  assert.equal(component.currentIndex, 0);
  flushTimers();

  // Step down with Space: 0 -> 1 (last item)
  component.lastStepTime = 0;
  const spaceEv = dispatchKey(window, document.body, ' ');
  assert.equal(spaceEv.defaultPrevented, true);
  assert.equal(component.currentIndex, 1);
  flushTimers();

  // At last item: first Space arms release without releasing
  component.lastStepTime = 0;
  const armEv = dispatchKey(window, document.body, ' ');
  assert.equal(armEv.defaultPrevented, true);
  assert.equal(component.releaseArmed, true);
  assert.equal(container.classList.contains('release-armed'), true);
  assert.equal(component.hasReleased, false);

  // Disarm timer (900ms) disarms armed state if no second press arrives
  flushTimers();
  assert.equal(component.releaseArmed, false);
  assert.equal(container.classList.contains('release-armed'), false);

  // Arm again, then press ArrowDown to release
  component.lastStepTime = 0;
  dispatchKey(window, document.body, 'ArrowDown');
  assert.equal(component.releaseArmed, true);

  component.lastStepTime = 0;
  dispatchKey(window, document.body, 'ArrowDown');
  assert.equal(component._releasing, true);
  flushTimers(); // finish 420ms fade release

  assert.equal(component._releasing, false);
  assert.equal(component.hasReleased, true);
  assert.equal(container.classList.contains('released'), true);
  assert.equal(container.style.display, 'none');
  assert.equal(component._scrollLocked, false);

  // releaseToTarget() on a fresh instance releases and scrolls target into view
  const second = setupScrollReveal();
  let scrollCalls = 0;
  second.work.scrollIntoView = () => {
    scrollCalls += 1;
  };
  second.component.releaseToTarget(second.work);
  second.flushTimers(); // 350ms fade timer -> schedules 50ms scrollIntoView timer
  second.flushTimers(); // 50ms scrollIntoView timer

  assert.equal(second.component.hasReleased, true);
  assert.equal(second.component._scrollLocked, false);
  assert.equal(scrollCalls, 1, 'releaseToTarget should scroll target into view after release');
});


test('independent: preserve native keyboard controls, modified/default-prevented keys and Tab/Escape during release', () => {
  const {window,document,component}=setupScrollReveal();component.lastStepTime=0;
  const host=document.createElement('div');host.innerHTML='<button id="native">Native <span>label</span></button><a href="#work" id="link">Work</a><summary id="summary">Summary</summary><div role="switch" tabindex="0" id="switch">Switch</div><div contenteditable="plaintext-only" id="edit">Edit</div>';
  document.body.appendChild(host);
  const targets=[...host.children,host.querySelector('span'),component.stepperDots[1],component.stepperHint].filter(Boolean);
  for(const el of targets){const ev=dispatchKey(window,el,' ');assert.equal(ev.defaultPrevented,false,`native Space preserved for ${el.id||el.className}`);assert.equal(component.currentIndex,0);}
  for(const key of ['Home','End','ArrowUp','ArrowDown']){const ev=new window.KeyboardEvent('keydown',{key,ctrlKey:true,bubbles:true,cancelable:true});document.body.dispatchEvent(ev);assert.equal(ev.defaultPrevented,false,`modified ${key} preserved`);assert.equal(component.currentIndex,0);}
  const consumed=new window.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true});consumed.preventDefault();document.body.dispatchEvent(consumed);assert.equal(component.currentIndex,0,'prior handler owns prevented event');
  component._releasing=true;
  for(const key of ['Tab','Escape','Enter','a'])assert.equal(dispatchKey(window,document.body,key).defaultPrevented,false,`${key} not a step command during release`);
  assert.equal(dispatchKey(window,document.body,'ArrowDown').defaultPrevented,true,'owned key still held during release');
  component.destroy();
});

test('independent: queued scroll RAF and direction timeout are owned and cleared on destroy', () => {
  const x=setupScrollReveal();x.flushTimers();x.flushRafs();
  Object.defineProperty(x.window,'scrollY',{value:200,writable:true,configurable:true});x.component.hasScrolledAway=true;
  x.window.dispatchEvent(new x.window.Event('scroll'));assert.ok(x.getActiveRafs().length>0,'actual scroll RAF queued');x.flushRafs();
  assert.ok(x.getActiveTimers().some(t=>t.ms===150),'actual scroll-direction timer queued');
  x.window.scrollY=210;x.window.dispatchEvent(new x.window.Event('scroll'));assert.ok(x.getActiveRafs().length>0,'next scroll RAF queued');
  x.component.destroy();assert.equal(x.getActiveRafs().length,0,'destroy clears queued scroll RAF');assert.equal(x.getActiveTimers().filter(t=>t.ms===150).length,0,'destroy clears direction timer');
  assert.doesNotThrow(()=>{x.flushRafs({includeCleared:true});x.flushTimers({includeCleared:true});},'callbacks already dequeued cannot access destroyed container');
});

test('independent: hide-item timeout and stepper fade frame cannot mutate destroyed DOM',()=>{
  const x=setupScrollReveal();x.flushTimers();x.flushRafs();const item=x.component.items[0],stepper=x.component.stepperWrapper;
  x.component.hideItem(item);assert.ok(x.getActiveTimers().some(t=>t.ms===400),'deferred item hide exists');
  x.component.showStepper(true);assert.ok(x.getActiveRafs().length>0,'stepper fade queued');x.component.destroy();
  const oldItem=item.outerHTML,oldStepper=stepper.outerHTML;
  assert.equal(x.getActiveTimers().filter(t=>t.ms===400).length,0,'hide timer cleared');assert.equal(x.getActiveRafs().length,0,'fade frame cleared');
  x.flushTimers({includeCleared:true});x.flushRafs({includeCleared:true});assert.equal(item.outerHTML,oldItem);assert.equal(stepper.outerHTML,oldStepper);
});
