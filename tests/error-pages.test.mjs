// Error page metadata and declarative copy checks for pages/404.html and pages/500.html.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
