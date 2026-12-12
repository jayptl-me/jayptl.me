import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { walkFilesSync, walkFiles } = require('../scripts/lib/fs-walk.js');

function createTree(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-walk-'));
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(dir, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  return dir;
}

test('walkFilesSync and walkFiles traverse recursively and filter by extension', async () => {
  const dir = createTree({
    'index.html': '<h1>home</h1>',
    'pages/about.html': '<h1>about</h1>',
    'pages/nested/post.HTML': '<h1>post</h1>',
    'css/main.css': 'body {}',
    'js/app.js': 'console.log(1);'
  });

  try {
    const syncHtml = walkFilesSync(dir, { extensions: ['.html'] }).map((f) => path.relative(dir, f).split(path.sep).join('/')).sort();
    const asyncHtml = (await walkFiles(dir, { extensions: ['.html'] })).map((f) => path.relative(dir, f).split(path.sep).join('/')).sort();

    assert.deepEqual(syncHtml, ['index.html', 'pages/about.html', 'pages/nested/post.HTML']);
    assert.deepEqual(asyncHtml, syncHtml);

    const syncCssOrJs = walkFilesSync(dir, { extensions: ['.css', '.js'] }).map((f) => path.relative(dir, f).split(path.sep).join('/')).sort();
    const asyncCssOrJs = (await walkFiles(dir, { extensions: ['.css', '.js'] })).map((f) => path.relative(dir, f).split(path.sep).join('/')).sort();
    assert.deepEqual(syncCssOrJs, ['css/main.css', 'js/app.js']);
    assert.deepEqual(asyncCssOrJs, syncCssOrJs);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('walkFilesSync and walkFiles support skipDir and filter predicates', async () => {
  const dir = createTree({
    'keep.txt': 'ok',
    '._hidden.txt': 'apple double',
    'src/app.js': 'ok',
    'node_modules/pkg/index.js': 'skip me',
    '.git/HEAD': 'ref: refs/heads/main'
  });

  try {
    const options = {
      skipDir: (_dirPath, name) => name === 'node_modules' || name === '.git',
      filter: (fullPath) => !path.basename(fullPath).startsWith('._')
    };

    const syncFiles = walkFilesSync(dir, options).map((f) => path.relative(dir, f).split(path.sep).join('/')).sort();
    const asyncFiles = (await walkFiles(dir, options)).map((f) => path.relative(dir, f).split(path.sep).join('/')).sort();

    assert.deepEqual(syncFiles, ['keep.txt', 'src/app.js']);
    assert.deepEqual(asyncFiles, syncFiles);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('walkFilesSync and walkFiles handle missing paths with ignoreMissing', async () => {
  const missing = path.join(os.tmpdir(), `fs-walk-missing-${Date.now()}-${Math.random()}`);

  assert.throws(() => walkFilesSync(missing), { code: 'ENOENT' });
  await assert.rejects(() => walkFiles(missing), { code: 'ENOENT' });

  assert.deepEqual(walkFilesSync(missing, { ignoreMissing: true }), []);
  assert.deepEqual(await walkFiles(missing, { ignoreMissing: true }), []);
});

test('walkFilesSync and walkFiles handle single-file roots and metadata/stats options', async () => {
  const dir = createTree({
    'index.html': '<!DOCTYPE html><html></html>',
    'assets/audio/pond.m4a': '1234567890'
  });

  try {
    const singleFile = path.join(dir, 'index.html');
    assert.deepEqual(walkFilesSync(singleFile), [singleFile]);
    assert.deepEqual(await walkFiles(singleFile), [singleFile]);
    assert.deepEqual(walkFilesSync(singleFile, { extensions: ['.css'] }), []);
    assert.deepEqual(await walkFiles(singleFile, { extensions: ['.css'] }), []);

    const syncMeta = walkFilesSync(dir, { includeMeta: true }).sort((a, b) => a.relativePath.localeCompare(b.relativePath));
    const asyncMeta = (await walkFiles(dir, { includeMeta: true })).sort((a, b) => a.relativePath.localeCompare(b.relativePath));
    assert.deepEqual(syncMeta.map((m) => m.relativePath), ['assets/audio/pond.m4a', 'index.html']);
    assert.deepEqual(asyncMeta, syncMeta);

    const syncStats = walkFilesSync(dir, { includeStats: true, extensions: ['.m4a'] });
    const asyncStats = await walkFiles(dir, { includeStats: true, extensions: ['.m4a'] });
    assert.equal(syncStats.length, 1);
    assert.equal(syncStats[0].relativePath, 'assets/audio/pond.m4a');
    assert.equal(syncStats[0].stat.size, 10);
    assert.equal(asyncStats.length, 1);
    assert.equal(asyncStats[0].stat.size, 10);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
