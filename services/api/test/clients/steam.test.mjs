// Steam Web API client: active game detection, owned-games fallback,
// partial-outage degradation, negative controls, and query encoding.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createSteam } = require('../../src/clients/steam.js');

const CONFIG = { apiKey: 'key+1/2', steamId: '76561198000000001' };
const FIXED_NOW = Date.parse('2026-09-28T10:00:00Z');

function jsonRes(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  };
}

test('partial outage: GetRecentlyPlayedGames HTTP 503 degrades to recentMinutes 0 when active game exists', async () => {
  const fetch = async (url) => {
    const u = String(url);
    if (u.includes('GetPlayerSummaries')) {
      return jsonRes(200, { response: { players: [{ gameextrainfo: 'Hades II', gameid: '1145350' }] } });
    }
    if (u.includes('GetOwnedGames')) {
      return jsonRes(200, { response: { games: [] } });
    }
    if (u.includes('GetRecentlyPlayedGames')) {
      return jsonRes(503, {});
    }
    throw new Error('unexpected url ' + u);
  };
  const steam = createSteam(CONFIG, { fetch, now: () => FIXED_NOW });
  assert.deepEqual(await steam.activity(), {
    game: 'Hades II',
    now: true,
    at: '2026-09-28T10:00:00.000Z',
    recentMinutes: 0
  });
});

test('negative controls: failures in GetPlayerSummaries or GetOwnedGames reject activity()', async () => {
  const fetchSummaryFail = async (url) => {
    if (String(url).includes('GetPlayerSummaries')) return jsonRes(503, {});
    return jsonRes(200, { response: { games: [] } });
  };
  const s1 = createSteam(CONFIG, { fetch: fetchSummaryFail, now: () => FIXED_NOW });
  await assert.rejects(s1.activity(), /Steam \/ISteamUser\/GetPlayerSummaries\/v2\/ failed: 503/);

  const fetchOwnedFail = async (url) => {
    if (String(url).includes('GetOwnedGames')) return jsonRes(500, {});
    return jsonRes(200, { response: { players: [{}], games: [] } });
  };
  const s2 = createSteam(CONFIG, { fetch: fetchOwnedFail, now: () => FIXED_NOW });
  await assert.rejects(s2.activity(), /Steam \/IPlayerService\/GetOwnedGames\/v1\/ failed: 500/);
});

test('active game detection returns recentMinutes from GetRecentlyPlayedGames', async () => {
  const fetch = async (url) => {
    const u = String(url);
    if (u.includes('GetPlayerSummaries')) {
      return jsonRes(200, { response: { players: [{ gameextrainfo: 'Balatro', gameid: '2379780' }] } });
    }
    if (u.includes('GetOwnedGames')) {
      return jsonRes(200, { response: { games: [] } });
    }
    return jsonRes(200, { response: { games: [{ appid: 2379780, playtime_2weeks: 185 }] } });
  };
  const steam = createSteam(CONFIG, { fetch, now: () => FIXED_NOW });
  assert.deepEqual(await steam.activity(), {
    game: 'Balatro',
    now: true,
    at: '2026-09-28T10:00:00.000Z',
    recentMinutes: 185
  });
});

test('GetOwnedGames fallback picks most recently played game with recentMinutes', async () => {
  const fetch = async (url) => {
    const u = String(url);
    if (u.includes('GetPlayerSummaries')) {
      return jsonRes(200, { response: { players: [{}] } });
    }
    if (u.includes('GetOwnedGames')) {
      return jsonRes(200, {
        response: {
          games: [
            { appid: 10, name: 'Older', rtime_last_played: 1700000000 },
            { appid: 20, name: 'NeverPlayed', rtime_last_played: 0 },
            { appid: 30, name: 'Hollow Knight', rtime_last_played: 1750000000 }
          ]
        }
      });
    }
    return jsonRes(200, { response: { games: [{ appid: 30, playtime_2weeks: 95 }] } });
  };
  const steam = createSteam(CONFIG, { fetch, now: () => FIXED_NOW });
  assert.deepEqual(await steam.activity(), {
    game: 'Hollow Knight',
    now: false,
    at: new Date(1750000000 * 1000).toISOString(),
    recentMinutes: 95
  });
});

test('empty game history returns null and encodes query parameters', async () => {
  const urls = [];
  const fetch = async (url) => {
    urls.push(new URL(String(url)));
    return jsonRes(200, { response: {} });
  };
  const steam = createSteam(CONFIG, { fetch, now: () => FIXED_NOW });
  assert.equal(await steam.activity(), null);

  assert.equal(urls.length, 3);
  for (const u of urls) {
    assert.equal(u.origin, 'https://api.steampowered.com');
    assert.equal(u.searchParams.get('key'), 'key+1/2');
    assert.equal(u.searchParams.get('format'), 'json');
    assert.ok(u.search.includes('key=key%2B1%2F2'), 'special characters in apiKey are URL-encoded');
  }
  const byPath = new Map(urls.map((u) => [u.pathname, u.searchParams]));
  assert.equal(byPath.get('/ISteamUser/GetPlayerSummaries/v2/').get('steamids'), CONFIG.steamId);
  assert.equal(byPath.get('/IPlayerService/GetOwnedGames/v1/').get('include_appinfo'), 'true');
  assert.equal(byPath.get('/IPlayerService/GetOwnedGames/v1/').get('include_played_free_games'), 'true');
  assert.equal(byPath.get('/IPlayerService/GetRecentlyPlayedGames/v1/').get('count'), '10');
});
