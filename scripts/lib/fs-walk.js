'use strict';

/**
 * Shared recursive file traversal helpers (sync and async).
 *
 * Uses only Node built-ins (fs and path) so every build, validation, and
 * budget script runs identically under both node and bun.
 */

const fs = require('fs');
const path = require('path');

function normalizeExtensions(extensions) {
  if (!extensions) return null;
  const list = Array.isArray(extensions) ? extensions : [extensions];
  if (list.length === 0) return null;
  return list.map((ext) => String(ext).toLowerCase());
}

function matchesExtension(name, normalizedExtensions) {
  if (!normalizedExtensions) return true;
  const lower = name.toLowerCase();
  return normalizedExtensions.some((ext) => lower.endsWith(ext));
}

function isMissingError(error) {
  return Boolean(error && (error.code === 'ENOENT' || error.code === 'ENOTDIR'));
}

function toPosixRelative(rootDir, fullPath) {
  return path.relative(rootDir, fullPath).split(path.sep).join('/');
}

/**
 * Recursively collect files under rootPath synchronously.
 *
 * @param {string} rootPath Directory or single file path to traverse.
 * @param {object} [options]
 * @param {string|string[]} [options.extensions] File extension(s) to include (case-insensitive).
 * @param {(fullPath: string, meta: { path: string, relativePath: string, name: string }) => boolean} [options.filter] File predicate.
 * @param {(dirPath: string, name: string, relativePath: string) => boolean} [options.skipDir] Directory exclusion predicate.
 * @param {boolean} [options.ignoreMissing=false] Return [] if rootPath does not exist.
 * @param {boolean} [options.includeMeta=false] Return { path, relativePath, name } objects instead of path strings.
 * @param {boolean} [options.includeStats=false] Return { path, relativePath, name, stat } objects.
 * @returns {Array<string|{ path: string, relativePath: string, name: string, stat?: fs.Stats }>}
 */
function walkFilesSync(rootPath, options = {}) {
  const extensions = normalizeExtensions(options.extensions);
  const filter = typeof options.filter === 'function' ? options.filter : null;
  const skipDir = typeof options.skipDir === 'function' ? options.skipDir : null;
  const ignoreMissing = Boolean(options.ignoreMissing);
  const includeStats = Boolean(options.includeStats);
  const includeMeta = Boolean(options.includeMeta) || includeStats;

  let rootStat;
  try {
    rootStat = fs.statSync(rootPath);
  } catch (error) {
    if (ignoreMissing && isMissingError(error)) return [];
    throw error;
  }

  const results = [];

  if (rootStat.isFile()) {
    const name = path.basename(rootPath);
    const meta = { path: rootPath, relativePath: name, name };
    if (matchesExtension(name, extensions) && (!filter || filter(rootPath, meta))) {
      results.push(includeStats ? { ...meta, stat: rootStat } : (includeMeta ? meta : rootPath));
    }
    return results;
  }

  if (!rootStat.isDirectory()) {
    return results;
  }

  function visit(currentDir) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const relativePath = toPosixRelative(rootPath, fullPath);

      if (entry.isDirectory()) {
        if (skipDir && skipDir(fullPath, entry.name, relativePath)) continue;
        visit(fullPath);
        continue;
      }

      if (!entry.isFile()) continue;
      if (!matchesExtension(entry.name, extensions)) continue;

      const meta = { path: fullPath, relativePath, name: entry.name };
      if (filter && !filter(fullPath, meta)) continue;

      if (includeStats) {
        results.push({ ...meta, stat: fs.statSync(fullPath) });
      } else if (includeMeta) {
        results.push(meta);
      } else {
        results.push(fullPath);
      }
    }
  }

  visit(rootPath);
  return results;
}

/**
 * Recursively collect files under rootPath asynchronously.
 *
 * @param {string} rootPath Directory or single file path to traverse.
 * @param {object} [options]
 * @param {string|string[]} [options.extensions] File extension(s) to include (case-insensitive).
 * @param {(fullPath: string, meta: { path: string, relativePath: string, name: string }) => boolean} [options.filter] File predicate.
 * @param {(dirPath: string, name: string, relativePath: string) => boolean} [options.skipDir] Directory exclusion predicate.
 * @param {boolean} [options.ignoreMissing=false] Return [] if rootPath does not exist.
 * @param {boolean} [options.includeMeta=false] Return { path, relativePath, name } objects instead of path strings.
 * @param {boolean} [options.includeStats=false] Return { path, relativePath, name, stat } objects.
 * @returns {Promise<Array<string|{ path: string, relativePath: string, name: string, stat?: fs.Stats }>>}
 */
async function walkFiles(rootPath, options = {}) {
  const extensions = normalizeExtensions(options.extensions);
  const filter = typeof options.filter === 'function' ? options.filter : null;
  const skipDir = typeof options.skipDir === 'function' ? options.skipDir : null;
  const ignoreMissing = Boolean(options.ignoreMissing);
  const includeStats = Boolean(options.includeStats);
  const includeMeta = Boolean(options.includeMeta) || includeStats;

  let rootStat;
  try {
    rootStat = await fs.promises.stat(rootPath);
  } catch (error) {
    if (ignoreMissing && isMissingError(error)) return [];
    throw error;
  }

  const results = [];

  if (rootStat.isFile()) {
    const name = path.basename(rootPath);
    const meta = { path: rootPath, relativePath: name, name };
    if (matchesExtension(name, extensions) && (!filter || filter(rootPath, meta))) {
      results.push(includeStats ? { ...meta, stat: rootStat } : (includeMeta ? meta : rootPath));
    }
    return results;
  }

  if (!rootStat.isDirectory()) {
    return results;
  }

  async function visit(currentDir) {
    const entries = await fs.promises.readdir(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const relativePath = toPosixRelative(rootPath, fullPath);

      if (entry.isDirectory()) {
        if (skipDir && skipDir(fullPath, entry.name, relativePath)) continue;
        await visit(fullPath);
        continue;
      }

      if (!entry.isFile()) continue;
      if (!matchesExtension(entry.name, extensions)) continue;

      const meta = { path: fullPath, relativePath, name: entry.name };
      if (filter && !filter(fullPath, meta)) continue;

      if (includeStats) {
        results.push({ ...meta, stat: await fs.promises.stat(fullPath) });
      } else if (includeMeta) {
        results.push(meta);
      } else {
        results.push(fullPath);
      }
    }
  }

  await visit(rootPath);
  return results;
}

module.exports = { walkFilesSync, walkFiles };
