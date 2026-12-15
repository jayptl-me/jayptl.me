/**
 * Shared Reduced-Motion Query Helper.
 *
 * Centralizes `(prefers-reduced-motion: reduce)` checks and change
 * subscriptions so every component shares one feature check, try/catch
 * guard, and legacy addListener/removeListener fallback while still reading
 * through the patched window.matchMedia installed by theme-detection.js /
 * index.html (honoring data-motion="reduce" and motion:change relays).
 *
 * Usage:
 *   window.SiteMotion.isReduced();
 *   window.SiteMotion.query();
 *   var unsub = window.SiteMotion.subscribe(function (e) { ... });
 *   unsub();
 *
 * @file js/components/site-motion.js
 */
(function () {
    'use strict';

    if (window.SiteMotion) return;

    var QUERY = '(prefers-reduced-motion: reduce)';

    function query() {
        try {
            if (typeof window.matchMedia !== 'function') return null;
            return window.matchMedia(QUERY) || null;
        } catch {
            return null;
        }
    }

    function isReduced() {
        try {
            var mq = query();
            return Boolean(mq && mq.matches);
        } catch {
            return false;
        }
    }

    function subscribe(fn) {
        if (typeof fn !== 'function') return function () {};
        var mq = query();
        if (!mq) return function () {};
        try {
            if (typeof mq.addEventListener === 'function') {
                mq.addEventListener('change', fn);
                return function () {
                    try {
                        if (typeof mq.removeEventListener === 'function') {
                            mq.removeEventListener('change', fn);
                        }
                    } catch { /* noop */ }
                };
            }
            if (typeof mq.addListener === 'function') {
                mq.addListener(fn);
                return function () {
                    try {
                        if (typeof mq.removeListener === 'function') {
                            mq.removeListener(fn);
                        }
                    } catch { /* noop */ }
                };
            }
        } catch { /* noop */ }
        return function () {};
    }

    window.SiteMotion = {
        isReduced: isReduced,
        query: query,
        subscribe: subscribe
    };
})();
