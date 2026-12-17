/**
 * Uptime Strip and status dot: real API health from GET /v1/status.
 *
 *   <span data-component="api-dot"></span>     status dot + label
 *   <div data-component="uptime-strip"></div>  30 bars, one per day
 *
 * /v1/status returns { ok, redis, lastTick, uptime24h, uptime30d, days: [{ date, uptime }] }
 * where uptime is the share of minutes that recorded a heartbeat. Both
 * hosts stay hidden while the API is off, so nothing fake is ever shown.
 *
 * @file js/components/api-status.js
 */
(function () {
    'use strict';

    var DAYS_COUNT = 30;
    var cache = null;
    var inFlight = false;

    function apiEnabled() {
        return Boolean(window.SiteApi && window.SiteApi.enabled());
    }

    function status() {
        if (!apiEnabled()) return Promise.resolve(null);
        if (!cache) {
            inFlight = true;
            var raw;
            try {
                raw = Promise.resolve(window.SiteApi.get('/v1/status'));
            } catch {
                raw = Promise.resolve(null);
            }
            var req = raw.then(function (data) {
                if (cache === req) {
                    inFlight = false;
                    if (!data) cache = null;
                }
                return data || null;
            }, function () {
                if (cache === req) {
                    inFlight = false;
                    cache = null;
                }
                return null;
            });
            cache = req;
        }
        return cache;
    }

    function pct(n) {
        return (Math.floor(Number(n || 0) * 1000) / 10).toFixed(1) + '%';
    }

    function degradedText(s) {
        if (!s.ok && !s.redis) return 'API and Redis unavailable. Retry or check back later.';
        if (!s.ok) return 'API health check failed. Retry or check back later.';
        return 'Redis store unavailable. Retry or check back later.';
    }

    function retry() {
        if (inFlight || !apiEnabled()) return;
        cache = null;
        var dots = document.querySelectorAll('[data-component~="api-dot"]');
        for (var i = 0; i < dots.length; i++) {
            if (dots[i].isConnected) mountDot(dots[i]);
        }
        var strips = document.querySelectorAll('[data-component~="uptime-strip"]');
        for (var j = 0; j < strips.length; j++) {
            if (strips[j].isConnected) mountStrip(strips[j]);
        }
    }

    function makeRetryButton() {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pill-btn pill-btn--outline uptime-retry';
        btn.textContent = 'Retry';
        btn.addEventListener('click', retry);
        return btn;
    }

    function renderDotLoading(el) {
        el.classList.remove('is-up', 'is-down', 'is-error');
        el.classList.add('api-dot', 'is-loading');
        el.setAttribute('aria-busy', 'true');
        el.textContent = '';
        var dot = document.createElement('span');
        dot.className = 'api-dot-light';
        dot.setAttribute('aria-hidden', 'true');
        var label = document.createElement('span');
        label.className = 'api-dot-text';
        label.textContent = 'Checking API status';
        el.appendChild(dot);
        el.appendChild(label);
        el.hidden = false;
    }

    function renderStripLoading(el) {
        el.classList.remove('is-error', 'is-empty');
        el.classList.add('is-loading');
        el.setAttribute('aria-busy', 'true');
        el.textContent = '';
        var head = document.createElement('p');
        head.className = 'uptime-head hud-readout';
        head.textContent = 'Loading 30-day uptime';
        var bars = document.createElement('ol');
        bars.className = 'uptime-bars uptime-bars--skeleton';
        bars.setAttribute('aria-hidden', 'true');
        for (var i = 0; i < DAYS_COUNT; i++) {
            var li = document.createElement('li');
            li.className = 'uptime-bar uptime-bar--skeleton';
            bars.appendChild(li);
        }
        el.appendChild(head);
        el.appendChild(bars);
        el.hidden = false;
    }

    function renderBanner(el, modifier, message, withRetry) {
        var box = document.createElement('div');
        box.className = 'uptime-banner uptime-banner--' + modifier;
        if (modifier === 'error') box.setAttribute('role', 'status');
        var text = document.createElement('p');
        text.className = 'uptime-banner-text';
        text.textContent = message;
        box.appendChild(text);
        if (withRetry) box.appendChild(makeRetryButton());
        el.appendChild(box);
    }

    function mountDot(el) {
        if (!apiEnabled()) {
            el.hidden = true;
            el.removeAttribute('aria-busy');
            el.textContent = '';
            return null;
        }
        renderDotLoading(el);
        status().then(function (s) {
            if (!el.isConnected) return;
            el.classList.remove('is-loading', 'is-up', 'is-down', 'is-error');
            el.removeAttribute('aria-busy');
            el.textContent = '';
            var dot = document.createElement('span');
            dot.className = 'api-dot-light';
            dot.setAttribute('aria-hidden', 'true');
            el.appendChild(dot);
            if (!s) {
                el.classList.add('api-dot', 'is-error');
                var errText = document.createElement('span');
                errText.className = 'api-dot-text';
                errText.textContent = 'API status unavailable';
                el.appendChild(errText);
                el.hidden = false;
                return;
            }
            var healthy = Boolean(s.ok && s.redis);
            el.classList.add('api-dot', healthy ? 'is-up' : 'is-down');
            var link = document.createElement('a');
            link.href = '/colophon#uptime';
            link.textContent = healthy
                ? 'API up, ' + pct(s.uptime30d) + ' this month'
                : degradedText(s);
            el.appendChild(link);
            if (!healthy) {
                el.appendChild(makeRetryButton());
            }
            el.hidden = false;
        });
        return null;
    }

    function mountStrip(el) {
        if (!apiEnabled()) {
            el.hidden = true;
            el.removeAttribute('aria-busy');
            el.textContent = '';
            return null;
        }
        renderStripLoading(el);
        status().then(function (s) {
            if (!el.isConnected) return;
            el.classList.remove('is-loading', 'is-error', 'is-empty');
            el.removeAttribute('aria-busy');
            el.textContent = '';
            if (!s) {
                el.classList.add('is-error');
                renderBanner(
                    el,
                    'error',
                    'API status could not be loaded. Check your connection or try again.',
                    true
                );
                el.hidden = false;
                return;
            }
            var days = Array.isArray(s.days) ? s.days : [];
            if (days.length === 0) {
                el.classList.add('is-empty');
                renderBanner(
                    el,
                    'empty',
                    'No daily heartbeat records exist yet. Daily uptime bars appear once the heartbeat collector logs its first day.',
                    false
                );
                el.hidden = false;
                return;
            }
            var head = document.createElement('p');
            head.className = 'uptime-head hud-readout';
            head.textContent = pct(s.uptime30d) + ' uptime, last 30 days \u00b7 ' + pct(s.uptime24h) + ' last 24 hours';
            var bars = document.createElement('ol');
            bars.className = 'uptime-bars';
            bars.setAttribute('aria-label', 'Daily uptime, oldest first');
            days.slice(-DAYS_COUNT).forEach(function (d) {
                var li = document.createElement('li');
                var u = Number(d.uptime);
                li.className = 'uptime-bar' + (u >= 0.99 ? ' is-full' : u >= 0.9 ? ' is-dip' : ' is-down');
                li.style.setProperty('--u', String(Math.max(0.08, Math.min(1, u))));
                li.title = d.date + ': ' + pct(u);
                var sr = document.createElement('span');
                sr.className = 'sr-only';
                sr.textContent = d.date + ', ' + pct(u);
                li.appendChild(sr);
                bars.appendChild(li);
            });
            el.appendChild(head);
            el.appendChild(bars);
            el.hidden = false;
        });
        return null;
    }

    if (window.Mount) {
        window.Mount.register('api-dot', { mount: mountDot });
        window.Mount.register('uptime-strip', { mount: mountStrip });
    }
})();
