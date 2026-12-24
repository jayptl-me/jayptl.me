import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeTempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('release scripts: importing deploy, render-resumes, search-console, and share-card/render triggers no side effects', async () => {
  const deployMod = require('../scripts/deploy.js');
  const resumesMod = require('../scripts/render-resumes.js');
  const gscMod = require('../scripts/search-console.js');
  const shareCardMod = await import(pathToFileURL(path.join(root, 'scripts/share-card/render.mjs')).href);

  assert.equal(typeof deployMod.deploy, 'function');
  assert.equal(typeof deployMod.checkDistDirectory, 'function');
  assert.equal(typeof deployMod.deployToGitHubPages, 'function');
  assert.equal(typeof deployMod.deployToNetlify, 'function');
  assert.equal(typeof deployMod.deployToVercel, 'function');
  assert.equal(typeof deployMod.deployViaRsync, 'function');

  assert.equal(typeof resumesMod.findBrowser, 'function');
  assert.equal(typeof resumesMod.pageCount, 'function');
  assert.equal(typeof resumesMod.render, 'function');
  assert.equal(typeof resumesMod.main, 'function');

  assert.equal(typeof gscMod.getAccessToken, 'function');
  assert.equal(typeof gscMod.main, 'function');
  assert.ok(Array.isArray(gscMod.KNOWN_COMMANDS));

  assert.equal(typeof shareCardMod.renderShareCard, 'function');
});

test('deploy.js: checkDistDirectory returns true when dist/index.html exists and false when missing (negative control)', async (t) => {
  const { checkDistDirectory, deploy } = require('../scripts/deploy.js');
  const tmp = makeTempDir(t, 'deploy-dist-');
  const existingDist = path.join(tmp, 'dist');
  fs.mkdirSync(existingDist);
  assert.equal(await checkDistDirectory({ distDir: existingDist }), false);

  fs.writeFileSync(path.join(existingDist, 'index.html'), '<!DOCTYPE html>');
  assert.equal(await checkDistDirectory({ distDir: existingDist }), true);
  assert.equal(await checkDistDirectory({ distDir: path.join(tmp, 'missing-dist') }), false);

  let exitCode = null;
  await deploy({
    distDir: path.join(tmp, 'missing-dist'),
    deploymentType: 'manual',
    exit: (code) => { exitCode = code; }
  });
  assert.equal(exitCode, 1, 'deploy() must exit non-zero when dist/ is missing');
});

test('deploy.js, regression: deployToGitHubPages pushes committed dist without switching branches', () => {
  const { deployToGitHubPages } = require('../scripts/deploy.js');
  const commands = [];
  const fakeExecFileSync = (cmd, args) => {
    commands.push([cmd, ...args]);
    if (args[0] === 'ls-tree') return '040000 tree abcdef012345\tdist\n';
    if (args[0] === 'status') return '';
    return '';
  };

  deployToGitHubPages({ execFileSync: fakeExecFileSync });

  assert.ok(
    !commands.some(([, subcmd]) => subcmd === 'checkout'),
    `must not switch branches via git checkout, got: ${JSON.stringify(commands)}`
  );
  assert.deepEqual(commands.at(-1), ['git', 'subtree', 'push', '--prefix', 'dist', 'origin', 'gh-pages']);
});

test('deploy.js: deployToNetlify, deployToVercel, and deployViaRsync pass on valid config and fail on missing CLIs/env vars', () => {
  const { deployToNetlify, deployToVercel, deployViaRsync } = require('../scripts/deploy.js');

  // Positive: Netlify
  const netlifyCmds = [];
  deployToNetlify({ execSync: (cmd) => { netlifyCmds.push(cmd); } });
  assert.deepEqual(netlifyCmds, ['netlify --version', 'netlify deploy --prod --dir=dist']);

  // Negative control: missing Netlify CLI
  assert.throws(
    () => deployToNetlify({ execSync: () => { throw new Error('ENOENT'); } }),
    /Netlify CLI not found/
  );

  // Positive: Vercel
  const vercelCmds = [];
  deployToVercel({ execSync: (cmd) => { vercelCmds.push(cmd); } });
  assert.deepEqual(vercelCmds, ['vercel --version', 'vercel --prod dist']);

  // Negative control: missing Vercel CLI
  assert.throws(
    () => deployToVercel({ execSync: () => { throw new Error('ENOENT'); } }),
    /Vercel CLI not found/
  );

  // Positive: rsync
  const rsyncCmds = [];
  deployViaRsync({
    execFileSync: (cmd, args) => { rsyncCmds.push([cmd, ...args]); },
    env: { DEPLOY_SERVER: 'host.example', DEPLOY_USER: 'deploy', DEPLOY_PATH: '/var/www' }
  });
  assert.deepEqual(rsyncCmds, [['rsync', '-avz', '--delete', '--', 'dist/', 'deploy@host.example:/var/www']]);

  // Negative control: missing rsync environment variables
  assert.throws(
    () => deployViaRsync({ execFileSync: () => {}, env: { DEPLOY_SERVER: 'host.example' } }),
    /Invalid rsync destination/
  );
});

test('render-resumes.js: findBrowser, pageCount, render, and main handle valid 1-page PDFs and negative controls', async (t) => {
  const { findBrowser, pageCount, render, main } = require('../scripts/render-resumes.js');
  const tmp = makeTempDir(t, 'render-resumes-');

  // findBrowser positive & negative control (missing browser binary)
  assert.equal(
    findBrowser({ candidates: ['/missing/chrome', '/valid/chrome'], existsSync: (p) => p === '/valid/chrome' }),
    '/valid/chrome'
  );
  assert.throws(
    () => findBrowser({ candidates: ['/missing/chrome'], existsSync: () => false }),
    /No headless browser found/
  );

  // pageCount positive (1 page) & negative control (2 pages)
  const onePagePdf = path.join(tmp, 'one.pdf');
  const twoPagePdf = path.join(tmp, 'two.pdf');
  fs.writeFileSync(onePagePdf, '%PDF-1.4\n/Type /Pages /Count 1\n/Type /Page\n%%EOF', 'latin1');
  fs.writeFileSync(twoPagePdf, '%PDF-1.4\n/Type /Pages /Count 2\n/Type /Page\n/Type /Page\n%%EOF', 'latin1');
  assert.equal(pageCount(onePagePdf), 1);
  assert.equal(pageCount(twoPagePdf), 2);

  // render() with injected fake spawn writes PDF and resolves
  const srcHtml = path.join(tmp, 'jay-patel-fde.html');
  fs.writeFileSync(srcHtml, '<!DOCTYPE html><html><body>Resume</body></html>');
  const outPdf = path.join(tmp, 'out-fde.pdf');
  const fakeSpawn = (browser, args) => {
    const child = new EventEmitter();
    child.kill = () => { child.emit('exit', 0); };
    const pdfArg = args.find((a) => a.startsWith('--print-to-pdf='));
    const target = pdfArg.slice('--print-to-pdf='.length);
    setTimeout(() => {
      fs.writeFileSync(target, '%PDF-1.4\n/Type /Pages /Count 1\n/Type /Page\n%%EOF', 'latin1');
      child.emit('exit', 0);
    }, 5);
    return child;
  };
  await render('/fake/chrome', srcHtml, outPdf, { spawn: fakeSpawn, pollIntervalMs: 5 });
  assert.equal(pageCount(outPdf), 1);

  // Negative control: main() rejects multi-page PDF and exits non-zero
  const srcDir = path.join(tmp, 'src');
  const outDir = path.join(tmp, 'out');
  const copyDir = path.join(tmp, 'copy');
  fs.mkdirSync(srcDir, { recursive: true });
  fs.writeFileSync(path.join(srcDir, 'jay-patel-fde.html'), '<html></html>');

  let exitCode = null;
  const multiPageSpawn = (browser, args) => {
    const child = new EventEmitter();
    child.kill = () => { child.emit('exit', 0); };
    const target = args.find((a) => a.startsWith('--print-to-pdf=')).slice('--print-to-pdf='.length);
    setTimeout(() => {
      fs.writeFileSync(target, '%PDF-1.4\n/Type /Pages /Count 2\n/Type /Page\n/Type /Page\n%%EOF', 'latin1');
      child.emit('exit', 0);
    }, 5);
    return child;
  };
  await main({
    argv: ['fde'],
    srcDir,
    outDir,
    copyDir,
    candidates: ['/fake/chrome'],
    existsSync: (p) => p === '/fake/chrome' || fs.existsSync(p),
    spawn: multiPageSpawn,
    pollIntervalMs: 5,
    exit: (code) => { exitCode = code; }
  });
  assert.equal(exitCode, 1, 'multi-page PDF must cause main() to exit non-zero');
});

test('search-console.js, regression: documented commands match main() and unknown commands exit non-zero', async () => {
  const gscSource = fs.readFileSync(path.join(root, 'scripts/search-console.js'), 'utf8');
  const gsc = require('../scripts/search-console.js');

  // Extract documented commands from header docblock.
  const docCommands = [...gscSource.matchAll(/^\s*\*\s+bun scripts\/search-console\.js\s+([a-z-]+)/gm)].map((m) => m[1]);
  assert.deepEqual(
    docCommands,
    gsc.KNOWN_COMMANDS,
    `documented commands (${docCommands.join(', ')}) must match KNOWN_COMMANDS (${gsc.KNOWN_COMMANDS.join(', ')})`
  );
  assert.ok(!docCommands.includes('analytics'), 'unimplemented analytics command must not be advertised');

  // Negative control: unknown command exits non-zero.
  let exitCode = null;
  await gsc.main({
    argv: ['analytics'],
    exit: (code) => { exitCode = code; }
  });
  assert.equal(exitCode, 1, 'unknown command must exit with status 1');
});

test('search-console.js: getAccessToken handles valid OAuth, missing key file, and failed OAuth responses', async (t) => {
  const { getAccessToken, listSites } = require('../scripts/search-console.js');
  const tmp = makeTempDir(t, 'gsc-key-');

  // Negative control: missing key file
  await assert.rejects(
    () => getAccessToken({ keyPath: path.join(tmp, 'missing-key.json'), fetch: async () => { throw new Error('should not fetch'); } }),
    /Service account key not found/
  );

  // Generate an ephemeral RSA keypair for deterministic offline JWT signing.
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' }
  });
  const keyPath = path.join(tmp, 'key.json');
  fs.writeFileSync(keyPath, JSON.stringify({
    client_email: 'test-sa@jayptl-me.iam.gserviceaccount.com',
    private_key: privateKey
  }));

  // Positive: valid OAuth token response
  const okToken = await getAccessToken({
    keyPath,
    fetch: async (url, init) => {
      assert.equal(url, 'https://oauth2.googleapis.com/token');
      assert.equal(init.method, 'POST');
      return { json: async () => ({ access_token: 'fake-token-123' }) };
    }
  });
  assert.deepEqual(okToken, { token: 'fake-token-123', email: 'test-sa@jayptl-me.iam.gserviceaccount.com' });

  // Negative control: failed OAuth response (no access_token)
  await assert.rejects(
    () => getAccessToken({
      keyPath,
      fetch: async () => ({ json: async () => ({ error: 'invalid_grant' }) })
    }),
    /Failed to obtain Google access token/
  );

  // Positive: API helper passes Bearer token
  const sites = await listSites('fake-token-123', {
    fetch: async (url, init) => {
      assert.equal(init.headers.Authorization, 'Bearer fake-token-123');
      return { json: async () => ({ siteEntry: [{ siteUrl: 'https://jayptl.me/', permissionLevel: 'siteOwner' }] }) };
    }
  });
  assert.equal(sites.siteEntry.length, 1);
});

test('share-card/render.mjs: renders card with injected Playwright chromium and closes browser even on screenshot failure', async () => {
  const { renderShareCard } = await import(pathToFileURL(path.join(root, 'scripts/share-card/render.mjs')).href);

  // Positive path
  const events = [];
  const okChromium = {
    async launch() {
      events.push('launch');
      return {
        async newPage(opts) {
          events.push(['newPage', opts]);
          return {
            async goto(url) { events.push(['goto', url]); },
            async evaluate(fn) { events.push(['evaluate', typeof fn]); },
            async screenshot(opts) { events.push(['screenshot', opts]); }
          };
        },
        async close() { events.push('close'); }
      };
    }
  };

  const outPath = '/tmp/test-share-card.png';
  await renderShareCard({ out: outPath, chromium: okChromium });
  assert.equal(events[0], 'launch');
  assert.deepEqual(events[1], ['newPage', { viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 }]);
  assert.deepEqual(events[4], ['screenshot', { path: outPath, type: 'png' }]);
  assert.equal(events[5], 'close');

  // Negative control: browser.close() must still execute when page.screenshot() throws.
  let closedOnFailure = false;
  const failingChromium = {
    async launch() {
      return {
        async newPage() {
          return {
            async goto() {},
            async evaluate() {},
            async screenshot() { throw new Error('disk full'); }
          };
        },
        async close() { closedOnFailure = true; }
      };
    }
  };

  await assert.rejects(
    () => renderShareCard({ out: outPath, chromium: failingChromium }),
    /disk full/
  );
  assert.equal(closedOnFailure, true, 'browser.close() must run in finally when screenshot fails');
});
