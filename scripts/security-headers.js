/**
 * Single source of truth for the site's security headers.
 *
 * Used by scripts/build.js (per-page CSP meta tag, generated .htaccess) and
 * scripts/server.js (local server). render.yaml and _headers are static
 * config files, so tests/security-headers.test.mjs checks they carry these
 * exact values.
 *
 * Consent-gated telemetry scripts and collection endpoints are allowed below.
 * Reverse-proxy telemetry hosts are allowed in case the edge network injects
 * a performance beacon.
 *
 * Inline scripts: script-src has no 'unsafe-inline'. The two ruled exceptions
 * are:
 *   1. The home page's preloader script (D-81), the only inline script in
 *      index.html.
 *   2. The minified subpage theme-detection script, built from
 *      js/theme-detection.js and inlined before /css/main.css in <head>.
 * Both sha256 hashes are computed here from the exact bytes that ship, so the
 * policy can never describe a script a page does not carry. Each script sits
 * between htmlmin:ignore markers, so the minifier ships it byte for byte.
 * inlineScriptViolations() is the one check: scripts/build.js runs it before
 * stamping, scripts/validate.js runs it again on the minified dist that ships,
 * and tests/security-headers.test.mjs fails when the pages, this policy,
 * static host configs and .htaccess drift apart.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { minify_sync: minifyJsSync } = require('terser');

const HOME_PAGE = path.join(__dirname, '..', 'index.html');
const THEME_SCRIPT_FILE = path.join(__dirname, '..', 'js', 'theme-detection.js');
// The built page (relative to dist/) that may carry the hashed preloader script.
const HOME_REL = 'index.html';

const THEME_TERSER_OPTIONS = {
  compress: {
    dead_code: true,
    drop_console: false,
    drop_debugger: true,
    pure_funcs: ['console.debug'],
    passes: 2
  },
  mangle: {
    safari10: true
  },
  format: {
    comments: false
  },
  sourceMap: false
};

/**
 * Bodies of every executable inline script in an HTML string: no src attribute, and
 * not a JSON data block. Attribute names are matched whole, so data-src or data-type
 * cannot hide a script from the check, and quoted values are blanked first (keeping
 * only a JSON type), so " src=1" inside a value cannot either.
 */
function inlineScripts(html) {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
    .filter(([, attrs]) => { const a = attrs.replace(/=\s*("[^"]*"|'[^']*')/g, (m, v) => '=' + v[0] + (/^.(application\/(ld\+)?json).$/i.test(v) ? v.slice(1, -1) : '') + v[0]); return !/(?:^|\s)src\s*=/i.test(a) && !/(?:^|\s)type\s*=\s*["']?application\/(ld\+)?json/i.test(a); })
    .map(([, , body]) => body);
}

/**
 * The CSP source that allows exactly this inline script body. The HTML parser turns
 * CR and CRLF into LF before the browser hashes a script, so hash the same text.
 */
function scriptHash(body) {
  return `'sha256-${crypto.createHash('sha256').update(body.replace(/\r\n?/g, '\n'), 'utf8').digest('base64')}'`;
}

function preloaderScriptHash() {
  const scripts = inlineScripts(fs.readFileSync(HOME_PAGE, 'utf8'));
  if (scripts.length !== 1) {
    throw new Error(`index.html must carry exactly one inline script, the preloader hold (D-81); found ${scripts.length}`);
  }
  return scriptHash(scripts[0]);
}

/**
 * Deterministic minified inline snippet generated from js/theme-detection.js.
 * Normalizes line endings to LF before minifying so the output and hash match
 * across platforms.
 */
function themeDetectionInlineScript() {
  const source = fs.readFileSync(THEME_SCRIPT_FILE, 'utf8').replace(/\r\n?/g, '\n');
  const result = minifyJsSync(source, THEME_TERSER_OPTIONS);
  if (!result || typeof result.code !== 'string' || !result.code.length) {
    throw new Error('Failed to minify js/theme-detection.js for inline embedding');
  }
  if (/<\/script/i.test(result.code)) {
    throw new Error('Minified js/theme-detection.js must not contain a closing </script sequence');
  }
  return result.code;
}

const THEME_INLINE_SCRIPT = themeDetectionInlineScript();
const PRELOADER_SCRIPT_HASH = preloaderScriptHash();
const THEME_SCRIPT_HASH = scriptHash(THEME_INLINE_SCRIPT);
const INLINE_SCRIPT_HASHES = [PRELOADER_SCRIPT_HASH, THEME_SCRIPT_HASH];

/**
 * What one built page may carry:
 * - index.html: exactly one inline script, matching PRELOADER_SCRIPT_HASH (D-81).
 * - every other page: at most one inline script, matching THEME_SCRIPT_HASH.
 * Any other inline script, duplicate, or cross-page hash mismatch fails the check.
 */
function inlineScriptViolations(rel, html) {
  const problems = [];
  const scripts = inlineScripts(html);
  if (rel === HOME_REL) {
    if (scripts.length !== 1) {
      problems.push(`${rel}: ${scripts.length} inline scripts; exactly one, the preloader hold, is allowed (D-81)`);
    }
    for (const body of scripts) {
      const hash = scriptHash(body);
      if (hash !== PRELOADER_SCRIPT_HASH) {
        problems.push(`${rel}: inline script ${hash} is not allowed on ${HOME_REL} (allowed: ${PRELOADER_SCRIPT_HASH})`);
      }
    }
  } else {
    if (scripts.length > 1) {
      problems.push(`${rel}: ${scripts.length} inline scripts; at most one, the hashed theme script, is allowed`);
    }
    for (const body of scripts) {
      const hash = scriptHash(body);
      if (hash !== THEME_SCRIPT_HASH) {
        problems.push(`${rel}: inline script ${hash} is not allowed on subpages (allowed: ${THEME_SCRIPT_HASH})`);
      }
    }
  }
  return problems;
}

const CSP_DIRECTIVES = [
  ["default-src", "'self'"],
  ["script-src", `'self' ${INLINE_SCRIPT_HASHES.join(' ')} https://www.googletagmanager.com https://static.cloudflareinsights.com`],
  ["style-src", "'self' 'unsafe-inline'"],
  ["font-src", "'self'"],
  ["img-src", "'self' data: https://*.google-analytics.com https://*.googletagmanager.com"],
  ["connect-src", "'self' https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com https://cloudflareinsights.com https://api.jayptl.me"],
  ["object-src", "'none'"],
  ["base-uri", "'self'"],
  ["form-action", "'self'"],
  ["frame-ancestors", "'none'"],
  ["upgrade-insecure-requests", ""]
];

function buildCsp(directives) {
  return directives.map(([name, value]) => (value ? `${name} ${value}` : name)).join('; ');
}

const CONTENT_SECURITY_POLICY = buildCsp(CSP_DIRECTIVES);

// frame-ancestors is ignored in <meta> CSP, so leave it out of the tag.
const META_CONTENT_SECURITY_POLICY = buildCsp(CSP_DIRECTIVES.filter(([name]) => name !== 'frame-ancestors'));

// HSTS covers jayptl.me only. No includeSubDomains: several subdomains are
// self-hosted services that may not all serve HTTPS to browsers.
const SECURITY_HEADERS = {
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'X-XSS-Protection': '0',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'accelerometer=(), browsing-topics=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-site'
};

module.exports = {
  CONTENT_SECURITY_POLICY,
  META_CONTENT_SECURITY_POLICY,
  SECURITY_HEADERS,
  PRELOADER_SCRIPT_HASH,
  THEME_SCRIPT_HASH,
  THEME_INLINE_SCRIPT,
  INLINE_SCRIPT_HASHES,
  inlineScripts,
  inlineScriptViolations,
  scriptHash
};
