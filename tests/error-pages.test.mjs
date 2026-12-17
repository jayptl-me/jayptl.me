// Error page metadata and declarative copy checks for pages/404.html and pages/500.html.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const ERROR_PAGES = [
  {
    file: 'pages/404.html',
    expectedTitle: 'Page Not Found | jayptl.me',
    expectedHeadingId: 'nfTitle',
  },
  {
    file: 'pages/500.html',
    expectedTitle: 'Server Error | jayptl.me',
    expectedHeadingId: 'srvTitle',
  },
];

const PUN_PATTERNS = [
  /\bhomelab\b/i,
  /\bbest-tended racks\b/i,
  /\bdrop a packet\b/i,
  /\boff the map\b/i,
];

for (const { file, expectedTitle, expectedHeadingId } of ERROR_PAGES) {
  test(`${file}: uses "| jayptl.me" titles across title, og:title, and twitter:title`, () => {
    const html = read(file);
    const titleMatch = html.match(/<title>([^<]+)<\/title>/);
    assert.ok(titleMatch, `${file} missing <title>`);
    assert.equal(titleMatch[1], expectedTitle);

    const ogTitleMatch = html.match(/<meta\s+property="og:title"\s+content="([^"]+)"\s*\/?>/);
    assert.ok(ogTitleMatch, `${file} missing og:title`);
    assert.equal(ogTitleMatch[1], expectedTitle);

    const twitterTitleMatch = html.match(/<meta\s+name="twitter:title"\s+content="([^"]+)"\s*\/?>/);
    assert.ok(twitterTitleMatch, `${file} missing twitter:title`);
    assert.equal(twitterTitleMatch[1], expectedTitle);
  });

  test(`${file}: omits rel="canonical" and og:url, keeps noindex, and has at most one shortcut icon`, () => {
    const html = read(file);
    assert.doesNotMatch(html, /rel=["']canonical["']/i, `${file} must not declare a canonical link`);
    assert.doesNotMatch(html, /property=["']og:url["']/i, `${file} must not declare og:url`);
    assert.match(html, /<meta\s+name="robots"\s+content="[^"]*noindex[^"]*"\s*\/?>/i, `${file} must keep noindex`);

    const shortcutIcons = html.match(/<link[^>]+rel=["']shortcut icon["'][^>]*>/gi) || [];
    assert.ok(shortcutIcons.length <= 1, `${file} has ${shortcutIcons.length} shortcut icon links`);
  });

  test(`${file}: uses declarative body copy without homelab puns or exclamation marks`, () => {
    const html = read(file);
    const mainMatch = html.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
    assert.ok(mainMatch, `${file} missing <main>`);
    const mainHtml = mainMatch[1];

    assert.match(mainHtml, new RegExp(`<h1\\s+id="${expectedHeadingId}">`), `${file} must keep h1#${expectedHeadingId}`);

    const mainText = mainHtml
      .replace(/<pre[^>]*>[\s\S]*?<\/pre>/gi, '')
      .replace(/<svg[^>]*>[\s\S]*?<\/svg>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    for (const pattern of PUN_PATTERNS) {
      assert.doesNotMatch(mainText, pattern, `${file} contains disallowed pun copy matching ${pattern}`);
    }
    assert.doesNotMatch(mainText, /!/, `${file} main copy must not contain exclamation marks`);
  });
}

test('pages/500.html: renders CSP-safe Try again reload button and defers page-actions.js', () => {
  const html = read('pages/500.html');
  assert.match(
    html,
    /<button\b[^>]*class="pill-btn pill-btn--outline"[^>]*type="button"[^>]*data-action="reload"[^>]*>Try again<\/button>/,
    'pages/500.html must include a Try again button with data-action="reload"'
  );
  assert.match(
    html,
    /<script defer src="\/js\/components\/page-actions\.js"><\/script>/,
    'pages/500.html must load /js/components/page-actions.js with defer'
  );
  assert.doesNotMatch(html, /\son[a-z]+=/i, 'pages/500.html must not use inline event handlers');
});

test('page-actions.js: clicking [data-action="reload"] calls window.location.reload()', () => {
  const html = read('pages/500.html');
  const scriptSrc = read('js/components/page-actions.js');
  const win = new Window({ url: 'https://jayptl.me/500.html' });
  const mainMatch = html.match(/<main[^>]*>[\s\S]*?<\/main>/i);
  win.document.body.innerHTML = mainMatch[0];

  let reloadCount = 0;
  const fakeWindow = Object.create(win, {
    location: {
      value: { reload() { reloadCount += 1; } },
      configurable: true
    }
  });

  const fn = new Function('window', 'document', 'requestAnimationFrame', 'setTimeout', 'clearTimeout', scriptSrc);
  fn(
    fakeWindow,
    win.document,
    win.requestAnimationFrame.bind(win),
    win.setTimeout.bind(win),
    win.clearTimeout.bind(win)
  );

  const btn = win.document.querySelector('[data-action="reload"]');
  assert.ok(btn, 'reload button must exist in pages/500.html');
  const evt = new win.MouseEvent('click', { bubbles: true, cancelable: true });
  btn.dispatchEvent(evt);
  assert.equal(reloadCount, 1, 'clicking Try again must call window.location.reload() once');
  assert.equal(evt.defaultPrevented, true, 'reload click handler must prevent default');
});
