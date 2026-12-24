// Every page also ships as Markdown, at /<page>.md and /pages/<page>.md. A search
// engine that finds a copy must be told which address is the real page, and a .md
// file can only say so in a response header.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

/** [served path, canonical page] for every Markdown source file. */
function copies() {
  const list = [];
  for (const entry of fs.readdirSync(path.join(root, 'markdown'), { recursive: true })) {
    const file = String(entry).split(path.sep).join('/');
    if (!file.endsWith('.md')) continue;
    if (file === 'index.md') {
      list.push(['/index.md', '/']);
      continue;
    }
    const page = file.replace(/^pages/, '').replace(/\/index\.md$/, '').replace(/\.md$/, '');
    list.push([`${page}.md`, page], [`/${file}`, page]);
  }
  return list;
}

const link = (page) => `<https://jayptl.me${page}>; rel="canonical"`;
const missingFromHeaders = (text) =>
  copies().filter(([served, page]) => !text.includes(`\n${served}\n  Link: ${link(page)}\n`)).map(([served]) => served);
const missingFromYaml = (text) =>
  copies()
    .filter(([served, page]) => !text.includes(`- path: ${served}\n        name: Link\n        value: '${link(page)}'\n`))
    .map(([served]) => served);

test('every Markdown copy names its page as canonical in render.yaml and _headers', () => {
  assert.ok(copies().length > 20, 'found too few Markdown copies to trust this check');
  assert.deepEqual(missingFromYaml(read('render.yaml')), []);
  assert.deepEqual(missingFromHeaders(read('_headers')), []);
});

test('negative control: a copy without its header is caught', () => {
  assert.deepEqual(missingFromHeaders(read('_headers').replace(link('/about'), link('/'))), ['/about.md']);
  assert.deepEqual(missingFromYaml(read('render.yaml').replace(link('/about'), link('/'))), ['/about.md']);
});
