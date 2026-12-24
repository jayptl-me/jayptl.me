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
const { HTML_FILES, MD_COMPANIONS, PAGES } = require('./routes');
const { colors, log } = require('./lib/cli-log');
const { walkFiles, walkFilesSync } = require('./lib/fs-walk');

function createValidationState({
  distDir = path.join(process.cwd(), 'dist'),
  rootDir = process.cwd()
} = {}) {
  return {
    distDir,
    rootDir,
    errors: [],
    warnings: []
  };
}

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
async function validateRequiredFiles(state = createValidationState()) {
  log.info('Validating required files...');
  
  // Canonical HTML files are checked once by validateHTML via HTML_FILES.
  const requiredFiles = [
    { path: 'robots.txt', name: 'robots.txt' },
    { path: 'sitemap.xml', name: 'sitemap.xml' },
    { path: 'site.webmanifest', name: 'site.webmanifest' },
    { path: '.htaccess', name: '.htaccess' },
    { path: 'llms.txt', name: 'llms.txt' },
    { path: 'openapi.json', name: 'openapi.json' },
    { path: 'googlee57e004af9024243.html', name: 'googlee57e004af9024243.html (GSC verification)' }
  ];
  
  for (const file of requiredFiles) {
    const filePath = path.join(state.distDir, file.path);
    const exists = await fileExists(filePath);
    
    if (exists) {
      log.success(`Found ${file.name}`);
    } else {
      state.errors.push(`Missing required file: ${file.name}`);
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
    const filePath = path.join(state.distDir, file.path);
    const exists = await fileExists(filePath);
    
    if (exists) {
      log.success(`Found ${file.name}`);
    } else {
      log.warn(`Optional file not found: ${file.name}`);
    }
  }

  return state;
}

/**
 * Validate HTML files
 */
async function validateHTML(state = createValidationState()) {
  log.info('Validating HTML files...');
  
  for (const file of HTML_FILES) {
    const filePath = path.join(state.distDir, file);
    
    if (await fileExists(filePath)) {
      try {
        const content = await fs.readFile(filePath, 'utf8');
        
        // Basic HTML validation
        if (!content.includes('<!DOCTYPE html>')) {
          state.errors.push(`${file}: Missing DOCTYPE declaration`);
          log.error(`${file}: Missing DOCTYPE`);
        }
        
        if (!content.includes('<html')) {
          state.errors.push(`${file}: Missing <html> tag`);
          log.error(`${file}: Missing <html> tag`);
        }
        
        if (!content.includes('<head>')) {
          state.errors.push(`${file}: Missing <head> tag`);
          log.error(`${file}: Missing <head> tag`);
        }
        
        if (!content.includes('<body')) {
          state.errors.push(`${file}: Missing <body> tag`);
          log.error(`${file}: Missing <body> tag`);
        }
        
        // SEO validation
        if (!content.includes('<title>')) {
          state.errors.push(`${file}: Missing <title> tag`);
          log.error(`${file}: Missing <title> tag`);
        }
        
        if (!content.includes('name="description"')) {
          state.errors.push(`${file}: Missing meta description`);
          log.error(`${file}: Missing meta description`);
        }
        
        if (!content.includes('og:')) {
          state.errors.push(`${file}: Missing Open Graph tags`);
          log.error(`${file}: Missing Open Graph tags`);
        }
        
        if (content.includes('<html') && !content.includes('lang=')) {
          state.errors.push(`${file}: Missing lang attribute on <html>`);
          log.error(`${file}: Missing lang attribute`);
        }
        
        log.success(`Validated ${file}`);
        
      } catch {
        state.errors.push(`${file}: Failed to read file`);
        log.error(`Failed to read ${file}`);
      }
    } else {
      const problem = `Missing required HTML file: ${file}`;
      state.errors.push(problem);
      log.error(problem);
    }
  }

  return state;
}

/**
 * Validate robots.txt
 */
async function validateRobotsTxt(state = createValidationState()) {
  log.info('Validating robots.txt...');
  
  const robotsPath = path.join(state.distDir, 'robots.txt');
  
  if (await fileExists(robotsPath)) {
    try {
      const content = await fs.readFile(robotsPath, 'utf8');
      
      if (!content.includes('User-agent:')) {
        state.errors.push('robots.txt: Missing User-agent directive');
        log.error('robots.txt: Missing User-agent directive');
      } else {
        log.success('robots.txt: Has User-agent directive');
      }
      
      if (!content.includes('Sitemap:')) {
        state.warnings.push('robots.txt: Missing Sitemap reference');
        log.warn('robots.txt: Missing Sitemap reference');
      } else {
        log.success('robots.txt: Has Sitemap reference');
      }
      
      // Check for correct sitemap URL
      if (content.includes('Sitemap:') && !content.includes('https://')) {
        state.warnings.push('robots.txt: Sitemap URL should use HTTPS');
        log.warn('robots.txt: Sitemap URL should use HTTPS');
      }
      
    } catch {
      state.errors.push('robots.txt: Failed to read file');
      log.error('Failed to read robots.txt');
    }
  }

  return state;
}

/**
 * Validate sitemap.xml
 */
async function validateSitemap(state = createValidationState()) {
  log.info('Validating sitemap.xml...');
  
  const sitemapPath = path.join(state.distDir, 'sitemap.xml');
  
  if (await fileExists(sitemapPath)) {
    try {
      const content = await fs.readFile(sitemapPath, 'utf8');
      
      if (!content.includes('<?xml')) {
        state.errors.push('sitemap.xml: Missing XML declaration');
        log.error('sitemap.xml: Missing XML declaration');
      }
      
      if (!content.includes('<urlset')) {
        state.errors.push('sitemap.xml: Missing <urlset> tag');
        log.error('sitemap.xml: Missing <urlset> tag');
      } else {
        log.success('sitemap.xml: Has <urlset> tag');
      }
      
      if (!content.includes('<url>')) {
        state.warnings.push('sitemap.xml: No URLs found');
        log.warn('sitemap.xml: No URLs found');
      } else {
        log.success('sitemap.xml: Has URLs');
      }
      
      if (!content.includes('<loc>')) {
        state.warnings.push('sitemap.xml: No <loc> tags found');
        log.warn('sitemap.xml: No <loc> tags found');
      }
      
    } catch {
      state.errors.push('sitemap.xml: Failed to read file');
      log.error('Failed to read sitemap.xml');
    }
  }

  return state;
}

/**
 * Validate assets structure
 */
async function validateAssets(state = createValidationState()) {
  log.info('Validating assets structure...');
  
  const requiredDirs = ['css', 'js', 'assets'];
  
  for (const dir of requiredDirs) {
    const dirPath = path.join(state.distDir, dir);
    const exists = await fileExists(dirPath);
    
    if (exists) {
      log.success(`Found ${dir}/ directory`);
    } else {
      state.warnings.push(`Missing ${dir}/ directory`);
      log.warn(`Missing ${dir}/ directory`);
    }
  }

  return state;
}

/**
 * Validate agent-readiness artifacts:
 * - llms.txt format (llmstxt.org): H1 name, blockquote summary, sections
 * - openapi.json parses and describes the API surface
 * - Markdown companions exist for every negotiable page
 * - robots.txt explicitly allows known AI crawlers
 */
async function validateAgentReadiness(state = createValidationState()) {
  log.info('Validating agent-readiness artifacts...');

  // llms.txt
  const llmsPath = path.join(state.distDir, 'llms.txt');
  if (await fileExists(llmsPath)) {
    const content = await fs.readFile(llmsPath, 'utf8');

    if (!content.startsWith('# ')) {
      state.errors.push('llms.txt: must start with an H1 site name');
      log.error('llms.txt: missing H1 site name');
    } else {
      log.success('llms.txt: has H1 site name');
    }

    if (!content.split('\n').some(line => line.startsWith('> '))) {
      state.warnings.push('llms.txt: missing blockquote summary');
      log.warn('llms.txt: missing blockquote summary');
    } else {
      log.success('llms.txt: has blockquote summary');
    }

    const linkCount = (content.match(/\]\((https?:\/\/|\/)[^)]+\)/g) || []).length;
    if (linkCount < 3) {
      state.warnings.push('llms.txt: very few links — add sections pointing at real resources');
      log.warn(`llms.txt: only ${linkCount} links found`);
    } else {
      log.success(`llms.txt: ${linkCount} resource links`);
    }

    if (!content.includes('openapi.json')) {
      state.warnings.push('llms.txt: does not reference the OpenAPI spec');
      log.warn('llms.txt: missing OpenAPI spec link');
    }
  }

  // llms-full.txt
  if (!(await fileExists(path.join(state.distDir, 'llms-full.txt')))) {
    state.warnings.push('llms-full.txt not found in dist');
    log.warn('llms-full.txt not found');
  } else {
    log.success('Found llms-full.txt');
  }

  // openapi.json
  const openapiPath = path.join(state.distDir, 'openapi.json');
  if (await fileExists(openapiPath)) {
    try {
      const spec = JSON.parse(await fs.readFile(openapiPath, 'utf8'));
      if (!spec.openapi || !spec.info || !spec.info.title || !spec.paths) {
        state.errors.push('openapi.json: missing openapi/info/paths fields');
        log.error('openapi.json: invalid OpenAPI structure');
      } else {
        const pathCount = Object.keys(spec.paths).length;
        log.success(`openapi.json: valid OpenAPI ${spec.openapi} document (${pathCount} paths)`);
        if (!spec.paths['/api/health']) {
          state.warnings.push('openapi.json: /api/health not documented');
        }
      }
    } catch (error) {
      state.errors.push(`openapi.json: does not parse as JSON (${error.message})`);
      log.error('openapi.json: does not parse as JSON');
    }
  }

  // Markdown companions for negotiable pages
  for (const md of MD_COMPANIONS) {
    if (await fileExists(path.join(state.distDir, md))) {
      log.success(`markdown companion: ${md}`);
    } else {
      state.errors.push(`Missing markdown companion: ${md} (Accept: text/markdown negotiation needs it)`);
      log.error(`Missing markdown companion: ${md}`);
    }
  }

  // robots.txt explicitly allows AI crawlers
  const robotsPath = path.join(state.distDir, 'robots.txt');
  if (await fileExists(robotsPath)) {
    const robots = await fs.readFile(robotsPath, 'utf8');
    const aiAgents = ['GPTBot', 'ClaudeBot', 'ChatGPT-User', 'PerplexityBot', 'Google-Extended', 'Applebot-Extended', 'DeepSeekBot'];
    for (const agent of aiAgents) {
      if (!robots.includes(`User-agent: ${agent}`)) {
        state.warnings.push(`robots.txt: AI crawler ${agent} not explicitly allowed`);
        log.warn(`robots.txt: ${agent} not explicitly allowed`);
      }
    }
    log.success('robots.txt: AI crawler allowlist checked');
  }

  // JSON-LD and og:type present, complete, and aligned across every route in sitemap.xml
  const structured = checkStructuredData(state.distDir);
  if (structured.errors.length > 0) {
    for (const err of structured.errors) {
      state.errors.push(err);
      log.error(err);
    }
  } else {
    log.success(`structured data & og:type: all ${structured.count} sitemap routes valid`);
  }

  return state;
}

/**
 * Print validation summary
 */
function printSummary(state = createValidationState()) {
  console.log(`\n${colors.bright}Validation Summary${colors.reset}\n`);
  
  if (state.errors.length === 0 && state.warnings.length === 0) {
    log.success('All validation checks passed!');
  } else {
    if (state.errors.length > 0) {
      console.log(`${colors.red}${colors.bright}Errors (${state.errors.length}):${colors.reset}`);
      state.errors.forEach(error => console.log(`  ${colors.red}[ERROR]${colors.reset} ${error}`));
      console.log('');
    }
    
    if (state.warnings.length > 0) {
      console.log(`${colors.yellow}${colors.bright}Warnings (${state.warnings.length}):${colors.reset}`);
      state.warnings.forEach(warning => console.log(`  ${colors.yellow}[WARN]${colors.reset} ${warning}`));
      console.log('');
    }
  }
  
  if (state.errors.length > 0) {
    console.log(`${colors.red}${colors.bright}Validation failed - please fix errors before deploying${colors.reset}\n`);
    return false;
  } else if (state.warnings.length > 0) {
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
async function validateFreshness(state = createValidationState()) {
  log.info('Validating dist freshness (no stale build)...');

  let buildDate = null;
  try {
    const raw = await fs.readFile(path.join(state.distDir, 'build-info.json'), 'utf8');
    buildDate = new Date(JSON.parse(raw).buildDate).getTime();
  } catch {
    state.errors.push('dist/build-info.json missing or unreadable — run a clean build first.');
    return state;
  }
  if (!Number.isFinite(buildDate)) {
    state.errors.push('dist/build-info.json has no valid buildDate — run a clean build first.');
    return state;
  }

  const sources = ['index.html', 'pages', 'css', 'js', 'markdown'];
  let newest = 0;
  let newestFile = '';
  for (const src of sources) {
    const files = await walkFiles(path.join(state.rootDir, src), {
      ignoreMissing: true,
      includeStats: true,
      skipDir: (_dirPath, name) => name === 'node_modules' || name === '.git'
    });
    for (const file of files) {
      if (file.stat.mtimeMs > newest) {
        newest = file.stat.mtimeMs;
        newestFile = path.relative(state.rootDir, file.path);
      }
    }
  }

  if (newest > buildDate) {
    state.errors.push(
      `dist/ is stale: ${newestFile} changed after the last build. ` +
      `Rebuild from scratch (rm -rf dist && node scripts/build.js) before deploying.`
    );
  } else {
    log.success('dist/ is freshly built from current sources');
  }

  return state;
}

/**
 * Validate that source comments do not contain prohibited third-party vendor names
 * in violation of AGENTS.md rules.
 */
async function validateSourceComments(state = createValidationState()) {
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
    const fullPath = path.join(state.rootDir, relPath);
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
              state.errors.push(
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

  if (!state.errors.some((e) => e.includes('Forbidden vendor name'))) {
    log.success('Source comments are clean and vendor-neutral');
  }

  return state;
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
  const htmlFiles = walkFilesSync(distDir, { extensions: ['.html'], includeMeta: true });
  for (const file of htmlFiles) {
    const html = fsSync.readFileSync(file.path, 'utf8');
    if (!/<head[^>]*>/i.test(html)) continue;
    problems.push(...inlineScriptViolations(file.relativePath, html));
  }
  return problems;
}

async function validateInlineScriptHashes(state = createValidationState()) {
  log.info('Re-hashing inline scripts in the minified dist...');
  const problems = checkInlineScriptHashes(state.distDir);
  state.errors.push(...problems);
  if (!problems.length) log.success('Every inline script that ships is allowed by its CSP hash');
  return state;
}

/**
 * Main validation function
 */
async function validate({
  distDir = path.join(process.cwd(), 'dist'),
  rootDir = process.cwd(),
  exitOnFail = require.main === module
} = {}) {
  const startTime = Date.now();
  const state = createValidationState({ distDir, rootDir });
  
  console.log(`\n${colors.bright}Starting Pre-deployment Validation${colors.reset}\n`);
  
  try {
    // Check if dist directory exists
    try {
      await fs.access(state.distDir);
    } catch {
      const msg = 'dist directory not found. Run "bun run build" first.';
      state.errors.push(msg);
      log.error(msg);
      if (exitOnFail) process.exit(1);
      return { passed: false, errors: state.errors, warnings: state.warnings };
    }
    
    // Run validations
    await validateFreshness(state);
    console.log('');

    await validateSourceComments(state);
    console.log('');

    await validateRequiredFiles(state);
    console.log('');
    
    await validateHTML(state);
    console.log('');
    
    await validateRobotsTxt(state);
    console.log('');
    
    await validateSitemap(state);
    console.log('');

    await validateAssets(state);

    await validateAgentReadiness(state);

    await validateInlineScriptHashes(state);

    // Print summary
    const passed = printSummary(state);
    
    const duration = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`Validation completed in ${duration}s\n`);
    
    // Exit with appropriate code
    if (!passed && state.errors.length > 0 && exitOnFail) {
      process.exit(1);
    }

    return { passed, errors: state.errors, warnings: state.warnings };
    
  } catch (error) {
    log.error(`Validation failed: ${error.message}`);
    console.error(error);
    if (exitOnFail) process.exit(1);
    throw error;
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
    const main = primary.mainEntityOfPage;
    const entityUrl = typeof main === 'string' ? main
      : main && main['@type'] === 'WebPage' && typeof main['@id'] === 'string' ? main['@id'] : null;
    if (!entityUrl) {
      errors.push(label + ': Article missing mainEntityOfPage');
    } else if (loc && entityUrl !== loc) {
      errors.push(label + ': Article mainEntityOfPage does not match sitemap loc "' + loc + '"');
    }
  }

  // Validate optional breadcrumbs already authored; don't fabricate new metadata.
  for (const breadcrumb of entities.filter(node => node['@type'] === 'BreadcrumbList')) {
    const items = breadcrumb.itemListElement;
    if (!Array.isArray(items) || items.length < 2) {
      errors.push(label + ': BreadcrumbList needs at least two ordered entries');
      continue;
    }
    items.forEach((item, i) => {
      if (!item || item['@type'] !== 'ListItem' || item.position !== i + 1 ||
          typeof item.name !== 'string' || !item.name || typeof item.item !== 'string' || !item.item) {
        errors.push(label + ': BreadcrumbList invalid entry at position ' + (i + 1));
      }
    });
    if (items[0]?.item !== 'https://jayptl.me/') errors.push(label + ': BreadcrumbList must start at homepage');
    if (loc && items.at(-1)?.item !== loc) errors.push(label + ': BreadcrumbList must end at sitemap loc "' + loc + '"');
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

// PAGES represent the current canonical public indexable routes.
// Error pages/alias files are intentionally excluded; future noindex choices
// change the route contract explicitly, not via an inferred Git timestamp.
function validateSitemapRouteParity(entries) {
  const expected = new Set(PAGES.map(page => 'https://jayptl.me' + page.route));
  const seen = new Set();
  const errors = [];
  for (const { loc } of entries) {
    if (!expected.has(loc)) errors.push('Noncanonical sitemap URL: ' + loc);
    if (seen.has(loc)) errors.push('Duplicate sitemap URL: ' + loc);
    seen.add(loc);
  }
  for (const loc of expected) {
    if (!seen.has(loc)) errors.push('Canonical route missing from sitemap.xml: ' + loc);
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

  const errors = validateSitemapRouteParity(entries);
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
  createValidationState,
  validateFreshness,
  validateSourceComments,
  validateRequiredFiles,
  validateHTML,
  validateRobotsTxt,
  validateSitemap,
  validateAssets,
  validateAgentReadiness,
  validateInlineScriptHashes,
  printSummary,
  checkInlineScriptHashes,
  parseSitemapEntries,
  validateSitemapRouteParity,
  validateHtmlStructuredData,
  checkStructuredData
};
