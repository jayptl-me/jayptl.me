// What the time picker and the small game stand on: starting them, a button that says it is working, and a second press before anything is cancelled.
(() => {
  const start = (sel, part) => document.querySelectorAll(sel).forEach(el => { try { part.mount(el); } catch (e) { console.error(e); } });
  window.Mount = { register(name, part) { const go = () => start(part.selector || `[data-component~="${name}"]`, part); if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go, { once: true }); else go(); } };

  // While the request runs the button cannot be pressed again and says so, for eyes and for screen readers.
  window.PillPress = { async busy(b, request, { loading }) {
    const label = b.textContent, was = b.disabled; b.disabled = true; b.setAttribute('aria-busy', 'true'); b.textContent = loading; const say = document.querySelector('.book-status'); if (say) say.textContent = loading;
    try { return await request; } finally { b.disabled = was; b.removeAttribute('aria-busy'); b.textContent = label; if (say?.textContent === loading) say.textContent = ''; }
  } };

  // First press asks, second press does. Escape, the other button or ten seconds take it back.
  let armed = null, label = '', timer = 0;
  const calm = () => { clearTimeout(timer); if (!armed) return; armed.textContent = label; armed.classList.remove('sure'); armed = null; };
  document.addEventListener('click', e => {
    const b = e.target.closest?.('[data-hold-confirm]');
    if (!b) { if (e.target.closest?.('[data-confirm-disarm]')) { calm(); if (location.hash) location.hash = ''; } return; }
    if (b === armed) { calm(); return; }
    e.preventDefault(); e.stopImmediatePropagation(); calm(); armed = b; label = b.textContent; b.textContent = b.dataset.confirmLabel; b.classList.add('sure'); timer = setTimeout(calm, 10000);
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') calm(); });
})();
