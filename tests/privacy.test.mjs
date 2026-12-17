import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const privacySource = fs.readFileSync(path.join(root, 'js/privacy.js'), 'utf8');

function createPrivacyEnv({
  html = '<button id="clearDataBtn">Clear</button><button id="privacySettingsBtn"><span>Settings</span></button>',
  pillPress = undefined,
  consentBanner = undefined
} = {}) {
  const window = new Window({ url: 'https://jayptl.me/privacy' });
  const document = window.document;
  document.body.innerHTML = html;

  const timers = [];
  const fakeSetTimeout = (fn, delay) => {
    timers.push({ fn, delay });
    return timers.length;
  };

  let reloadCount = 0;
  try {
    window.location.reload = () => { reloadCount += 1; };
  } catch {
    Object.defineProperty(window.location, 'reload', {
      configurable: true,
      value: () => { reloadCount += 1; }
    });
  }

  if (pillPress !== undefined) window.PillPress = pillPress;
  if (consentBanner !== undefined) window.consentBanner = consentBanner;

  const runScript = () => {
    const fn = new Function(
      'window',
      'document',
      'localStorage',
      'sessionStorage',
      'setTimeout',
      privacySource
    );
    fn(window, document, window.localStorage, window.sessionStorage, fakeSetTimeout);
  };

  return {
    window,
    document,
    timers,
    get reloadCount() { return reloadCount; },
    runScript,
    close: () => window.happyDOM.close()
  };
}

test('privacy.js: #clearDataBtn clears localStorage, sessionStorage, and cookies, runs PillPress.busy, and schedules 1100ms reload', async (t) => {
  const busyCalls = [];
  let resolveBusy;
  const pillPress = {
    busy(el, promise, opts) {
      busyCalls.push({ el, promise, opts });
      return new Promise((resolve) => { resolveBusy = resolve; });
    }
  };

  const env = createPrivacyEnv({ pillPress });
  t.after(() => env.close());

  env.window.localStorage.setItem('theme', 'dark');
  env.window.sessionStorage.setItem('draft', '1');
  env.document.cookie = 'pref=1; path=/';
  env.document.cookie = 'session_id=abc; path=/';

  const cookieWrites = [];
  let proto = Object.getPrototypeOf(env.document);
  let origCookieDesc;
  while (proto && !origCookieDesc) {
    origCookieDesc = Object.getOwnPropertyDescriptor(proto, 'cookie');
    proto = Object.getPrototypeOf(proto);
  }
  Object.defineProperty(env.document, 'cookie', {
    configurable: true,
    get() { return origCookieDesc.get.call(this); },
    set(val) {
      cookieWrites.push(val);
      origCookieDesc.set.call(this, val);
    }
  });

  env.runScript();

  const btn = env.document.getElementById('clearDataBtn');
  btn.click();

  assert.equal(env.window.localStorage.length, 0, 'localStorage should be cleared');
  assert.equal(env.window.sessionStorage.length, 0, 'sessionStorage should be cleared');
  assert.equal(env.document.cookie, '', 'cookies should be cleared');
  assert.ok(
    cookieWrites.some((w) => w.startsWith('pref=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/')),
    'pref cookie should be expired'
  );
  assert.ok(
    cookieWrites.some((w) => w.startsWith('session_id=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/')),
    'session_id cookie should be expired'
  );

  assert.equal(busyCalls.length, 1, 'PillPress.busy should be called once');
  assert.equal(busyCalls[0].el, btn);
  assert.deepEqual(busyCalls[0].opts, { ok: 'All stored data cleared. Reloading the page.' });

  // Reload timer must not be scheduled until PillPress.busy resolves.
  assert.equal(env.timers.length, 0);

  resolveBusy();
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(env.timers.length, 1, 'reload timer should be scheduled after PillPress.busy resolves');
  assert.equal(env.timers[0].delay, 1100, 'reload delay should be 1100 ms');
  assert.equal(env.reloadCount, 0, 'reload should not run before timer fires');

  env.timers[0].fn();
  assert.equal(env.reloadCount, 1, 'window.location.reload should run when timer fires');
});

test('privacy.js: #clearDataBtn survives blocked localStorage, sessionStorage, and cookie access without throwing', async (t) => {
  const env = createPrivacyEnv();
  t.after(() => env.close());

  Object.defineProperty(env.window, 'localStorage', {
    configurable: true,
    value: { clear() { throw new Error('SecurityError: localStorage blocked'); } }
  });
  Object.defineProperty(env.window, 'sessionStorage', {
    configurable: true,
    value: { clear() { throw new Error('SecurityError: sessionStorage blocked'); } }
  });
  Object.defineProperty(env.document, 'cookie', {
    configurable: true,
    get() { return 'blocked=1; other=2'; },
    set() { throw new Error('SecurityError: cookies blocked'); }
  });

  env.runScript();

  assert.doesNotThrow(() => {
    env.document.getElementById('clearDataBtn').click();
  });

  // Fallback path without window.PillPress still schedules 1100 ms reload.
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(env.timers.length, 1);
  assert.equal(env.timers[0].delay, 1100);
  env.timers[0].fn();
  assert.equal(env.reloadCount, 1);
});

test('privacy.js: #privacySettingsBtn delegates click (including child elements) to consentBanner.showConsentSettings', (t) => {
  let showCalls = 0;
  const env = createPrivacyEnv({
    consentBanner: {
      showConsentSettings() { showCalls += 1; }
    }
  });
  t.after(() => env.close());

  env.runScript();

  // Click nested span inside #privacySettingsBtn to verify closest() delegation.
  env.document.querySelector('#privacySettingsBtn span').click();
  assert.equal(showCalls, 1);

  // Clicking unrelated element does not trigger showConsentSettings.
  const div = env.document.createElement('div');
  env.document.body.appendChild(div);
  div.click();
  assert.equal(showCalls, 1);
});

test('privacy.js, negative control: window.__privacyActionsBound prevents duplicate handler registration on re-evaluation', async (t) => {
  let busyCount = 0;
  let settingsCount = 0;
  const env = createPrivacyEnv({
    pillPress: {
      busy() {
        busyCount += 1;
        return Promise.resolve();
      }
    },
    consentBanner: {
      showConsentSettings() { settingsCount += 1; }
    }
  });
  t.after(() => env.close());

  // Evaluate script twice in the same window.
  env.runScript();
  assert.equal(env.window.__privacyActionsBound, true);
  env.runScript();

  env.document.getElementById('clearDataBtn').click();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(busyCount, 1, 'clearDataBtn handler must only fire once');
  assert.equal(env.timers.length, 1, 'only one reload timer should be scheduled');

  env.document.getElementById('privacySettingsBtn').click();
  assert.equal(settingsCount, 1, 'privacySettingsBtn handler must only fire once');
});
