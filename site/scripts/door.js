// The page strangers see when they knock at one of the private addresses. Only names on this list are ever shown or linked.
(() => {
  const ROOMS = ['workbench', 'notes'], from = new URLSearchParams(location.search).get('from'), room = ROOMS.includes(from) ? from : '';
  if (room) { document.querySelector('[data-knock]').textContent = `Behind ${room} there is only me, working. The nice one is right here.`; const o = document.querySelector('.owner'); o.hidden = false; o.firstElementChild.href = `https://${room}.jayptl.me/in`; }
  const door = document.querySelector('.door'), still = matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('calm');
  document.querySelectorAll('[data-walk]').forEach(a => a.addEventListener('click', e => { if (still || e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); door.classList.add('open'); setTimeout(() => location.href = '/', 900); }));
  addEventListener('pageshow', () => door.classList.remove('open'));
})();
