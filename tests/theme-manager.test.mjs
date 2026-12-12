import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAIN_SRC = fs.readFileSync(path.join(root, 'js/main.js'), 'utf8');
const THEME_TOGGLE_SRC = fs.readFileSync(path.join(root, 'js/components/theme-toggle.js'), 'utf8');
const SOUND_MANAGER_SRC = fs.readFileSync(path.join(root, 'js/components/sound-manager.js'), 'utf8');

function createEnv(opts = {}) {
  const {
    osDark = false,
    reduceMotion = false,
    stored = null,
    cookie = '',
    initialAttr = null,
    withViewTransition = false,
    html = '<button class="theme-toggle" type="button">Theme</button>'
  } = opts;

  const window = new Window({ url: 'https://jayptl.me/pages/about.html', innerWidth: 1280, innerHeight: 800 });
  const document = window.document;
  document.documentElement.className = 'no-js';
  if (initialAttr) {
    document.documentElement.setAttribute('data-theme', initialAttr);
  }
  document.body.innerHTML = html;

  if (stored !== null) {
    window.localStorage.setItem('user-theme-preference', stored);
  }

  let cookieJar = cookie;
  const cookieWrites = [];
  Object.defineProperty(document, 'cookie', {
    configurable: true,
    get() {
      return cookieJar;
    },
    set(val) {
      cookieWrites.push(String(val));
      const pair = String(val).split(';')[0];
      const eq = pair.indexOf('=');
      if (eq < 0) return;
      const key = pair.slice(0, eq).trim();
      const entries = cookieJar
        ? cookieJar.split('; ').filter((row) => row && !row.startsWith(`${key}=`))
        : [];
      entries.push(pair);
      cookieJar = entries.join('; ');
    }
  });

  let darkMatches = osDark;
  const darkListeners = [];
  window.matchMedia = (query) => {
    if (query.includes('prefers-color-scheme: dark')) {
      return {
        get matches() { return darkMatches; },
        media: query,
        onchange: null,
        addEventListener(type, fn) {
          if (type === 'change') darkListeners.push(fn);
        },
        removeEventListener(type, fn) {
          const idx = darkListeners.indexOf(fn);
          if (idx >= 0) darkListeners.splice(idx, 1);
        },
        addListener(fn) { darkListeners.push(fn); },
        removeListener(fn) {
          const idx = darkListeners.indexOf(fn);
          if (idx >= 0) darkListeners.splice(idx, 1);
        }
      };
    }
    if (query.includes('prefers-reduced-motion')) {
      return {
        matches: reduceMotion,
        media: query,
        addEventListener() {},
        removeEventListener() {}
      };
    }
    return {
      matches: false,
      media: query,
      addEventListener() {},
      removeEventListener() {}
    };
  };

  let viewTransitionCalls = 0;
  if (withViewTransition) {
    document.documentElement.animate = () => ({});
    document.startViewTransition = (cb) => {
      viewTransitionCalls++;
      cb();
      return {
        ready: Promise.resolve(),
        finished: Promise.resolve()
      };
    };
  }

  const run = (src) => {
    const fn = new Function(
      'window', 'document', 'localStorage', 'CustomEvent', 'Event', 'setTimeout', 'clearTimeout', 'console',
      src
    );
    fn(window, document, window.localStorage, window.CustomEvent, window.Event, setTimeout, clearTimeout, console);
  };

  const ready = () => document.dispatchEvent(new window.Event('DOMContentLoaded'));
  const triggerSystemTheme = (isDark) => {
    darkMatches = isDark;
    for (const fn of darkListeners) {
      fn({ matches: isDark });
    }
  };

  return {
    window,
    document,
    run,
    ready,
    cookieWrites,
    triggerSystemTheme,
    getViewTransitionCalls: () => viewTransitionCalls,
    close: () => window.close()
  };
}

test('theme manager ownership: main.js has no ThemeManager and theme-toggle.js has no fallback manager', () => {
  assert.doesNotMatch(MAIN_SRC, /\bclass\s+ThemeManager\b/);
  assert.doesNotMatch(MAIN_SRC, /window\.themeManager\s*=/);
  assert.doesNotMatch(THEME_TOGGLE_SRC, /\bcreateFallbackManager\b/);
  assert.match(THEME_TOGGLE_SRC, /\bclass\s+ThemeManager\b/);
  assert.match(THEME_TOGGLE_SRC, /window\.themeManager\s*=\s*new\s+ThemeManager\(\)/);
});

test('theme manager init: instantiates before DOMContentLoaded with { animate: false }', (t) => {
  const env = createEnv({ osDark: true, withViewTransition: true });
  t.after(() => env.close());

  env.run(THEME_TOGGLE_SRC);

  assert.ok(env.window.themeManager, 'window.themeManager is set before DOMContentLoaded');
  assert.equal(env.window.themeToggleComponent, undefined, 'ThemeToggle waits for DOMContentLoaded');
  assert.equal(env.getViewTransitionCalls(), 0, 'initial load never triggers startViewTransition');
  assert.equal(env.window.themeManager.userPreference, null);
  assert.equal(env.window.themeManager.getCurrentTheme(), 'dark');
  assert.equal(env.document.documentElement.getAttribute('data-theme'), 'dark');
  assert.equal(env.document.documentElement.style.colorScheme, 'dark');
  assert.ok(env.document.documentElement.classList.contains('js'));
  assert.ok(!env.document.documentElement.classList.contains('no-js'));
});

test('theme manager toggle: updates userPreference, storage, cookie, aria-pressed, and animates', (t) => {
  const env = createEnv({ osDark: false, withViewTransition: true });
  t.after(() => env.close());

  env.run(THEME_TOGGLE_SRC);
  env.ready();

  const btn = env.document.querySelector('.theme-toggle');
  assert.equal(btn.getAttribute('aria-pressed'), 'false');
  assert.equal(env.window.themeManager.userPreference, null);

  const next = env.window.themeManager.toggleTheme({ origin: { x: 100, y: 50 } });
  assert.equal(next, 'dark');
  assert.equal(env.window.themeManager.userPreference, 'dark');
  assert.equal(env.window.themeManager.getCurrentTheme(), 'dark');
  assert.equal(env.window.localStorage.getItem('user-theme-preference'), 'dark');
  assert.ok(
    env.cookieWrites.includes('preferred-theme=dark;path=/;max-age=31536000;SameSite=Lax'),
    'writes preferred-theme cookie with required attributes'
  );
  assert.equal(btn.getAttribute('aria-pressed'), 'true');
  assert.equal(env.getViewTransitionCalls(), 1, 'toggleTheme triggers startViewTransition');

  const second = env.window.themeManager.toggleTheme();
  assert.equal(second, 'light');
  assert.equal(env.window.themeManager.userPreference, 'light');
  assert.equal(env.window.localStorage.getItem('user-theme-preference'), 'light');
  assert.ok(
    env.cookieWrites.includes('preferred-theme=light;path=/;max-age=31536000;SameSite=Lax'),
    'updates preferred-theme cookie on second toggle'
  );
  assert.equal(btn.getAttribute('aria-pressed'), 'false');
  assert.equal(env.getViewTransitionCalls(), 2);

  // Invalid values are ignored by setThemePreference
  env.window.themeManager.setThemePreference('sepia');
  assert.equal(env.window.themeManager.userPreference, 'light');
  assert.equal(env.window.localStorage.getItem('user-theme-preference'), 'light');
});

test('theme manager migration: migrates valid preferred-theme cookie into localStorage', (t) => {
  const env = createEnv({ osDark: false, cookie: 'a=1; preferred-theme=dark' });
  t.after(() => env.close());

  env.run(THEME_TOGGLE_SRC);

  assert.equal(env.window.themeManager.userPreference, 'dark');
  assert.equal(env.window.themeManager.getCurrentTheme(), 'dark');
  assert.equal(env.window.localStorage.getItem('user-theme-preference'), 'dark');
  assert.equal(env.document.documentElement.getAttribute('data-theme'), 'dark');
});

test('theme manager precedence: localStorage wins over preferred-theme cookie', (t) => {
  const env = createEnv({ osDark: true, stored: 'light', cookie: 'preferred-theme=dark' });
  t.after(() => env.close());

  env.run(THEME_TOGGLE_SRC);

  assert.equal(env.window.themeManager.userPreference, 'light');
  assert.equal(env.window.themeManager.getCurrentTheme(), 'light');
});

test('theme manager system preference: follows prefers-color-scheme only when userPreference is null', (t) => {
  const env = createEnv({ osDark: false });
  t.after(() => env.close());

  env.run(THEME_TOGGLE_SRC);
  assert.equal(env.window.themeManager.userPreference, null);
  assert.equal(env.window.themeManager.getCurrentTheme(), 'light');

  env.triggerSystemTheme(true);
  assert.equal(env.window.themeManager.getCurrentTheme(), 'dark');
  assert.equal(env.window.themeManager.userPreference, null);

  // Explicit user choice locks out future OS scheme changes
  env.window.themeManager.setThemePreference('light');
  env.window.themeManager.applyTheme('light', { animate: false });
  assert.equal(env.window.themeManager.userPreference, 'light');

  env.triggerSystemTheme(true);
  assert.equal(env.window.themeManager.getCurrentTheme(), 'light');
});

test('sound manager integration: reads window.themeManager.userPreference without js/main.js', (t) => {
  const env = createEnv({ osDark: false });
  t.after(() => env.close());

  env.run(THEME_TOGGLE_SRC);
  env.run(SOUND_MANAGER_SRC);
  env.ready();

  assert.ok(env.window.SoundManager, 'SoundManager initialized');
  assert.equal(env.window.SoundManager.currentTheme(), 'light');

  // Simulate view-transition frame lag: userPreference updates before data-theme
  env.window.themeManager.setThemePreference('dark');
  assert.equal(env.document.documentElement.getAttribute('data-theme'), 'light');
  assert.equal(env.window.SoundManager.currentTheme(), 'dark');
});
