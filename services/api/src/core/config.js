'use strict';

/**
 * Configuration, from environment variables only. Every setting is
 * documented in README.md and .env.example. Secrets never have defaults.
 */

function list(value, fallback) {
  if (!value) return fallback;
  return value.split(',').map((s) => s.trim()).filter(Boolean);
}

/** A number setting; empty or nonsense means the default, never zero. */
function int(value, fallback) {
  if (value === undefined || String(value).trim() === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function stripTrailingSlashes(value) {
  let s = String(value);
  while (s.endsWith('/')) s = s.slice(0, -1);
  return s;
}

function loadConfig(env = process.env) {
  const config = {
    port: int(env.PORT, 8787),
    allowedOrigins: list(env.ALLOWED_ORIGIN, ['https://jayptl.me']),
    siteUrl: stripTrailingSlashes(env.SITE_URL || 'https://jayptl.me'),
    sitemapUrl: env.SITEMAP_URL || 'https://jayptl.me/sitemap.xml',
    extraPaths: list(env.EXTRA_PATHS, ['/']),
    // Where the visitor's address comes from, for rate limits only. See
    // core/client-ip.js. The safe default trusts nothing a visitor can write.
    clientIp: {
      trustEdge: env.TRUST_EDGE_IP === 'true',
      hops: Math.max(1, Math.floor(int(env.FORWARDED_HOPS, 1)))
    },

    redisUrl: env.REDIS_URL || '',
    tickSecret: env.TICK_SECRET || '',
    adminSecret: env.ADMIN_SECRET || '',
    tokenSecret: env.TOKEN_SECRET || '',
    // Server-side page views from our other sites (the notes site's edge
    // middleware). HIT_SECRET signs them; HIT_SITES lists who may report.
    hitSecret: env.HIT_SECRET || '',
    hitSites: list(env.HIT_SITES, ['notes']),
    hitServerPerMin: Math.max(1, int(env.HIT_SERVER_PER_MIN, 600)),
    // Distinct paths kept per reporting site, so a leaked HIT_SECRET cannot
    // fill the free database with made-up paths.
    hitSiteMaxPaths: Math.max(1, int(env.HIT_SITE_MAX_PATHS, 2000)),
    // The workbench. The owner's login is checked by core/access.js; the other
    // two keys open one door each. Without all of them it stays shut.
    workbenchUrl: stripTrailingSlashes(env.WORKBENCH_URL || ''),
    draftSecret: env.DRAFT_SECRET || '',
    publishSecret: env.PUBLISH_SECRET || '',
    access: { team: env.ACCESS_TEAM_DOMAIN || '', aud: env.ACCESS_AUD || '', email: env.WORKBENCH_EMAIL || '' },
    // A tick within this many minutes of the last one also marks the minutes
    // between as up (1 = only the minute of each tick). See uptime/store.js.
    tickFillMinutes: Math.min(60, Math.max(1, Math.floor(int(env.TICK_FILL_MINUTES, 1)))),

    google: {
      clientId: env.GOOGLE_CLIENT_ID || '',
      clientSecret: env.GOOGLE_CLIENT_SECRET || '',
      refreshToken: env.GOOGLE_REFRESH_TOKEN || '',
      calendarId: env.GOOGLE_CALENDAR_ID || 'primary'
    },

    booking: {
      timeZone: env.BOOKING_TIMEZONE || 'Asia/Kolkata',
      // Local working windows per weekday (0 = Sunday), "HH:MM-HH:MM" pairs.
      hours: list(env.BOOKING_HOURS, ['10:00-13:00', '14:00-18:00']),
      days: list(env.BOOKING_DAYS, ['1', '2', '3', '4', '5']).map(Number),
      slotMinutes: int(env.BOOKING_SLOT_MINUTES, 15),
      bufferMinutes: int(env.BOOKING_BUFFER_MINUTES, 5),
      minNoticeMinutes: int(env.BOOKING_MIN_NOTICE_MINUTES, 120),
      horizonDays: int(env.BOOKING_HORIZON_DAYS, 14),
      maxPerDay: int(env.BOOKING_MAX_PER_DAY, 4),
      // New bookings accepted in any 24 hours, from everyone together. Each
      // one makes the calendar email someone, so this bounds what a script
      // could send through it.
      maxNewPerDay: int(env.BOOKING_MAX_NEW_PER_DAY, 12),
      // The first pause before asking Google again for a link it had not
      // finished; it doubles from there.
      meetRetryMs: Math.min(600000, Math.max(1, int(env.MEET_RETRY_MS, 2000))),
      keepDays: int(env.BOOKING_KEEP_DAYS, 30)
    },

    steam: {
      apiKey: env.STEAM_API_KEY || '',
      steamId: env.STEAM_ID || ''
    }
  };
  // A zero or negative slot length would make the slot loop never end.
  if (!(config.booking.slotMinutes >= 1)) throw new Error('BOOKING_SLOT_MINUTES must be 1 or more');
  return config;
}

/** Remote stores always use TLS; loopback is allowed for development and tests. */
function checkRedisUrl(value) {
  if (!value) return;
  // Said without the address: Node's own error for a bad one prints it whole, password included.
  if (!URL.canParse(value)) throw new Error('REDIS_URL is not a valid address');
  const { protocol, hostname } = new URL(value);
  if (protocol !== 'rediss:' && !['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) throw new Error('REDIS_URL must use rediss://; plain redis:// is only for loopback in development and tests');
}

/** A value that opens one door must never also open another. */
function checkSecrets(config) {
  const named = [
    ['TICK_SECRET', config.tickSecret], ['ADMIN_SECRET', config.adminSecret],
    ['TOKEN_SECRET', config.tokenSecret], ['HIT_SECRET', config.hitSecret],
    ['GOOGLE_CLIENT_SECRET', config.google.clientSecret], ['GOOGLE_REFRESH_TOKEN', config.google.refreshToken],
    ['STEAM_API_KEY', config.steam.apiKey], ['DRAFT_SECRET', config.draftSecret], ['PUBLISH_SECRET', config.publishSecret]
  ];
  const used = new Map();
  for (const [name, value] of named) {
    if (!value) continue;
    if (used.has(value)) throw new Error(`${used.get(value)} and ${name} must not be the same`);
    used.set(value, name);
  }
}

/** Which features can run with the current settings. */
function features(config) {
  return {
    redis: Boolean(config.redisUrl),
    booking: Boolean(config.redisUrl && config.tokenSecret && config.google.clientId &&
      config.google.clientSecret && config.google.refreshToken),
    // The scheduler's key only runs the tick. Guest data (export) and the
    // admin page need ADMIN_SECRET, which never leaves the owner's hands.
    tick: Boolean(config.redisUrl && config.tickSecret),
    serverHit: Boolean(config.redisUrl && config.hitSecret),
    steam: Boolean(config.steam.apiKey && config.steam.steamId),
    admin: Boolean(config.redisUrl && config.adminSecret),
    workbench: Boolean(config.redisUrl && config.workbenchUrl && config.draftSecret && config.publishSecret &&
      config.draftSecret !== config.publishSecret && config.access.team && config.access.aud && config.access.email)
  };
}

module.exports = { loadConfig, features, checkRedisUrl, checkSecrets };
