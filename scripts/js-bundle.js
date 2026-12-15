'use strict';

/**
 * Build-time shared shell JavaScript bundler.
 *
 * Concatenates the site's 28 shared deferred shell scripts in deterministic
 * dependency order into dist/js/shell.bundle.js and rewrites built HTML pages
 * to load that single bundle instead of 28 separate requests. Source files in
 * js/ and source HTML templates stay split for local development and testing.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SHELL_BUNDLE_URL = '/js/shell.bundle.js';
const AUDIO_BUNDLE_URL = '/js/audio.bundle.js';
const PAGE_BUNDLE_PREFIX = '/js/pages/';

// Five feature modules extracted from the eager shell bundle and hydrated on
// demand by /js/components/shell-lazy.js. Their source <script defer> tags stay
// in source HTML for local development and unit tests, and are stripped from
// built HTML pages alongside SHELL_SCRIPTS.
const LAZY_SHELL_SCRIPTS = [
  '/js/components/consent-banner.js',
  '/js/components/sound-manager.js',
  '/js/components/audio-score.js',
  '/js/components/custom-cursor.js',
  '/js/components/command-deck.js'
];

// Secondary audio bundle loaded on demand when sound is enabled or hydrated
// for returning opt-in visitors.
const AUDIO_SCRIPTS = [
  '/js/components/sound-manager.js',
  '/js/components/audio-score.js'
];

// Deterministic dependency order for the 24 eager deferred shell scripts loaded
// by every page. Notably, shell-lazy.js precedes analytics.js, audio-toggle.js,
// doodle.js, talk-chip.js, and control-dock.js; mount.js precedes
// footer-landscape.js and all other Mount-registered components; site-api.js
// and digit-odometer.js precede view-counter.js.
const SHELL_SCRIPTS = [
  '/js/components/navbar.js',
  '/js/components/console-hello.js',
  '/js/components/pixel-swap.js',
  '/js/components/page-transition.js',
  '/js/components/page-router.js',
  '/js/components/theme-toggle.js',
  '/js/components/dialog-focus.js',
  '/js/components/shell-lazy.js',
  '/js/components/analytics.js',
  '/js/components/audio-toggle.js',
  '/js/components/doodle.js',
  '/js/components/mount.js',
  '/js/components/footer-landscape.js',
  '/js/components/arrive.js',
  '/js/components/ink-status.js',
  '/js/components/press-state.js',
  '/js/components/site-api.js',
  '/js/components/ink-mark.js',
  '/js/components/scroll-glide.js',
  '/js/components/talk-chip.js',
  '/js/components/edge-blur.js',
  '/js/components/control-dock.js',
  '/js/components/digit-odometer.js',
  '/js/components/view-counter.js'
];

const SCRIPT_TAG_PATTERN = /([ \t]*)<script\b([^>]*)><\/script>([ \t]*\r?\n)?/gi;

function fail(message) {
  throw new Error(`JS bundle: ${message}`);
}

function walkHtml(dir, out) {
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

function bundleShellJs(root, scripts = SHELL_SCRIPTS) {
  const parts = [];
  const included = [];
  for (const url of scripts) {
    const rel = url.replace(/^\//, '');
    const source = path.join(root, rel);
    let body;
    try {
      body = fs.readFileSync(source, 'utf8');
    } catch (error) {
      fail(`cannot read ${source}: ${error.message}`);
    }
    const trimmed = body.trim();
    const safeBody = trimmed.endsWith(';') ? trimmed : `${trimmed};`;
    parts.push(`/* bundled from ${rel} */\n${safeBody}`);
    included.push(source);
  }
  return {
    js: `${parts.join('\n')}\n`,
    included
  };
}

function parseDeferredLocalSrc(attrs) {
  if (!/\bdefer\b/i.test(attrs)) return null;
  const srcMatch = attrs.match(/\bsrc=(["'])(\/js\/[^"']+)\1/i);
  return srcMatch ? srcMatch[2] : null;
}

function rewriteHtmlScripts(html, options = {}) {
  const scripts = options.scripts || SHELL_SCRIPTS;
  const stripScripts = options.stripScripts || (options.scripts ? [] : LAZY_SHELL_SCRIPTS);
  const bundleUrl = options.bundleUrl || SHELL_BUNDLE_URL;
  const scriptSet = new Set([...scripts, ...stripScripts]);

  let replacedFirst = false;
  let matched = 0;

  const next = html.replace(SCRIPT_TAG_PATTERN, (full, indent, attrs, newline) => {
    const src = parseDeferredLocalSrc(attrs);
    if (!src || !scriptSet.has(src)) return full;
    matched += 1;
    if (!replacedFirst) {
      replacedFirst = true;
      return `${indent}<script defer src="${bundleUrl}"></script>${newline || ''}`;
    }
    return '';
  });

  return {
    html: next,
    matched,
    removed: matched > 0 ? matched - 1 : 0
  };
}

function collectRemainingDeferredScripts(html, excludeUrls = []) {
  const excluded = new Set(excludeUrls);
  const seen = new Set();
  const remaining = [];
  let match;
  SCRIPT_TAG_PATTERN.lastIndex = 0;
  while ((match = SCRIPT_TAG_PATTERN.exec(html))) {
    const src = parseDeferredLocalSrc(match[2]);
    if (!src || excluded.has(src) || seen.has(src)) continue;
    seen.add(src);
    remaining.push(src);
  }
  return remaining;
}

function pageBundleUrlFor(scripts, prefix = PAGE_BUNDLE_PREFIX) {
  const hash = crypto
    .createHash('sha256')
    .update(scripts.join('\n'))
    .digest('hex')
    .slice(0, 10);
  return `${prefix}bundle-${hash}.js`;
}

function bundleJsInDist(options) {
  const distDir = options.distDir;
  const root = options.root;
  const scripts = options.scripts || SHELL_SCRIPTS;
  const stripScripts = options.stripScripts || (options.scripts ? [] : LAZY_SHELL_SCRIPTS);
  const bundleUrl = options.bundleUrl || SHELL_BUNDLE_URL;
  const audioScripts = options.audioScripts !== undefined
    ? options.audioScripts
    : (options.scripts ? [] : AUDIO_SCRIPTS);
  const audioBundleUrl = options.audioBundleUrl || AUDIO_BUNDLE_URL;

  const { js, included } = bundleShellJs(root, scripts);
  const bundleTarget = path.join(distDir, bundleUrl.replace(/^\//, ''));
  fs.mkdirSync(path.dirname(bundleTarget), { recursive: true });
  fs.writeFileSync(bundleTarget, js);

  let audioIncluded = [];
  if (audioScripts.length > 0) {
    const audio = bundleShellJs(root, audioScripts);
    const audioTarget = path.join(distDir, audioBundleUrl.replace(/^\//, ''));
    fs.mkdirSync(path.dirname(audioTarget), { recursive: true });
    fs.writeFileSync(audioTarget, audio.js);
    audioIncluded = audio.included;
  }

  const htmlFiles = walkHtml(distDir, []);
  const excludeFromPageBundle = [bundleUrl, audioBundleUrl];
  const generatedPageBundles = new Map();
  let pages = 0;
  let removedTags = 0;
  let pageBundlePages = 0;

  for (const file of htmlFiles) {
    const original = fs.readFileSync(file, 'utf8');
    const shellResult = rewriteHtmlScripts(original, { scripts, stripScripts, bundleUrl });
    let html = shellResult.html;
    let changed = shellResult.matched > 0;
    if (shellResult.matched > 0) {
      pages += 1;
      removedTags += shellResult.removed;
    }

    const remaining = collectRemainingDeferredScripts(html, excludeFromPageBundle);
    if (remaining.length >= 2) {
      const key = remaining.join('\n');
      let pageBundleUrl = generatedPageBundles.get(key);
      if (!pageBundleUrl) {
        pageBundleUrl = pageBundleUrlFor(remaining);
        const pageBundle = bundleShellJs(root, remaining);
        const pageTarget = path.join(distDir, pageBundleUrl.replace(/^\//, ''));
        fs.mkdirSync(path.dirname(pageTarget), { recursive: true });
        fs.writeFileSync(pageTarget, pageBundle.js);
        generatedPageBundles.set(key, pageBundleUrl);
      }
      const pageResult = rewriteHtmlScripts(html, {
        scripts: remaining,
        stripScripts: [],
        bundleUrl: pageBundleUrl
      });
      if (pageResult.matched > 0) {
        html = pageResult.html;
        changed = true;
        pageBundlePages += 1;
        removedTags += pageResult.removed;
      }
    }

    if (changed) {
      fs.writeFileSync(file, html);
    }
  }

  return {
    bundle: bundleUrl,
    scripts: included.length,
    audioBundle: audioIncluded.length ? audioBundleUrl : null,
    audioScripts: audioIncluded.length,
    pages,
    pageBundles: generatedPageBundles.size,
    pageBundlePages,
    removedTags
  };
}

module.exports = {
  SHELL_BUNDLE_URL,
  AUDIO_BUNDLE_URL,
  PAGE_BUNDLE_PREFIX,
  SHELL_SCRIPTS,
  LAZY_SHELL_SCRIPTS,
  AUDIO_SCRIPTS,
  bundleShellJs,
  collectRemainingDeferredScripts,
  pageBundleUrlFor,
  rewriteHtmlScripts,
  bundleJsInDist
};
