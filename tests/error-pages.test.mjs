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

export function validateErrorPageTitles(html, expectedTitle) {
  const problems = [];
  const titleMatch = html.match(/<title>([^<]+)<\/title>/);
  if (!titleMatch) problems.push('missing <title>');
  else if (titleMatch[1] !== expectedTitle) problems.push(`unexpected <title>: ${titleMatch[1]}`);

  const ogTitleMatch = html.match(/<meta\s+property="og:title"\s+content="([^"]+)"\s*\/?>/);
  if (!ogTitleMatch) problems.push('missing og:title');
  else if (ogTitleMatch[1] !== expectedTitle) problems.push(`unexpected og:title: ${ogTitleMatch[1]}`);

  const twitterTitleMatch = html.match(/<meta\s+name="twitter:title"\s+content="([^"]+)"\s*\/?>/);
  if (!twitterTitleMatch) problems.push('missing twitter:title');
  else if (twitterTitleMatch[1] !== expectedTitle) problems.push(`unexpected twitter:title: ${twitterTitleMatch[1]}`);

  return problems;
}

// A semantic presence guard, not an SEO character-count rule. Search and
// social services may rewrite or truncate metadata for each presentation.
export function validateErrorPageDescriptions(html, { mirrorTwitter = false } = {}) {
  const problems = [];
  const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] ?? '';
  const tags = [...head.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<meta\b[^>]*>/gi)];
  const describe = (attr, key) => {
    const values = tags.map(([tag]) => Object.fromEntries(
      [...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)]
        .map(([, name, quoted, single, bare]) => [name.toLowerCase(), quoted ?? single ?? bare])
    )).filter(attributes => attributes[attr]?.toLowerCase() === key);
    if (values.length !== 1 || !values[0].content?.trim()) {
      problems.push(`${key}: expected exactly one nonempty description`);
    }
    return values.length === 1 ? values[0].content?.trim() : undefined;
  };
  const description = describe('name', 'description');
  describe('property', 'og:description');
  const twitter = describe('name', 'twitter:description');
  // /404 intentionally has its own concise social copy. /500's newly supplied
  // Twitter description mirrors its existing recovery description.
  if (mirrorTwitter && description && twitter && twitter !== description) {
    problems.push('twitter:description must mirror the existing page description');
  }
  return problems;
}

export function validateErrorPageMeta(html) {
  const problems = [];
  if (/rel=["']canonical["']/i.test(html)) {
    problems.push('must not declare a canonical link');
  }
  if (/property=["']og:url["']/i.test(html)) {
    problems.push('must not declare og:url');
  }
  if (!/<meta\s+name="robots"\s+content="[^"]*noindex[^"]*"\s*\/?>/i.test(html)) {
    problems.push('must keep noindex');
  }
  const shortcutIcons = html.match(/<link[^>]+rel=["']shortcut icon["'][^>]*>/gi) || [];
  if (shortcutIcons.length > 1) {
    problems.push(`has ${shortcutIcons.length} shortcut icon links`);
  }
  return problems;
}

export function validateErrorPageCopy(html, expectedHeadingId) {
  const problems = [];
  const mainMatch = html.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
  if (!mainMatch) {
    problems.push('missing <main>');
    return problems;
  }
  const mainHtml = mainMatch[1];

  if (!new RegExp(`<h1\\s+id="${expectedHeadingId}">`).test(mainHtml)) {
    problems.push(`must keep h1#${expectedHeadingId}`);
  }

  const mainText = mainHtml
    .replace(/<pre[^>]*>[\s\S]*?<\/pre>/gi, '')
    .replace(/<svg[^>]*>[\s\S]*?<\/svg>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  for (const pattern of PUN_PATTERNS) {
    if (pattern.test(mainText)) {
      problems.push(`contains disallowed pun copy matching ${pattern}`);
    }
  }
  if (/!/.test(mainText)) {
    problems.push('main copy must not contain exclamation marks');
  }
  return problems;
}

for (const { file, expectedTitle, expectedHeadingId } of ERROR_PAGES) {
  test(`${file}: uses "| jayptl.me" titles across title, og:title, and twitter:title`, () => {
    assert.deepEqual(validateErrorPageTitles(read(file), expectedTitle), []);
  });

  test(`${file}: has exactly one nonempty page, Open Graph, and Twitter description`, () => {
    assert.deepEqual(validateErrorPageDescriptions(read(file), { mirrorTwitter: file === 'pages/500.html' }), []);
  });

  test(`${file}: omits rel="canonical" and og:url, keeps noindex, and has at most one shortcut icon`, () => {
    assert.deepEqual(validateErrorPageMeta(read(file)), []);
  });

  test(`${file}: uses declarative body copy without homelab puns or exclamation marks`, () => {
    assert.deepEqual(validateErrorPageCopy(read(file), expectedHeadingId), []);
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

test('error pages, negative control: wrong or missing titles are caught', () => {
  const badTitles = `
    <title>404 Not Found</title>
    <meta property="og:title" content="Oops" />
    <meta name="twitter:title" content="Wrong" />
  `;
  assert.equal(validateErrorPageTitles(badTitles, 'Page Not Found | jayptl.me').length, 3);
  assert.equal(validateErrorPageTitles('<html></html>', 'Page Not Found | jayptl.me').length, 3);
});

test('error pages, negative control: canonical, og:url, missing noindex, and duplicate shortcut icons are caught', () => {
  const badMeta = `
    <link rel="canonical" href="https://jayptl.me/404" />
    <meta property="og:url" content="https://jayptl.me/404" />
    <meta name="robots" content="index, follow" />
    <link rel="shortcut icon" href="/favicon.ico" />
    <link rel="shortcut icon" href="/favicon-2.ico" />
  `;
  assert.equal(validateErrorPageMeta(badMeta).length, 4);
});

test('error pages, negative control: homelab puns, exclamation marks, and missing heading are caught', () => {
  const badCopy = `
    <main>
      <h1 id="wrong">Lost in the homelab!</h1>
      <p>Even the best-tended racks drop a packet when off the map.</p>
    </main>
  `;
  const problems = validateErrorPageCopy(badCopy, 'nfTitle');
  assert.ok(problems.some((p) => p.includes('h1#nfTitle')));
  assert.ok(problems.some((p) => p.includes('homelab')));
  assert.ok(problems.some((p) => p.includes('best-tended racks')));
  assert.ok(problems.some((p) => p.includes('drop a packet')));
  assert.ok(problems.some((p) => p.includes('off the map')));
  assert.ok(problems.some((p) => p.includes('exclamation marks')));

  const cleanWithCode = `
    <main>
      <h1 id="nfTitle">Page not found.</h1>
      <pre>homelab!</pre>
      <p>The requested page does not exist.</p>
    </main>
  `;
  assert.deepEqual(validateErrorPageCopy(cleanWithCode, 'nfTitle'), []);
});


// Negative controls prove the semantic check cannot pass on missing, duplicate,
// empty, or mismatched metadata; deliberately long copy is valid.
test('error-page metadata presence guard rejects missing, duplicate and empty descriptions', () => {
  const copy = 'A useful recovery message. '.repeat(20).trim();
  const page = (twitterTags) => `<html><head>
    <meta name="description" content="${copy}">
    <meta property="og:description" content="${copy}">
    ${twitterTags}
  </head><body><meta name="twitter:description" content="not in head"></body></html>`;
  const valid = `<meta content="${copy}" name="twitter:description">`;
  assert.deepEqual(validateErrorPageDescriptions(page(valid), { mirrorTwitter: true }), []);
  for (const invalid of ['', valid + valid, '<meta name="twitter:description" content="  ">', '<!-- ' + valid + ' -->']) {
    assert.ok(validateErrorPageDescriptions(page(invalid)).some(problem => problem.includes('twitter:description')));
  }
  const distinct = page('<meta name="twitter:description" content="Separate concise social copy.">');
  assert.deepEqual(validateErrorPageDescriptions(distinct), []);
  assert.ok(validateErrorPageDescriptions(distinct, { mirrorTwitter: true }).some(problem => problem.includes('mirror')));
});
