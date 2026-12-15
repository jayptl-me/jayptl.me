import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

const readSource = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function createEnv(options = {}) {
  const {
    url = 'https://jayptl.me/',
    body = '<main><h1>Home</h1><button data-deck-open data-deck-query="projects"><span data-deck-keys></span></button><button id="privacySettingsBtn">Privacy</button></main>',
    finePointer = true,
    reducedMotion = false,
    touch = false,
    platform = 'MacIntel',
    localStorageInit = {},
    cookie = '',
    autoExecute = true
  } = options;

  const window = new Window({ url });
  const document = window.document;
  document.body.innerHTML = body;

  if (touch) {
    Object.defineProperty(window, 'ontouchstart', { value: () => {}, configurable: true });
    Object.defineProperty(window.navigator, 'maxTouchPoints', { value: 5, configurable: true });
  } else {
    try { delete window.ontouchstart; } catch { /* noop */ }
    Object.defineProperty(window.navigator, 'maxTouchPoints', { value: 0, configurable: true });
  }

  Object.defineProperty(window.navigator, 'platform', { value: platform, configurable: true });

  window.matchMedia = (query) => {
    let matches = false;
    if (query === '(pointer: fine)') matches = finePointer;
    if (query === '(prefers-reduced-motion: reduce)') matches = reducedMotion;
    return {
      matches,
      media: query,
      addEventListener() {},
      removeEventListener() {}
    };
  };

  for (const [k, v] of Object.entries(localStorageInit)) {
    window.localStorage.setItem(k, v);
  }
  if (cookie) {
    document.cookie = cookie;
  }

  // Stub fetch for CommandDeck project loading so it never hits the network.
  window.fetch = async () => ({ ok: false, text: async () => '' });

  // Intercept dynamically appended <script> tags.
  const requests = [];
  const pendingLoads = [];
  const scriptMap = {
    '/js/audio.bundle.js': () => [
      readSource('js/components/sound-manager.js'),
      readSource('js/components/audio-score.js')
    ].join('\n;\n'),
    '/js/components/consent-banner.js': () => readSource('js/components/consent-banner.js'),
    '/js/components/command-deck.js': () => readSource('js/components/command-deck.js'),
    '/js/components/custom-cursor.js': () => readSource('js/components/custom-cursor.js')
  };

  const runCode = (code) => {
    const fn = new Function(
      'window',
      'document',
      'navigator',
      'localStorage',
      'CustomEvent',
      'MouseEvent',
      'KeyboardEvent',
      'Element',
      'fetch',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'setTimeout',
      'clearTimeout',
      code
    );
    fn(
      window,
      document,
      window.navigator,
      window.localStorage,
      window.CustomEvent,
      window.MouseEvent,
      window.KeyboardEvent,
      window.Element,
      window.fetch,
      (cb) => setTimeout(cb, 0),
      clearTimeout,
      setTimeout,
      clearTimeout
    );
  };

  const interceptAppend = (target) => {
    const orig = target.appendChild.bind(target);
    target.appendChild = (node) => {
      if (node && node.tagName === 'SCRIPT' && node.getAttribute('src')) {
        const src = node.getAttribute('src');
        requests.push(src);
        const finish = () => {
          if (scriptMap[src]) {
            runCode(scriptMap[src]());
          }
          if (typeof node.onload === 'function') node.onload();
        };
        if (autoExecute) {
          queueMicrotask(finish);
        } else {
          pendingLoads.push({ src, node, finish });
        }
        return node;
      }
      return orig(node);
    };
  };

  interceptAppend(document.head);
  interceptAppend(document.body);

  // Load site-motion.js before shell-lazy.js (mirrors SHELL_SCRIPTS order).
  runCode(readSource('js/components/site-motion.js'));
  runCode(readSource('js/components/shell-lazy.js'));

  return { window, document, requests, pendingLoads, runCode };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

test('shell-lazy: default load requests zero lazy feature scripts and exposes safe facades', async () => {
  const env = createEnv();
  await flush();

  assert.deepEqual(env.requests, [], 'default page load must not request any lazy scripts');
  assert.equal(env.window.SoundManager.__lazy, true);
  assert.equal(env.window.SoundManager.getPrefs().master, false);
  assert.equal(env.window.SoundManager.playPressSound(), false);
  assert.equal(env.window.SoundManager.playSuccessSound(), false);
  assert.equal(env.window.consentBanner.__lazy, true);
  assert.equal(env.window.consentBanner.hasConsent(), false);
  assert.equal(env.window.CommandDeck.__lazy, true);
  assert.equal(env.document.querySelector('[data-deck-keys]').textContent, '\u2318K');
  assert.equal(env.window.customCursor, undefined);
});

test('shell-lazy: enabling sound loads /js/audio.bundle.js once, applies toggle, and replays confirmation cue', async () => {
  const env = createEnv({ autoExecute: false });
  let soundChanges = 0;
  env.window.addEventListener('soundchange', () => { soundChanges += 1; });

  // Simulate audio-toggle.js clicking Master ON twice before the script finishes loading.
  assert.equal(env.window.SoundManager.setMasterEnabled(true), true);
  assert.equal(env.window.SoundManager.playSuccessSound(), true);
  assert.equal(env.window.SoundManager.setMasterEnabled(true), true);

  assert.deepEqual(env.requests, ['/js/audio.bundle.js'], 'audio bundle must be requested once despite repeated toggles');
  assert.ok(soundChanges >= 1, 'soundchange event fires immediately for responsive UI');
  assert.equal(JSON.parse(env.window.localStorage.getItem('jayptl.sound.prefs.v1')).master, true);

  // Complete script load and verify real SoundManager replaces the facade.
  env.pendingLoads.shift().finish();
  await flush();

  assert.equal(env.window.SoundManager.__lazy, undefined, 'real SoundManager must replace lazy facade');
  assert.equal(env.window.SoundManager.getPrefs().master, true);
});

test('shell-lazy: returning visitor with master: true hydrates /js/audio.bundle.js on first gesture', async () => {
  const env = createEnv({
    localStorageInit: {
      'jayptl.sound.prefs.v1': JSON.stringify({ master: true, ambience: false, bed: false, motifs: false, level: 'low' })
    }
  });

  assert.deepEqual(env.requests, [], 'no eager fetch before gesture or idle');
  env.document.dispatchEvent(new env.window.MouseEvent('click', { bubbles: true }));
  await flush();

  assert.deepEqual(env.requests, ['/js/audio.bundle.js']);
  assert.equal(env.window.SoundManager.__lazy, undefined);
  assert.equal(env.window.SoundManager.getPrefs().master, true);
});

test('shell-lazy: Cmd+K respects .pl-on preloader guard and loads command-deck.js once on trigger', async () => {
  const env = createEnv({ autoExecute: false });

  // Blocked while preloader is active.
  env.document.documentElement.classList.add('pl-on');
  env.document.dispatchEvent(new env.window.KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));
  assert.deepEqual(env.requests, [], 'Cmd+K must not load command-deck while .pl-on is active');

  // Remove preloader guard and press Cmd+K twice rapidly while loading.
  env.document.documentElement.classList.remove('pl-on');
  env.document.dispatchEvent(new env.window.KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));
  env.document.dispatchEvent(new env.window.KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));

  assert.deepEqual(env.requests, ['/js/components/command-deck.js'], 'rapid Cmd+K must fetch command-deck.js once');

  env.pendingLoads.shift().finish();
  await flush();

  assert.equal(env.window.CommandDeck.__lazy, undefined, 'real CommandDeck must replace lazy facade');
  const deck = env.document.getElementById('commandDeck');
  assert.ok(deck && !deck.hidden, 'CommandDeck must open after lazy hydration');
});

test('shell-lazy: [data-deck-open] click loads command-deck.js with query and updates [data-deck-keys] across page:ready', async () => {
  const env = createEnv({ platform: 'Linux x86_64' });
  assert.equal(env.document.querySelector('[data-deck-keys]').textContent, 'Ctrl K');

  // Simulate SPA navigation replacing main content before CommandDeck loads.
  env.document.querySelector('main').innerHTML = '<button data-deck-open data-deck-query="aviz"><span data-deck-keys></span></button>';
  env.window.dispatchEvent(new env.window.CustomEvent('page:ready'));
  assert.equal(env.document.querySelector('[data-deck-keys]').textContent, 'Ctrl K');

  env.document.querySelector('[data-deck-open]').click();
  await flush();

  assert.deepEqual(env.requests, ['/js/components/command-deck.js']);
  assert.equal(env.window.CommandDeck.__lazy, undefined);
  assert.equal(env.document.querySelector('.deck-input').value, 'aviz');
});

test('shell-lazy: opted-in consent boots GA4 without loading consent-banner.js, and privacy button hydrates without duplicate GA', async () => {
  const env = createEnv({
    localStorageInit: {
      'user-analytics-consent': JSON.stringify({ accepted: true, hasResponded: true, timestamp: Date.now(), version: '1.0' })
    }
  });

  // GA4 script booted immediately, but consent-banner.js was NOT requested.
  assert.equal(env.window.consentBanner.hasConsent(), true);
  assert.equal(typeof env.window.gtag, 'function');
  assert.ok(env.requests.some((src) => src.includes('googletagmanager.com/gtag/js?id=G-GGZTYJVH9J')));
  assert.ok(!env.requests.includes('/js/components/consent-banner.js'));

  // Wire privacy.js and click #privacySettingsBtn.
  env.runCode(readSource('js/privacy.js'));
  env.document.getElementById('privacySettingsBtn').click();
  await flush();

  assert.equal(
    env.requests.filter((src) => src === '/js/components/consent-banner.js').length,
    1,
    'consent-banner.js must be requested once'
  );
  assert.equal(
    env.requests.filter((src) => src.includes('googletagmanager.com/gtag/js')).length,
    1,
    'hydrating consent-banner.js must not append a duplicate GA4 script'
  );
  assert.equal(env.window.consentBanner.__lazy, undefined);
  assert.ok(env.document.getElementById('consent-settings-dialog'), 'privacy settings dialog must open');
});

test('shell-lazy: fine-pointer mousemove loads custom-cursor.js once and seeds pointer position', async (t) => {
  const env = createEnv({ finePointer: true, touch: false, reducedMotion: false });
  t.after(() => { if (env.window.customCursor) env.window.customCursor.destroy(); });
  assert.deepEqual(env.requests, []);

  env.window.dispatchEvent(new env.window.MouseEvent('mousemove', { clientX: 240, clientY: 180 }));
  await flush();

  assert.deepEqual(env.requests, ['/js/components/custom-cursor.js']);
  assert.ok(env.window.customCursor, 'real CustomCursor must initialize after lazy load');
  assert.ok(env.window.customCursor.cursor, 'seeded mousemove must create cursor DOM nodes');
  assert.equal(env.window.customCursor.targetX, 240);
  assert.equal(env.window.customCursor.targetY, 180);
});

test('shell-lazy: touch, coarse-pointer, and reduced-motion environments never request custom-cursor.js', async () => {
  const cases = [
    { name: 'touch', opts: { touch: true, finePointer: true, reducedMotion: false } },
    { name: 'coarse pointer', opts: { touch: false, finePointer: false, reducedMotion: false } },
    { name: 'reduced motion', opts: { touch: false, finePointer: true, reducedMotion: true } }
  ];

  for (const { name, opts } of cases) {
    const env = createEnv(opts);
    env.window.dispatchEvent(new env.window.MouseEvent('mousemove', { clientX: 120, clientY: 90 }));
    await flush();
    assert.deepEqual(env.requests, [], `${name} environment must never request custom-cursor.js`);
    assert.equal(env.window.customCursor, undefined);
  }
});

test('shell-lazy: minified shell-lazy.js stays under 4,000 B budget', () => {
  const builtLazy = path.join(dist, 'js/components/shell-lazy.js');
  assert.ok(fs.existsSync(builtLazy), 'dist/js/components/shell-lazy.js must exist');
  const content = fs.readFileSync(builtLazy, 'utf8');
  // Unminified build (npm run test) has comments/newlines; minified build (optimize/test:deploy) must be <= 4000 B.
  const isMinified = !content.includes('Lazy Shell Feature Shims');
  if (isMinified) {
    assert.ok(Buffer.byteLength(content, 'utf8') <= 4000, `minified shell-lazy.js must be <= 4000 B, got ${Buffer.byteLength(content, 'utf8')} B`);
  }
});
