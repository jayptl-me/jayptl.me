// Homepage inline <style> must not override light-mode --theme-primary or
// --hud-label tokens defined in css/base/theme.css, so homepage links and HUD
// labels inherit accessible --primary-800 (#1565c0, >= 4.5:1 WCAG AA) in light
// mode while dark mode keeps turquoise --accent-400 / --accent-300 tokens.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '');
const readText = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function extractInlineStyles(html) {
  const blocks = [];
  const re = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  let m;
  while ((m = re.exec(html))) {
    blocks.push(stripComments(m[1]));
  }
  return blocks.join('\n');
}

function rulesFor(text, selector) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[1].split(',').map((s) => s.trim()).includes(selector)) {
      out.push(m[2]);
    }
  }
  return out;
}

function mediaBlocksFor(text, query) {
  const out = [];
  const needle = `@media ${query}`;
  let idx = 0;
  while ((idx = text.indexOf(needle, idx)) !== -1) {
    const open = text.indexOf('{', idx);
    if (open === -1) break;
    let depth = 1;
    let pos = open + 1;
    while (pos < text.length && depth > 0) {
      if (text[pos] === '{') depth += 1;
      else if (text[pos] === '}') depth -= 1;
      pos += 1;
    }
    out.push(text.slice(open + 1, pos - 1));
    idx = pos;
  }
  return out.join('\n');
}

test('home theme tokens: index.html inline <style> does not override --theme-primary or --hud-label in light-mode rules', () => {
  const inlineCss = extractInlineStyles(readText('index.html'));
  assert.ok(inlineCss.length > 0, 'expected inline <style> block in index.html');

  const lightDecls = [
    ...rulesFor(inlineCss, ':root'),
    ...rulesFor(inlineCss, 'html[data-theme="light"]'),
    mediaBlocksFor(inlineCss, '(prefers-color-scheme: light)'),
  ].join(';');

  assert.doesNotMatch(lightDecls, /--theme-primary\s*:/);
  assert.doesNotMatch(lightDecls, /--hud-label\s*:/);
});

test('home theme tokens: index.html manual light override still restores --primary-800: #1565c0', () => {
  const inlineCss = extractInlineStyles(readText('index.html'));
  const manualLight = rulesFor(inlineCss, 'html[data-theme="light"]').join(';');
  assert.match(manualLight, /--primary-800\s*:\s*#1565c0\b/i);
});

test('home theme tokens: css/base/theme.css keeps var(--primary-800) for light mode', () => {
  const themeCss = stripComments(readText('css/base/theme.css'));
  const rootDecls = rulesFor(themeCss, ':root').join(';');
  const lightDecls = rulesFor(themeCss, 'html[data-theme="light"]').join(';');

  assert.match(rootDecls, /--theme-primary\s*:\s*var\(--primary-800\)/);
  assert.match(rootDecls, /--hud-label\s*:\s*var\(--primary-800\)/);
  assert.match(lightDecls, /--theme-primary\s*:\s*var\(--primary-800\)/);
  assert.match(lightDecls, /--hud-label\s*:\s*var\(--primary-800\)/);
});

test('home theme tokens: css/base/theme.css keeps var(--accent-400) and var(--accent-300) for dark mode', () => {
  const themeCss = stripComments(readText('css/base/theme.css'));
  const manualDark = rulesFor(themeCss, 'html[data-theme="dark"]').join(';');
  const mediaDark = mediaBlocksFor(themeCss, '(prefers-color-scheme: dark)');

  assert.match(manualDark, /--theme-primary\s*:\s*var\(--accent-400\)/);
  assert.match(manualDark, /--hud-label\s*:\s*var\(--accent-300\)/);
  assert.match(mediaDark, /--theme-primary\s*:\s*var\(--accent-400\)/);
  assert.match(mediaDark, /--hud-label\s*:\s*var\(--accent-300\)/);
});
