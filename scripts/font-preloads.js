'use strict';

/**
 * Build-time critical font and homepage stylesheet preload injector.
 *
 * Stamps `<link rel="preload">` tags into `<head>` of every built HTML page
 * in dist/ so the browser's preload scanner starts fetching above-the-fold
 * webfonts in parallel with `/css/main.css` instead of waiting for the 340 KB
 * stylesheet to download and parse. Source HTML templates stay clean and free
 * of duplicated preload markup.
 */

const fs = require('fs');
const path = require('path');

const BASE_FONT_PRELOADS = [
  '/assets/fonts/plex-sans-400.woff2',
  '/assets/fonts/space-grotesk-400.woff2'
];

const HOME_FONT_PRELOADS = [
  ...BASE_FONT_PRELOADS,
  '/assets/fonts/audiowide-400.woff2'
];

const HOME_STYLE_PRELOAD = '/css/main.css';

const PRIMARY_FONT_STACKS = [
  { token: '--font-space-grotesk', fallback: 'space-grotesk-fallback' },
  { token: '--font-plex-sans', fallback: 'plex-sans-fallback' },
  { token: '--font-plex-mono', fallback: 'plex-mono-fallback' },
  { token: '--font-audiowide', fallback: 'audiowide-fallback' },
  { token: '--font-architects-daughter', fallback: 'architects-daughter-fallback' }
];

function walkHtml(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      walkHtml(full, out);
    } else if (name.endsWith('.html')) {
      out.push(full);
    }
  }
  return out;
}

function parseLinkTags(html) {
  const headMatch = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(html);
  if (!headMatch) return [];
  const head = headMatch[1];
  const links = [];
  const tagRe = /<link\b([^>]*)>/gi;
  let match;
  while ((match = tagRe.exec(head))) {
    const attrs = {};
    const attrRe = /([a-z0-9-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gi;
    let a;
    while ((a = attrRe.exec(match[1]))) {
      const key = a[1].toLowerCase();
      const val = a[2] ?? a[3] ?? a[4] ?? '';
      attrs[key] = val;
    }
    links.push(attrs);
  }
  return links;
}

function extractPreloads(html) {
  return parseLinkTags(html).filter((attrs) => (attrs.rel || '').toLowerCase() === 'preload');
}

function requiredFontPreloadsFor(rel) {
  return rel === 'index.html' ? HOME_FONT_PRELOADS : BASE_FONT_PRELOADS;
}

function buildPreloadTag({ href, as, type, crossorigin }) {
  const parts = [`<link rel="preload"`, `href="${href}"`, `as="${as}"`];
  if (type) parts.push(`type="${type}"`);
  if (crossorigin) parts.push('crossorigin');
  return `${parts.join(' ')}>`;
}

function injectPreloadsIntoHtml(html, options = {}) {
  if (!/<head\b[^>]*>/i.test(html)) {
    return { html, injected: 0 };
  }

  const isHome = Boolean(options.isHome);
  const existingPreloads = extractPreloads(html);
  const existingKeys = new Set(
    existingPreloads.map((p) => `${(p.as || '').toLowerCase()}|${p.href || ''}`)
  );

  const desired = [];
  if (isHome) {
    desired.push({ href: HOME_STYLE_PRELOAD, as: 'style' });
  }
  for (const href of isHome ? HOME_FONT_PRELOADS : BASE_FONT_PRELOADS) {
    desired.push({ href, as: 'font', type: 'font/woff2', crossorigin: true });
  }

  const toInsert = desired.filter((item) => !existingKeys.has(`${item.as}|${item.href}`));
  if (!toInsert.length) {
    return { html, injected: 0 };
  }

  const block = toInsert.map((item) => `    ${buildPreloadTag(item)}`).join('\n');
  let next;
  if (/<meta\s+charset=["']?[^"'\s>]+["']?\s*\/?>/i.test(html)) {
    next = html.replace(/<meta\s+charset=["']?[^"'\s>]+["']?\s*\/?>/i, (m) => `${m}\n${block}`);
  } else {
    next = html.replace(/<head\b[^>]*>/i, (m) => `${m}\n${block}`);
  }

  return { html: next, injected: toInsert.length };
}

function injectFontPreloadsInDist({ distDir }) {
  const htmlFiles = walkHtml(distDir);
  let pages = 0;
  let skipped = 0;
  let homePreloaded = false;

  for (const file of htmlFiles) {
    const html = fs.readFileSync(file, 'utf8');
    if (!/<head\b[^>]*>/i.test(html)) {
      skipped += 1;
      continue;
    }
    const rel = path.relative(distDir, file).split(path.sep).join('/');
    const isHome = rel === 'index.html';
    const result = injectPreloadsIntoHtml(html, { isHome });
    if (result.html !== html) {
      fs.writeFileSync(file, result.html);
    }
    pages += 1;
    if (isHome) homePreloaded = true;
  }

  return { pages, skipped, homePreloaded };
}

module.exports = {
  BASE_FONT_PRELOADS,
  HOME_FONT_PRELOADS,
  HOME_STYLE_PRELOAD,
  PRIMARY_FONT_STACKS,
  walkHtml,
  parseLinkTags,
  extractPreloads,
  requiredFontPreloadsFor,
  injectPreloadsIntoHtml,
  injectFontPreloadsInDist
};
