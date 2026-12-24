// Only injected local command doubles; never invoke GitHub, rsync, or deploy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { checkDistDirectory, deployToGitHubPages, deployViaRsync } = require('../scripts/deploy.js');

test('publication refuses missing output, a non-directory dist, and missing entry point', async () => {
  for (const stat of [
    async () => { throw new Error('missing'); },
    async () => ({ isDirectory: () => false }),
    async p => p.endsWith('index.html') ? ({ isFile: () => false }) : ({ isDirectory: () => true })
  ]) {
    assert.equal(await checkDistDirectory({ distDir: '/fixture/dist', fsPromises: { stat } }), false);
  }
  const stat = async p => p.endsWith('index.html') ? ({ isFile: () => true }) : ({ isDirectory: () => true });
  assert.equal(await checkDistDirectory({ distDir: '/fixture/dist', fsPromises: { stat } }), true);
});

test('GitHub Pages never checks out a branch or removes user files, refuses missing/stale committed output', () => {
  const calls = [];
  let tree = '';
  let status = '';
  const exec = (cmd, args) => {
    calls.push([cmd, ...args]);
    if (args[0] === 'ls-tree') return tree;
    if (args[0] === 'status') return status;
    assert.equal(args[0], 'subtree');
  };
  assert.throws(() => deployToGitHubPages({ execFileSync: exec }), /requires a committed dist tree/);
  assert.equal(calls.length, 1);
  tree = '040000 tree abcdef012345\tdist';
  status = '!! dist/new.js';
  assert.throws(() => deployToGitHubPages({ execFileSync: exec }), /differs from committed HEAD/);
  assert.equal(calls.length, 3);
  status = '';
  deployToGitHubPages({ execFileSync: exec });
  assert.deepEqual(calls.at(-1), ['git', 'subtree', 'push', '--prefix', 'dist', 'origin', 'gh-pages']);
  assert.ok(calls.every(([cmd, action]) => cmd === 'git' && ['ls-tree', 'status', 'subtree'].includes(action)));
});

test('rsync rejects unexpected flags, remote shell input and root destinations before exec', () => {
  const good = { DEPLOY_SERVER: 'example.invalid', DEPLOY_USER: 'deploy', DEPLOY_PATH: '/srv/site' };
  let calls = [];
  const exec = (cmd, args) => calls.push([cmd, ...args]);
  for (const patch of [
    { DEPLOY_USER: '' }, { DEPLOY_SERVER: '-e' }, { DEPLOY_USER: 'x;id' },
    { DEPLOY_PATH: '/' }, { DEPLOY_PATH: '/srv/../' }, { DEPLOY_PATH: '/srv/site;id' },
    { DEPLOY_PATH: '/srv/site$(id)' }, { DEPLOY_PATH: 'relative' }
  ]) {
    assert.throws(() => deployViaRsync({ execFileSync: exec, env: { ...good, ...patch } }), /Invalid rsync destination/);
  }
  assert.deepEqual(calls, []);
  deployViaRsync({ execFileSync: exec, env: good });
  assert.deepEqual(calls, [['rsync', '-avz', '--delete', '--', 'dist/', 'deploy@example.invalid:/srv/site']]);
});
