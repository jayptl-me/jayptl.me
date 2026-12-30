// Counting visits. Cloudflare and PostHog count without cookies and without knowing anyone; Google Analytics only after a yes.
// PostHog is off as long as its key is empty. The privacy page must name it on the day the key goes in; a test watches that.
// The question is one quiet line in a corner. It waits until somebody has read for a while, and it never shows on the lake.
(() => {
  const GA = 'G-GGZTYJVH9J', POSTHOG = '', KEY = 'count-me', live = location.hostname === 'jayptl.me', trial = /[?&]notice/.test(location.search);
  const get = () => { try { return localStorage.getItem(KEY); } catch { return 'no'; } }, set = v => { try { localStorage.setItem(KEY, v); } catch { /* private window */ } };
  const load = (src, then) => { const s = document.createElement('script'); s.async = true; s.src = src; if (then) s.onload = then; document.head.append(s); };
  const start = () => { if (!live || window.dataLayer) return; window.dataLayer = []; const g = window.gtag = function () { window.dataLayer.push(arguments); }; g('consent', 'default', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' }); g('js', new Date()); g('config', GA, { allow_google_signals: false, cookie_flags: 'SameSite=Lax;Secure' }); load('https://www.googletagmanager.com/gtag/js?id=' + GA); };
  const stop = () => { window['ga-disable-' + GA] = true; for (const c of document.cookie.split('; ')) { const n = c.split('=')[0]; if (n.startsWith('_ga')) for (const d of ['', ';domain=.' + location.hostname]) document.cookie = `${n}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/${d}`; } };
  const ask = () => { if (document.querySelector('.count')) return; const b = document.createElement('section'); b.className = 'count'; b.setAttribute('aria-label', 'Counting visits'); b.innerHTML = '<p>May Google Analytics count this visit? It uses cookies.</p><button type="button" data-v="yes">Yes</button><button type="button" data-v="no">No</button>'; b.onclick = e => { const v = e.target.closest('[data-v]')?.dataset.v; if (!v) return; set(v); b.remove(); if (v === 'yes') start(); else stop(); }; document.body.append(b); };
  if (get() === 'yes') start(); else if (!get() && (live || trial) && document.body.dataset.page) { const f = () => { removeEventListener('scroll', f); setTimeout(() => { if (!get()) ask(); }, trial ? 800 : 9000); }; addEventListener('scroll', f, { passive: true }); }
  const none = () => get() === 'none' || navigator.globalPrivacyControl === true;
  // The same Cloudflare measuring as on the old site: page speed, country, browser, where from. The token is public.
  if (live && !none()) addEventListener('load', () => { const s = document.createElement('script'); s.defer = true; s.src = 'https://static.cloudflareinsights.com/beacon.min.js'; s.dataset.cfBeacon = '{"token": "7e1310d294a744c6bdde72915f808675"}'; document.body.append(s); });
  if (live && POSTHOG && !none()) addEventListener('load', () => setTimeout(() => load('https://eu-assets.i.posthog.com/static/array.js', () => window.posthog?.init(POSTHOG, { api_host: 'https://eu.i.posthog.com', cookieless_mode: 'always', person_profiles: 'never', disable_session_recording: true, enable_heatmaps: true, capture_performance: true, capture_exceptions: true })), 1500));
  window.trackEvent = (name, more) => window.dataLayer && window.gtag?.('event', name, more);
  document.querySelector('[data-count]')?.addEventListener('click', ask);
  document.querySelector('[data-count-none]')?.addEventListener('click', () => { set('none'); stop(); window.posthog?.opt_out_capturing?.(); document.querySelector('.count')?.remove(); document.querySelector('[data-count-said]').textContent = 'Done. From the next page on, nothing counts you.'; });
})();
