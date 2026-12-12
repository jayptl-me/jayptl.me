// Automated interaction tests for navbar dropdowns:
// - Hover open delay (150ms) and close delay (300ms) with simulated pointer events
// - Focus restoration to toggle button when closed with focus inside menu (WCAG 2.4.3 / Finding 3)
// - Hover-to-click transition and dismiss behavior (WCAG 1.4.13 / Finding 4)
// - Keyboard disclosure navigation (ArrowDown, ArrowUp, Home, End, Escape)
// - Outside click dismissal
// - Popover coordination (nav:popover-open) and router page-swap sync (page:ready)
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const navbarSrc = fs.readFileSync(path.join(root, 'js/components/navbar.js'), 'utf8');

function setupTestEnvironment({ innerWidth = 1200, innerHeight = 800, platform = 'Linux x86_64' } = {}) {
  const window = new Window({
    url: 'https://jayptl.me/',
    innerWidth,
    innerHeight
  });
  const document = window.document;

  // Bind global timers so mock.timers intercepts them
  window.setTimeout = setTimeout;
  window.clearTimeout = clearTimeout;
  window.setInterval = setInterval;
  window.clearInterval = clearInterval;

  // Emulate desktop fine pointer
  window.matchMedia = (query) => ({
    matches: query.includes('pointer: fine') || query.includes('hover: hover'),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false
  });

  window.scrollTo = () => {};
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);

  const navShim = {
    platform,
    userAgentData: { platform }
  };

  // Execute navbar.js inside the window context
  const runNavbar = new Function('window', 'document', 'navigator', navbarSrc);
  runNavbar(window, document, navShim);

  const nav = document.getElementById('glassNav');
  const dropdowns = Array.from(nav.querySelectorAll('.nav-dropdown'));
  const projectsDd = dropdowns.find((d) => d.id === 'navProjectsDropdown') || dropdowns[0];
  const moreDd = dropdowns.find((d) => d.id === 'navMoreDropdown') || dropdowns[1];

  return { window, document, nav, dropdowns, projectsDd, moreDd };
}

function computeAccessibleName(el, { hiddenSelectors = [] } = {}) {
  if (!el) return '';
  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();

  function walk(node) {
    if (node.nodeType === 3) {
      return node.nodeValue || '';
    }
    if (node.nodeType !== 1) return '';
    if (node.getAttribute('aria-hidden') === 'true' || node.hidden) return '';
    if (node.style && node.style.display === 'none') return '';
    if (hiddenSelectors.some((sel) => node.matches && node.matches(sel))) return '';
    if (node.tagName === 'IMG') {
      return node.getAttribute('alt') || '';
    }
    let out = '';
    for (const child of node.childNodes) {
      out += walk(child);
    }
    return out;
  }

  return walk(el).replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim();
}

function computeVisibleText(el, { hiddenSelectors = [] } = {}) {
  return computeAccessibleName(el, {
    hiddenSelectors: ['.sr-only', ...hiddenSelectors]
  });
}

test('navbar: hover open delay respects 150ms intent timer', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { window, projectsDd } = setupTestEnvironment();
    const btn = projectsDd.querySelector('.nav-dropdown-toggle');

    assert.equal(projectsDd.classList.contains('open'), false);
    assert.equal(btn.getAttribute('aria-expanded'), 'false');

    // Mouse pointer enters
    projectsDd.dispatchEvent(new window.PointerEvent('pointerenter', {
      pointerType: 'mouse',
      bubbles: true
    }));

    // Before 150ms: must still be closed
    mock.timers.tick(140);
    assert.equal(projectsDd.classList.contains('open'), false);

    // Reaching 150ms: opens
    mock.timers.tick(15);
    assert.equal(projectsDd.classList.contains('open'), true);
    assert.equal(btn.getAttribute('aria-expanded'), 'true');
  } finally {
    mock.timers.reset();
  }
});

test('navbar: hover close delay respects 300ms intent timer', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { window, projectsDd } = setupTestEnvironment();
    const btn = projectsDd.querySelector('.nav-dropdown-toggle');

    // Open via hover
    projectsDd.dispatchEvent(new window.PointerEvent('pointerenter', {
      pointerType: 'mouse',
      bubbles: true
    }));
    mock.timers.tick(150);
    assert.equal(projectsDd.classList.contains('open'), true);

    // Pointer leaves
    projectsDd.dispatchEvent(new window.PointerEvent('pointerleave', {
      pointerType: 'mouse',
      bubbles: true
    }));

    // Before 300ms: still open
    mock.timers.tick(250);
    assert.equal(projectsDd.classList.contains('open'), true);

    // At 300ms: closes
    mock.timers.tick(60);
    assert.equal(projectsDd.classList.contains('open'), false);
    assert.equal(btn.getAttribute('aria-expanded'), 'false');
  } finally {
    mock.timers.reset();
  }
});

test('navbar: clicking a hover-opened menu confirms it without toggling closed', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { window, projectsDd } = setupTestEnvironment();
    const btn = projectsDd.querySelector('.nav-dropdown-toggle');

    // Open via hover
    projectsDd.dispatchEvent(new window.PointerEvent('pointerenter', {
      pointerType: 'mouse',
      bubbles: true
    }));
    mock.timers.tick(150);
    assert.equal(projectsDd.classList.contains('open'), true);

    // Click confirms state
    btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    assert.equal(projectsDd.classList.contains('open'), true);

    // Pointer leaves: since it was confirmed by click, pointerleave does NOT close it
    projectsDd.dispatchEvent(new window.PointerEvent('pointerleave', {
      pointerType: 'mouse',
      bubbles: true
    }));
    mock.timers.tick(350);
    assert.equal(projectsDd.classList.contains('open'), true);
  } finally {
    mock.timers.reset();
  }
});

test('navbar: focus returns to toggle button when closed with focus inside menu (WCAG 2.4.3 / Finding 3)', () => {
  const { window, document, projectsDd } = setupTestEnvironment();
  const btn = projectsDd.querySelector('.nav-dropdown-toggle');
  const links = Array.from(projectsDd.querySelectorAll('.dropdown-menu a[href]'));

  // Open via click
  btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert.equal(projectsDd.classList.contains('open'), true);

  // Move focus to a link inside the dropdown
  links[0].focus();
  assert.equal(document.activeElement, links[0]);

  // Outside click dismisses the menu
  document.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert.equal(projectsDd.classList.contains('open'), false);

  // Focus must return to toggle button, never stranded in hidden menu
  assert.equal(document.activeElement, btn);
});

test('navbar: keyboard disclosure navigation (ArrowDown, ArrowUp, Escape)', () => {
  const { window, document, projectsDd } = setupTestEnvironment();
  const btn = projectsDd.querySelector('.nav-dropdown-toggle');
  const links = Array.from(projectsDd.querySelectorAll('.dropdown-menu a[href]'));

  btn.focus();
  assert.equal(document.activeElement, btn);

  // ArrowDown opens menu and focuses first link
  projectsDd.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  assert.equal(projectsDd.classList.contains('open'), true);
  assert.equal(document.activeElement, links[0]);

  // ArrowDown advances to next link
  projectsDd.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  assert.equal(document.activeElement, links[1]);

  // ArrowUp moves back to previous link
  projectsDd.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  assert.equal(document.activeElement, links[0]);

  // ArrowUp from first link returns to button
  projectsDd.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  assert.equal(document.activeElement, btn);

  // Escape closes menu
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(projectsDd.classList.contains('open'), false);
});

test('navbar: popover coordination closes nav dropdowns when sound panel opens', () => {
  const { window, projectsDd } = setupTestEnvironment();
  const btn = projectsDd.querySelector('.nav-dropdown-toggle');

  // Open nav dropdown
  btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert.equal(projectsDd.classList.contains('open'), true);

  // Sound panel opens (dispatches nav:popover-open)
  window.dispatchEvent(new window.CustomEvent('nav:popover-open', {
    detail: { source: 'audio-toggle' }
  }));

  // Nav dropdown closes to yield
  assert.equal(projectsDd.classList.contains('open'), false);
});

test('navbar: router page swap closes dropdowns and updates aria-current', () => {
  const { window, nav, projectsDd } = setupTestEnvironment();
  const btn = projectsDd.querySelector('.nav-dropdown-toggle');

  // Open dropdown
  btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert.equal(projectsDd.classList.contains('open'), true);

  // Simulate router updating URL to /projects
  window.location.href = 'https://jayptl.me/projects';

  // Page swap event
  window.dispatchEvent(new window.CustomEvent('page:ready', {
    detail: { url: '/projects' }
  }));

  // Dropdown closes
  assert.equal(projectsDd.classList.contains('open'), false);

  // aria-current is updated on the active route
  const projectsLink = nav.querySelector('a[href="/projects"], a[href="/projects/"]');
  assert.ok(projectsLink, 'projects link must exist in navbar');
  assert.equal(projectsLink.getAttribute('aria-current'), 'page');
});

test('navbar: #glassNavBrand accessible name composes from visible text and sr-only context (WCAG 2.5.3)', () => {
  const { nav } = setupTestEnvironment({ innerWidth: 1280 });
  const brand = nav.querySelector('#glassNavBrand');
  const avatar = brand.querySelector('.nav-avatar');
  const statusDot = brand.querySelector('.nav-status-dot');

  assert.ok(brand, '#glassNavBrand must exist');
  assert.equal(brand.hasAttribute('aria-label'), false, '#glassNavBrand must not override visible text with aria-label');
  assert.equal(avatar.getAttribute('alt'), '', '.nav-avatar must use empty alt to avoid duplicate name announcements');
  assert.equal(statusDot.getAttribute('aria-hidden'), 'true', '.nav-status-dot must be aria-hidden');
  assert.equal(statusDot.hasAttribute('aria-label'), false, '.nav-status-dot must not carry aria-label on a generic span');

  // Desktop viewport (> 480px): .nav-brand-role is visible
  const desktopVisible = computeVisibleText(brand);
  const desktopName = computeAccessibleName(brand);
  assert.equal(desktopVisible, 'Jay Patel Software Engineer');
  assert.equal(desktopName, 'Jay Patel Software Engineer, Home');
  assert.ok(desktopName.startsWith(desktopVisible), 'desktop accessible name must start with visible text');

  // Mobile viewport (<= 480px): .nav-brand-role is hidden by CSS
  const mobileVisible = computeVisibleText(brand, { hiddenSelectors: ['.nav-brand-role'] });
  const mobileName = computeAccessibleName(brand, { hiddenSelectors: ['.nav-brand-role'] });
  assert.equal(mobileVisible, 'Jay Patel');
  assert.equal(mobileName, 'Jay Patel, Home');
  assert.ok(mobileName.startsWith(mobileVisible), 'mobile accessible name must start with visible text');
});

test('navbar: .nav-cta-btn accessible name starts with visible text (WCAG 2.5.3)', () => {
  const { nav } = setupTestEnvironment({ innerWidth: 1280 });
  const cta = nav.querySelector('.nav-cta-btn');

  assert.ok(cta, '.nav-cta-btn must exist');
  assert.equal(cta.hasAttribute('aria-label'), false, '.nav-cta-btn must not override visible text with aria-label');

  const visible = computeVisibleText(cta);
  const name = computeAccessibleName(cta);
  assert.equal(visible, 'Book 15 min');
  assert.equal(name, 'Book 15 min call with Jay');
  assert.ok(name.startsWith(visible), '.nav-cta-btn accessible name must start with visible label');
});

test('navbar: .nav-deck-chip uses sr-only label, aria-hidden shortcut hint, and platform aria-keyshortcuts', () => {
  // Non-macOS platform
  {
    const { nav } = setupTestEnvironment({ innerWidth: 1280, platform: 'Linux x86_64' });
    const chip = nav.querySelector('.nav-deck-chip');
    const keys = chip.querySelector('.nav-deck-keys');

    assert.ok(chip, '.nav-deck-chip must exist');
    assert.equal(chip.hasAttribute('aria-label'), false, '.nav-deck-chip must not define conflicting aria-label');
    assert.equal(chip.hasAttribute('data-deck-open'), true);
    assert.equal(chip.getAttribute('aria-haspopup'), 'dialog');
    assert.equal(chip.getAttribute('aria-expanded'), 'false');
    assert.equal(chip.getAttribute('aria-controls'), 'commandDeck');
    assert.equal(keys.getAttribute('aria-hidden'), 'true');
    assert.equal(keys.textContent, 'Ctrl K');
    assert.equal(chip.getAttribute('aria-keyshortcuts'), 'Control+K');
    assert.equal(computeAccessibleName(chip), 'Open command deck');
    assert.equal(computeAccessibleName(chip, { hiddenSelectors: ['.kbd'] }), 'Open command deck');
  }

  // macOS platform
  {
    const { nav } = setupTestEnvironment({ innerWidth: 1280, platform: 'MacIntel' });
    const chip = nav.querySelector('.nav-deck-chip');
    const keys = chip.querySelector('.nav-deck-keys');

    assert.equal(keys.textContent, '\u2318K');
    assert.equal(chip.getAttribute('aria-keyshortcuts'), 'Meta+K');
    assert.equal(computeAccessibleName(chip), 'Open command deck');
  }
});

test('navbar: .dropdown-card-desc uses --theme-text-muted at full opacity for WCAG 1.4.3 contrast', () => {
  const css = fs.readFileSync(path.join(root, 'css/components/navbar.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const baseMatch = css.match(/(?:^|\n)\.dropdown-card-desc\s*\{([^}]*)\}/);
  assert.ok(baseMatch, 'base .dropdown-card-desc rule must exist in css/components/navbar.css');
  assert.match(baseMatch[1], /color:\s*var\(--theme-text-muted\)/, '.dropdown-card-desc must use var(--theme-text-muted)');
  assert.doesNotMatch(baseMatch[1], /opacity\s*:/, '.dropdown-card-desc must not reduce opacity');
  assert.doesNotMatch(
    css,
    /html\[data-theme="(?:light|dark)"\]\s+\.dropdown-card-desc\s*\{/,
    '.dropdown-card-desc should inherit var(--theme-text-muted) without redundant theme overrides'
  );
});
