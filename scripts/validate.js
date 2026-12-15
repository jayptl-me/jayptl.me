#!/usr/bin/env node

/**
 * Validate Script - Pre-deployment Validation
 * 
 * This script validates:
 * - Required files exist
 * - HTML structure
 * - robots.txt format
 * - Sitemap XML
 * - Meta tags and SEO
 * 
 * @author Jay Patel
 */

const fs = require('fs').promises;
const path = require('path');

// ANSI color codes
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  green: '\x1b[32m',
  blue: '\x1b[34m',
  yellow: '\x1b[33m',
  red: '\x1b[31m'
};

const log = {
  info: (msg) => console.log(`${colors.blue}[INFO]${colors.reset} ${msg}`),
  success: (msg) => console.log(`${colors.green}[OK]${colors.reset} ${msg}`),
  warn: (msg) => console.log(`${colors.yellow}[WARN]${colors.reset} ${msg}`),
  error: (msg) => console.log(`${colors.red}[ERROR]${colors.reset} ${msg}`)
};

const config = {
  distDir: path.join(process.cwd(), 'dist'),
  errors: [],
  warnings: []
};

/**
 * Check if file exists
 */
async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Validate required files
 */
async function validateRequiredFiles() {
  log.info('Validating required files...');
  
  const requiredFiles = [
    { path: 'index.html', name: 'index.html' },
    { path: 'pages/404.html', name: '404.html' },
    { path: 'pages/500.html', name: '500.html' },
    { path: 'robots.txt', name: 'robots.txt' },
    { path: 'sitemap.xml', name: 'sitemap.xml' },
    { path: 'site.webmanifest', name: 'site.webmanifest' },
    { path: '.htaccess', name: '.htaccess' },
    { path: 'llms.txt', name: 'llms.txt' },
    { path: 'openapi.json', name: 'openapi.json' },
    { path: 'googlee57e004af9024243.html', name: 'googlee57e004af9024243.html (GSC verification)' }
  ];
  
  for (const file of requiredFiles) {
    const filePath = path.join(config.distDir, file.path);
    const exists = await fileExists(filePath);
    
    if (exists) {
      log.success(`Found ${file.name}`);
    } else {
      config.errors.push(`Missing required file: ${file.name}`);
      log.error(`Missing ${file.name}`);
    }
  }
  
  // Check optional but recommended files
  log.info('Checking optional files...');
  
  const optionalFiles = [
    { path: 'humans.txt', name: 'humans.txt' },
    { path: 'security.txt', name: 'security.txt' },
    { path: '_headers', name: '_headers' },
    { path: '_redirects', name: '_redirects' },
    { path: '.nojekyll', name: '.nojekyll' },
    { path: 'build-info.json', name: 'build-info.json' }
  ];
  
  for (const file of optionalFiles) {
    const filePath = path.join(config.distDir, file.path);
    const exists = await fileExists(filePath);
    
    if (exists) {
      log.success(`Found ${file.name}`);
    } else {
      log.warn(`Optional file not found: ${file.name}`);
    }
  }

  // Validate site.webmanifest content
  const manifestPath = path.join(config.distDir, 'site.webmanifest');
  if (await fileExists(manifestPath)) {
    const raw = await fs.readFile(manifestPath, 'utf8');
    const manifestErrors = validateWebManifest(raw);
    if (manifestErrors.length > 0) {
      for (const err of manifestErrors) {
        config.errors.push(err);
        log.error(err);
      }
    } else {
      log.success('site.webmanifest: canonical name, role, and palette verified');
    }
  }

  // Validate humans.txt content
  const humansPath = path.join(config.distDir, 'humans.txt');
  if (await fileExists(humansPath)) {
    const raw = await fs.readFile(humansPath, 'utf8');
    const humansErrors = validateHumansTxt(raw);
    if (humansErrors.length > 0) {
      for (const err of humansErrors) {
        config.errors.push(err);
        log.error(err);
      }
    } else {
      log.success('humans.txt: canonical role and ISO date verified');
    }
  }
}

/**
 * Validate HTML files
 */
async function validateHTML() {
  log.info('Validating HTML files...');
  
  const discovered = discoverHtmlFiles(config.distDir);
  if (discovered.length === 0) {
    config.errors.push('No HTML files discovered in dist/');
    log.error('No HTML files discovered in dist/');
    return;
  }

  for (const relPath of discovered) {
    const filePath = path.join(config.distDir, relPath);
    const name = relPath;

    if (await fileExists(filePath)) {
      try {
        const content = await fs.readFile(filePath, 'utf8');
        
        // Basic HTML validation
        if (!content.includes('<!DOCTYPE html>') && !content.includes('<!doctype html>')) {
          config.warnings.push(`${name}: Missing DOCTYPE declaration`);
          log.warn(`${name}: Missing DOCTYPE`);
        }
        
        if (!content.includes('<html')) {
          config.errors.push(`${name}: Missing <html> tag`);
          log.error(`${name}: Missing <html> tag`);
        }
        
        if (!/<head\b/i.test(content)) {
          config.errors.push(`${name}: Missing <head> tag`);
          log.error(`${name}: Missing <head> tag`);
        }
        
        if (!content.includes('<body')) {
          config.errors.push(`${name}: Missing <body> tag`);
          log.error(`${name}: Missing <body> tag`);
        }
        
        // SEO validation
        if (!content.includes('<title>')) {
          config.warnings.push(`${name}: Missing <title> tag`);
          log.warn(`${name}: Missing <title> tag`);
        }
        
        if (!/name\s*=\s*["']?description["']?/i.test(content)) {
          config.warnings.push(`${name}: Missing meta description`);
          log.warn(`${name}: Missing meta description`);
        }
        
        if (!content.includes('og:')) {
          config.warnings.push(`${name}: Missing Open Graph tags`);
          log.warn(`${name}: Missing Open Graph tags`);
        }
        
        if (content.includes('<html') && !content.includes('lang=')) {
          config.warnings.push(`${name}: Missing lang attribute on <html>`);
          log.warn(`${name}: Missing lang attribute`);
        }

        // Shared head metadata parity checks
        const headErrors = validateHeadMetadata(content, name);
        for (const err of headErrors) {
          config.errors.push(err);
          log.error(err);
        }
        
        if (headErrors.length === 0) {
          log.success(`Validated ${name}`);
        }
        
      } catch {
        config.errors.push(`${name}: Failed to read file`);
        log.error(`Failed to read ${name}`);
      }
    }
  }
}

/**
 * Validate robots.txt
 */
async function validateRobotsTxt() {
  log.info('Validating robots.txt...');
  
  const robotsPath = path.join(config.distDir, 'robots.txt');
  
  if (await fileExists(robotsPath)) {
    try {
      const content = await fs.readFile(robotsPath, 'utf8');
      
      if (!content.includes('User-agent:')) {
        config.errors.push('robots.txt: Missing User-agent directive');
        log.error('robots.txt: Missing User-agent directive');
      } else {
        log.success('robots.txt: Has User-agent directive');
      }
      
      if (!content.includes('Sitemap:')) {
        config.warnings.push('robots.txt: Missing Sitemap reference');
        log.warn('robots.txt: Missing Sitemap reference');
      } else {
        log.success('robots.txt: Has Sitemap reference');
      }
      
      // Check for correct sitemap URL
      if (content.includes('Sitemap:') && !content.includes('https://')) {
        config.warnings.push('robots.txt: Sitemap URL should use HTTPS');
        log.warn('robots.txt: Sitemap URL should use HTTPS');
      }
      
    } catch {
      config.errors.push('robots.txt: Failed to read file');
      log.error('Failed to read robots.txt');
    }
  }
}

/**
 * Validate sitemap.xml
 */
async function validateSitemap() {
  log.info('Validating sitemap.xml...');
  
  const sitemapPath = path.join(config.distDir, 'sitemap.xml');
  
  if (await fileExists(sitemapPath)) {
    try {
      const content = await fs.readFile(sitemapPath, 'utf8');
      
      if (!content.includes('<?xml')) {
        config.errors.push('sitemap.xml: Missing XML declaration');
        log.error('sitemap.xml: Missing XML declaration');
      }
      
      if (!content.includes('<urlset')) {
        config.errors.push('sitemap.xml: Missing <urlset> tag');
        log.error('sitemap.xml: Missing <urlset> tag');
      } else {
        log.success('sitemap.xml: Has <urlset> tag');
      }
      
      if (!content.includes('<url>')) {
        config.warnings.push('sitemap.xml: No URLs found');
        log.warn('sitemap.xml: No URLs found');
      } else {
        log.success('sitemap.xml: Has URLs');
      }
      
      if (!content.includes('<loc>')) {
        config.warnings.push('sitemap.xml: No <loc> tags found');
        log.warn('sitemap.xml: No <loc> tags found');
      }
      
    } catch {
      config.errors.push('sitemap.xml: Failed to read file');
      log.error('Failed to read sitemap.xml');
    }
  }
}

/**
 * Validate assets structure
 */
async function validateAssets() {
  log.info('Validating assets structure...');
  
  const requiredDirs = ['css', 'js', 'assets'];
  
  for (const dir of requiredDirs) {
    const dirPath = path.join(config.distDir, dir);
    const exists = await fileExists(dirPath);
    
    if (exists) {
      log.success(`Found ${dir}/ directory`);
    } else {
      config.warnings.push(`Missing ${dir}/ directory`);
      log.warn(`Missing ${dir}/ directory`);
    }
  }
}

/**
 * Validate agent-readiness artifacts:
 * - llms.txt format (llmstxt.org): H1 name, blockquote summary, sections
 * - openapi.json parses and describes the API surface
 * - Markdown companions exist for every negotiable page
 * - robots.txt explicitly allows known AI crawlers
 */
async function validateAgentReadiness() {
  log.info('Validating agent-readiness artifacts...');

  // llms.txt
  const llmsPath = path.join(config.distDir, 'llms.txt');
  if (await fileExists(llmsPath)) {
    const content = await fs.readFile(llmsPath, 'utf8');

    if (!content.startsWith('# ')) {
      config.errors.push('llms.txt: must start with an H1 site name');
      log.error('llms.txt: missing H1 site name');
    } else {
      log.success('llms.txt: has H1 site name');
    }

    if (!content.split('\n').some(line => line.startsWith('> '))) {
      config.warnings.push('llms.txt: missing blockquote summary');
      log.warn('llms.txt: missing blockquote summary');
    } else {
      log.success('llms.txt: has blockquote summary');
    }

    const linkCount = (content.match(/\]\((https?:\/\/|\/)[^)]+\)/g) || []).length;
    if (linkCount < 3) {
      config.warnings.push('llms.txt: very few links — add sections pointing at real resources');
      log.warn(`llms.txt: only ${linkCount} links found`);
    } else {
      log.success(`llms.txt: ${linkCount} resource links`);
    }

    if (!content.includes('openapi.json')) {
      config.warnings.push('llms.txt: does not reference the OpenAPI spec');
      log.warn('llms.txt: missing OpenAPI spec link');
    }
  }

  // llms-full.txt
  if (!(await fileExists(path.join(config.distDir, 'llms-full.txt')))) {
    config.warnings.push('llms-full.txt not found in dist');
    log.warn('llms-full.txt not found');
  } else {
    log.success('Found llms-full.txt');
  }

  // openapi.json
  const openapiPath = path.join(config.distDir, 'openapi.json');
  if (await fileExists(openapiPath)) {
    try {
      const spec = JSON.parse(await fs.readFile(openapiPath, 'utf8'));
      if (!spec.openapi || !spec.info || !spec.info.title || !spec.paths) {
        config.errors.push('openapi.json: missing openapi/info/paths fields');
        log.error('openapi.json: invalid OpenAPI structure');
      } else {
        const pathCount = Object.keys(spec.paths).length;
        log.success(`openapi.json: valid OpenAPI ${spec.openapi} document (${pathCount} paths)`);
        if (!spec.paths['/api/health']) {
          config.warnings.push('openapi.json: /api/health not documented');
        }
      }
    } catch (error) {
      config.errors.push(`openapi.json: does not parse as JSON (${error.message})`);
      log.error('openapi.json: does not parse as JSON');
    }
  }

  // Markdown companions for negotiable pages
  const mdCompanions = [
    'index.md',
    'pages/about.md',
    'pages/privacy.md',
    'pages/projects/index.md',
    'pages/projects/aviz-health.md',
    'pages/projects/swalook.md',
    'pages/projects/genuinest.md',
    'pages/projects/vini-tini.md',
    'pages/contact.md',
    'pages/book.md',
    'pages/now.md',
    'pages/uses.md',
    'pages/colophon.md',
    'pages/changelog.md',
    'pages/ai.md'
  ];
  for (const md of mdCompanions) {
    if (await fileExists(path.join(config.distDir, md))) {
      log.success(`markdown companion: ${md}`);
    } else {
      config.errors.push(`Missing markdown companion: ${md} (Accept: text/markdown negotiation needs it)`);
      log.error(`Missing markdown companion: ${md}`);
    }
  }

  // robots.txt explicitly allows AI crawlers
  const robotsPath = path.join(config.distDir, 'robots.txt');
  if (await fileExists(robotsPath)) {
    const robots = await fs.readFile(robotsPath, 'utf8');
    const aiAgents = ['GPTBot', 'ClaudeBot', 'ChatGPT-User', 'PerplexityBot', 'Google-Extended', 'Applebot-Extended', 'DeepSeekBot'];
    for (const agent of aiAgents) {
      if (!robots.includes(`User-agent: ${agent}`)) {
        config.warnings.push(`robots.txt: AI crawler ${agent} not explicitly allowed`);
        log.warn(`robots.txt: ${agent} not explicitly allowed`);
      }
    }
    log.success('robots.txt: AI crawler allowlist checked');
  }

  // JSON-LD and og:type present, complete, and aligned across every route in sitemap.xml
  const structured = checkStructuredData(config.distDir);
  if (structured.errors.length > 0) {
    for (const err of structured.errors) {
      config.errors.push(err);
      log.error(err);
    }
  } else {
    log.success(`structured data & og:type: all ${structured.count} sitemap routes valid`);
  }
}

/**
 * Print validation summary
 */
function printSummary() {
  console.log(`\n${colors.bright}Validation Summary${colors.reset}\n`);
  
  if (config.errors.length === 0 && config.warnings.length === 0) {
    log.success('All validation checks passed!');
  } else {
    if (config.errors.length > 0) {
      console.log(`${colors.red}${colors.bright}Errors (${config.errors.length}):${colors.reset}`);
      config.errors.forEach(error => console.log(`  ${colors.red}[ERROR]${colors.reset} ${error}`));
      console.log('');
    }
    
    if (config.warnings.length > 0) {
      console.log(`${colors.yellow}${colors.bright}Warnings (${config.warnings.length}):${colors.reset}`);
      config.warnings.forEach(warning => console.log(`  ${colors.yellow}[WARN]${colors.reset} ${warning}`));
      console.log('');
    }
  }
  
  if (config.errors.length > 0) {
    console.log(`${colors.red}${colors.bright}Validation failed - please fix errors before deploying${colors.reset}\n`);
    return false;
  } else if (config.warnings.length > 0) {
    console.log(`${colors.yellow}${colors.bright}Validation passed with warnings - review before deploying${colors.reset}\n`);
    return true;
  } else {
    console.log(`${colors.green}${colors.bright}Validation passed - ready to deploy${colors.reset}\n`);
    return true;
  }
}

/**
 * Deployment rule: dist/ must be freshly built from current sources.
 * Fails when any source file is newer than the last clean build,
 * so a stale dist/ can never pass validation and reach deploy.
 */
async function validateFreshness() {
  log.info('Validating dist freshness (no stale build)...');

  let buildDate = null;
  try {
    const raw = await fs.readFile(path.join(config.distDir, 'build-info.json'), 'utf8');
    buildDate = new Date(JSON.parse(raw).buildDate).getTime();
  } catch {
    config.errors.push('dist/build-info.json missing or unreadable — run a clean build first.');
    return;
  }
  if (!Number.isFinite(buildDate)) {
    config.errors.push('dist/build-info.json has no valid buildDate — run a clean build first.');
    return;
  }

  const sources = ['index.html', 'pages', 'css', 'js', 'markdown'];
  let newest = 0;
  let newestFile = '';
  async function scan(entry) {
    const full = path.join(process.cwd(), entry);
    let stat = null;
    try {
      stat = await fs.stat(full);
    } catch {
      return;
    }
    if (stat.isDirectory()) {
      const kids = await fs.readdir(full);
      for (const kid of kids) {
        if (kid === 'node_modules' || kid === '.git') continue;
        await scan(path.join(entry, kid));
      }
    } else if (stat.isFile() && stat.mtimeMs > newest) {
      newest = stat.mtimeMs;
      newestFile = entry;
    }
  }
  for (const src of sources) await scan(src);

  if (newest > buildDate) {
    config.errors.push(
      `dist/ is stale: ${newestFile} changed after the last build. ` +
      `Rebuild from scratch (rm -rf dist && node scripts/build.js) before deploying.`
    );
  } else {
    log.success('dist/ is freshly built from current sources');
  }
}

/**
 * Validate that source comments do not contain prohibited third-party vendor names
 * in violation of AGENTS.md rules.
 */
async function validateSourceComments() {
  log.info('Validating clean source comments (no third-party vendor branding)...');

  const filesToCheck = [
    'render.yaml',
    '_headers',
    '.htaccess',
    'scripts/security-headers.js',
    'scripts/server.js',
    'scripts/build.js',
    'scripts/preview.js',
    'scripts/optimize.js'
  ];

  const forbiddenPatterns = [
    /\bRender(?:'s)?\s+(?:blueprint|CDN|global|static|web|host|dashboard|service|deployment)\b/i,
    /#\s*Render\b/i,
    /\b(?:Google\s+Analytics|GA4)\b/i,
    /\bCloudflare\s+Web\s+Analytics\b/i,
    /\bNetlify\b/i
  ];

  for (const relPath of filesToCheck) {
    const fullPath = path.join(process.cwd(), relPath);
    try {
      const content = await fs.readFile(fullPath, 'utf8');
      const lines = content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const commentMatch = line.match(/(?:\/\/|\/\*|\*|#)(.*)$/);
        if (commentMatch) {
          const commentText = commentMatch[1];
          for (const pattern of forbiddenPatterns) {
            if (pattern.test(commentText)) {
              config.errors.push(
                `Forbidden vendor name in comment: ${relPath}:${i + 1} matches ${pattern}`
              );
              log.error(`Forbidden vendor name in ${relPath}:${i + 1}`);
            }
          }
        }
      }
    } catch {
      // file might not exist or be accessible
    }
  }

  if (!config.errors.some((e) => e.includes('Forbidden vendor name'))) {
    log.success('Source comments are clean and vendor-neutral');
  }
}

/**
 * Inline script hashes on the bytes that ship (D-81). The build checks the page
 * before the minifier runs; this runs after it, in every pipeline (CI, the host
 * and test:deploy), so a minifier change, a second optimize pass or a lost
 * htmlmin:ignore marker that rewrites the home script fails the deploy instead
 * of shipping a script the CSP refuses. Returns the problems found.
 */
function checkInlineScriptHashes(distDir) {
  const { inlineScriptViolations } = require('./security-headers');
  const fsSync = require('fs');
  const problems = [];
  (function walk(dir) {
    for (const entry of fsSync.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.html')) {
        const html = fsSync.readFileSync(full, 'utf8');
        if (!/<head[^>]*>/i.test(html)) continue;
        problems.push(...inlineScriptViolations(path.relative(distDir, full).split(path.sep).join('/'), html));
      }
    }
  })(distDir);
  return problems;
}

async function validateInlineScriptHashes() {
  log.info('Re-hashing inline scripts in the minified dist...');
  const problems = checkInlineScriptHashes(config.distDir);
  config.errors.push(...problems);
  if (!problems.length) log.success('Every inline script that ships is allowed by its CSP hash');
}

/**
 * Main validation function
 */
async function validate() {
  const startTime = Date.now();
  
  console.log(`\n${colors.bright}Starting Pre-deployment Validation${colors.reset}\n`);
  
  try {
    // Check if dist directory exists
    try {
      await fs.access(config.distDir);
    } catch {
      log.error('dist directory not found. Run "bun run build" first.');
      process.exit(1);
    }
    
    // Run validations
    await validateFreshness();
    console.log('');

    await validateSourceComments();
    console.log('');

    await validateRequiredFiles();
    console.log('');
    
    await validateHTML();
    console.log('');
    
    await validateRobotsTxt();
    console.log('');
    
    await validateSitemap();
    console.log('');

    await validateAssets();

    await validateAgentReadiness();

    await validateInlineScriptHashes();

    // Print summary
    const passed = printSummary();
    
    const duration = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`Validation completed in ${duration}s\n`);
    
    // Exit with appropriate code
    if (!passed && config.errors.length > 0) {
      process.exit(1);
    }
    
  } catch (error) {
    log.error(`Validation failed: ${error.message}`);
    console.error(error);
    process.exit(1);
  }
}

const PRIMARY_PAGE_TYPES = new Set(['ProfilePage', 'Article', 'CollectionPage', 'WebPage']);
const ALLOWED_OG_TYPES = {
  Article: ['article'],
  WebPage: ['website'],
  CollectionPage: ['website'],
  ProfilePage: ['profile', 'website']
};
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CANONICAL_SITE_NAME = 'Jay Patel';
const ALLOWED_MANIFEST_NAMES = new Set(['Jay Patel', 'Jay Patel Portfolio']);
const CANONICAL_ROLE = 'Software Engineer: Full-Stack, Mobile and Applied AI';
const CANONICAL_ROLE_RE = /Software Engineer: Full-Stack, Mobile (?:and|&) Applied AI/;
const ALLOWED_PALETTE_COLORS = new Set(['#ffffff', '#000000']);
const STALE_ROLE_RE = /\b(?:Software Developer\s*&\s*Designer|UI[/-]UX|Creative Direction)\b/i;

function discoverHtmlFiles(baseDir) {
  const fsSync = require('fs');
  const results = [];
  if (fsSync.existsSync(path.join(baseDir, 'index.html'))) {
    results.push('index.html');
  }
  const pagesDir = path.join(baseDir, 'pages');
  if (fsSync.existsSync(pagesDir)) {
    (function walk(dir) {
      for (const entry of fsSync.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.name.endsWith('.html')) {
          results.push(path.relative(baseDir, full).split(path.sep).join('/'));
        }
      }
    })(pagesDir);
  }
  return results.sort();
}

function parseTagAttributes(tag) {
  const attrs = {};
  const body = tag.replace(/^<\s*[a-zA-Z0-9-]+\s*/, '').replace(/\/?>$/, '');
  const attrRe = /\b([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const m of body.matchAll(attrRe)) {
    const key = m[1].toLowerCase();
    attrs[key] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return attrs;
}

function validateHeadMetadata(html, label = 'page') {
  const errors = [];
  const headMatch = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i);
  const head = headMatch ? headMatch[1] : html;

  const linkTags = [...head.matchAll(/<link\b[^>]*>/gi)].map((m) => parseTagAttributes(m[0]));
  const metaTags = [...head.matchAll(/<meta\b[^>]*>/gi)].map((m) => parseTagAttributes(m[0]));

  const hasManifest = linkTags.some(
    (a) => (a.rel || '').toLowerCase() === 'manifest' && a.href === '/site.webmanifest'
  );
  if (!hasManifest) {
    errors.push(`${label}: missing <link rel="manifest" href="/site.webmanifest">`);
  }

  const hasSitemap = linkTags.some(
    (a) =>
      (a.rel || '').toLowerCase() === 'sitemap' &&
      (a.type || '').toLowerCase() === 'application/xml' &&
      a.title === 'Sitemap' &&
      a.href === '/sitemap.xml'
  );
  if (!hasSitemap) {
    errors.push(`${label}: missing <link rel="sitemap" type="application/xml" title="Sitemap" href="/sitemap.xml">`);
  }

  const ogSiteNames = metaTags.filter((a) => (a.property || '').toLowerCase() === 'og:site_name');
  if (ogSiteNames.length !== 1) {
    errors.push(`${label}: expected exactly 1 og:site_name meta tag, found ${ogSiteNames.length}`);
  } else if (ogSiteNames[0].content !== CANONICAL_SITE_NAME) {
    errors.push(`${label}: og:site_name must be "${CANONICAL_SITE_NAME}", found "${ogSiteNames[0].content}"`);
  }

  const themeColors = metaTags.filter((a) => (a.name || '').toLowerCase() === 'theme-color');
  const hasLightTheme = themeColors.some(
    (a) =>
      (a.media || '').replace(/\s+/g, '').toLowerCase() === '(prefers-color-scheme:light)' &&
      (a.content || '').toLowerCase() === '#ffffff'
  );
  if (!hasLightTheme) {
    errors.push(`${label}: missing light theme-color (#ffffff) meta tag`);
  }

  const hasDarkTheme = themeColors.some(
    (a) =>
      (a.media || '').replace(/\s+/g, '').toLowerCase() === '(prefers-color-scheme:dark)' &&
      (a.content || '').toLowerCase() === '#000000'
  );
  if (!hasDarkTheme) {
    errors.push(`${label}: missing dark theme-color (#000000) meta tag`);
  }

  const hasMetaTitle = metaTags.some((a) => (a.name || '').toLowerCase() === 'title');
  if (hasMetaTitle) {
    errors.push(`${label}: contains non-standard <meta name="title"> tag`);
  }

  return errors;
}

function validateWebManifest(rawJson) {
  const errors = [];
  let manifest;
  try {
    manifest = JSON.parse(rawJson);
  } catch (err) {
    return [`site.webmanifest: does not parse as JSON (${err.message})`];
  }

  if (!ALLOWED_MANIFEST_NAMES.has(manifest.name)) {
    errors.push(`site.webmanifest: name must be "Jay Patel" or "Jay Patel Portfolio", found "${manifest.name}"`);
  }
  if (manifest.short_name !== CANONICAL_SITE_NAME) {
    errors.push(`site.webmanifest: short_name must be "${CANONICAL_SITE_NAME}", found "${manifest.short_name}"`);
  }
  if (typeof manifest.description !== 'string' || !CANONICAL_ROLE_RE.test(manifest.description)) {
    errors.push(`site.webmanifest: description must include "${CANONICAL_ROLE}" (or "&" variant)`);
  }
  if (STALE_ROLE_RE.test(rawJson)) {
    errors.push('site.webmanifest: contains stale role terminology');
  }
  if (typeof manifest.theme_color !== 'string' || !ALLOWED_PALETTE_COLORS.has(manifest.theme_color.toLowerCase())) {
    errors.push(`site.webmanifest: theme_color "${manifest.theme_color}" is not in the site palette (#ffffff or #000000)`);
  }
  if (typeof manifest.background_color !== 'string' || !ALLOWED_PALETTE_COLORS.has(manifest.background_color.toLowerCase())) {
    errors.push(`site.webmanifest: background_color "${manifest.background_color}" is not in the site palette (#ffffff or #000000)`);
  }

  return errors;
}

function validateHumansTxt(content) {
  const errors = [];
  const roleMatch = content.match(/^Role:\s*(.+)$/m);
  if (!roleMatch) {
    errors.push('humans.txt: missing Role field');
  } else if (roleMatch[1].trim() !== CANONICAL_ROLE) {
    errors.push(`humans.txt: Role must be "${CANONICAL_ROLE}", found "${roleMatch[1].trim()}"`);
  }

  const updatedMatch = content.match(/^Last-Updated:\s*(.+)$/m);
  if (!updatedMatch || !ISO_DATE_RE.test(updatedMatch[1].trim())) {
    errors.push('humans.txt: Last-Updated must be a valid ISO date (YYYY-MM-DD)');
  }

  if (STALE_ROLE_RE.test(content)) {
    errors.push('humans.txt: contains stale role terminology');
  }

  return errors;
}

function parseSitemapEntries(xml) {
  const entries = [];
  for (const match of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const block = match[1];
    const locMatch = block.match(/<loc>\s*([^<\s]+)\s*<\/loc>/);
    if (!locMatch) continue;
    const lastmodMatch = block.match(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/);
    entries.push({
      loc: locMatch[1],
      lastmod: lastmodMatch ? lastmodMatch[1] : null
    });
  }
  return entries;
}

function extractOgTypes(html) {
  const values = [];
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = match[0];
    if (!/\bproperty\s*=\s*["']og:type["']/i.test(tag)) continue;
    const contentMatch = tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i);
    if (contentMatch) values.push(contentMatch[1].trim());
  }
  return values;
}

function isInlinePerson(node) {
  return Boolean(
    node &&
    typeof node === 'object' &&
    node['@type'] === 'Person' &&
    typeof node['@id'] === 'string' && node['@id'].length > 0 &&
    typeof node.name === 'string' && node.name.length > 0 &&
    typeof node.url === 'string' && node.url.length > 0
  );
}

function validateHtmlStructuredData(html, { loc = null, lastmod = null, label = 'page' } = {}) {
  const errors = [];
  const rawBlocks = [...html.matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];

  if (rawBlocks.length === 0) {
    errors.push(`${label}: missing JSON-LD structured data`);
    return errors;
  }

  const parsedBlocks = [];
  for (const [idx, match] of rawBlocks.entries()) {
    try {
      const parsed = JSON.parse(match[1]);
      if (parsed['@context'] !== 'https://schema.org') {
        errors.push(`${label}: JSON-LD block #${idx + 1} missing @context "https://schema.org"`);
      }
      parsedBlocks.push(parsed);
    } catch (err) {
      errors.push(`${label}: JSON-LD block #${idx + 1} does not parse (${err.message})`);
    }
  }

  if (parsedBlocks.length === 0) return errors;

  const entities = [];
  for (const block of parsedBlocks) {
    if (Array.isArray(block['@graph'])) {
      for (const node of block['@graph']) {
        if (node && typeof node === 'object') entities.push(node);
      }
    } else if (block && typeof block === 'object') {
      entities.push(block);
    }
  }

  const primary = entities.find((node) => PRIMARY_PAGE_TYPES.has(node['@type']));
  if (!primary) {
    errors.push(`${label}: no primary page JSON-LD entity (expected one of ${[...PRIMARY_PAGE_TYPES].join(', ')})`);
    return errors;
  }

  const type = primary['@type'];
  if (typeof primary['@id'] !== 'string' || !primary['@id']) {
    errors.push(`${label}: ${type} missing @id`);
  }
  if (typeof primary.url !== 'string' || !primary.url) {
    errors.push(`${label}: ${type} missing url`);
  } else if (loc && primary.url !== loc) {
    errors.push(`${label}: ${type} url "${primary.url}" does not match sitemap loc "${loc}"`);
  }
  if (typeof primary.description !== 'string' || !primary.description) {
    errors.push(`${label}: ${type} missing description`);
  }
  if (typeof primary.inLanguage !== 'string' || !primary.inLanguage) {
    errors.push(`${label}: ${type} missing inLanguage`);
  }

  if (type === 'WebPage') {
    if (typeof primary.name !== 'string' || !primary.name) errors.push(`${label}: WebPage missing name`);
    if (!primary.isPartOf || !primary.isPartOf['@id']) errors.push(`${label}: WebPage missing isPartOf.@id`);
    if (!primary.about || !primary.about['@id']) errors.push(`${label}: WebPage missing about.@id`);
  } else if (type === 'CollectionPage') {
    if (typeof primary.name !== 'string' || !primary.name) errors.push(`${label}: CollectionPage missing name`);
    if (!primary.isPartOf || !primary.isPartOf['@id']) errors.push(`${label}: CollectionPage missing isPartOf.@id`);
    if (!primary.mainEntity || typeof primary.mainEntity !== 'object') errors.push(`${label}: CollectionPage missing mainEntity`);
  } else if (type === 'ProfilePage') {
    if (typeof primary.name !== 'string' || !primary.name) errors.push(`${label}: ProfilePage missing name`);
    if (!primary.mainEntity || typeof primary.mainEntity !== 'object') errors.push(`${label}: ProfilePage missing mainEntity`);
    if (typeof primary.dateModified !== 'string' || !ISO_DATE_RE.test(primary.dateModified)) {
      errors.push(`${label}: ProfilePage missing valid ISO dateModified`);
    }
  } else if (type === 'Article') {
    if (typeof primary.headline !== 'string' || !primary.headline) errors.push(`${label}: Article missing headline`);
    if (typeof primary.image !== 'string' || !primary.image) errors.push(`${label}: Article missing image`);
    if (typeof primary.datePublished !== 'string' || !ISO_DATE_RE.test(primary.datePublished)) {
      errors.push(`${label}: Article missing valid ISO datePublished`);
    }
    if (typeof primary.dateModified !== 'string' || !ISO_DATE_RE.test(primary.dateModified)) {
      errors.push(`${label}: Article missing valid ISO dateModified`);
    }
    if (!isInlinePerson(primary.author)) {
      errors.push(`${label}: Article author must be an inline Person with @type, @id, name, and url`);
    }
    if (!isInlinePerson(primary.publisher)) {
      errors.push(`${label}: Article publisher must be an inline Person with @type, @id, name, and url`);
    }
    if (!primary.isPartOf || !primary.isPartOf['@id']) errors.push(`${label}: Article missing isPartOf.@id`);
    if (typeof primary.mainEntityOfPage !== 'string' || !primary.mainEntityOfPage) {
      errors.push(`${label}: Article missing mainEntityOfPage`);
    }
  }

  if (typeof primary.dateModified === 'string' && lastmod && primary.dateModified !== lastmod) {
    errors.push(`${label}: ${type} dateModified "${primary.dateModified}" does not match sitemap lastmod "${lastmod}"`);
  }

  const ogTypes = extractOgTypes(html);
  const allowedOg = ALLOWED_OG_TYPES[type] || [];
  if (ogTypes.length !== 1) {
    errors.push(`${label}: expected exactly 1 og:type meta tag, found ${ogTypes.length}`);
  } else if (!allowedOg.includes(ogTypes[0])) {
    errors.push(`${label}: og:type "${ogTypes[0]}" does not match ${type} (expected ${allowedOg.join(' or ')})`);
  }

  return errors;
}

function checkStructuredData(distDir) {
  const fsSync = require('fs');
  const sitemapPath = path.join(distDir, 'sitemap.xml');
  if (!fsSync.existsSync(sitemapPath)) {
    return { count: 0, errors: ['sitemap.xml missing in dist/'] };
  }

  const entries = parseSitemapEntries(fsSync.readFileSync(sitemapPath, 'utf8'));
  if (entries.length === 0) {
    return { count: 0, errors: ['sitemap.xml contains no <url> entries'] };
  }

  const errors = [];
  for (const { loc, lastmod } of entries) {
    let pathname = '/';
    try {
      pathname = new URL(loc).pathname;
    } catch {
      errors.push(`Invalid sitemap URL: ${loc}`);
      continue;
    }
    const slug = pathname.replace(/^\/+|\/+$/g, '');
    const relPath = slug ? path.join(slug, 'index.html') : 'index.html';
    const fullPath = path.join(distDir, relPath);
    if (!fsSync.existsSync(fullPath)) {
      errors.push(`${relPath}: route listed in sitemap.xml (${loc}) not found in dist/`);
      continue;
    }
    const html = fsSync.readFileSync(fullPath, 'utf8');
    errors.push(...validateHtmlStructuredData(html, {
      loc,
      lastmod,
      label: relPath.split(path.sep).join('/')
    }));
  }

  return { count: entries.length, errors };
}

// Run validation if this is the main module
if (require.main === module) {
  validate();
}

module.exports = {
  validate,
  checkInlineScriptHashes,
  discoverHtmlFiles,
  validateHeadMetadata,
  validateWebManifest,
  validateHumansTxt,
  parseSitemapEntries,
  validateHtmlStructuredData,
  checkStructuredData
};
