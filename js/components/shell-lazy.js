/**
 * Lazy Shell Feature Shims
 *
 * Defers five rarely-used shell modules behind lightweight facades until first
 * interaction or prior opt-in, using only same-origin <script> elements
 * (strict CSP script-src 'self', zero inline scripts).
 *
 * @file js/components/shell-lazy.js
 */
(function () {
    'use strict';

    const w = window;
    const d = document;
    const de = d.documentElement;
    const nav = navigator;
    const ls = localStorage;
    const jp = JSON.parse;
    const dec = decodeURIComponent;
    const C = '/js/components/';
    const MM = 'mousemove';
    const SM = 'SoundManager';
    const CB = 'consentBanner';
    const CD = 'CommandDeck';
    const CC = 'customCursor';
    const L = '__lazy';
    const P = { passive: true };
    const OP = { once: true, passive: true };
    const pending = Object.create(null);

    const on = (el, ev, fn, o) => el.addEventListener(ev, fn, o);
    const mm = (q, fb) => (w.matchMedia ? w.matchMedia(q).matches : Boolean(fb));
    const emit = (el, n, detail) => el.dispatchEvent(new CustomEvent(n, { detail }));
    const real = (k) => (w[k] && !w[k][L] ? w[k] : 0);
    const addScript = (src, async, onload, onerror) => d.head.appendChild(
        Object.assign(d.createElement('script'), { src, async, onload, onerror })
    );

    const loadScript = (url) => {
        if (typeof url !== 'string' || !/^\/[^/]/.test(url)) return Promise.reject();
        return pending[url] || (pending[url] = new Promise((res, rej) => {
            addScript(url, false, () => res(url), () => { delete pending[url]; rej(); });
        }));
    };

    /* ---- 1. SoundManager facade ----------------------------------------- */

    if (!w[SM]) {
        const SKEY = 'jayptl.sound.prefs.v1';
        const AURL = '/js/audio.bundle.js';
        const prefs = { master: false, ambience: false, bed: false, motifs: false, level: 'low' };
        try {
            const p = jp(ls.getItem(SKEY) || '');
            for (const k in prefs) prefs[k] = k === 'level' ? (p[k] === 'med' ? 'med' : 'low') : p[k] === true;
        } catch { /* defaults */ }

        let cue = 0;
        const snap = () => ({ ...prefs });
        const save = () => {
            try { ls.setItem(SKEY, JSON.stringify(prefs)); } catch { /* noop */ }
            emit(w, 'soundchange', snap());
        };

        const hydrate = (toggle) => pending[AURL] || loadScript(AURL).then(() => {
            const sm = real(SM);
            if (!sm) return;
            if (toggle) {
                sm.setMasterEnabled(prefs.master);
                if (prefs.master && cue) sm.playSuccessSound();
                cue = 0;
            } else if (prefs.master && !sm.initialized) {
                sm.init();
                sm.warmup();
                sm.bakeAll();
            }
        }, () => {});

        const setB = (k, v) => {
            prefs[k] = v === true;
            if (!prefs.master) cue = 0;
            save();
            if (prefs.master) hydrate(1);
            return prefs[k];
        };

        const noop = () => false;
        w[SM] = new Proxy({
            [L]: true,
            prefs,
            getPrefs: snap,
            setVolumeLevel: (l) => { prefs.level = l === 'med' ? 'med' : 'low'; save(); return prefs.level; },
            playSuccessSound: () => (prefs.master && pending[AURL] ? Boolean(cue = 1) : false)
        }, {
            get: (t, p) => {
                if (p in t) return t[p];
                if (typeof p !== 'string') return;
                if (p.startsWith('play')) return noop;
                const m = /^set(\w+)Enabled$/.exec(p);
                const k = m && m[1].toLowerCase();
                if (k && k in prefs) return (v) => setB(k, v);
            }
        });

        if (prefs.master) {
            let armed = 1;
            const go = () => { if (armed) { armed = 0; hydrate(0); } };
            for (const ev of ['pointerdown', 'keydown', MM, 'click']) on(d, ev, go, OP);
            if (w.requestIdleCallback) w.requestIdleCallback(go);
            else setTimeout(go, 1500);
        }
    }

    /* ---- 2. consentBanner facade ---------------------------------------- */

    if (!w[CB]) {
        const GA = 'G-GGZTYJVH9J';
        let data = {};
        try {
            const raw = ls.getItem('user-analytics-consent') ||
                dec(d.cookie.match(/(?:^|; )user-analytics-consent=([^;]*)/)?.[1] || '');
            if (raw) data = jp(raw);
        } catch { /* defaults */ }

        const call = (m) => loadScript(C + 'consent-banner.js').then(() => real(CB)?.[m]?.(), () => {});
        const hasConsent = () => Boolean(data.accepted && data.hasResponded);
        w[CB] = {
            [L]: true,
            hasConsent,
            showConsentSettings: () => call('showConsentSettings'),
            resetConsent: () => call('resetConsent')
        };

        if (hasConsent()) {
            w['ga-disable-' + GA] = false;
            if (!w.__gaLoaded) {
                addScript('https://www.googletagmanager.com/gtag/js?id=' + GA, true);
                const g = (w.gtag = function () { (w.dataLayer ||= []).push(arguments); });
                const den = 'denied';
                g('consent', 'default', { analytics_storage: den, ad_storage: den, ad_user_data: den, ad_personalization: den });
                g('consent', 'update', { analytics_storage: 'granted' });
                g('js', new Date());
                g('config', GA, { anonymize_ip: true, cookie_flags: 'SameSite=Lax;Secure', send_page_view: true, allow_google_signals: false, allow_ad_personalization_signals: false });
                w.__gaLoaded = true;
            }
            emit(d, 'analytics:ready');
        }
    }

    /* ---- 3. CommandDeck facade ------------------------------------------ */

    if (!w[CD]) {
        const isMac = () => /mac|iphone|ipad/i.test(nav.userAgentData?.platform || nav.platform || '');
        const labelKeys = () => {
            const lbl = isMac() ? '\u2318K' : 'Ctrl K';
            for (const el of d.querySelectorAll('[data-deck-keys]')) el.textContent = lbl;
        };

        let req = 0;
        const openDeck = (q) => {
            if (real(CD)) return real(CD).open(q);
            const busy = req;
            req = [q];
            if (!busy) {
                loadScript(C + 'command-deck.js').then(() => {
                    const r = req;
                    req = 0;
                    if (r) real(CD)?.open(r[0]);
                }, () => { req = 0; });
            }
        };

        on(d, 'keydown', (e) => {
            if (!real(CD) && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && /^k$/i.test(e.key)) {
                e.preventDefault();
                if (!de.classList.contains('pl-on')) openDeck();
            }
        });

        on(d, 'click', (e) => {
            const btn = !real(CD) && e.target?.closest?.('[data-deck-open]');
            if (!btn) return;
            e.preventDefault();
            const q = 'deckQueryPath' in btn.dataset
                ? dec(location.pathname).replace(/[/_.-]+/g, ' ').replace(/\bhtml\b/, '').trim()
                : btn.dataset.deckQuery;
            openDeck(q || undefined);
        });

        on(w, 'page:ready', () => { if (!real(CD)) labelKeys(); });
        if (d.readyState[0] === 'l') on(d, 'DOMContentLoaded', labelKeys);
        else labelKeys();

        w[CD] = { [L]: true, open: openDeck, close: () => { req = 0; }, toggle: openDeck, isMac };
    }

    /* ---- 4. CustomCursor gate ------------------------------------------- */

    if (!w[CC] && !('ontouchstart' in w) && !nav.maxTouchPoints && mm('(pointer: fine)', 1) && !mm('(prefers-reduced-motion: reduce)')) {
        let pt;
        const trk = (e) => { pt = { clientX: e.clientX, clientY: e.clientY }; };
        const off = () => w.removeEventListener(MM, trk);
        on(w, MM, (e) => {
            trk(e);
            on(w, MM, trk, P);
            loadScript(C + 'custom-cursor.js').then(() => {
                off();
                if (!w[CC]?.cursor) w.dispatchEvent(new MouseEvent(MM, pt));
            }, off);
        }, OP);
    }
})();
