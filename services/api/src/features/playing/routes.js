'use strict';

/** GET /v1/playing: the newest of the game platform's answer and the manual entry. */

function createPlaying(ctx) {
  const { store, steam, on, log, need, limit } = ctx;
  let steamInflight = null;

  async function fetchSteam() {
    if (steamInflight) return steamInflight;
    const cached = await store.cachedSteam();
    if (cached !== undefined) return cached;
    if (!steamInflight) {
      steamInflight = (async () => {
        let value = null;
        try {
          value = await steam.activity();
        } catch (e) {
          log('steam failed', e.message);
          value = null;
        }
        await store.cacheSteam(value);
        return value;
      })().finally(() => { steamInflight = null; });
    }
    return steamInflight;
  }

  async function current() {
    const manual = await store.manualPlaying();
    const fromSteam = on.steam ? await fetchSteam() : null;
    const pick = [fromSteam && { ...fromSteam, platform: 'Steam', source: 'steam' },
      manual && { ...manual, now: Boolean(manual.now), source: 'manual' }]
      .filter(Boolean)
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
    return pick || null;
  }

  return {
    routes: {
      'GET /v1/playing': async (req) => {
        need('redis', 'Storage');
        limit(req, 'playing', 60, 60000);
        return (await current()) || {};
      }
    }
  };
}

module.exports = { createPlaying };
