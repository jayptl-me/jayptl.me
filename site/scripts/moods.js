// The cloud comes along. When its own place in the sky is out of sight it settles small in the corner, and at every new part of the page it feels something and draws one mark.
const cloud = (() => {
const MARK = {
  ask: [[[.2, .3], [.28, .1], [.55, .04], [.76, .2], [.66, .42], [.48, .54], [.47, .72]], [[.45, .91], [.5, .89], [.5, .96], [.45, .95]]],
  oh: [[[.4, .05], [.42, .3], [.43, .66]], [[.42, .9], [.47, .88], [.47, .95], [.42, .94]], [[.74, .08], [.71, .34], [.68, .62]], [[.65, .86], [.7, .85], [.69, .92], [.65, .91]]],
  spark: [[[.5, .02], [.55, .4], [.95, .5], [.55, .6], [.5, .98], [.45, .6], [.05, .5], [.45, .4], [.5, .02]]],
  heart: [[[.5, .9], [.14, .52], [.12, .22], [.34, .12], [.5, .34], [.66, .12], [.88, .22], [.86, .52], [.5, .9]]],
  bulb: [[[.38, .72], [.35, .58], [.2, .42], [.24, .16], [.5, .06], [.76, .16], [.8, .42], [.65, .58], [.62, .72]], [[.38, .84], [.5, .85], [.62, .83]], [[.43, .96], [.57, .95]]],
  tick: [[[.08, .55], [.22, .72], [.35, .88], [.6, .5], [.94, .12]]],
  clock: [[[.5, .05], [.86, .2], [.95, .55], [.72, .9], [.3, .92], [.05, .6], [.14, .2], [.52, .05]], [[.5, .26], [.5, .53], [.7, .64]]],
  zzz: [[[.02, .64], [.2, .63], [.34, .62], [.2, .78], [.05, .94], [.2, .94], [.38, .92]], [[.46, .3], [.6, .29], [.74, .28], [.6, .43], [.48, .56], [.62, .56], [.78, .54]]],
  plane: [[[.02, .5], [.5, .28], [.96, .08], [.8, .5], [.62, .92], [.42, .62], [.02, .5]], [[.42, .62], [.68, .36], [.96, .08]]],
  hops: [[[0, .75], [.18, .3], [.36, .75]], [[.42, .75], [.55, .45], [.68, .75]], [[.74, .75], [.83, .6], [.92, .75]]],
  bolt: [[[.62, .02], [.4, .32], [.2, .56], [.5, .52], [.44, .76], [.38, .98], [.6, .7], [.82, .4], [.52, .44], [.62, .02]]],
  pad: [[[.2, .28], [.2, .5], [.2, .72]], [[-.02, .5], [.2, .5], [.42, .5]], [[.8, .3], [.97, .42], [.92, .64], [.7, .66], [.62, .44], [.8, .3]]],
  scrawl: [[[.02, .5], [.2, .2], [.3, .7], [.5, .25], [.6, .72], [.8, .3], [.96, .6]]],
};
// which words make it feel what: 0 dreaming, 1 happy, 2 curious. The first line that fits wins.
const FEEL = [[/skip a stone/i, 'hops', 1], [/laptop is closed|playing/i, 'pad', 1], [/die on|never hand|stand behind/i, 'oh', 2], [/pick a time|one minute/i, 'clock', 0], [/problem|how it works|how i use|what is next|learning|languages|for the role|what changed/i, 'ask', 2], [/idea|what i build|this site|what i learned|building/i, 'bulb', 1], [/engineering|machines|arms/i, 'bolt', 1], [/on paper|rub it out|the problem/i, 'scrawl', 2], [/reach me|shipping|out in the world|elsewhere/i, 'plane', 1], [/open to|designing for|aviz|say hello/i, 'heart', 1], [/worked|experience|my role|proves|sickcv|genuinest|your turn/i, 'tick', 1], [/enough about|mintcool/i, 'ask', 2], [/sound|a year/i, 'zzz', 0]];
let dock = 0, mood = 0, next = 0, awake = 0, wants = null, wait = 0, idle = 0, seenAt = -9, fond = -9;
const puffCv = $('#p'), feel = (m, f, hold = 4.5) => { next = f; awake = hold; marks.forEach(x => D.drop(x)); marks = []; if (!dock) return; const c = hh > .5 ? '#a9ccff' : '#1c5bb8', s = b.r * 1.15; MARK[m].forEach((p, i) => marks.push(D.add({ kind: 'line', w: 2.7, d: .16 + p.length * .035, wait: .12 + i * .16, life: hold * .62, outT: .5, brush: true, c, at: () => [b.x - b.r * (b.x < innerWidth / 2 ? -.45 : 1.5), b.y - b.r * 2], path: () => p.map(([x, y]) => [x * s, y * s]) }))); };
{ const see = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { const w = e.target.say; if (w !== wants) { wants = w; wait = .4; } } }, { rootMargin: '-42% 0px -56% 0px' }); $$('main h2, main .lead h3').forEach(q => { const box = q.closest('.lead') || q.closest('section') || q; if (!box.say) { box.say = q.textContent; see.observe(box); } }); for (const n of ['scroll', 'pointermove', 'keydown', 'touchstart']) addEventListener(n, () => idle = 0, { passive: true }); }
return (k, still) => {
  const r = home?.getBoundingClientRect(), W = innerWidth, H = innerHeight, on = r && r.bottom > 40 && r.top < H + 200, small = W < 820;
  const to = !on && !still && page !== '404' && scrollY > H * .55 ? 1 : 0, X = to ? (small ? 36 : W - 34) : 0, Y = to ? H - (small ? 104 : 122) : 0;
  if (to && !dock) { dream(0); dock = 1; puffCv.classList.add('dock'); b.r = small ? 25 : 35; b.x = small ? -60 : W + 60; b.y = Y + 30; b.vx = b.vy = 0; if (wants) wait = .8; }
  if (!to && dock) { marks.forEach(x => D.drop(x)); marks = []; dock = 0; awake = 0; puffCv.classList.remove('dock'); if (on) b.y += scrollY; else { b.x = 0; puffCv.style.transform = 'translate(-999px,0)'; } }
  if (!to && !on) return;
  const off = dock ? 0 : scrollY; if (on) { const R = r.width * .5; b.r = b.x ? b.r + (R - b.r) * (1 - Math.exp(-k * 6)) : R; }
  const hx = on ? r.x + r.width / 2 : X, hy = on ? r.y + r.height / 2 + scrollY : Y; if (!b.x) { b.x = hx; b.y = hy; }
  const z = dock ? .3 : 1, gx = b.held ? px : hx + (still ? 0 : Math.sin(t * .4) * 12 * z), gy = b.held ? py + scrollY : hy + (still ? 0 : Math.sin(t * .7) * 9 * z), s = b.held ? 60 : dock ? 26 : 9, d = b.held ? 13 : dock ? 7 : 4.6;
  b.vx += ((gx - b.x) * s - b.vx * d) * k; b.vy += ((gy - b.y) * s - b.vy * d) * k; b.x += b.vx * k; b.y += b.vy * k;
  const near = px >= 0 && Math.hypot(px - b.x, py + off - b.y) < b.r * 1.1; let show = near ? 1 : 0;
  if (dock) { idle += k; awake -= k; if (wait > 0 && (wait -= k) <= 0 && wants) { const f = FEEL.find(([q]) => q.test(wants)); f ? feel(f[1], f[2]) : feel('spark', 1); } if (near && t - fond > 5) { fond = t; S.hit('cloud', .5); feel('heart', 1, 3); } if (idle > 45) { idle = -90; feel('zzz', 0, 9); } if (awake > 0) show = 1; } else { next = 0; dream(show); }
  if (mood !== next) { show = 0; if (face < .06) mood = next; }
  face += (show - face) * (1 - Math.exp(-k * (dock ? 7 : 3.6))); b.yaw += (-mx * .3 - b.yaw) * .05; const lean = mood === 2 && face > .2 ? .2 : 0; b.roll += (cl(-b.vx / 900, -.25, .25) + lean - b.roll) * .08; b.sq = 1 + (still ? 0 : Math.sin(t * 1.25) * .014); pf({ ...b, mood, fine: dock ? 1.3 : 1, face: face < .003 ? 0 : face }, { t, h: hh, kind: 1 });
};
})();
