// Real recordings only. The loops are padded by .3 s, so the compressor's gap never lands inside the loop.
// `want` names what a page really plays; only that is fetched. What failed to load is tried again at the next press.
const LOOPS = { lake: 14, wind: 14, night: 14, swirl: 5 };
export function sound(src, want) {
  let A, out, on = true, B = {}, G = {}, ready = false, busy = false, lastHit = 0;
  const one = async k => { try { const r = await fetch(src[k]); if (!r.ok) return; const b = await A.decodeAudioData(await r.arrayBuffer());
    if (LOOPS[k]) { const s = A.createBufferSource(), g = A.createGain(); s.buffer = b; s.loop = true; s.loopStart = .3; s.loopEnd = .3 + LOOPS[k]; g.gain.value = 0; s.connect(g).connect(out); s.start(0, .3); G[k] = g; } B[k] = b; } catch { /* the next press tries again */ } };
  const start = async () => { if (A) A.resume().catch(() => { }); else { A = new AudioContext({ latencyHint: 'interactive' }); out = A.createGain(); out.gain.value = 0; out.connect(A.destination); }
    if (busy) return; busy = true;
    try { if (typeof src === 'function') src = await src(); want ||= Object.keys(src); await Promise.all(want.filter(k => !B[k]).map(one)); } catch { /* same */ } finally { busy = false; }
    if (!ready && Object.keys(B).length) { ready = true; out.gain.setTargetAtTime(on ? 1 : 0, A.currentTime, .9); } };
  return { start, get on() { return on }, get state() { return { last: this.last, ready, loaded: Object.keys(B), ctx: A?.state, g: Object.fromEntries(Object.entries(G).map(([k, g]) => [k, +g.gain.value.toFixed(3)])), out: out?.gain.value } },
    set(v) { on = v; if (A) out.gain.setTargetAtTime(v ? 1 : 0, A.currentTime, .18) },
    pause(v) { if (A) v ? A.suspend() : A.resume() },
    mix(m) { if (ready) for (const k in m) G[k]?.gain.setTargetAtTime(m[k], A.currentTime, k === 'swirl' ? .12 : .35) },
    hit(k, v = 1, rate = 1) { this.last = k; if (!ready || !on || !B[k]) return; const n = A.currentTime; if (k !== 'press' && n - lastHit < .16) return; lastHit = n; const s = A.createBufferSource(), g = A.createGain(); s.buffer = B[k]; s.playbackRate.value = rate * (.94 + Math.random() * .12); g.gain.value = v; s.connect(g).connect(out); s.start() } };
}
