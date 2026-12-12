import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { colors, log } = require('../scripts/lib/cli-log.js');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('cli-log exports all seven canonical ANSI color keys', () => {
  assert.deepEqual(colors, {
    reset: '\x1b[0m',
    bright: '\x1b[1m',
    green: '\x1b[32m',
    blue: '\x1b[34m',
    yellow: '\x1b[33m',
    red: '\x1b[31m',
    cyan: '\x1b[36m'
  });
});

test('cli-log formats info, success, warn, error, and stat messages with ANSI codes', () => {
  const captured = [];
  const originalLog = console.log;
  console.log = (line) => captured.push(line);

  try {
    log.info('starting');
    log.success('done');
    log.warn('careful');
    log.error('broken');
    log.stat('saved 1 KB');
  } finally {
    console.log = originalLog;
  }

  assert.deepEqual(captured, [
    '\x1b[34m[INFO]\x1b[0m starting',
    '\x1b[32m[OK]\x1b[0m done',
    '\x1b[33m[WARN]\x1b[0m careful',
    '\x1b[31m[ERROR]\x1b[0m broken',
    '\x1b[36m  saved 1 KB\x1b[0m'
  ]);
});

test('scripts/preview.js prints ANSI red instead of undefined on EADDRINUSE', async () => {
  const blocker = http.createServer((_req, res) => res.end('busy'));
  await new Promise((resolve, reject) => {
    blocker.once('error', reject);
    blocker.listen(0, '127.0.0.1', resolve);
  });

  try {
    const { port } = blocker.address();
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(root, 'scripts/preview.js')], {
        cwd: root,
        env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
        stdio: ['ignore', 'pipe', 'pipe']
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => { stdout += chunk; });
      child.stderr.on('data', (chunk) => { stderr += chunk; });
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, stdout, stderr }));
    });

    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes('\x1b[31mError: Port '), `expected red ANSI sequence in stderr: ${JSON.stringify(result.stderr)}`);
    assert.equal(result.stderr.includes('undefined'), false, `stderr must not contain undefined: ${JSON.stringify(result.stderr)}`);
  } finally {
    await new Promise((resolve) => blocker.close(resolve));
  }
});
