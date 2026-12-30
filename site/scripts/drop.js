// The site's one link effect: touch a link and a drop falls there. Rings spread and the letters ride the wave.
// The text itself is never taken apart: the letters that move are a drawing laid over it, so wrapping, kerning, copying, searching and screen readers do not notice.
// only links that are words: not buttons, cards, pills, pictures or the bar at the top
export const isWords = a => !!a.textContent.trim() && !a.matches('.btn,.pill-btn,.card,.clay,.post,.skip,.on-down,.door') && !a.closest('nav#main,.more') && !a.querySelector('h1,h2,h3,p,div,img,canvas,button');
export function drops(root, still) {
  const LIFE = 1500, REACH = 260, seg = Intl.Segmenter ? new Intl.Segmenter() : null, cut = s => { if (seg) return Array.from(seg.segment(s), x => [x.index, x.segment]); let n = 0; return Array.from(s, c => [(n += c.length) - c.length, c]); };
  const live = new Map(); let px = -1, py = -1;
  const end = a => { const o = live.get(a); if (!o) return; live.delete(a); cancelAnimationFrame(o.raf); clearTimeout(o.t); o.box.remove(); a.classList.remove('rip'); }, clear = () => { for (const a of [...live.keys()]) end(a); };
  const fall = (a, x, y) => {
    const now = performance.now(), was = live.get(a); if (still() || document.hidden || (was && now - was.at < 420)) return; end(a); if (live.size > 2) end(live.keys().next().value);
    // measure everything first, then draw: one layout, no more
    const home = a.closest('dialog') || document.body, H = home.getBoundingClientRect(), ox = H.left - home.scrollLeft + home.clientLeft, oy = H.top - home.scrollTop + home.clientTop, near = [], w = document.createTreeWalker(a, NodeFilter.SHOW_TEXT), R = document.createRange();
    for (let n; (n = w.nextNode());) { const up = n.parentElement; if (up.closest('.sr-only,[hidden]')) continue; const st = getComputedStyle(up); for (const [i, c] of cut(n.data)) { if (!c.trim()) continue; R.setStart(n, i); R.setEnd(n, i + c.length); const r = R.getClientRects()[0]; if (r?.width) near.push({ c, r, st, d: Math.hypot(r.left + r.width / 2 - x, (r.top + r.height / 2 - y) * 2.4) }); } }
    if (!near.length) return;
    const col = near[0].st.color, box = document.createElement('div'); box.className = 'rings'; box.setAttribute('aria-hidden', 'true');
    const P = 96, h = 46, z = Math.min(devicePixelRatio || 1, 2), cv = document.createElement('canvas'), g = cv.getContext('2d'), line = near.reduce((m, q) => q.d < m.d ? q : m), cy = line.r.top + line.r.height / 2 + 4; cv.width = P * 2 * z; cv.height = h * z; cv.style.cssText = `width:${P * 2}px;height:${h}px;left:${x - P - ox}px;top:${cy - h / 2 - oy}px`; box.append(cv);
    const moves = []; for (const { c, r, st, d } of near) { const s = document.createElement('span'), k = 5 * Math.exp(-d / 150); s.textContent = c; s.style.cssText = `left:${r.left - ox}px;top:${r.top - oy}px;height:${r.height}px;line-height:${r.height}px;color:${st.color}`; for (const p of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariantCaps', 'textTransform', 'textShadow']) s.style[p] = st[p]; box.append(s); if (d < REACH) moves.push([s, k, d]); }
    home.append(box); a.classList.add('rip');
    for (const [s, k, d] of moves) { const F = []; for (let i = 0; i <= 24; i++) { const t = i / 24; F.push({ transform: `translateY(${(-k * Math.sin(t * Math.PI * 4) * Math.exp(-t * 3.1) * (1 - t ** 4)).toFixed(2)}px) rotate(${(t ? k * .9 * Math.sin(t * Math.PI * 4 + .8) * Math.exp(-t * 3.6) * (1 - t) : 0).toFixed(2)}deg)` }); } s.animate(F, { duration: LIFE - 800 * d / REACH * .9, delay: d * 2.6, easing: 'linear' }); }
    const o = { box, at: now, raf: 0, t: setTimeout(() => end(a), LIFE + 40) }; live.set(a, o);
    const draw = n => { const t = Math.max(0, (n - now) / LIFE); if (t >= 1) return; g.setTransform(z, 0, 0, z, 0, 0); g.clearRect(0, 0, P * 2, h); g.strokeStyle = col; for (let i = 0; i < 3; i++) { const q = t * 1.25 - i * .17; if (q <= 0 || q >= 1) continue; const r = (1 - (1 - q) ** 2) * (P - 2); g.globalAlpha = .42 * (1 - q) ** 1.6; g.lineWidth = 1.5 * (1 - q) + .4; g.beginPath(); g.ellipse(P, h / 2, r, r * .21, 0, 0, 7); g.stroke(); } o.raf = requestAnimationFrame(draw); }; o.raf = requestAnimationFrame(draw);
  };
  const link = e => { const a = e.target.closest?.('a[href]'); return a && root.contains(a) && isWords(a) ? a : null; };
  // a page that scrolls under a resting mouse is not a touch: the pointer itself must have moved
  document.addEventListener('pointermove', e => { px = e.clientX; py = e.clientY; }, { passive: true });
  document.addEventListener('pointerover', e => { if (e.pointerType !== 'mouse' || (e.clientX === px && e.clientY === py)) return; const a = link(e); if (a && !a.contains(e.relatedTarget)) fall(a, e.clientX, e.clientY); }, { passive: true });
  document.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') return; const a = link(e); if (a) fall(a, e.clientX, e.clientY); }, { passive: true });
  document.addEventListener('focusin', e => { const a = link(e); if (!a || !a.matches(':focus-visible')) return; const r = a.getClientRects()[0]; if (r) fall(a, r.left + r.width / 2, r.top + r.height / 2); });
  // anything that moves the page's furniture ends the drawing at once: the real text is under it
  addEventListener('resize', clear); addEventListener('pagehide', clear); document.addEventListener('visibilitychange', clear); document.addEventListener('scroll', e => { if (e.target !== document) clear(); }, { capture: true, passive: true }); document.addEventListener('toggle', clear, true);
  new MutationObserver(clear).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return { fall, clear, live };
}
