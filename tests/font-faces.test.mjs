import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const {
  BASE_FONT_PRELOADS,
  HOME_FONT_PRELOADS,
  HOME_STYLE_PRELOAD,
  extractPreloads,
  injectPreloadsIntoHtml
} = require('../scripts/font-preloads.js');
const {
  fontPreloadViolations,
  fallbackMetricViolations
} = require('../scripts/perf-budget.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fontDir = path.join(root, 'assets', 'fonts');
const facesPath = path.join(root, 'css', 'base', 'fonts-local.css');

const WEIGHT_KEYWORDS = { normal: 400, bold: 700 };

function walk(dir, extension) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full, extension);
    return extension.test(entry.name) ? [full] : [];
  });
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

// Comments blank out to spaces so every offset and line number survives.
function blankComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

function lineCounter(src) {
  let line = 1;
  let at = 0;
  return (index) => {
    while (at < index) {
      if (src[at] === '\n') line += 1;
      at += 1;
    }
    return line;
  };
}

function weightSpan(value) {
  const text = value.trim();
  if (!text) return null;
  const parts = text.split(/\s+/).map((v) => WEIGHT_KEYWORDS[v] ?? Number(v));
  if (parts.some((n) => !Number.isFinite(n))) return null;
  return [Math.min(...parts), Math.max(...parts)];
}

// name -> hash, grouped; one group holding two names is one file paid for twice.
function duplicateGroups(entries) {
  const byHash = new Map();
  for (const entry of entries) {
    const group = byHash.get(entry.hash);
    if (group) group.push(entry.name);
    else byHash.set(entry.hash, [entry.name]);
  }
  return Array.from(byHash.values())
    .filter((names) => names.length > 1)
    .map((names) => names.sort())
    .sort();
}

function customProperties(files) {
  const defs = new Map();
  for (const file of files) {
    const src = blankComments(fs.readFileSync(file, 'utf8'));
    const re = /(--[\w-]+)\s*:\s*([^;]*);/g;
    let match;
    while ((match = re.exec(src))) {
      const list = defs.get(match[1]) || [];
      list.push(match[2].trim());
      defs.set(match[1], list);
    }
  }
  return defs;
}

// Every family a value can resolve to, custom properties expanded, aliases kept.
function familyCandidates(value, defs, seen = new Set(), out = new Set()) {
  for (const ref of value.match(/var\(\s*(--[\w-]+)/g) || []) {
    const name = /var\(\s*(--[\w-]+)/.exec(ref)[1];
    if (seen.has(name)) continue;
    seen.add(name);
    for (const def of defs.get(name) || []) familyCandidates(def, defs, seen, out);
  }
  const bare = value.replace(/var\([^()]*(?:\([^()]*\)[^()]*)*\)/g, ' ');
  for (const part of bare.split(',')) {
    const token = part.trim().replace(/^["']|["']$/g, '');
    if (token) out.add(token);
  }
  return out;
}

function weightCandidates(value, defs, seen = new Set(), out = []) {
  for (const ref of value.match(/var\(\s*(--[\w-]+)/g) || []) {
    const name = /var\(\s*(--[\w-]+)/.exec(ref)[1];
    if (seen.has(name)) continue;
    seen.add(name);
    for (const def of defs.get(name) || []) weightCandidates(def, defs, seen, out);
  }
  const span = weightSpan(value.replace(/var\([^()]*(?:\([^()]*\)[^()]*)*\)/g, ' '));
  if (span) out.push(span);
  return out;
}

// family -> declared [min, max] weight spans, straight from the @font-face rules.
function faceSpans(src) {
  const faces = [];
  const re = /@font-face\s*\{([^{}]*)\}/g;
  let match;
  while ((match = re.exec(src))) {
    const body = match[1];
    const family = /font-family:\s*([^;]+);/.exec(body);
    const weight = /font-weight:\s*([^;]+);/.exec(body);
    const file = /url\(\s*['"]?([^'")]+)/.exec(body);
    if (!family || !weight) continue;
    const span = weightSpan(weight[1]);
    if (!span) continue;
    faces.push({
      family: family[1].split(',')[0].trim().replace(/^["']|["']$/g, ''),
      min: span[0],
      max: span[1],
      file: file ? file[1].trim() : ''
    });
  }
  return faces;
}

function spansByFamily(faces) {
  const spans = new Map();
  for (const face of faces) {
    const list = spans.get(face.family) || [];
    list.push([face.min, face.max]);
    spans.set(face.family, list);
  }
  return spans;
}

// The family body inherits, for rules that name none anywhere in their own file.
function documentFamilies(allRules, defs, declared) {
  const families = new Set();
  for (const rule of allRules) {
    const roots = rule.selector.split(',').map((part) => part.trim());
    if (!roots.some((part) => part === 'body' || part === 'html' || part === ':root')) continue;
    const decl = /(^|[;\s])font-family:\s*([^;]+)/.exec(rule.body);
    if (decl) for (const family of familyCandidates(decl[2], defs)) {
      if (declared.has(family)) families.add(family);
    }
  }
  return Array.from(families);
}

// Every font-weight declaration in every rule, judged: the family comes from the
// rule's own font-family, else from a matching selector in the same file, else
// from the family body inherits. Unresolvable is a skip, never a failure, so a
// cascade-only rule never turns the suite red.
function fontAsks(allRules, defs, declared) {
  const fallback = documentFamilies(allRules, defs, declared);
  const byFile = new Map();
  for (const rule of allRules) {
    const list = byFile.get(rule.rel) || [];
    list.push(rule);
    byFile.set(rule.rel, list);
  }
  const asks = [];
  const skipped = [];
  for (const rule of allRules) {
    const weightDecl = /(^|[;\s])font-weight:\s*([^;]+)/.exec(rule.body);
    if (!weightDecl) continue;
    let families = selectorFamilies(rule, byFile.get(rule.rel), defs, declared);
    if (!families.length) families = fallback;
    families = families.slice().sort();
    if (!families.length) {
      // A skip is right - a cascade-only rule must never red the suite - but a
      // silent skip is where a future miss hides, so every one is printed.
      skipped.push({
        file: rule.rel,
        line: rule.lineAt(weightDecl.index + weightDecl[0].indexOf('font-weight:')),
        selector: rule.selector.trim()
      });
      continue;
    }
    const weights = weightCandidates(weightDecl[2], defs)
      .flatMap(([min, max]) => (min === max ? [min] : [min, max]))
      .sort((a, b) => a - b);
    for (const family of families) {
      for (const weight of weights) {
        asks.push({
          file: rule.rel,
          line: rule.lineAt(weightDecl.index + weightDecl[0].indexOf('font-weight:')),
          family,
          weight
        });
      }
    }
  }
  return { asks, skipped };
}

// A weight must come from a face the element's own family actually ships.
// footer-landscape.css asked the label for 650 through the plex-mono it
// inherits from .site-footer-group-label; plex-mono ships 400 and 600 only, so
// the browser faked the bold (fixed to 600, 5 Dec 2026). Rules that do not
// name a family resolve theirs from the element's own class rule, then from an
// ancestor selector in the same file.
const footerLandscapePath = path.join(root, 'css', 'components', 'footer-landscape.css');

function cssRules(file) {
  const src = blankComments(fs.readFileSync(file, 'utf8'));
  const line = lineCounter(src);
  const rules = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = re.exec(src))) {
    const selector = match[1].trim();
    if (!selector || /^@/.test(selector)) continue;
    const bodyStart = match.index + match[1].length + 1;
    rules.push({
      rel: path.relative(root, file),
      selector,
      body: match[2],
      lineAt: (offset) => line(bodyStart + offset)
    });
  }
  return rules;
}

function lastCompound(selector) {
  const parts = selector.split(/\s+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}

function selectorFamilies(rule, allRules, defs, declared) {
  const families = new Set();
  const add = (value) => {
    for (const family of familyCandidates(value, defs)) {
      if (declared.has(family)) families.add(family);
    }
  };
  const own = /(^|[;\s])font-family:\s*([^;]+)/.exec(rule.body);
  if (own) add(own[2]);
  if (families.size) return Array.from(families);
  const tail = lastCompound(rule.selector);
  const tokens = new Set(rule.selector.split(/\s+/).filter(Boolean));
  for (const other of allRules) {
    const decl = /(^|[;\s])font-family:\s*([^;]+)/.exec(other.body);
    if (!decl) continue;
    const otherTail = lastCompound(other.selector);
    if (otherTail === tail || tokens.has(otherTail)) add(decl[2]);
  }
  return Array.from(families);
}

function uncovered(asks, spans) {
  return asks
    .filter((ask) => {
      const list = spans.get(ask.family) || [];
      return !list.some(([min, max]) => ask.weight >= min && ask.weight <= max);
    })
    .map((ask) => `${ask.file}:${ask.line} ${ask.family} ${ask.weight}`);
}

test('font faces: no two self-hosted font files share a sha256', () => {
  const files = walk(fontDir, /\.(woff2?|ttf|otf)$/i);
  assert.ok(files.length >= 6, 'expected the real font set');
  const entries = files.map((file) => ({ name: path.relative(root, file), hash: sha256(file) }));
  assert.deepEqual(duplicateGroups(entries), [], 'one file is shipped under several names');
});

test('font faces: the duplicate checker rejects two names for one file', () => {
  const entries = [
    { name: 'plex-sans-400.woff2', hash: 'aa11' },
    { name: 'plex-sans-600.woff2', hash: 'aa11' },
    { name: 'plex-mono-400.woff2', hash: 'bb22' },
    { name: 'plex-mono-600.woff2', hash: 'cc33' }
  ];
  assert.deepEqual(duplicateGroups(entries), [['plex-sans-400.woff2', 'plex-sans-600.woff2']]);
  entries[1].hash = 'dd44';
  assert.deepEqual(duplicateGroups(entries), []);
});

test('font faces: every font-weight the css asks has a declared face', () => {
  const files = walk(path.join(root, 'css'), /\.css$/);
  const defs = customProperties(files);
  const faces = faceSpans(blankComments(fs.readFileSync(facesPath, 'utf8')));
  const spans = spansByFamily(faces);
  const declared = new Set(spans.keys());
  assert.ok(declared.size >= 5, 'expected the self-hosted family set');
  const allRules = files.flatMap(cssRules);
  const { asks, skipped } = fontAsks(allRules, defs, declared);
  const skippedLine = `font-faces: skipped ${skipped.length} font-weight declaration(s) whose family resolves nowhere`;
  if (skipped.length) {
    console.log([skippedLine + ':'].concat(skipped.map((row) => `  ${row.file}:${row.line} ${row.selector}`)).join('\n'));
  } else {
    console.log(`${skippedLine} - every declaration resolved`);
  }
  assert.ok(asks.length > 40, 'expected the real weight ask set');
  assert.deepEqual(uncovered(asks, spans), [], 'the requested weight has no face to serve it');
});

test('font faces: the coverage checker rejects a static gap and accepts a range', () => {
  const spans = spansByFamily([
    { family: 'plex-sans', min: 400, max: 400, file: '' },
    { family: 'plex-sans', min: 600, max: 600, file: '' }
  ]);
  const asks = [
    { file: 'css/x.css', line: 7, family: 'plex-sans', weight: 500 },
    { file: 'css/x.css', line: 9, family: 'plex-sans', weight: 600 }
  ];
  assert.deepEqual(uncovered(asks, spans), ['css/x.css:7 plex-sans 500']);
  spans.set('plex-sans', [[100, 700]]);
  assert.deepEqual(uncovered(asks, spans), []);
});

test('font faces: every footer-landscape weight is shipped by the family that inherits it', () => {
  const files = walk(path.join(root, 'css'), /\.css$/);
  const defs = customProperties(files);
  const faces = faceSpans(blankComments(fs.readFileSync(facesPath, 'utf8')));
  const spans = spansByFamily(faces);
  const declared = new Set(spans.keys());
  const allRules = files.flatMap(cssRules);
  const asks = [];
  for (const rule of cssRules(footerLandscapePath)) {
    const decl = /(^|[;\s])font-weight:\s*([^;]+)/.exec(rule.body);
    if (!decl) continue;
    const span = weightSpan(decl[2]);
    if (!span) continue;
    const families = selectorFamilies(rule, allRules, defs, declared);
    for (const weight of span[0] === span[1] ? [span[0]] : [span[0], span[1]]) {
      asks.push({ file: rule.rel, line: rule.lineAt(decl.index), families, weight });
    }
  }
  assert.ok(asks.length >= 4, 'expected the footer weight set');
  const missing = asks
    .filter((ask) => ask.families.length === 0 ||
      !ask.families.some((family) =>
        (spans.get(family) || []).some(([min, max]) => ask.weight >= min && ask.weight <= max)))
    .map((ask) => `${ask.file}:${ask.line} ${ask.families.join('/') || 'no resolved family'} ${ask.weight}`);
  assert.deepEqual(missing, [], 'the footer asks a weight its family does not ship');
});

test('font faces: a declared weight range reads as one face', () => {
  const faces = faceSpans(blankComments(
    "/* latin */\n@font-face {\n  font-family: 'plex-sans';\n  font-style: normal;\n" +
    "  font-weight: 400 700;\n  src: url('/assets/fonts/plex-sans-400-700.woff2') format('woff2');\n}"
  ));
  assert.deepEqual(faces, [
    { family: 'plex-sans', min: 400, max: 700, file: '/assets/fonts/plex-sans-400-700.woff2' }
  ]);
});

test('font preloads: every built HTML page with <head> carries critical font preloads and homepage preloads main.css', () => {
  const distDir = path.join(root, 'dist');
  const mainCss = fs.readFileSync(path.join(distDir, 'css', 'main.css'), 'utf8');
  const htmlFiles = walk(distDir, /\.html$/);
  const withHead = htmlFiles.filter((file) => /<head\b[^>]*>/i.test(fs.readFileSync(file, 'utf8')));
  assert.ok(withHead.length >= 50, `expected built HTML pages in dist/, got ${withHead.length}`);

  assert.deepEqual(fontPreloadViolations(distDir, mainCss), []);

  // Secondary faces must stay unpreloaded so they load on demand.
  const secondary = new Set([
    '/assets/fonts/architects-daughter-400.woff2',
    '/assets/fonts/plex-mono-600.woff2'
  ]);
  for (const file of withHead) {
    const html = fs.readFileSync(file, 'utf8');
    const rel = path.relative(distDir, file).split(path.sep).join('/');
    const preloads = extractPreloads(html);
    const fontPreloads = preloads.filter((p) => (p.as || '').toLowerCase() === 'font');
    const expected = rel === 'index.html' ? HOME_FONT_PRELOADS : BASE_FONT_PRELOADS;
    assert.deepEqual(
      fontPreloads.map((p) => p.href).sort(),
      expected.slice().sort(),
      `${rel}: unexpected preloaded font set`
    );
    for (const p of fontPreloads) {
      assert.equal(p.type, 'font/woff2', `${rel}: ${p.href} missing type="font/woff2"`);
      assert.ok(Object.prototype.hasOwnProperty.call(p, 'crossorigin'), `${rel}: ${p.href} missing crossorigin`);
      assert.ok(!secondary.has(p.href), `${rel}: secondary font ${p.href} should not be preloaded`);
    }
  }

  const homeHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  const homeStylePreloads = extractPreloads(homeHtml).filter(
    (p) => (p.as || '').toLowerCase() === 'style' && p.href === HOME_STYLE_PRELOAD
  );
  assert.equal(homeStylePreloads.length, 1, 'dist/index.html must preload /css/main.css as style');
});

test('font preloads: injector is idempotent and skips non-HTML documents without <head>', () => {
  const sample = '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>T</title></head><body></body></html>';
  const once = injectPreloadsIntoHtml(sample, { isHome: true });
  assert.equal(once.injected, 4);
  const twice = injectPreloadsIntoHtml(once.html, { isHome: true });
  assert.equal(twice.injected, 0);
  assert.equal(twice.html, once.html);

  const verification = 'google-site-verification: googlee57e004af9024243.html\n';
  const skipped = injectPreloadsIntoHtml(verification, { isHome: false });
  assert.equal(skipped.injected, 0);
  assert.equal(skipped.html, verification);
});

test('font preloads, negative control: missing critical preload or unknown font URL is caught', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'font-preload-neg-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const mainCss = "@font-face{font-family:'plex-sans';src:url('/assets/fonts/plex-sans-400.woff2')}@font-face{font-family:'space-grotesk';src:url('/assets/fonts/space-grotesk-400.woff2')}";

  fs.writeFileSync(
    path.join(tmp, 'about.html'),
    '<!DOCTYPE html><html><head><meta charset="UTF-8"><link rel="preload" href="/assets/fonts/ghost-900.woff2" as="font" type="font/woff2" crossorigin></head><body></body></html>'
  );

  const violations = fontPreloadViolations(tmp, mainCss);
  assert.ok(violations.some((v) => v.includes('missing required font preload /assets/fonts/plex-sans-400.woff2')));
  assert.ok(violations.some((v) => v.includes('missing required font preload /assets/fonts/space-grotesk-400.woff2')));
  assert.ok(violations.some((v) => v.includes('ghost-900.woff2 is not declared in dist/css/main.css')));
});

test('font fallbacks: source and built CSS define metric-adjusted fallbacks for every primary font stack', () => {
  const sourceCombined =
    fs.readFileSync(path.join(root, 'css', 'base', 'fonts-fallbacks.css'), 'utf8') +
    '\n' +
    fs.readFileSync(path.join(root, 'css', 'base', 'fonts.css'), 'utf8');
  assert.deepEqual(fallbackMetricViolations(sourceCombined), []);

  const builtMainCss = fs.readFileSync(path.join(root, 'dist', 'css', 'main.css'), 'utf8');
  assert.deepEqual(fallbackMetricViolations(builtMainCss), []);

  // Negative control: dropping size-adjust from a fallback face is caught.
  const broken = sourceCombined.replace(/size-adjust:\s*99\.4%;/, '');
  const violations = fallbackMetricViolations(broken);
  assert.ok(violations.some((v) => v.includes("'plex-sans-fallback' missing size-adjust")));
});
