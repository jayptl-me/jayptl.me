// Unit tests for immediate resume sheet opening, loading skeleton, inline
// error recovery, cached track instant render, and stale-request cancellation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const GLOBALS = [
  'window', 'document', 'navigator', 'location', 'history', 'performance',
  'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle',
  'IntersectionObserver', 'MutationObserver', 'DOMParser', 'CustomEvent',
  'AbortController', 'fetch', 'setTimeout', 'clearTimeout'
];

const ONE_PAGER_A = '<main class="sheet"><h1 class="name">Jay Patel</h1><p class="headline">FDE</p></main>';
const ONE_PAGER_B = '<main class="sheet"><h1 class="name">Jay Patel</h1><p class="headline">Full-stack</p></main>';

function createSheetEnv({ fetch, theme = 'light', reduced = true } = {}) {
  const window = new Window({
    url: 'https://jayptl.me/resume',
    innerWidth: 1280,
    innerHeight: 800,
    settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true }
  });
  const document = window.document;
  document.documentElement.setAttribute('data-theme', theme);
  document.body.innerHTML =
    '<main>' +
      '<a class="resume-track" href="/assets/resumes/fde.pdf" download="Jay-Patel-Resume-fde.pdf"><span class="resume-track-name">Client-facing / FDE</span></a>' +
      '<a class="resume-track" href="/assets/resumes/fullstack.pdf" download="Jay-Patel-Resume-fullstack.pdf"><span class="resume-track-name">Full-stack</span></a>' +
    '</main>';

  window.matchMedia = (query) => ({
    matches: query.includes('reduce') ? reduced : query.includes('dark') ? theme === 'dark' : true,
    media: query,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {}
  });
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  window.setTimeout = setTimeout;
  window.clearTimeout = clearTimeout;
  window.AbortController = AbortController;
  window.fetch = fetch || (async () => ({ ok: true, text: async () => ONE_PAGER_A }));

  // Trigger <link rel="stylesheet"> load immediately so tests stay fast.
  const origCreate = document.createElement.bind(document);
  document.createElement = function (tag, opts) {
    const node = origCreate(tag, opts);
    if (String(tag).toLowerCase() === 'link') {
      setTimeout(() => node.dispatchEvent(new window.Event('load')), 0);
    }
    return node;
  };

  const fn = new Function(...GLOBALS, src('js/components/resume-sheet.js'));
  fn(...GLOBALS.map((name) => {
    const v = window[name];
    return typeof v === 'function' && !/^[A-Z]/.test(name) ? v.bind(window) : v;
  }));

  return { window, document };
}

async function waitFor(check, ms = 2500) {
  const t0 = Date.now();
  while (!check()) {
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, 15));
  }
  return true;
}

test('resume sheet: opens immediately with document-shaped skeleton, aria-busy, polite status, and separated shadow host', async () => {
  let resolveFetch;
  const { window, document } = createSheetEnv({
    theme: 'dark',
    fetch: () => new Promise((r) => { resolveFetch = r; })
  });

  const tile = document.querySelectorAll('.resume-track')[0];
  tile.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));

  const dialog = document.querySelector('dialog.rsheet');
  assert.ok(dialog && dialog.open, 'dialog opens immediately before fetch resolves');

  const body = dialog.querySelector('.rsheet-body');
  const stage = dialog.querySelector('.rsheet-stage');
  const panel = dialog.querySelector('.rsheet-panel');
  const status = dialog.querySelector('.rsheet-status');

  assert.equal(body.shadowRoot, null, '.rsheet-body stays in light DOM');
  assert.ok(stage && stage.shadowRoot, '.rsheet-stage hosts the open shadow root');
  assert.equal(body.getAttribute('data-theme'), 'dark');
  assert.equal(stage.getAttribute('data-theme'), 'dark', 'dark theme reaches :host([data-theme="dark"])');
  assert.equal(body.getAttribute('aria-busy'), 'true');
  assert.equal(stage.hidden, true, 'shadow stage hidden while loading');
  assert.equal(panel.hidden, false, 'skeleton panel visible while loading');
  assert.ok(panel.querySelector('.rsheet-skeleton'), 'document-shaped skeleton is rendered');
  assert.equal(status.getAttribute('role'), 'status');
  assert.equal(status.getAttribute('aria-live'), 'polite');
  assert.match(status.textContent, /Loading Client-facing \/ FDE one-pager/);

  resolveFetch({ ok: true, text: async () => ONE_PAGER_A });
  assert.ok(await waitFor(() => stage.shadowRoot.querySelector('article.sheet')), 'sheet renders after fetch settles');
  assert.equal(body.getAttribute('aria-busy'), null);
  assert.equal(panel.hidden, true);
  assert.equal(stage.hidden, false);
  assert.equal(status.textContent, '');
  assert.equal(stage.shadowRoot.querySelector('article.sheet .headline').textContent, 'FDE');
  assert.ok(stage.shadowRoot.querySelector('link[href="/assets/resumes/html/one-pager.css"]'));
});

test('resume sheet: cached track renders immediately on reopen without flashing skeleton', async () => {
  let calls = 0;
  const { window, document } = createSheetEnv({
    fetch: async () => {
      calls++;
      return { ok: true, text: async () => ONE_PAGER_A };
    }
  });

  const tile = document.querySelectorAll('.resume-track')[0];
  tile.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const dialog = document.querySelector('dialog.rsheet');
  const stage = dialog.querySelector('.rsheet-stage');
  assert.ok(await waitFor(() => stage.shadowRoot.querySelector('article.sheet')));
  assert.equal(calls, 1);

  // Close and reopen the same track.
  window.ResumeSheet.close();
  assert.equal(dialog.open, false);

  tile.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(dialog.open, true);
  assert.equal(calls, 1, 'uses cached track without re-fetching');
  assert.equal(dialog.querySelector('.rsheet-body').getAttribute('aria-busy'), null, 'no busy state on cached reopen');
  assert.equal(dialog.querySelector('.rsheet-skeleton'), null, 'no skeleton flash on cached reopen');
  assert.equal(dialog.querySelector('.rsheet-panel').hidden, true);
  assert.equal(stage.hidden, false);
  assert.equal(stage.shadowRoot.querySelector('article.sheet .headline').textContent, 'FDE');
});

test('resume sheet: network error renders declarative error panel and Retry recovers while ignoring duplicate clicks', async () => {
  let attempt = 0;
  let releaseRetry;
  const { window, document } = createSheetEnv({
    fetch: () => {
      attempt++;
      if (attempt === 1) return Promise.reject(new Error('network down'));
      return new Promise((r) => { releaseRetry = r; });
    }
  });

  const tile = document.querySelectorAll('.resume-track')[0];
  let silentDownloads = 0;
  document.addEventListener('click', (e) => {
    if (e.target.closest('.resume-track')) silentDownloads++;
  });

  tile.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const dialog = document.querySelector('dialog.rsheet');
  assert.ok(await waitFor(() => dialog.querySelector('.rsheet-error')), 'error panel appears');

  const errorEl = dialog.querySelector('.rsheet-error');
  assert.equal(silentDownloads, 0, 'no silent fallback download');
  assert.ok(!errorEl.textContent.includes('!'), 'declarative copy has no exclamation marks');
  assert.equal(dialog.querySelector('.rsheet-error-title').textContent, 'Preview unavailable');

  const dl = dialog.querySelector('.rsheet-error-download');
  assert.equal(dl.getAttribute('href'), '/assets/resumes/fde.pdf');
  assert.equal(dl.getAttribute('download'), 'Jay-Patel-Resume-fde.pdf');

  const retryBtn = dialog.querySelector('.rsheet-retry');
  retryBtn.click();
  // Repeated click on the same button reference while loading must be ignored.
  retryBtn.click();
  assert.equal(attempt, 2, 'duplicate retry click ignored while loading');
  assert.ok(dialog.querySelector('.rsheet-skeleton'), 'skeleton shown again during retry');
  assert.equal(dialog.querySelector('.rsheet-body').getAttribute('aria-busy'), 'true');

  releaseRetry({ ok: true, text: async () => ONE_PAGER_A });
  const stage = dialog.querySelector('.rsheet-stage');
  assert.ok(await waitFor(() => stage.shadowRoot.querySelector('article.sheet')), 'retry recovers and renders sheet');
  assert.equal(dialog.querySelector('.rsheet-error'), null);
  assert.equal(dialog.querySelector('.rsheet-body').getAttribute('aria-busy'), null);
});

test('resume sheet: timeout renders timeout-specific copy with Retry and Download PDF', async () => {
  const { window, document } = createSheetEnv({
    fetch: (_url, opts) => new Promise((_resolve, reject) => {
      if (opts && opts.signal) {
        opts.signal.addEventListener('abort', () => reject(new Error('aborted')));
      }
    })
  });

  const tile = document.querySelectorAll('.resume-track')[0];
  tile.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const dialog = document.querySelector('dialog.rsheet');
  assert.ok(dialog.querySelector('.rsheet-skeleton'), 'shows skeleton while waiting');

  assert.ok(await waitFor(() => dialog.querySelector('.rsheet-error'), 5500), 'timeout error panel appears');
  assert.equal(dialog.querySelector('.rsheet-error-title').textContent, 'Preview timed out');
  assert.match(dialog.querySelector('.rsheet-error-copy').textContent, /took too long/i);
  assert.ok(!dialog.querySelector('.rsheet-error').textContent.includes('!'));
  assert.ok(dialog.querySelector('.rsheet-retry'));
  assert.equal(dialog.querySelector('.rsheet-error-download').getAttribute('href'), '/assets/resumes/fde.pdf');
});

test('resume sheet: closing the sheet or switching tracks cancels stale in-flight renders', async () => {
  const pending = [];
  const { window, document } = createSheetEnv({
    fetch: (url) => new Promise((resolve, reject) => {
      pending.push({ url, resolve, reject });
    })
  });

  const [tileA, tileB] = document.querySelectorAll('.resume-track');

  // 1. Open track A, then close before it resolves.
  tileA.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const dialog = document.querySelector('dialog.rsheet');
  const stage = dialog.querySelector('.rsheet-stage');
  assert.equal(pending.length, 1);
  window.ResumeSheet.close();
  assert.equal(dialog.open, false);

  // Stale rejection or resolution after close must not render an error or sheet.
  pending[0].reject(new Error('late failure'));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(dialog.open, false);
  assert.equal(dialog.querySelector('.rsheet-error'), null);
  assert.equal(stage.shadowRoot.querySelector('article.sheet'), null);

  // 2. Open track A, switch to track B while A is still in-flight.
  tileA.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  tileB.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(pending.length, 3);

  // Resolve B first, then resolve stale A.
  pending[2].resolve({ ok: true, text: async () => ONE_PAGER_B });
  assert.ok(await waitFor(() => stage.shadowRoot.querySelector('article.sheet .headline')?.textContent === 'Full-stack'));

  pending[1].resolve({ ok: true, text: async () => ONE_PAGER_A });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(
    stage.shadowRoot.querySelector('article.sheet .headline').textContent,
    'Full-stack',
    'stale track A response does not overwrite track B'
  );
});

test('resume sheet CSS: reduced motion disables skeleton shimmer animation', () => {
  const css = src('css/components/resume-sheet.css');
  const reducedBlock = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(reducedBlock, /\.rsheet-skeleton-bar\s*\{[^}]*animation:\s*none;/);
});
