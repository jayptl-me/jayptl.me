// Real recordings only. The loops are padded by .3 s, so the compressor's gap never lands inside the loop.
export function sound(src) {
  let A, out, on = true, B = {}, G = {}, ready = false, lastHit = 0;
  const start = async () => { if (A) { A.resume(); return } A = new AudioContext({ latencyHint: 'interactive' }); if (typeof src === 'function') src = await src(); out = A.createGain(); out.gain.value = 0; out.connect(A.destination);
    await Promise.all(Object.entries(src).map(async ([k, u]) => { B[k] = await A.decodeAudioData(await (await fetch(u)).arrayBuffer()) }));
    for (const [k, len] of [['lake', 14], ['wind', 14], ['night', 14], ['swirl', 5]]) { const s = A.createBufferSource(), g = A.createGain(); s.buffer = B[k]; s.loop = true; s.loopStart = .3; s.loopEnd = .3 + len; g.gain.value = 0; s.connect(g).connect(out); s.start(0, .3); G[k] = g }
    ready = true; out.gain.setTargetAtTime(on ? 1 : 0, A.currentTime, .9) };
  return { start, get on() { return on }, get state() { return { last: this.last, ready, ctx: A?.state, g: Object.fromEntries(Object.entries(G).map(([k, g]) => [k, +g.gain.value.toFixed(3)])), out: out?.gain.value } },
    set(v) { on = v; if (A) out.gain.setTargetAtTime(v ? 1 : 0, A.currentTime, .18) },
    pause(v) { if (A) v ? A.suspend() : A.resume() },
    mix(m) { if (ready) for (const k in m) G[k].gain.setTargetAtTime(m[k], A.currentTime, k === 'swirl' ? .12 : .35) },
    hit(k, v = 1, rate = 1) { this.last = k; if (!ready || !on) return; const n = A.currentTime; if (k !== 'press' && n - lastHit < .16) return; lastHit = n; const s = A.createBufferSource(), g = A.createGain(); s.buffer = B[k]; s.playbackRate.value = rate * (.94 + Math.random() * .12); g.gain.value = v; s.connect(g).connect(out); s.start() } };
}
