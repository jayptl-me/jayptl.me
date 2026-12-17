/**
 * Commit Field, a year of public GitHub contributions as a grid.
 *
 * Data comes from assets/data/commits.json, a snapshot saved by
 * scripts/fetch-commits.js, so the browser never calls GitHub. The host
 * keeps a plain-text summary for no-JS readers.
 *
 *   <figure class="commit-field" data-component="commit-field">
 *     <figcaption>...</figcaption>
 *   </figure>
 *
 * Brief (docs/motion-zen.md section 6a, picked "Last 12 months"): static
 * grid, no motion of its own; totals use Tally Roll. Hover a cell, or
 * focus the grid and use the arrow keys, to read a day. Weeks run left to
 * right, Sunday on top.
 *
 * @file js/components/commit-field.js
 */
(function () {
    'use strict';

    var SRC = '/assets/data/commits.json';
    var GITHUB_URL = 'https://github.com/jayptl-me';
    var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var cache = null;

    function load() {
        if (!cache) {
            cache = fetch(SRC, { credentials: 'same-origin' })
                .then(function (r) {
                    if (!r.ok) return null;
                    return r.json();
                })
                .then(function (data) {
                    if (!data || !Array.isArray(data.days)) {
                        cache = null;
                        return null;
                    }
                    return data;
                })
                .catch(function () {
                    cache = null;
                    return null;
                });
        }
        return cache;
    }

    function clearNodes(state) {
        if (!state || !state.nodes) return;
        state.nodes.forEach(function (n) {
            if (n.parentNode) n.parentNode.removeChild(n);
        });
        state.nodes = [];
    }

    function insertNodes(host, nodes) {
        var anchor = host.firstChild;
        for (var i = 0; i < nodes.length; i++) {
            host.insertBefore(nodes[i], anchor);
        }
        return nodes;
    }

    function buildGithubLink() {
        var link = document.createElement('a');
        link.className = 'cf-github-link';
        link.href = GITHUB_URL;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'View github.com/jayptl-me';
        return link;
    }

    function renderSkeleton(host) {
        var stats = document.createElement('div');
        stats.className = 'cf-stats cf-skeleton-stats';
        stats.setAttribute('aria-hidden', 'true');
        for (var i = 0; i < 3; i++) {
            var item = document.createElement('div');
            var dt = document.createElement('span');
            dt.className = 'cf-skel-bar cf-skel-dt';
            var dd = document.createElement('span');
            dd.className = 'cf-skel-bar cf-skel-dd';
            item.appendChild(dt);
            item.appendChild(dd);
            stats.appendChild(item);
        }

        var wrap = document.createElement('div');
        wrap.className = 'cf-wrap cf-skeleton-wrap';
        wrap.setAttribute('aria-hidden', 'true');

        var months = document.createElement('div');
        months.className = 'cf-months cf-skeleton-months';
        var monthsBar = document.createElement('span');
        monthsBar.className = 'cf-skel-bar cf-skel-months-bar';
        months.appendChild(monthsBar);

        var grid = document.createElement('div');
        grid.className = 'cf-skeleton-grid cf-skel-bar';

        wrap.appendChild(months);
        wrap.appendChild(grid);

        var readout = document.createElement('p');
        readout.className = 'cf-readout cf-skeleton-readout';
        readout.setAttribute('aria-hidden', 'true');
        var readoutBar = document.createElement('span');
        readoutBar.className = 'cf-skel-bar cf-skel-readout-bar';
        readout.appendChild(readoutBar);

        var legend = document.createElement('p');
        legend.className = 'cf-legend cf-skeleton-legend';
        legend.setAttribute('aria-hidden', 'true');
        var legendBar = document.createElement('span');
        legendBar.className = 'cf-skel-bar cf-skel-legend-bar';
        legend.appendChild(legendBar);

        return insertNodes(host, [stats, wrap, readout, legend]);
    }

    function renderError(host, onRetry) {
        var panel = document.createElement('div');
        panel.className = 'cf-state cf-state--error';
        panel.setAttribute('role', 'status');
        panel.setAttribute('aria-live', 'polite');

        var labelEl = document.createElement('p');
        labelEl.className = 'cf-state-label';
        labelEl.textContent = 'Contribution snapshot unavailable';

        var copy = document.createElement('p');
        copy.className = 'cf-state-copy';
        copy.textContent = 'The contribution grid could not be loaded right now. Try again or inspect activity directly on GitHub.';

        var actions = document.createElement('div');
        actions.className = 'cf-state-actions';

        var retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'cf-retry pill-btn pill-btn--outline';
        retry.textContent = 'Retry';
        retry.addEventListener('click', onRetry);

        actions.appendChild(retry);
        actions.appendChild(buildGithubLink());

        panel.appendChild(labelEl);
        panel.appendChild(copy);
        panel.appendChild(actions);

        host.classList.add('is-error');
        return insertNodes(host, [panel]);
    }

    function renderEmpty(host) {
        var panel = document.createElement('div');
        panel.className = 'cf-state cf-state--empty';
        panel.setAttribute('role', 'status');
        panel.setAttribute('aria-live', 'polite');

        var labelEl = document.createElement('p');
        labelEl.className = 'cf-state-label';
        labelEl.textContent = 'No public contributions';

        var copy = document.createElement('p');
        copy.className = 'cf-state-copy';
        copy.textContent = 'No public contributions appear in the current 12-month snapshot.';

        var actions = document.createElement('div');
        actions.className = 'cf-state-actions';
        actions.appendChild(buildGithubLink());

        panel.appendChild(labelEl);
        panel.appendChild(copy);
        panel.appendChild(actions);

        host.classList.add('is-empty');
        return insertNodes(host, [panel]);
    }

    function dayDate(from, i) {
        var d = new Date(from + 'T00:00:00Z');
        d.setUTCDate(d.getUTCDate() + i);
        return d;
    }

    function label(d, count) {
        var when = MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate() + ', ' + d.getUTCFullYear();
        if (!count) return 'No contributions on ' + when;
        return count.toLocaleString('en-US') + (count === 1 ? ' contribution on ' : ' contributions on ') + when;
    }

    function render(host, data) {
        if (!data || !Array.isArray(data.days) || data.days.length === 0) {
            return renderEmpty(host);
        }

        var first = dayDate(data.from, 0);
        var offset = first.getUTCDay();
        var weeks = Math.ceil((offset + data.days.length) / 7);

        var wrap = document.createElement('div');
        wrap.className = 'cf-wrap';

        var months = document.createElement('div');
        months.className = 'cf-months';
        months.setAttribute('aria-hidden', 'true');
        months.style.setProperty('--weeks', String(weeks));

        var grid = document.createElement('div');
        grid.className = 'cf-grid';
        grid.setAttribute('role', 'group');
        grid.setAttribute('tabindex', '0');
        grid.setAttribute('aria-label', 'Contribution grid, use the arrow keys to read each day');
        grid.style.setProperty('--weeks', String(weeks));

        var readout = document.createElement('p');
        readout.className = 'cf-readout hud-readout';
        readout.setAttribute('aria-live', 'polite');

        var cells = [];
        var lastMonth = -1;
        for (var i = 0; i < data.days.length; i++) {
            var d = dayDate(data.from, i);
            var slot = offset + i;
            var col = Math.floor(slot / 7);
            var row = slot % 7;
            var cell = document.createElement('span');
            cell.className = 'cf-cell';
            cell.setAttribute('aria-hidden', 'true');
            cell.setAttribute('data-level', String(data.days[i][1]));
            cell.style.gridColumn = String(col + 1);
            cell.style.gridRow = String(row + 1);
            cell._label = label(d, data.days[i][0]);
            grid.appendChild(cell);
            cells.push(cell);
            if (d.getUTCDate() <= 7 && d.getUTCMonth() !== lastMonth && row === 0) {
                lastMonth = d.getUTCMonth();
                var m = document.createElement('span');
                m.textContent = MONTHS[lastMonth];
                m.style.gridColumn = String(col + 1);
                months.appendChild(m);
            }
        }

        var active = cells.length - 1;
        function show(i) {
            if (!cells.length) return;
            active = Math.max(0, Math.min(cells.length - 1, i));
            cells.forEach(function (c, j) { c.classList.toggle('is-active', j === active); });
            readout.textContent = cells[active]._label;
        }
        function rest() {
            readout.textContent = data.total.toLocaleString('en-US') + ' contributions in the last 12 months';
            cells.forEach(function (c) { c.classList.remove('is-active'); });
        }

        grid.addEventListener('pointerover', function (e) {
            var i = cells.indexOf(e.target);
            if (i !== -1) show(i);
        });
        grid.addEventListener('pointerleave', function () {
            if (document.activeElement !== grid) rest();
        });
        grid.addEventListener('focus', function () { show(active); });
        grid.addEventListener('blur', rest);
        grid.addEventListener('keydown', function (e) {
            var step = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1, Home: -Infinity, End: Infinity }[e.key];
            if (step === undefined) return;
            e.preventDefault();
            if (step === -Infinity) show(0);
            else if (step === Infinity) show(cells.length - 1);
            else show(active + step);
        });

        var stats = document.createElement('dl');
        stats.className = 'cf-stats';
        stats.innerHTML =
            '<div><dt>Contributions</dt><dd><span data-tally="' + data.total + '">' + data.total.toLocaleString('en-US') + '</span></dd></div>' +
            '<div><dt>Longest streak</dt><dd><span data-tally="' + data.longestStreak + '">' + data.longestStreak + '</span> days</dd></div>' +
            '<div><dt>Current streak</dt><dd><span data-tally="' + data.currentStreak + '">' + data.currentStreak + '</span> days</dd></div>';

        var legend = document.createElement('p');
        legend.className = 'cf-legend';
        legend.setAttribute('aria-hidden', 'true');
        legend.innerHTML = 'Less <span class="cf-cell" data-level="0"></span><span class="cf-cell" data-level="1"></span><span class="cf-cell" data-level="2"></span><span class="cf-cell" data-level="3"></span><span class="cf-cell" data-level="4"></span> More';

        wrap.appendChild(months);
        wrap.appendChild(grid);
        insertNodes(host, [stats, wrap, readout, legend]);
        host.classList.add('is-ready');
        rest();
        if (window.Mount) window.Mount.scan(host);
        return [stats, wrap, readout, legend];
    }

    function start(host, state) {
        if (state.unmounted || !host.isConnected) return;
        clearNodes(state);
        host.classList.remove('is-ready', 'is-error', 'is-empty');
        host.classList.add('is-loading');
        host.setAttribute('aria-busy', 'true');
        state.nodes = renderSkeleton(host);

        var reqId = ++state.reqId;
        load().then(function (data) {
            if (state.unmounted || !host.isConnected || reqId !== state.reqId) return;
            clearNodes(state);
            host.classList.remove('is-loading');
            host.removeAttribute('aria-busy');
            if (!data) {
                state.nodes = renderError(host, function () {
                    start(host, state);
                });
                return;
            }
            state.nodes = render(host, data);
        });
    }

    function mount(host) {
        var state = { nodes: [], unmounted: false, reqId: 0 };
        start(host, state);
        return state;
    }

    function unmount(host, state) {
        if (state) {
            state.unmounted = true;
            state.reqId += 1;
            clearNodes(state);
        }
        if (host) {
            host.removeAttribute('aria-busy');
            host.classList.remove('is-loading', 'is-ready', 'is-error', 'is-empty');
        }
    }

    if (window.Mount) {
        window.Mount.register('commit-field', { mount: mount, unmount: unmount });
    }
})();
