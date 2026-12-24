/**
 * Real API heartbeat history. Keep the colophon status visible when the
 * API is unreachable; never turn missing measurements into zero uptime.
 * The 30-second cache coalesces mounts, and Refresh retries on demand.
 *
 * @file js/components/api-status.js
 */
(function () {
    'use strict';

    var CACHE_MS = 30 * 1000;
    // The server's configurable heartbeat fill window is capped at 60 minutes.
    // Only call a heartbeat delayed once it is outside that upper bound.
    var MAX_HEARTBEAT_GAP_MS = 60 * 60 * 1000;
    var cache = null;
    var pending = null;

    function unavailable(reason) {
        return { kind: 'unavailable', label: 'API status unavailable', description: reason };
    }

    function ratio(n) {
        return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;
    }

    function dayKey(ms) {
        return new Date(ms).toISOString().slice(0, 10);
    }

    function pct(n) {
        return (Math.floor(n * 1000) / 10).toFixed(1) + '%';
    }

    function degradedDescription(s) {
        if (!s.ok && !s.redis) return 'API health check failed and heartbeat storage is unavailable. Refresh to try again or check back later.';
        if (!s.ok) return 'API health check failed. Refresh to try again or check back later.';
        return 'The service responded, but its heartbeat storage is unavailable. Refresh to try again or check back later.';
    }

    function normalize(result, now) {
        if (!result || !result.ok) {
            return unavailable(result && result.reason === 'disabled'
                ? 'The live API is not configured.'
                : 'Live history could not be retrieved. Refresh to try again.');
        }
        var s = result.data;
        if (!s || typeof s.ok !== 'boolean' || typeof s.redis !== 'boolean') {
            return unavailable('The API returned an incomplete health response.');
        }
        if (!s.ok || !s.redis) {
            return { kind: 'degraded', label: 'API degraded', description: degradedDescription(s) };
        }
        if (!Array.isArray(s.days)) return unavailable('Daily history is not available in the health response.');
        if (s.lastTick === null && s.days.length === 0) {
            return { kind: 'empty', label: 'API reachable', description: 'No recorded heartbeats yet.' };
        }

        var last = typeof s.lastTick === 'string' ? Date.parse(s.lastTick) : NaN;
        if (!Number.isFinite(last) || last > now + 5 * 60 * 1000 ||
            !ratio(s.uptime24h) || !ratio(s.uptime30d) ||
            !s.days.length || s.days.length > 30) {
            return unavailable('The API returned incomplete or invalid measurements.');
        }
        var today = dayKey(now);
        var first = dayKey(now - 29 * 86400000);
        var byDay = new Map();
        for (var i = 0; i < s.days.length; i++) {
            var d = s.days[i];
            var dateMs = d && typeof d.date === 'string' ? Date.parse(d.date + 'T00:00:00Z') : NaN;
            if (!Number.isFinite(dateMs) || dayKey(dateMs) !== d.date ||
                d.date < first || d.date > today || byDay.has(d.date) || !ratio(d.uptime)) {
                return unavailable('Daily history contains an invalid measurement.');
            }
            byDay.set(d.date, d.uptime);
        }

        var days = [];
        for (var j = 29; j >= 0; j--) {
            var date = dayKey(now - j * 86400000);
            days.push({ date: date, uptime: byDay.has(date) ? byDay.get(date) : null });
        }
        var delayed = now - last > MAX_HEARTBEAT_GAP_MS;
        return {
            kind: delayed ? 'delayed' : 'reachable',
            label: delayed ? 'Heartbeat delayed' : 'API reachable',
            description: delayed
                ? 'The API responded, but its last heartbeat is more than an hour old.'
                : 'Heartbeat storage responded.',
            lastTick: last,
            uptime24h: s.uptime24h,
            uptime30d: s.uptime30d,
            days: days,
            measuredDays: byDay.size
        };
    }

    function status(force) {
        if (pending) return pending;
        if (!force && cache && Date.now() - cache.at < CACHE_MS) return Promise.resolve(cache.value);
        if (!window.SiteApi || typeof window.SiteApi.getResult !== 'function') {
            return Promise.resolve(unavailable('The live API is not available.'));
        }
        pending = Promise.resolve().then(function () {
            return window.SiteApi.getResult('/v1/status');
        }).then(function (result) {
            var value = normalize(result, Date.now());
            cache = value.kind === 'reachable' || value.kind === 'delayed'
                ? { at: Date.now(), value: value }
                : null;
            return value;
        }).catch(function () {
            cache = null;
            return unavailable('Live history could not be retrieved. Refresh to try again.');
        }).finally(function () {
            pending = null;
        });
        return pending;
    }

    function node(tag, className, text) {
        var el = document.createElement(tag);
        if (className) el.className = className;
        if (text !== undefined) el.textContent = text;
        return el;
    }

    function renderDot(el, model) {
        if (!el.isConnected) return;
        el.classList.remove('is-up', 'is-down');
        el.classList.add('api-dot');
        if (model.kind === 'reachable' || model.kind === 'empty') el.classList.add('is-up');
        if (model.kind === 'degraded' || model.kind === 'delayed') el.classList.add('is-down');
        el.textContent = '';
        var dot = node('span', 'api-dot-light');
        dot.setAttribute('aria-hidden', 'true');
        el.appendChild(dot);
        el.appendChild(node('span', '', model.label));
        el.hidden = false;
        el.removeAttribute('aria-busy');
    }

    function mountDot(el) {
        el.setAttribute('aria-busy', 'true');
        status(false).then(function (model) { renderDot(el, model); });
        return null;
    }

    function metric(list, name, value) {
        var item = node('div', 'uptime-metric');
        item.appendChild(node('dt', 'uptime-window', name));
        item.appendChild(node('dd', 'uptime-value', value));
        list.appendChild(item);
    }

    function utcLabel(ms) {
        return new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
    }

    function dailyHistory(model) {
        var group = node('div', 'uptime-history');
        var bars = node('ol', 'uptime-bars');
        bars.setAttribute('aria-label', 'Daily uptime in UTC, oldest first. Use left and right arrows to inspect a day.');
        bars.tabIndex = 0;
        var detail = node('p', 'uptime-detail hud-readout');
        detail.setAttribute('aria-live', 'polite');
        var cells = [];
        var selected = model.days.length - 1;
        var older = node('button', 'uptime-step pill-btn pill-btn--outline');
        var newer = node('button', 'uptime-step pill-btn pill-btn--outline');
        var left = node('span', 'arrow arrow--left');
        var right = node('span', 'arrow arrow--right');
        left.setAttribute('aria-hidden', 'true');
        right.setAttribute('aria-hidden', 'true');
        older.appendChild(left);
        newer.appendChild(right);
        older.type = newer.type = 'button';
        older.setAttribute('aria-label', 'Previous day');
        newer.setAttribute('aria-label', 'Next day');
        function label(d) {
            return d.date + ': ' + (d.uptime === null ? 'not measured' : pct(d.uptime) + ' uptime');
        }
        function select(index) {
            selected = Math.max(0, Math.min(cells.length - 1, index));
            cells.forEach(function (cell, i) { cell.classList.toggle('is-active', i === selected); });
            detail.textContent = label(model.days[selected]);
            older.setAttribute('aria-disabled', String(selected === 0));
            newer.setAttribute('aria-disabled', String(selected === cells.length - 1));
        }

        model.days.forEach(function (d) {
            var u = d.uptime;
            var cls = u === null ? 'is-unknown' : u >= 0.99 ? 'is-full' : u >= 0.9 ? 'is-dip' : 'is-down';
            var li = node('li', 'uptime-bar ' + cls);
            if (u !== null) {
                li.style.setProperty('--u', String(u));
                if (u === 0) li.classList.add('is-zero');
            }
            li.title = label(d);
            li.appendChild(node('span', 'sr-only', label(d)));
            bars.appendChild(li);
            cells.push(li);
        });
        bars.addEventListener('click', function (event) {
            var cell = event.target.closest('.uptime-bar');
            var index = cells.indexOf(cell);
            if (index !== -1) select(index);
        });
        bars.addEventListener('keydown', function (event) {
            var steps = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity };
            if (!Object.prototype.hasOwnProperty.call(steps, event.key)) return;
            event.preventDefault();
            select(selected + steps[event.key]);
        });
        group.appendChild(bars);
        var axis = node('div', 'uptime-axis hud-readout');
        axis.setAttribute('aria-hidden', 'true');
        axis.appendChild(node('span', '', model.days[0].date));
        axis.appendChild(node('span', '', model.days[29].date));
        group.appendChild(axis);
        var dayPicker = node('div', 'uptime-day-picker');
        older.addEventListener('click', function () {
            if (older.getAttribute('aria-disabled') !== 'true') select(selected - 1);
        });
        newer.addEventListener('click', function () {
            if (newer.getAttribute('aria-disabled') !== 'true') select(selected + 1);
        });
        dayPicker.appendChild(older);
        dayPicker.appendChild(detail);
        dayPicker.appendChild(newer);
        group.appendChild(dayPicker);
        var legend = node('ul', 'uptime-legend');
        [['is-full', '99–100%'], ['is-dip', '90–<99%'], ['is-down', '<90%'], ['is-unknown', 'Not measured']].forEach(function (item) {
            var li = node('li');
            var marker = node('span', 'uptime-key ' + item[0]);
            marker.setAttribute('aria-hidden', 'true');
            li.appendChild(marker);
            li.appendChild(node('span', '', item[1]));
            legend.appendChild(li);
        });
        group.appendChild(legend);
        select(selected);
        return group;
    }

    function renderStrip(el, model, refresh) {
        if (!el.isConnected) return;
        var hadFocus = el.contains(document.activeElement) && document.activeElement.classList.contains('uptime-refresh');
        el.textContent = '';
        var measured = Array.isArray(model.days);
        var metrics = node('dl', 'uptime-metrics');
        metric(metrics, '30 days', measured ? pct(model.uptime30d) : '—');
        metric(metrics, '24 hours', measured ? pct(model.uptime24h) : '—');
        el.appendChild(metrics);
        el.appendChild(node('p', 'uptime-description', model.description));
        if (measured) {
            el.appendChild(node('p', 'uptime-source hud-readout',
                'Last recorded heartbeat: ' + utcLabel(model.lastTick) +
                ' · ' + model.measuredDays + '/30 UTC dates measured'));
            el.appendChild(dailyHistory(model));
        } else {
            el.appendChild(node('p', 'uptime-empty', 'Daily uptime history unavailable.'));
        }
        var button = node('button', 'uptime-refresh pill-btn pill-btn--outline', 'Refresh status');
        button.type = 'button';
        button.addEventListener('click', function () { refresh(button); });
        el.appendChild(button);
        el.hidden = false;
        el.removeAttribute('aria-busy');
        if (hadFocus) button.focus();
    }

    function mountStrip(el) {
        var state = { active: true };
        function apply(model) {
            if (!state.active || !el.isConnected) return;
            var section = el.closest('section');
            var dot = section && section.querySelector('[data-component~="api-dot"]');
            if (dot) renderDot(dot, model);
            renderStrip(el, model, refresh);
        }
        function refresh(button) {
            if (button.getAttribute('aria-disabled') === 'true') return;
            button.setAttribute('aria-disabled', 'true');
            button.textContent = 'Refreshing status…';
            el.setAttribute('aria-busy', 'true');
            status(true).then(apply);
        }
        el.setAttribute('aria-busy', 'true');
        status(false).then(apply);
        return state;
    }

    if (window.Mount) {
        window.Mount.register('api-dot', { mount: mountDot });
        window.Mount.register('uptime-strip', {
            mount: mountStrip,
            unmount: function (el, state) { if (state) state.active = false; }
        });
    }
})();
