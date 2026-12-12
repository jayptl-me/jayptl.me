#!/usr/bin/env node

/**
 * Preview Script - Local Preview Server
 * 
 * This script starts a local server to preview the built site
 * before deployment
 * 
 * @author Jay Patel
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

// ANSI color codes
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  green: '\x1b[32m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m'
};

const PORT = process.env.PORT || 8000;
// Loopback only by default; set HOST=0.0.0.0 to preview from another device.
const HOST = process.env.HOST || '127.0.0.1';
const DIST_DIR = path.join(process.cwd(), 'dist');

// MIME types
const mimeTypes = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain',
  '.xml': 'application/xml',
  '.webmanifest': 'application/manifest+json'
};

function hasControlChars(value) {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Create HTTP server
 */
function createPreviewServer({ distDir = DIST_DIR } = {}) {
  const resolvedDistDir = path.resolve(distDir);

  return http.createServer((req, res) => {
    // Parse URL pathname (stripping query string and hashes)
    let cleanPath;
    try {
      const parsedUrl = new URL(req.url, 'http://localhost');
      cleanPath = decodeURIComponent(parsedUrl.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('400 Bad Request');
      return;
    }

    if (hasControlChars(cleanPath)) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('400 Bad Request');
      return;
    }

    // Mirror the render.yaml rewrite: stable /resumes/<track>.pdf URLs live in assets/resumes/.
    if (/^\/resumes\/[a-z0-9-]+\.pdf$/.test(cleanPath)) {
      cleanPath = '/assets' + cleanPath;
    }
    let filePath = path.resolve(resolvedDistDir, '.' + (cleanPath === '/' ? '/index.html' : cleanPath));

    // Never serve anything outside dist/ (blocks ../ and encoded %2f traversal)
    if (filePath !== resolvedDistDir && !filePath.startsWith(resolvedDistDir + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }

    // If path exists and is a directory, serve its index.html
    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, 'index.html');
    } else if (!fs.existsSync(filePath) && fs.existsSync(filePath + '.html')) {
      filePath = filePath + '.html';
    }
    
    // Get file extension
    const extname = path.extname(filePath).toLowerCase();
    const contentType = mimeTypes[extname] || 'application/octet-stream';
    
    // Read and serve file
    fs.readFile(filePath, (error, content) => {
      if (error) {
        if (error.code === 'ENOENT') {
          // File not found - serve 404.html if it exists
          const notFoundPath = path.join(resolvedDistDir, '404.html');
          fs.readFile(notFoundPath, (err, notFoundContent) => {
            if (err) {
              res.writeHead(404, { 'Content-Type': 'text/plain' });
              res.end('404 Not Found');
            } else {
              res.writeHead(404, { 'Content-Type': 'text/html' });
              res.end(notFoundContent, 'utf-8');
            }
          });
        } else {
          // Server error
          res.writeHead(500);
          res.end(`Server Error: ${error.code}`);
        }
      } else {
        // Success - serve file
        res.writeHead(200, { 'Content-Type': contentType });
        res.end(content, 'utf-8');
      }
    });
  });
}

if (require.main === module) {
  const server = createPreviewServer({ distDir: DIST_DIR });

  /**
   * Start server
   */
  server.listen(PORT, HOST, () => {
    console.log(`\n${colors.bright}${colors.green}Preview server running${colors.reset}\n`);
    console.log(`${colors.cyan}Local:${colors.reset}            http://localhost:${PORT}`);
    console.log(`${colors.cyan}Bound to:${colors.reset}         ${HOST} (set HOST=0.0.0.0 to share on your network)`);
    console.log(`\n${colors.bright}Serving files from:${colors.reset} ${DIST_DIR}`);
    console.log(`\nPress ${colors.bright}Ctrl+C${colors.reset} to stop\n`);
  });

  // Handle errors
  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`\n${colors.red}Error: Port ${PORT} is already in use${colors.reset}`);
      console.log(`Try a different port: PORT=8080 bun run preview\n`);
    } else {
      console.error(`\n${colors.red}Server error: ${error.message}${colors.reset}\n`);
    }
    process.exit(1);
  });

  // Graceful shutdown
  process.on('SIGTERM', () => {
    console.log('\n\nShutting down server...');
    server.close(() => {
      console.log('Server closed');
      process.exit(0);
    });
  });
}

module.exports = { createPreviewServer, hasControlChars };
