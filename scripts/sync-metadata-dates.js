#!/usr/bin/env node

/**
 * Metadata Date Sync Helper
 *
 * Maps index.html and every indexable HTML file under pages/ (excluding
 * 404.html and 500.html) to its canonical ISO date (YYYY-MM-DD), derived from
 * git commit history when full git history is available, or falling back to
 * checked-in sitemap.xml <lastmod> values when git is unavailable or shallow.
 *
 * Zero external dependencies.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SITE_ORIGIN = 'https://jayptl.me';
const EXCLUDED_PAGES = new Set(['404.html', '500.html']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PRIMARY_PAGE_TYPES = new Set(['ProfilePage', 'Article', 'CollectionPage', 'WebPage']);

/**
 * Convert a relative path inside pages/ (POSIX separators) to its canonical route path.
 * Examples:
 *   about.html -> /about
 *   projects/index.html -> /projects
 *   projects/aviz-health.html -> /projects/aviz-health
 */
function routePathFromPagesFile(relPosixPath) {
  const withoutExt = relPosixPath.replace(/\.html$/i, '');
  if (withoutExt === 'index') return '/';
  const clean = withoutExt.replace(/\/index$/i, '');
  return `/${clean}`;
}

/**
 * Normalize a canonical URL or pathname to its route path (e.g. '/', '/about', '/projects').
 */
function normalizeRoutePath(locOrPath) {
  let pathname = locOrPath;
  try {
    pathname = new URL(locOrPath).pathname;
  } catch {
    // Already a pathname
  }
  const trimmed = pathname.replace(/\/+$/, '');
  return trimmed || '/';
}

/**
 * Collect index.html and every indexable HTML file under pages/ (excluding 404.html and 500.html).
 * Returns a deterministically sorted array of route descriptors.
 */
function collectIndexableRoutes(rootDir, { origin = SITE_ORIGIN } = {}) {
  const routes = [];
  const indexHtmlPath = path.join(rootDir, 'index.html');
  if (fs.existsSync(indexHtmlPath)) {
    routes.push({
      sourceRel: 'index.html',
      routePath: '/',
      loc: `${origin}/`,
      distHtmlPaths: ['index.html']
    });
  }

  const pagesDir = path.join(rootDir, 'pages');
  if (fs.existsSync(pagesDir)) {
    const pageFiles = [];
    (function walk(dir, relDir) {
      const entries = fs.readdirSync(dir, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          walk(full, rel);
        } else if (entry.isFile() && entry.name.endsWith('.html')) {
          if (EXCLUDED_PAGES.has(entry.name)) continue;
          pageFiles.push(rel);
        }
      }
    })(pagesDir, '');

    for (const rel of pageFiles) {
      const routePath = routePathFromPagesFile(rel);
      const slug = routePath.replace(/^\/+/, '');
      const distHtmlPaths = [`pages/${rel}`];
      if (slug) {
        distHtmlPaths.push(`${slug}/index.html`, `${slug}.html`);
      }
      routes.push({
        sourceRel: `pages/${rel}`,
        routePath,
        loc: `${origin}${routePath}`,
        distHtmlPaths
      });
    }
  }

  return routes;
}

/**
 * Parse <loc> -> <lastmod> entries from sitemap.xml.
 */
function parseSitemapDates(xml) {
  const map = new Map();
  for (const match of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const block = match[1];
    const locMatch = block.match(/<loc>\s*([^<\s]+)\s*<\/loc>/);
    if (!locMatch) continue;
    const lastmodMatch = block.match(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/);
    if (lastmodMatch && ISO_DATE_RE.test(lastmodMatch[1])) {
      map.set(locMatch[1], lastmodMatch[1]);
    }
  }
  return map;
}

/**
 * Check whether full git history is available for sourceDir.
 * Returns { available: boolean, reason: string | null }.
 */
function detectGitHistory(sourceDir) {
  if (!fs.existsSync(path.join(sourceDir, '.git'))) {
    return { available: false, reason: 'missing .git directory' };
  }
  try {
    const isShallow = execFileSync(
      'git',
      ['rev-parse', '--is-shallow-repository'],
      { cwd: sourceDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
    if (isShallow === 'true') {
      return { available: false, reason: 'shallow git checkout' };
    }
    return { available: true, reason: null };
  } catch {
    return { available: false, reason: 'git unavailable' };
  }
}

/**
 * Return the latest git commit date (YYYY-MM-DD) for relPath in sourceDir, or null.
 */
function getGitCommitDate(sourceDir, relPath) {
  try {
    const out = execFileSync(
      'git',
      ['log', '-1', '--format=%cs', '--', relPath],
      { cwd: sourceDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
    return ISO_DATE_RE.test(out) ? out : null;
  } catch {
    return null;
  }
}

/**
 * Resolve canonical ISO dates for every indexable route under sourceDir.
 * Uses git commit dates when full history is available, falling back to
 * checked-in sitemap.xml <lastmod> dates otherwise.
 */
function resolveRouteDates({ sourceDir, sitemapXml, origin = SITE_ORIGIN }) {
  const routes = collectIndexableRoutes(sourceDir, { origin });
  const existingDates = parseSitemapDates(sitemapXml);
  const gitStatus = detectGitHistory(sourceDir);
  const datesByLoc = new Map();

  for (const route of routes) {
    let resolved = null;
    if (gitStatus.available) {
      resolved = getGitCommitDate(sourceDir, route.sourceRel);
    }
    if (!resolved) {
      resolved = existingDates.get(route.loc) || null;
    }
    if (resolved) {
      datesByLoc.set(route.loc, resolved);
    }
  }

  return {
    routes,
    datesByLoc,
    usedGit: gitStatus.available,
    fallbackReason: gitStatus.reason
  };
}

/**
 * Update <lastmod> entries in sitemap.xml while preserving surrounding XML formatting.
 */
function updateSitemapXml(xml, datesByLoc) {
  return xml.replace(/<url>([\s\S]*?)<\/url>/g, (fullMatch, block) => {
    const locMatch = block.match(/<loc>\s*([^<\s]+)\s*<\/loc>/);
    if (!locMatch) return fullMatch;
    const targetDate = datesByLoc.get(locMatch[1]);
    if (!targetDate) return fullMatch;

    if (/<lastmod>\s*[^<]*\s*<\/lastmod>/.test(block)) {
      const updatedBlock = block.replace(
        /(<lastmod>\s*)([^<\s]+)(\s*<\/lastmod>)/,
        `$1${targetDate}$3`
      );
      return `<url>${updatedBlock}</url>`;
    }

    const updatedBlock = block.replace(
      /([ \t]*)(<loc>[^<]*<\/loc>)/,
      `$1$2\n$1<lastmod>${targetDate}</lastmod>`
    );
    return `<url>${updatedBlock}</url>`;
  });
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Update JSON-LD primary entity dateModified in an HTML document while preserving
 * exact JSON-LD formatting and surrounding HTML (including htmlmin:ignore markers).
 */
function updateHtmlJsonLdDateModified(html, targetDate) {
  if (!targetDate || !ISO_DATE_RE.test(targetDate)) return html;

  return html.replace(
    /(<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>)([\s\S]*?)(<\/script>)/gi,
    (fullMatch, openTag, body, closeTag) => {
      let parsed;
      try {
        parsed = JSON.parse(body);
      } catch {
        return fullMatch;
      }

      const entities = [];
      if (Array.isArray(parsed['@graph'])) {
        for (const node of parsed['@graph']) {
          if (node && typeof node === 'object') entities.push(node);
        }
      } else if (parsed && typeof parsed === 'object') {
        entities.push(parsed);
      }

      const primary = entities.find((node) => PRIMARY_PAGE_TYPES.has(node['@type']));
      if (!primary || typeof primary.dateModified !== 'string') {
        return fullMatch;
      }
      if (primary.dateModified === targetDate) {
        return fullMatch;
      }

      const datePattern = new RegExp(
        `("dateModified"\\s*:\\s*")${escapeRegExp(primary.dateModified)}(")`
      );
      const updatedBody = body.replace(datePattern, `$1${targetDate}$2`);
      return `${openTag}${updatedBody}${closeTag}`;
    }
  );
}

/**
 * Sync source sitemap.xml and source HTML JSON-LD dateModified fields in place.
 */
function syncMetadataDatesInSource({ sourceDir = process.cwd(), origin = SITE_ORIGIN } = {}) {
  const sitemapPath = path.join(sourceDir, 'sitemap.xml');
  const sitemapXml = fs.readFileSync(sitemapPath, 'utf8');
  const { routes, datesByLoc, usedGit, fallbackReason } = resolveRouteDates({
    sourceDir,
    sitemapXml,
    origin
  });

  const nextSitemap = updateSitemapXml(sitemapXml, datesByLoc);
  const updatedSitemap = nextSitemap !== sitemapXml;
  if (updatedSitemap) {
    fs.writeFileSync(sitemapPath, nextSitemap);
  }

  const updatedHtmlFiles = [];
  for (const route of routes) {
    const targetDate = datesByLoc.get(route.loc);
    if (!targetDate) continue;
    const htmlPath = path.join(sourceDir, route.sourceRel);
    if (!fs.existsSync(htmlPath)) continue;
    const html = fs.readFileSync(htmlPath, 'utf8');
    const nextHtml = updateHtmlJsonLdDateModified(html, targetDate);
    if (nextHtml !== html) {
      fs.writeFileSync(htmlPath, nextHtml);
      updatedHtmlFiles.push(route.sourceRel);
    }
  }

  return {
    usedGit,
    fallbackReason,
    routeCount: routes.length,
    datesByLoc,
    updatedSitemap,
    updatedHtmlFiles
  };
}

/**
 * Generate synced dist/sitemap.xml and align JSON-LD dateModified across built HTML files in dist/.
 */
function syncMetadataDatesInDist({ sourceDir = process.cwd(), distDir = path.join(process.cwd(), 'dist'), origin = SITE_ORIGIN } = {}) {
  const sourceSitemapPath = path.join(sourceDir, 'sitemap.xml');
  const distSitemapPath = path.join(distDir, 'sitemap.xml');
  const sitemapXml = fs.readFileSync(sourceSitemapPath, 'utf8');
  const { routes, datesByLoc, usedGit, fallbackReason } = resolveRouteDates({
    sourceDir,
    sitemapXml,
    origin
  });

  const syncedSitemap = updateSitemapXml(sitemapXml, datesByLoc);
  fs.writeFileSync(distSitemapPath, syncedSitemap);

  const updatedHtmlFiles = [];
  for (const route of routes) {
    const targetDate = datesByLoc.get(route.loc);
    if (!targetDate) continue;
    for (const relDistPath of route.distHtmlPaths) {
      const fullDistPath = path.join(distDir, relDistPath);
      if (!fs.existsSync(fullDistPath)) continue;
      const html = fs.readFileSync(fullDistPath, 'utf8');
      const nextHtml = updateHtmlJsonLdDateModified(html, targetDate);
      if (nextHtml !== html) {
        fs.writeFileSync(fullDistPath, nextHtml);
        updatedHtmlFiles.push(relDistPath);
      }
    }
  }

  return {
    usedGit,
    fallbackReason,
    routeCount: routes.length,
    datesByLoc,
    updatedHtmlFiles
  };
}

if (require.main === module) {
  const result = syncMetadataDatesInSource({ sourceDir: process.cwd() });
  const mode = result.usedGit
    ? 'git commit dates'
    : `sitemap.xml fallback (${result.fallbackReason})`;
  console.log(
    `[OK] Synced metadata dates for ${result.routeCount} routes using ${mode} ` +
    `(sitemap.xml: ${result.updatedSitemap ? 'updated' : 'unchanged'}, ` +
    `HTML files updated: ${result.updatedHtmlFiles.length})`
  );
}

module.exports = {
  SITE_ORIGIN,
  EXCLUDED_PAGES,
  routePathFromPagesFile,
  normalizeRoutePath,
  collectIndexableRoutes,
  parseSitemapDates,
  detectGitHistory,
  getGitCommitDate,
  resolveRouteDates,
  updateSitemapXml,
  updateHtmlJsonLdDateModified,
  syncMetadataDatesInSource,
  syncMetadataDatesInDist
};
