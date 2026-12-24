#!/usr/bin/env node

/**
 * Deploy Script - Production Deployment
 * 
 * This script handles deployment to various platforms:
 * - GitHub Pages
 * - Netlify
 * - Vercel
 * - FTP/SFTP
 * - Custom server via rsync
 * 
 * @author Jay Patel
 */

const fs = require('fs').promises;
const path = require('path');
const { execSync, execFileSync } = require('child_process');
const { colors, log } = require('./lib/cli-log');

const config = {
  distDir: path.join(process.cwd(), 'dist'),
  deploymentType: process.env.DEPLOY_TYPE || 'manual'
};

/**
 * Check if dist directory exists
 */
async function checkDistDirectory({ distDir = config.distDir, fsPromises = fs } = {}) {
  try {
    if (!(await fsPromises.stat(distDir)).isDirectory() ||
        !(await fsPromises.stat(path.join(distDir, 'index.html'))).isFile()) {
      throw new Error('incomplete production output');
    }
    log.success('Found dist directory');
    return true;
  } catch {
    log.error('dist directory not found. Run "bun run deploy:prepare" first.');
    return false;
  }
}

/**
 * Deploy to GitHub Pages
 */
function deployToGitHubPages({ execFileSync: exec = execFileSync } = {}) {
  log.info('Deploying to GitHub Pages...');

  try {
    // Never switch the user's current branch or remove files to manufacture a
    // gh-pages branch. The subtree push can create its destination itself.
    // It uses committed HEAD, so reject ignored/untracked/stale output first.
    const tree = String(exec('git', ['ls-tree', '-d', 'HEAD', '--', 'dist'], { encoding: 'utf8' })).trim();
    if (!/^[0-7]{6} tree [0-9a-f]+\tdist$/.test(tree)) {
      throw new Error('GitHub Pages requires a committed dist tree; use the configured static host or commit the intended artifact explicitly.');
    }
    const changes = String(exec('git', ['status', '--porcelain', '--untracked-files=all', '--ignored=matching', '--', 'dist'],
      { encoding: 'utf8' })).trim();
    if (changes) throw new Error('dist differs from committed HEAD; refusing to publish stale output.');
    log.info('Pushing committed dist to gh-pages branch...');
    exec('git', ['subtree', 'push', '--prefix', 'dist', 'origin', 'gh-pages'], { stdio: 'inherit' });
    log.success('Successfully deployed to GitHub Pages!');
    console.log(`\n${colors.cyan}Your site will be available at:${colors.reset}`);
    console.log(`${colors.bright}https://jayptl-me.github.io/jayptl.me/${colors.reset}\n`);
    
  } catch (error) {
    log.error(`GitHub Pages deployment failed: ${error.message}`);
    throw error;
  }
}

/**
 * Deploy to Netlify
 */
function deployToNetlify({ execSync: exec = execSync } = {}) {
  log.info('Deploying to Netlify...');
  
  try {
    // Check if Netlify CLI is installed
    try {
      exec('netlify --version', { stdio: 'ignore' });
    } catch {
      log.error('Netlify CLI not installed. Run: bun add -g netlify-cli');
      throw new Error('Netlify CLI not found');
    }
    
    // Deploy
    log.info('Running Netlify deploy...');
    exec('netlify deploy --prod --dir=dist', { stdio: 'inherit' });
    
    log.success('Successfully deployed to Netlify!');
    
  } catch (error) {
    log.error(`Netlify deployment failed: ${error.message}`);
    throw error;
  }
}

/**
 * Deploy to Vercel
 */
function deployToVercel({ execSync: exec = execSync } = {}) {
  log.info('Deploying to Vercel...');
  
  try {
    // Check if Vercel CLI is installed
    try {
      exec('vercel --version', { stdio: 'ignore' });
    } catch {
      log.error('Vercel CLI not installed. Run: bun add -g vercel');
      throw new Error('Vercel CLI not found');
    }
    
    // Deploy
    log.info('Running Vercel deploy...');
    exec('vercel --prod dist', { stdio: 'inherit' });
    
    log.success('Successfully deployed to Vercel!');
    
  } catch (error) {
    log.error(`Vercel deployment failed: ${error.message}`);
    throw error;
  }
}

/**
 * Deploy via rsync (custom server)
 */
function deployViaRsync({ execFileSync: exec = execFileSync, env = process.env } = {}) {
  log.info('Deploying via rsync...');

  const SERVER = env.DEPLOY_SERVER;
  const USER = env.DEPLOY_USER;
  const TARGET = env.DEPLOY_PATH;

  // rsync --delete writes remotely: reject shell metacharacters, options,
  // ambiguous or root targets before constructing any command.
  const safeHost = typeof SERVER === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(SERVER);
  const safeUser = typeof USER === 'string' && /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(USER);
  const safeTarget = typeof TARGET === 'string' && /^\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*\/?$/.test(TARGET) &&
    !TARGET.split('/').some(part => part === '.' || part === '..');
  if (!safeHost || !safeUser || !safeTarget) {
    throw new Error('Invalid rsync destination; set a safe host, user, and non-root absolute deployment path.');
  }
  try {
    exec('rsync', ['-avz', '--delete', '--', 'dist/', USER + '@' + SERVER + ':' + TARGET], { stdio: 'inherit' });
    log.success('Successfully deployed via rsync!');
    
  } catch (error) {
    log.error(`rsync deployment failed: ${error.message}`);
    throw error;
  }
}

/**
 * Show manual deployment instructions
 */
function showManualInstructions() {
  console.log(`\n${colors.bright}Manual Deployment Instructions${colors.reset}\n`);
  
  console.log(`Your production files are ready in the ${colors.cyan}dist/${colors.reset} directory.\n`);
  
  console.log(`${colors.bright}Deployment Options:${colors.reset}\n`);
  
  console.log(`${colors.cyan}1. GitHub Pages:${colors.reset}`);
  console.log(`   DEPLOY_TYPE=github bun run deploy\n`);
  
  console.log(`${colors.cyan}2. Netlify:${colors.reset}`);
  console.log(`   DEPLOY_TYPE=netlify bun run deploy`);
  console.log(`   Or drag and drop the dist/ folder to: https://app.netlify.com/drop\n`);
  
  console.log(`${colors.cyan}3. Vercel:${colors.reset}`);
  console.log(`   DEPLOY_TYPE=vercel bun run deploy`);
  console.log(`   Or run: vercel dist --prod\n`);
  
  console.log(`${colors.cyan}4. FTP/SFTP:${colors.reset}`);
  console.log(`   Upload the contents of dist/ to your web server's public directory\n`);
  
  console.log(`${colors.cyan}5. Custom Server (rsync):${colors.reset}`);
  console.log(`   Set environment variables:`);
  console.log(`   export DEPLOY_SERVER=your-server.com`);
  console.log(`   export DEPLOY_USER=your-username`);
  console.log(`   export DEPLOY_PATH=/path/to/webroot`);
  console.log(`   Then run: DEPLOY_TYPE=rsync bun run deploy\n`);
}

/**
 * Main deployment function
 */
async function deploy({
  distDir = config.distDir,
  deploymentType = process.env.DEPLOY_TYPE || config.deploymentType,
  execSync: exec = execSync,
  execFileSync: execFile = execFileSync,
  env = process.env,
  fsPromises = fs,
  exit = (code) => process.exit(code)
} = {}) {
  const startTime = Date.now();
  
  console.log(`\n${colors.bright}Starting Deployment${colors.reset}\n`);
  
  try {
    // Check dist directory
    const distExists = await checkDistDirectory({ distDir, fsPromises });
    if (!distExists) {
      exit(1);
      return false;
    }
    
    // Deploy based on type
    switch (deploymentType.toLowerCase()) {
      case 'github':
      case 'gh-pages':
        deployToGitHubPages({ execFileSync: execFile });
        break;
        
      case 'netlify':
        deployToNetlify({ execSync: exec });
        break;
        
      case 'vercel':
        deployToVercel({ execSync: exec });
        break;
        
      case 'rsync':
        deployViaRsync({ execFileSync: execFile, env });
        break;
        
      case 'manual':
        showManualInstructions();
        break;
      default:
        throw new Error('Unknown DEPLOY_TYPE; choose a documented deployment mode.');
    }
    
    const duration = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`\n${colors.green}${colors.bright}Deployment process completed in ${duration}s${colors.reset}\n`);
    return true;
    
  } catch (error) {
    log.error(`Deployment failed: ${error.message}`);
    exit(1);
    return false;
  }
}

// Run deployment if this is the main module
if (require.main === module) {
  deploy();
}

module.exports = {
  deploy,
  checkDistDirectory,
  deployToGitHubPages,
  deployToNetlify,
  deployToVercel,
  deployViaRsync,
  showManualInstructions
};
