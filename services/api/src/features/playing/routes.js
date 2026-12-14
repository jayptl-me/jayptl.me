'use strict';

/** GET /v1/playing: the newest of the game platform's answer and the manual entry. */

const PLAYING_TTL_MS = 60 * 1000;

function createPlaying(ctx) {
  const { store, steam, on, now, log, need, limit } = ctx;
  let cache = { at: 0, value: null };
  let inflight = null;
  let generation = 0;

  async function refresh(gen) {
    let manual = null;
    let fromSteam = null;
    if (on.steam) {
      const state = await store.playingState();
      manual = state.manual;
      if (state.steam !== undefined) {
        fromSteam = state.steam;
      } else {
        try {
          fromSteam = await steam.activity();
        } catch (e) {
          log('steam failed', e.message);
          fromSteam = null;
        }
        await store.cacheSteam(fromSteam);
      }
    } else {
      manual = await store.manualPlaying();
    }
    const pick = [fromSteam && { ...fromSteam, platform: 'Steam', source: 'steam' },
      manual && { ...manual, now: Boolean(manual.now), source: 'manual' }]
      .filter(Boolean)
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
    const value = pick || {};
    if (gen === generation) cache = { at: now(), value };
    return value;
  }

  function current() {
    if (cache.value !== null && now() - cache.at < PLAYING_TTL_MS) return cache.value;
    if (!inflight) {
      const gen = generation;
      const p = refresh(gen).finally(() => {
        if (inflight === p) inflight = null;
      });
      inflight = p;
    }
    return inflight;
  }

  return {
    /** Admin writes call this so manual updates show at once. */
    invalidate() {
      cache = { at: 0, value: null };
      generation++;
      inflight = null;
    },

    routes: {
      'GET /v1/playing': async (req) => {
        need('redis', 'Storage');
        limit(req, 'playing', 60, 60000);
        return current();
      }
    }
  };
}

module.exports = { createPlaying, PLAYING_TTL_MS };
