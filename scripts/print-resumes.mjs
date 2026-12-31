#!/usr/bin/env node
/**
 * Print the one-page CVs: site/assets/resumes/html/<track>.html becomes site/assets/resumes/<track>.pdf.
 * Run by hand after a change of words: CHROME_PATH=/path/to/chrome node scripts/print-resumes.mjs [track ...]
 * The page the visitor opens and the file they download are the same text, because this is the only source.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = new URL('..', import.meta.url).pathname, DIR = ROOT + 'site/assets/resumes/', SRC = DIR + 'html/';
const chrome = process.env.CHROME_PATH; if (!chrome) throw new Error('Set CHROME_PATH to a Chromium.');
const b64 = f => fs.readFileSync(ROOT + f).toString('base64');
const face = (n, f, w) => `@font-face{font-family:'${n}';font-weight:${w};src:url(data:font/woff2;base64,${b64(f)}) format('woff2')}`;
const css = fs.readFileSync(SRC + 'one-pager.css', 'utf8').replaceAll(':host', ':root');
const style = `<style>${face('space-grotesk', 'site/assets/space-grotesk-400.woff2', '300 700')}${face('plex-mono', 'scripts/fonts/plex-mono-400.woff2', '400 600')}${css}@page{size:A4;margin:10mm 13mm 9mm}@media print{.contact{display:block!important}.contact span,.contact a{white-space:nowrap!important;display:inline-block}}</style>`;
const tracks = process.argv.slice(2).length ? process.argv.slice(2) : fs.readdirSync(SRC).filter(f => f.endsWith('.html')).map(f => f.slice(0, -5));

const results = await Promise.allSettled(tracks.map(async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-')), page = tmp + '/cv.html', pdf = tmp + '/cv.pdf';
  try {
    fs.writeFileSync(page, fs.readFileSync(SRC + t + '.html', 'utf8').replace(/<link rel="stylesheet"[^>]*>/, () => style).replace(/<title>[^<]*<\/title>/, '<title>Jay Patel, Resume</title>'));
    await new Promise((resolve, reject) => {
      const child = spawn(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--no-pdf-header-footer', '--user-data-dir=' + tmp + '/u', '--print-to-pdf=' + pdf, 'file://' + page], { stdio: 'ignore' });
      let timedOut = false, killTimer = null;
      const clearTimers = () => { clearTimeout(end); if (killTimer) clearTimeout(killTimer); };
      const end = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); killTimer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 2000); }, 45000);
      child.on('error', err => { clearTimers(); reject(new Error(`${t}: failed to launch Chromium (${err.message})`)); });
      child.on('exit', code => { clearTimers(); if (timedOut) reject(new Error(`${t}: Chromium timed out`)); else if (code !== 0) reject(new Error(`${t}: Chromium exited with ${code}`)); else resolve(); });
    });
    const n = (fs.readFileSync(pdf, 'latin1').match(/\/Type\s*\/Page(?!s)/g) || []).length;
    if (n !== 1) throw new Error(`${t}: ${n} pages, must be one`);
    fs.copyFileSync(pdf, DIR + t + '.pdf'); console.log(t, 'one page');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}));
const failed = results.filter(r => r.status === 'rejected');
if (failed.length) throw new Error(failed.map(f => f.reason?.message || f.reason).join('; '));
