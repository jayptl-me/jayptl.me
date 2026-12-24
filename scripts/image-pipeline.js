#!/usr/bin/env node
'use strict';

/**
 * Build-time responsive image pipeline powered by sharp.
 *
 * Reads source images from assets/ (single source of truth) and writes
 * responsive AVIF, WebP, and resized JPEG fallback derivatives into
 * dist/assets/ only, so Git history stays small.
 */

const fs = require('fs').promises;
const path = require('path');
const sharp = require('sharp');
const { ships: assetShips } = require('./asset-policy');

const IMAGE_RULES = [
  {
    name: 'deck',
    match: /^case-studies\/[^/]+\/deck\/[^/]+\.(?:jpe?g|webp|png)$/i,
    widths: [640, 1040, 1600],
    formats: ['avif', 'webp', 'jpg']
  },
  {
    name: 'cover-desktop',
    match: /^(?:case-studies|projects)\/[^/]+\/cover-desktop\.jpg$/i,
    widths: [480, 960],
    formats: ['avif', 'webp']
  },
  {
    name: 'cover-phone',
    match: /^(?:case-studies|projects)\/[^/]+\/cover-phone\.jpg$/i,
    widths: [150, 300],
    formats: ['avif', 'webp']
  },
  {
    name: 'archive-cover',
    match: /^projects\/whyknot\/card-cover\.jpg$/i,
    widths: [360, 720],
    formats: ['avif', 'webp']
  }
];

const FORMAT_OPTIONS = {
  avif: { quality: 50, effort: 4 },
  webp: { quality: 78, effort: 4 },
  jpg: { quality: 80, mozjpeg: true }
};

async function exists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function collectTasks(assetsSrcDir, assetsDistDir) {
  const tasks = [];

  async function walk(dir, rel) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const entryRel = rel ? `${rel}/${entry.name}` : entry.name;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath, entryRel);
        continue;
      }
      if (!assetShips(entryRel)) continue;

      const rule = IMAGE_RULES.find((r) => r.match.test(entryRel));
      if (!rule) continue;

      const ext = path.extname(entry.name);
      const stem = entry.name.slice(0, -ext.length);
      const relDir = path.posix.dirname(entryRel);

      const outputs = [];
      for (const width of rule.widths) {
        for (const format of rule.formats) {
          const outName = `${stem}-${width}.${format}`;
          const outRel = `${relDir}/${outName}`;
          if (!assetShips(outRel)) {
            throw new Error(`Generated derivative blocked by asset-policy.js: ${outRel}`);
          }
          outputs.push({
            width,
            format,
            rel: outRel,
            destPath: path.join(assetsDistDir, relDir, outName)
          });
        }
      }

      tasks.push({ srcPath: fullPath, rel: entryRel, rule: rule.name, outputs });
    }
  }

  await walk(assetsSrcDir, '');
  return tasks;
}

async function encodeDerivative(srcBuffer, output) {
  let pipeline = sharp(srcBuffer).resize({
    width: output.width,
    withoutEnlargement: true
  });

  if (output.format === 'avif') {
    pipeline = pipeline.avif(FORMAT_OPTIONS.avif);
  } else if (output.format === 'webp') {
    pipeline = pipeline.webp(FORMAT_OPTIONS.webp);
  } else if (output.format === 'jpg') {
    pipeline = pipeline.jpeg(FORMAT_OPTIONS.jpg);
  } else {
    throw new Error(`Unsupported output format: ${output.format}`);
  }

  await fs.mkdir(path.dirname(output.destPath), { recursive: true });
  const info = await pipeline.toFile(output.destPath);
  return info.size;
}

async function generateResponsiveImages(options = {}) {
  const sourceDir = options.sourceDir || process.cwd();
  const distDir = options.distDir || path.join(sourceDir, 'dist');
  const force = !!options.force;
  const concurrency = options.concurrency || 4;

  const assetsSrcDir = path.join(sourceDir, 'assets');
  const assetsDistDir = path.join(distDir, 'assets');

  if (!(await exists(assetsSrcDir)) || !(await exists(assetsDistDir))) {
    return { sources: 0, generated: 0, skipped: 0, totalBytes: 0, failures: [] };
  }

  const tasks = await collectTasks(assetsSrcDir, assetsDistDir);
  const stats = {
    sources: tasks.length,
    generated: 0,
    skipped: 0,
    totalBytes: 0,
    failures: []
  };

  let cursor = 0;
  async function worker() {
    while (cursor < tasks.length) {
      const task = tasks[cursor++];
      let srcBuffer = null;

      for (const output of task.outputs) {
        if (!force && (await exists(output.destPath))) {
          const st = await fs.stat(output.destPath);
          stats.skipped += 1;
          stats.totalBytes += st.size;
          continue;
        }
        try {
          if (!srcBuffer) {
            srcBuffer = await fs.readFile(task.srcPath);
          }
          const size = await encodeDerivative(srcBuffer, output);
          stats.generated += 1;
          stats.totalBytes += size;
        } catch (error) {
          stats.failures.push({
            kind: 'image',
            file: `assets/${output.rel}`,
            error: error.message
          });
        }
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, Math.max(tasks.length, 1)) }, () => worker());
  await Promise.all(workers);

  return stats;
}

module.exports = {
  IMAGE_RULES,
  generateResponsiveImages
};
