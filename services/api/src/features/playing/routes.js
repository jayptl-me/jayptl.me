'use strict';

/** GET /v1/playing: the newest of the game platform's answer and the manual entry. */

function createPlaying(ctx) {
  const { store, steam, on, log, need, limit } = ctx;
  let steamInflight = null;

  async function fetchSteam(cached) {
    if (steamInflight) return steamInflight;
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
    // Read manual and shared Steam cache together, without a process-local TTL
    // that could conceal an admin write made by another instance.
    const state = on.steam
      ? await store.playingState()
      : { manual: await store.manualPlaying() };
    const manual = state.manual;
    const fromSteam = on.steam ? await fetchSteam(state.steam) : null;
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
