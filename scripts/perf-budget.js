#!/usr/bin/env node
'use strict';

/**
 * Custom performance budget gate.
 *
 * Runs after build + optimize. Counts what a browser must request for each
 * key page, checks the CSS entries are flat, reports duplicated font files,
 * and fails on hard limits. No third-party code.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {
  HOME_STYLE_PRELOAD,
  PRIMARY_FONT_STACKS,
  extractPreloads,
  requiredFontPreloadsFor
} = require('./font-preloads');

const root = process.cwd();
const dist = path.join(root, 'dist');
// The only folder that can hold published audio.
const audioDir = path.join(dist, 'assets', 'audio');

const pages = [
  { name: 'home', file: 'index.html' },
  { name: 'projects', file: 'projects/index.html' },
  { name: 'about', file: 'about/index.html' },
  { name: 'case study', file: 'projects/aviz-health/index.html' }
];

// The pond loop is the only media the site publishes: 146,695 bytes encoded on
// 6 Dec 2026, a 14.00 s re-cut of the approved bed with the wind band removed
// (high-pass at 700 Hz) so the rain drops carry the loop. This measurement is
// the single owner of both media lines below: they are derived from it, and the
// gate weighs the bytes it measures in dist/ against them, so a file that grows
// fails by itself without anyone editing a number. The old hand-set pair was
// 180,000 and 217,000, and the test then compared the two constants to each
// other, which is the half that could never fail; the gate's measured side is
// the half that can. A swapped or re-encoded file comes with a re-measured
// number (tests/perf-budget-media.test.mjs pins the shipped file to it).
const MEDIA_MEASURED = 146695;
// Derived, never hand-tuned: warn at 10% over the recorded measurement, fail
// at 50% over, which is the headroom the tests state. Neither may rise past the
// hand-set pair this file shipped before it learned to derive (180,000 and
// 217,000): that pair is the absolute floor now, so a re-measure that grows the
// file cannot lift the gate along with it, and growth between two runs is still
// caught at the old line.
const MEDIA_FLOOR_WARN = 180000;
const MEDIA_FLOOR_CEILING = 217000;
const MEDIA_WARN = Math.min(MEDIA_FLOOR_WARN, Math.round(MEDIA_MEASURED * 1.1));
const MEDIA_CEILING = Math.min(MEDIA_FLOOR_CEILING, Math.round(MEDIA_MEASURED * 1.5));

// Preferred-format image bytes per page (AVIF inside <picture> plus shared
// non-picture image assets). Derived using the same floor-capped pattern as
// mediaBytes above so ceilings cannot ratchet up across re-measures.
const IMG_MEASURED = {
  home: 294368,
  projects: 390629,
  about: 102290,
  'case study': 205528
};
const IMG_FLOOR_WARN = {
  home: 350000,
  projects: 450000,
  about: 120000,
  'case study': 240000
};
const IMG_FLOOR_CEILING = {
  home: 450000,
  projects: 600000,
  about: 160000,
  'case study': 320000
};
const IMG_WARN = Object.fromEntries(
  Object.entries(IMG_MEASURED).map(([name, measured]) => [
    name,
    Math.min(IMG_FLOOR_WARN[name], Math.round(measured * 1.1))
  ])
);
const IMG_CEILING = Object.fromEntries(
  Object.entries(IMG_MEASURED).map(([name, measured]) => [
    name,
    Math.min(IMG_FLOOR_CEILING[name], Math.round(measured * 1.5))
  ])
);

const WARN = { requests: 65, cssBytes: 450000, jsBytes: 300000, imgBytes: IMG_WARN, mediaBytes: MEDIA_WARN };
const FAIL = { requests: 80, cssBytes: 550000, jsBytes: 400000, fontsBytes: 300000, imgBytes: IMG_CEILING, mediaBytes: MEDIA_CEILING };

const IMAGE = /\.(?:png|jpe?g|svg|webp|avif)$/i;

// Media a page can ask for. The dark theme's pond loop is the only audio the
// site ships; it is fetched from script, not named in the HTML, so its bytes
// are measured on disk under assets/audio as well as in the reference scan.
const MEDIA = /\.(?:m4a|mp3|ogg|opus|wav|aac|flac)$/i;

// Set this to true in the same commit that deletes the duplicate font files,
// then a duplicate byte-for-byte copy fails the gate instead of warning.
const FONT_DUPLICATES_FAIL = true;

function read(rel) {
  return fs.readFileSync(path.join(dist, rel), 'utf8');
}

function bytes(rel) {
  try {
    return fs.statSync(path.join(dist, rel)).size;
  } catch {
    return 0;
  }
}

function localRefs(html) {
  const refs = new Set();
  const attr = /(?:href|src)="(\/[^"]+\.(?:css|js|png|jpe?g|svg|webp|avif|woff2?|m4a|mp3|ogg|opus|wav|aac|flac))"/g;
  let match;
  while ((match = attr.exec(html))) refs.add(match[1]);
  // One browser request per declared src. srcset variants are alternatives,
  // not extra requests, so they are not counted here.
  return Array.from(refs);
}

function pickSrcsetCandidate(srcset) {
  let bestUrl = null;
  let bestWidth = -1;
  for (const part of srcset.split(',')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;
    const url = tokens[0];
    if (!url.startsWith('/')) continue;
    const desc = tokens[1] || '';
    const wMatch = desc.match(/^(\d+)w$/i);
    const width = wMatch ? Number(wMatch[1]) : 0;
    if (bestUrl === null || width >= bestWidth) {
      bestUrl = url;
      bestWidth = width;
    }
  }
  return bestUrl;
}

function pageImageRefs(html) {
  const pictureRe = /<picture\b[^>]*>([\s\S]*?)<\/picture>/gi;
  const preferredInPictures = [];
  const fallbackInPictures = [];

  for (const match of html.matchAll(pictureRe)) {
    const inner = match[1];
    const sources = [];
    for (const sm of inner.matchAll(/<source\b([^>]*)>/gi)) {
      const attrs = sm[1];
      const typeMatch = attrs.match(/\btype="([^"]+)"/i);
      const srcsetMatch = attrs.match(/\bsrcset="([^"]+)"/i);
      if (srcsetMatch) {
        sources.push({
          type: typeMatch ? typeMatch[1].toLowerCase() : '',
          srcset: srcsetMatch[1]
        });
      }
    }
    const preferredSource = sources.find((s) => s.type === 'image/avif')
      || sources.find((s) => s.type === 'image/webp')
      || sources[0]
      || null;
    const imgMatch = inner.match(/<img\b[^>]*\bsrc="(\/[^"]+)"/i);
    const fallbackUrl = imgMatch && IMAGE.test(imgMatch[1]) ? imgMatch[1] : null;
    const preferredUrl = preferredSource ? pickSrcsetCandidate(preferredSource.srcset) : null;

    if (fallbackUrl) fallbackInPictures.push(fallbackUrl);
    if (preferredUrl && IMAGE.test(preferredUrl)) preferredInPictures.push(preferredUrl);
    else if (fallbackUrl) preferredInPictures.push(fallbackUrl);
  }

  const outsideHtml = html.replace(pictureRe, '');
  const outsideImages = localRefs(outsideHtml).filter((ref) => IMAGE.test(ref));

  return {
    preferred: Array.from(new Set([...outsideImages, ...preferredInPictures])),
    fallback: Array.from(new Set([...outsideImages, ...fallbackInPictures]))
  };
}

// Every audio file in the built output, whether a page names it or a script
// fetches it after an opt in. The bytes themselves come from mediaBytesIn.
function audioFiles() {
  if (!fs.existsSync(audioDir)) return [];
  return walkFiles(audioDir, []).filter((file) => MEDIA.test(file));
}

// Sum every audio or video byte under a directory, at any depth. A viewer
// downloads the pond from script, never from a page's HTML, so the reference
// scan alone would never see it.
function mediaBytesIn(dir) {
  if (!fs.existsSync(dir)) return 0;
  return walkFiles(dir, [])
    .filter((file) => MEDIA.test(file))
    .reduce((sum, file) => sum + fs.statSync(file).size, 0);
}

function fontsFromCss() {
  const fonts = new Set();
  const dir = path.join(dist, 'css');
  const walk = (current) => {
    for (const name of fs.readdirSync(current)) {
      const full = path.join(current, name);
      if (fs.statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (!name.endsWith('.css')) continue;
      const css = fs.readFileSync(full, 'utf8');
      const re = /url\(['"]?(\/assets\/fonts\/[^'")]+)['"]?\)/g;
      let match;
      while ((match = re.exec(css))) fonts.add(match[1]);
    }
  };
  walk(dir);
  return Array.from(fonts);
}

function walkFiles(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function duplicateFontGroups() {
  const dir = path.join(dist, 'assets', 'fonts');
  if (!fs.existsSync(dir)) return [];
  const byHash = new Map();
  // Font files only; other assets are not hashed by this check yet.
  const files = walkFiles(dir, []).filter((file) => /\.(woff2?|ttf|otf)$/i.test(file));
  for (const file of files) {
    const hash = sha256(file);
    const group = byHash.get(hash);
    if (group) group.push(file);
    else byHash.set(hash, [file]);
  }
  return Array.from(byHash.values()).filter((group) => group.length > 1);
}

function checkFontDuplicates() {
  const groups = duplicateFontGroups();
  if (!groups.length) return;
  const wasted = groups.reduce(
    (sum, group) => sum + (group.length - 1) * fs.statSync(group[0]).size, 0);
  const copies = groups
    .map((group) => group.map((file) => path.relative(dist, file)).join(' = '))
    .join(', ');
  const message = `${groups.length} duplicate font group(s), ${wasted} wasted bytes: ${copies}`;
  if (FONT_DUPLICATES_FAIL) fail(message);
  else warn(message);
}

function fontsInCssText(css) {
  const fonts = new Set();
  const re = /url\(\s*['"]?(\/assets\/fonts\/[^'")]+)['"]?\s*\)/g;
  let match;
  while ((match = re.exec(css))) fonts.add(match[1]);
  return fonts;
}

function fallbackMetricViolations(css) {
  const violations = [];
  const faces = new Map();
  const faceRe = /@font-face\s*\{([^{}]*)\}/g;
  let match;
  while ((match = faceRe.exec(css))) {
    const body = match[1];
    const fam = /font-family\s*:\s*([^;]+)/i.exec(body);
    if (!fam) continue;
    const name = fam[1].split(',')[0].trim().replace(/^["']|["']$/g, '');
    faces.set(name, body);
  }

  for (const { token, fallback } of PRIMARY_FONT_STACKS) {
    const tokenRe = new RegExp(`${token}\\s*:\\s*([^;}\\n]+)`);
    const tokenMatch = tokenRe.exec(css);
    if (!tokenMatch) {
      violations.push(`missing ${token} custom property in dist/css/main.css`);
      continue;
    }
    const families = tokenMatch[1]
      .split(',')
      .map((part) => part.trim().replace(/^["']|["']$/g, ''));
    if (!families.includes(fallback)) {
      violations.push(`${token} does not reference metric-adjusted fallback '${fallback}'`);
    }
    const body = faces.get(fallback);
    if (!body) {
      violations.push(`missing @font-face for '${fallback}'`);
      continue;
    }
    if (!/local\(/i.test(body)) violations.push(`'${fallback}' missing local(...) src`);
    for (const desc of ['size-adjust', 'ascent-override', 'descent-override', 'line-gap-override']) {
      if (!new RegExp(`(?:^|[;\\s])${desc}\\s*:`, 'i').test(body)) {
        violations.push(`'${fallback}' missing ${desc} descriptor`);
      }
    }
  }
  return violations;
}

function fontPreloadViolations(distDir, mainCss) {
  const violations = [];
  const declaredFonts = fontsInCssText(mainCss);
  const htmlFiles = walkFiles(distDir, []).filter((file) => file.endsWith('.html'));

  for (const file of htmlFiles) {
    const html = fs.readFileSync(file, 'utf8');
    if (!/<head\b[^>]*>/i.test(html)) continue;
    const rel = path.relative(distDir, file).split(path.sep).join('/');
    const preloads = extractPreloads(html);
    const fontPreloads = preloads.filter((p) => (p.as || '').toLowerCase() === 'font');
    const fontHrefs = new Set(fontPreloads.map((p) => p.href));

    for (const reqHref of requiredFontPreloadsFor(rel)) {
      if (!fontHrefs.has(reqHref)) {
        violations.push(`${rel}: missing required font preload ${reqHref}`);
      }
    }

    for (const preload of fontPreloads) {
      if (!preload.href) continue;
      if (!declaredFonts.has(preload.href)) {
        violations.push(`${rel}: preloaded font ${preload.href} is not declared in dist/css/main.css`);
      }
      if (!Object.prototype.hasOwnProperty.call(preload, 'crossorigin')) {
        violations.push(`${rel}: font preload ${preload.href} missing crossorigin attribute`);
      }
    }

    if (rel === 'index.html') {
      const hasMainCssPreload = preloads.some(
        (p) => (p.as || '').toLowerCase() === 'style' && p.href === HOME_STYLE_PRELOAD
      );
      if (!hasMainCssPreload) {
        violations.push(`${rel}: missing style preload for ${HOME_STYLE_PRELOAD}`);
      }
    }
  }
  return violations;
}

function checkFontPreloadsAndFallbacks() {
  const mainCssPath = path.join(dist, 'css', 'main.css');
  if (!fs.existsSync(mainCssPath)) return;
  const mainCss = fs.readFileSync(mainCssPath, 'utf8');
  for (const msg of fontPreloadViolations(dist, mainCss)) fail(msg);
  for (const msg of fallbackMetricViolations(mainCss)) fail(msg);
}

let failed = false;
let warned = false;

function fail(message) {
  failed = true;
  console.log(`[FAIL] ${message}`);
}

function warn(message) {
  warned = true;
  console.log(`[WARN] ${message}`);
}
function main() {

  const fonts = fontsFromCss();
  const fontBytes = fonts.reduce((sum, url) => sum + bytes(url.slice(1)), 0);
  if (fontBytes > FAIL.fontsBytes) fail(`fonts ${fontBytes} bytes over ${FAIL.fontsBytes}`);

  console.log('page          requests  cssBytes  jsBytes  imgBytes  fallbackImg mediaBytes');
  for (const page of pages) {
    let html;
    try {
      html = read(page.file);
    } catch {
      fail(`${page.name}: missing ${page.file}`);
      continue;
    }
    const refs = localRefs(html);
    const css = refs.filter((ref) => ref.endsWith('.css'));
    const js = refs.filter((ref) => ref.endsWith('.js'));
    const imgRefs = pageImageRefs(html);
    const media = refs.filter((ref) => MEDIA.test(ref));
    const all = Array.from(new Set([...refs, ...fonts]));
    const cssBytes = css.reduce((sum, ref) => sum + bytes(ref.slice(1)), 0);
    const jsBytes = js.reduce((sum, ref) => sum + bytes(ref.slice(1)), 0);
    const imgBytes = imgRefs.preferred.reduce((sum, ref) => sum + bytes(ref.slice(1)), 0);
    const fallbackImgBytes = imgRefs.fallback.reduce((sum, ref) => sum + bytes(ref.slice(1)), 0);
    const pageMediaBytes = media.reduce((sum, ref) => sum + bytes(ref.slice(1)), 0);
    console.log(
      `${page.name.padEnd(13)} ${String(all.length).padEnd(9)} ${String(cssBytes).padEnd(9)} ` +
      `${String(jsBytes).padEnd(8)} ${String(imgBytes).padEnd(9)} ${String(fallbackImgBytes).padEnd(11)} ${pageMediaBytes}`
    );

    if (all.length > FAIL.requests) fail(`${page.name}: ${all.length} requests over ${FAIL.requests}`);
    else if (all.length > WARN.requests) warn(`${page.name}: ${all.length} requests over ${WARN.requests}`);
    if (cssBytes > FAIL.cssBytes) fail(`${page.name}: CSS ${cssBytes} bytes over ${FAIL.cssBytes}`);
    else if (cssBytes > WARN.cssBytes) warn(`${page.name}: CSS ${cssBytes} bytes over ${WARN.cssBytes}`);
    if (jsBytes > FAIL.jsBytes) fail(`${page.name}: JS ${jsBytes} bytes over ${FAIL.jsBytes}`);
    else if (jsBytes > WARN.jsBytes) warn(`${page.name}: JS ${jsBytes} bytes over ${WARN.jsBytes}`);
    const imgFail = FAIL.imgBytes[page.name];
    const imgWarn = WARN.imgBytes[page.name];
    if (imgFail && imgBytes > imgFail) fail(`${page.name}: images ${imgBytes} bytes over ${imgFail}`);
    else if (imgWarn && imgBytes > imgWarn) warn(`${page.name}: images ${imgBytes} bytes over ${imgWarn}`);
    if (pageMediaBytes > FAIL.mediaBytes) fail(`${page.name}: media ${pageMediaBytes} bytes over ${FAIL.mediaBytes}`);
    else if (pageMediaBytes > WARN.mediaBytes) warn(`${page.name}: media ${pageMediaBytes} bytes over ${WARN.mediaBytes}`);

    for (const ref of css) {
      const file = path.join(dist, ref.slice(1));
      const body = fs.readFileSync(file, 'utf8');
      if (/@import\b/.test(body)) fail(`${page.name}: ${ref} still contains @import`);
    }
  }

  const apple = walkFiles(dist, []).filter((file) => path.basename(file).startsWith('._'));
  if (apple.length) fail(`${apple.length} AppleDouble files in dist`);

  // Media a script fetches never appears in a page's HTML, so weigh every
  // audio file in the build instead of trusting the reference scan alone.
  const audio = audioFiles();
  const audioBytes = mediaBytesIn(audioDir);
  if (audio.length) {
    console.log(`audio in dist: ${audio.length} file(s), ${audioBytes} bytes (recorded ${MEDIA_MEASURED})`);
    if (audioBytes > FAIL.mediaBytes) fail(`media ${audioBytes} bytes over ${FAIL.mediaBytes}`);
    else if (audioBytes > WARN.mediaBytes) warn(`media ${audioBytes} bytes over ${WARN.mediaBytes}`);
  }

  checkFontDuplicates();
  checkFontPreloadsAndFallbacks();

  if (failed) {
    console.log('\nPERF_BUDGET_FAIL');
    process.exit(1);
  }
  if (warned) console.log('\nPERF_BUDGET_WARN');
  else console.log('\nPERF_BUDGET_PASS');
}

if (require.main === module) main();

module.exports = {
  mediaBytesIn, pageImageRefs,
  MEDIA_MEASURED, MEDIA_WARN, MEDIA_CEILING,
  MEDIA_FLOOR_WARN, MEDIA_FLOOR_CEILING,
  IMG_MEASURED, IMG_WARN, IMG_CEILING,
  IMG_FLOOR_WARN, IMG_FLOOR_CEILING,
  fontPreloadViolations, fallbackMetricViolations
};
