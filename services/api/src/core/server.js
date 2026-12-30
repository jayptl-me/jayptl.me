'use strict';

/**
 * Entry point: wire the real store, calendar and game platform clients
 * into the app and listen.
 *   node src/core/server.js
 */

const http = require('node:http');
const { loadConfig, features, checkRedisUrl, checkSecrets } = require('./config');
const { createRedis } = require('../clients/redis');
const { createGoogle } = require('../clients/google');
const { createSteam } = require('../clients/steam');
const { createStore } = require('./store');
const { createApp } = require('./app');

function log(...args) {
  // Only operational messages; request bodies, IPs and guest data are never logged.
  console.log(new Date().toISOString(), ...args);
}

const unavailable = new Proxy({}, {
  get(_, prop) {
    if (prop === 'then') return undefined;
    return () => Promise.reject(Object.assign(new Error('not configured'), { status: 503, code: 'not_configured' }));
  }
});

function createServer({
  env = process.env,
  log: logFn = log,
  createRedis: createRedisImpl = createRedis,
  createGoogle: createGoogleImpl = createGoogle,
  createSteam: createSteamImpl = createSteam,
  createStore: createStoreImpl = createStore,
  createApp: createAppImpl = createApp,
  exit = (code) => process.exit(code),
  shutdownTimeoutMs = 5000
} = {}) {
  const config = loadConfig(env);
  checkRedisUrl(config.redisUrl);
  checkSecrets(config);
  const on = features(config);
  const redis = on.redis ? createRedisImpl(config.redisUrl, { log: logFn }) : null;

  const app = createAppImpl({
    config,
    store: redis ? createStoreImpl(redis, { keepDays: config.booking.keepDays }) : unavailable,
    google: on.booking ? createGoogleImpl(config.google) : unavailable,
    steam: on.steam ? createSteamImpl(config.steam) : unavailable,
    log: logFn
  });

  const server = http.createServer(app);
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  server.requestTimeout = 15000;
  // Bound header size and per-socket request count against slow or abusive
  // clients; bodies are capped at 8 KB in readJson.
  server.maxHeadersCount = 100;
  server.maxRequestsPerSocket = 1000;

  let closing = null;
  function shutdown() {
    if (closing) return closing;
    closing = new Promise((resolve) => {
      let done = false;
      const finish = (code = 0) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        exit(code);
        resolve(code);
      };
      const timer = setTimeout(() => finish(0), shutdownTimeoutMs);
      timer.unref();

      server.close(async (closeErr) => {
        if (closeErr) logFn('server close failed', closeErr.message);
        try {
          if (redis) await redis.quit();
        } catch (err) {
          logFn('redis quit failed', err && err.message ? err.message : String(err));
        } finally {
          finish(closeErr ? 1 : 0);
        }
      });
      if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
    });
    return closing;
  }

  return { config, on, redis, app, server, shutdown };
}

function startServer(options = {}) {
  const proc = options.proc || process;
  const logFn = options.log || log;
  const exit = options.exit || ((code) => proc.exit(code));
  const instance = createServer({ ...options, log: logFn, exit });
  const { config, on, app, server, shutdown } = instance;

  server.listen(config.port, () => {
    logFn(`jayptl-api listening on :${config.port}`, JSON.stringify(on));
    if (app.start) app.start();
  });

  proc.on('SIGTERM', () => shutdown());
  proc.on('SIGINT', () => shutdown());

  // A promise nobody awaited should be seen, not crash a healthy server.
  proc.on('unhandledRejection', (reason) => {
    logFn('unhandled rejection', reason && reason.message ? reason.message : String(reason));
  });

  // After an uncaught throw the process state is unknown: log it, exit,
  // and let the host restart a clean process.
  proc.on('uncaughtException', (err) => {
    logFn('uncaught exception', err && err.stack ? err.stack : String(err));
    exit(1);
  });

  return instance;
}

if (require.main === module) {
  startServer();
}

module.exports = { createServer, startServer, unavailable, log };
