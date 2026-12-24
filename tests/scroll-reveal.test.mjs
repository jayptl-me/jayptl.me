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
