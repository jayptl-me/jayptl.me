// Declarative copy guard: no user-facing exclamation marks and no retired puns
// or playful idioms across all 19 HTML pages, markdown mirrors, JS components,
// and the social share card template.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

function walk(dir, ext) {
  const out = [];
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(rel, ext));
    else if (entry.name.endsWith(ext)) out.push(rel);
  }
  return out;
}

const HTML_FILES = [
  'index.html',
  ...fs.readdirSync(path.join(root, 'pages')).filter((f) => f.endsWith('.html')).map((f) => 'pages/' + f),
  ...fs.readdirSync(path.join(root, 'pages/projects')).filter((f) => f.endsWith('.html')).map((f) => 'pages/projects/' + f),
];

const MARKDOWN_FILES = walk('markdown', '.md');
const JS_COMPONENT_FILES = fs.readdirSync(path.join(root, 'js/components'))
  .filter((f) => f.endsWith('.js'))
  .map((f) => 'js/components/' + f);
const SHARE_CARD_FILE = 'scripts/share-card/card.html';

const RETIRED_PHRASES = [
  /No templates\s+were\s+harmed/i,
  /in the making of this site/i,
  /Ahhhh,\s*Just\s*Jay/i,
  /THE FLUTTER NERD/i,
  /THAT AI GUY/i,
  /THE WEB3 GEEK/i,
  /API having a moment/i,
  /Thank you for helping improve this portfolio/i,
  /homelab aquarium/i,
  /run aquariums/i,
  /where the human shows up/i,
  /The Hangar/i,
  /the full hangar/i,
  /Every suit I've built/i,
  /talked off the ledge/i,
  /because taste/i,
  /No frameworks were harmed/i,
  /lanes,\s*one garage/i,
  /Hills I will die on/i,
  /pick your quest,\s*same player/i,
  /come say hi/i,
];

function visibleHtmlText(html) {
  const window = new Window({ url: 'https://jayptl.me/' });
  window.document.write(html);
  for (const el of window.document.querySelectorAll('script, style, template')) {
    el.remove();
  }
  return (window.document.body ? window.document.body.textContent : window.document.documentElement.textContent || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function visibleMarkdownText(md) {
  return md
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`]*`/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '');
}

function userFacingJsStrings(src) {
  const strings = [];
  const re = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|(['"])((?:\\.|(?!\1)[^\\\n])*)\1/g;
  for (const m of src.matchAll(re)) {
    const str = m[2];
    // Skip comments and short non-sentence tokens
    if (!str || str.length < 4) continue;
    strings.push(str);
  }
  return strings;
}

function findIssuesInText(text, label) {
  const issues = [];
  if (text.includes('!')) {
    const idx = text.indexOf('!');
    const snippet = text.slice(Math.max(0, idx - 30), idx + 20);
    issues.push(`${label}: exclamation mark near "${snippet}"`);
  }
  for (const rx of RETIRED_PHRASES) {
    const m = text.match(rx);
    if (m) issues.push(`${label}: retired phrase "${m[0]}"`);
  }
  return issues;
}

test('declarative copy: all 19 HTML files have no visible exclamation marks or retired puns', () => {
  assert.equal(HTML_FILES.length, 19, 'expected 19 HTML files');
  const issues = [];
  for (const file of HTML_FILES) {
    const text = visibleHtmlText(read(file));
    issues.push(...findIssuesInText(text, file));
  }
  assert.deepEqual(issues, [], issues.join('\n'));
});

test('declarative copy: markdown mirrors have no exclamation marks or retired puns', () => {
  assert.ok(MARKDOWN_FILES.length > 0, 'expected markdown files');
  const issues = [];
  for (const file of MARKDOWN_FILES) {
    const text = visibleMarkdownText(read(file));
    issues.push(...findIssuesInText(text, file));
  }
  assert.deepEqual(issues, [], issues.join('\n'));
});

test('declarative copy: JS component strings have no user-facing exclamation marks or retired puns', () => {
  const issues = [];
  for (const file of JS_COMPONENT_FILES) {
    const src = read(file);
    for (const str of userFacingJsStrings(src)) {
      // Allow negative lookaheads like (?! native) in regex strings
      const cleaned = str.replace(/\(\?!/g, '');
      if (/[a-zA-Z0-9)]!/.test(cleaned)) {
        issues.push(`${file}: exclamation mark in string "${str}"`);
      }
      for (const rx of RETIRED_PHRASES) {
        const m = str.match(rx);
        if (m) issues.push(`${file}: retired phrase "${m[0]}"`);
      }
    }
  }
  assert.deepEqual(issues, [], issues.join('\n'));
});

test('declarative copy: share card template has no exclamation marks or retired puns', () => {
  const text = visibleHtmlText(read(SHARE_CARD_FILE));
  const issues = findIssuesInText(text, SHARE_CARD_FILE);
  assert.deepEqual(issues, [], issues.join('\n'));
});

test('declarative copy, negative control: catches exclamation marks and retired puns', () => {
  const badHtml = '<html><body><p>Ahhhh, Just Jay!</p><p>No frameworks were harmed.</p></body></html>';
  const issues = findIssuesInText(visibleHtmlText(badHtml), 'fixture.html');
  assert.ok(issues.some((i) => i.includes('exclamation mark')), 'should catch exclamation mark');
  assert.ok(issues.some((i) => i.includes('Ahhhh, Just Jay')), 'should catch retired hero reveal');
  assert.ok(issues.some((i) => i.includes('No frameworks were harmed')), 'should catch retired pun');
});
