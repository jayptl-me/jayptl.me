// Every path this site advertises in llms.txt must resolve on the static host.
//
// The bug this exists for: release d0ce197 added
// "Site health endpoint (https://jayptl.me/api/health)" to llms.txt, while the
// handler lives only in scripts/server.js - which the static host never runs and
// render.yaml never rewrites. Visitors and model crawlers were handed a 404 by the
// site's own machine-readable index. A link list is a claim; a claim needs a check.
//
// Negative control (proves this test can fail): put that line back and rerun.
//   - it fails with "llms.txt advertises /api/health, which the built tree does not serve"
// Passing means: for every same-origin path in llms.txt, dist/ has a file, a
// directory index, or render.yaml rewrites the path to one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

const distExists = fs.existsSync(dist);
if (!distExists) {
  console.error('dist/ not found - run `bun run build` (or `node scripts/build.js`) before tests.');
}
assert.ok(distExists, 'dist/ must exist (run the build first)');

const ORIGIN = 'https://jayptl.me';

/** render.yaml rewrite sources, read without a YAML dependency (the shape is flat). */
function rewriteSources() {
  const text = fs.readFileSync(path.join(root, 'render.yaml'), 'utf8');
  const sources = new Set();
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    if (!/^\s*-\s*type:\s*rewrite\s*$/.test(lines[i])) continue;
    // source and destination are the next two indented keys of the same item
    for (let j = i + 1; j < lines.length && j <= i + 3; j += 1) {
      const m = lines[j].match(/^\s*source:\s*(\S+)\s*$/);
      if (m) sources.add(m[1]);
    }
  }
  return sources;
}

function isServed(requestPath) {
  const rel = requestPath.replace(/^\/+/, '');
  if (!rel) return fs.existsSync(path.join(dist, 'index.html'));
  if (fs.existsSync(path.join(dist, rel)) && fs.statSync(path.join(dist, rel)).isFile()) return true;
  if (fs.existsSync(path.join(dist, rel, 'index.html'))) return true;
  return rewriteSources().has(requestPath);
}

/** Same-origin paths advertised in dist/llms.txt, deduplicated, in file order. */
function advertisedPaths() {
  const text = fs.readFileSync(path.join(dist, 'llms.txt'), 'utf8');
  const found = new Set();
  for (const m of text.matchAll(/\]\((https:\/\/jayptl\.me[^)\s]*)\)/g)) {
    const url = m[1];
    const requestPath = url.slice(ORIGIN.length).split('#')[0].split('?')[0];
    found.add(requestPath || '/');
  }
  return [...found];
}

test('every same-origin path llms.txt advertises resolves in the built tree', () => {
  const paths = advertisedPaths();
  assert.ok(paths.length > 10, `expected the full index, found ${paths.length} same-origin links`);

  const broken = paths.filter((p) => !isServed(p));
  assert.deepEqual(
    broken,
    [],
    `llms.txt advertises ${broken.join(', ')}, which the built tree does not serve. ` +
      'Either publish the path, add a render.yaml rewrite to a real file, or stop advertising it.'
  );
});

test('the withdrawn health endpoint is not advertised on the static host', () => {
  const text = fs.readFileSync(path.join(dist, 'llms.txt'), 'utf8');
  assert.ok(
    !text.includes('https://jayptl.me/api/health'),
    'the production static host returns 404 for /api/health; llms.txt must not link to it'
  );
  // The endpoint itself stays: it is real for self-hosted Node deployments.
  const server = fs.readFileSync(path.join(root, 'scripts/server.js'), 'utf8');
  assert.ok(server.includes("requestPath === '/api/health'"), 'the local server keeps its handler');
});

test('the check can fail: a path with no file and no rewrite is reported', () => {
  const ghost = '/api/health';
  assert.equal(isServed(ghost), false, `${ghost} must not resolve while the host does not serve it`);
  assert.equal(isServed('/llms.txt'), true, 'a real published file resolves');
  assert.equal(isServed('/about'), true, 'a rewritten clean URL resolves');
});
