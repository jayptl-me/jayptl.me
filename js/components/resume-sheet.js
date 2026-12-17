/**
 * Resume Sheet (docs/motion-zen.md section 6d): tapping a one-pager tile on
 * /resume opens that resume as a page in a sheet that rises from the
 * bottom, while the page behind sinks. Reading happens in the sheet; the
 * PDF stays the download, from the sheet's head.
 *
 * - The sheet opens immediately with a document-shaped loading skeleton
 *   while /assets/resumes/html/<track>.html and its stylesheet load.
 * - The one-pager body lives in a shadow root on .rsheet-stage inside
 *   .rsheet-body, so its styles never touch the site's while light-DOM
 *   loading and error panels share site tokens and .pill-btn styles.
 * - On fetch failure or timeout, an inline error panel offers Retry and
 *   Download PDF actions inside the open sheet.
 * - Close: drag the head down past a quarter of the sheet's height or
 *   flick it (24px or more, fast over the last 100ms), Escape, the close
 *   button, or a tap outside.
 * - Falls back to the plain download for a modified click or browsers
 *   without showModal or shadow roots.
 * - Keyboard: the resume body takes focus on open, so arrows and Page Down
 *   scroll it. Focus returns to the tile on close.
 * - Reduced motion: no slide and no sink, it appears and disappears at once.
 *
 * @file js/components/resume-sheet.js
 */
(function () {
    'use strict';

    if (window.ResumeSheet) return;

    var CLOSE_MS = 500;
    var SINK_PX = 26;   // the page behind narrows by this much
    var DROP_PX = 14;   // and drops by this much
    var ROUND_PX = 8;   // and rounds its corners to this
    var FLICK_PX = 24;  // a flick travels at least this far
    var FLICK_SPEED = 0.5; // px per ms, over the last 100ms
    var CSS_URL = '/assets/resumes/html/one-pager.css';
    var LOAD_MS = 4000; // timeout before rendering the timeout error panel

    var root = document.documentElement;
    var dialog = null;
    var body = null;
    var statusEl = null;
    var panel = null;
    var stage = null;
    var shadow = null;
    var closing = false;
    var loading = false;
    var lastTile = null;
    var activeTile = null;
    var activeTrack = null;
    var activeController = null;
    var origins = [];   // [{ el, y }] measured once per open, before any sink
    var cache = {};
    var cssReady = null;
    var cssLoaded = false;
    var generation = 0; // bumped by every router swap, so a late load never renders on another page
    var requestId = 0;  // bumped on every new load, close, or swap to cancel stale renders

    function reduced() {
        try {
            return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        } catch {
            return false;
        }
    }

    // The page's theme: set on <html>, or the system's when the visitor never chose.
    function darkTheme() {
        var t = root.getAttribute('data-theme');
        if (t) return t === 'dark';
        try {
            return window.matchMedia('(prefers-color-scheme: dark)').matches;
        } catch {
            return false;
        }
    }

    function trackOf(tile) {
        var m = /\/assets\/resumes\/([a-z0-9-]+)\.pdf$/.exec(tile.getAttribute('href') || '');
        return m ? m[1] : null;
    }

    function timeoutError() {
        var err = new Error('resume timeout');
        err.code = 'timeout';
        return err;
    }

    function cancelActive() {
        requestId++;
        loading = false;
        if (activeController) {
            var ctrl = activeController;
            activeController = null;
            try { ctrl.abort(); } catch { /* ignore */ }
        }
    }

    // The page behind: main, the site footer and the navbar sink together,
    // all around the same point, the top centre of the viewport. Origins are
    // measured once, before any sink, so a drag never moves them.
    function measure() {
        var y = window.scrollY;
        origins = Array.prototype.slice.call(document.querySelectorAll('main, .site-footer, #glassNav, .edge-blur'))
            .map(function (el) {
                // Measured against the viewport's top centre: for a fixed
                // element that is minus its own top, for the rest the scroll.
                var top = el.getBoundingClientRect().top;
                var fixed = getComputedStyle(el).position === 'fixed';
                return { el: el, y: fixed ? -top : y - (top + y) };
            });
    }

    function setBehind(u) { // u: 1 fully open, 0 fully closed
        if (reduced()) return;
        var w = window.innerWidth;
        var base = (w - SINK_PX) / w;
        origins.forEach(function (o) {
            o.el.style.setProperty('--rsheet-origin-y', o.y + 'px');
            o.el.style.setProperty('--rsheet-scale', String(1 - (1 - base) * u));
            o.el.style.setProperty('--rsheet-y', (DROP_PX * u) + 'px');
            o.el.style.setProperty('--rsheet-r', (ROUND_PX * u) + 'px');
        });
    }

    function clearBehind() {
        origins.forEach(function (o) {
            ['--rsheet-origin-y', '--rsheet-scale', '--rsheet-y', '--rsheet-r'].forEach(function (p) {
                o.el.style.removeProperty(p);
            });
        });
        origins = [];
    }

    // Everything a closed sheet must not carry into the next open.
    function reset() {
        if (!dialog) return;
        dialog.classList.remove('is-up', 'is-dragging');
        dialog.style.removeProperty('--rsheet-drag');
        root.classList.remove('rsheet-open', 'rsheet-dragging');
        if (body) body.removeAttribute('aria-busy');
        if (statusEl) statusEl.textContent = '';
        if (panel) {
            panel.hidden = true;
            panel.innerHTML = '';
        }
        if (stage) stage.hidden = false;
        clearBehind();
        closing = false;
    }

    function build() {
        dialog = document.createElement('dialog');
        dialog.className = 'rsheet';
        dialog.setAttribute('aria-labelledby', 'rsheetTitle');
        dialog.innerHTML =
            '<div class="rsheet-head" data-rsheet-drag>' +
                '<span class="rsheet-handle" aria-hidden="true"></span>' +
                '<h2 class="rsheet-title" id="rsheetTitle"></h2>' +
                '<a class="pill-btn pill-btn--outline rsheet-download" download>Download PDF <span class="arrow arrow--down" aria-hidden="true"></span></a>' +
                '<button type="button" class="pill-btn pill-btn--quiet rsheet-close" data-rsheet-close>Close</button>' +
            '</div>' +
            '<div class="rsheet-body" tabindex="0" role="document" aria-labelledby="rsheetTitle">' +
                '<div class="rsheet-status" role="status" aria-live="polite"></div>' +
                '<div class="rsheet-panel" hidden></div>' +
                '<div class="rsheet-stage"></div>' +
            '</div>';
        document.body.appendChild(dialog);
        if (window.Gel) window.Gel.scan(dialog);
        body = dialog.querySelector('.rsheet-body');
        statusEl = dialog.querySelector('.rsheet-status');
        panel = dialog.querySelector('.rsheet-panel');
        stage = dialog.querySelector('.rsheet-stage');
        shadow = stage.attachShadow({ mode: 'open' });

        dialog.querySelector('[data-rsheet-close]').addEventListener('click', close);
        dialog.addEventListener('cancel', function (e) { e.preventDefault(); close(); });
        dialog.addEventListener('click', function (e) { if (e.target === dialog) close(); });
        // A close the browser forces (a repeated Escape) still cleans up.
        dialog.addEventListener('close', function () {
            cancelActive();
            if (root.classList.contains('rsheet-open')) reset();
        });
        bindDrag(dialog.querySelector('[data-rsheet-drag]'));
    }

    function skeletonMarkup() {
        return (
            '<div class="rsheet-skeleton" aria-hidden="true">' +
                '<div class="rsheet-skeleton-head">' +
                    '<span class="rsheet-skeleton-bar rsheet-skeleton-bar--title"></span>' +
                    '<span class="rsheet-skeleton-bar rsheet-skeleton-bar--subtitle"></span>' +
                    '<span class="rsheet-skeleton-bar rsheet-skeleton-bar--meta"></span>' +
                '</div>' +
                '<div class="rsheet-skeleton-section">' +
                    '<span class="rsheet-skeleton-bar rsheet-skeleton-bar--heading"></span>' +
                    '<span class="rsheet-skeleton-bar rsheet-skeleton-bar--full"></span>' +
                    '<span class="rsheet-skeleton-bar rsheet-skeleton-bar--wide"></span>' +
                    '<span class="rsheet-skeleton-bar rsheet-skeleton-bar--mid"></span>' +
                '</div>' +
                '<div class="rsheet-skeleton-section">' +
                    '<span class="rsheet-skeleton-bar rsheet-skeleton-bar--heading"></span>' +
                    '<span class="rsheet-skeleton-bar rsheet-skeleton-bar--full"></span>' +
                    '<span class="rsheet-skeleton-bar rsheet-skeleton-bar--wide"></span>' +
                    '<span class="rsheet-skeleton-bar rsheet-skeleton-bar--full"></span>' +
                    '<span class="rsheet-skeleton-bar rsheet-skeleton-bar--mid"></span>' +
                '</div>' +
                '<div class="rsheet-skeleton-section">' +
                    '<span class="rsheet-skeleton-bar rsheet-skeleton-bar--heading"></span>' +
                    '<span class="rsheet-skeleton-bar rsheet-skeleton-bar--wide"></span>' +
                    '<span class="rsheet-skeleton-bar rsheet-skeleton-bar--full"></span>' +
                    '<span class="rsheet-skeleton-bar rsheet-skeleton-bar--mid"></span>' +
                '</div>' +
            '</div>'
        );
    }

    function showLoading(label) {
        stage.hidden = true;
        panel.innerHTML = skeletonMarkup();
        panel.hidden = false;
        body.setAttribute('aria-busy', 'true');
        statusEl.textContent = 'Loading ' + label + '.';
        body.scrollTop = 0;
    }

    function showSheet(sheet) {
        panel.hidden = true;
        panel.innerHTML = '';
        stage.hidden = false;
        body.removeAttribute('aria-busy');
        statusEl.textContent = '';
        var old = shadow.querySelector('.sheet');
        if (old) old.remove();
        shadow.appendChild(document.importNode(sheet, true));
        body.scrollTop = 0;
    }

    function showError(tile, isTimeout) {
        stage.hidden = true;
        body.removeAttribute('aria-busy');

        var kickerText = isTimeout ? 'Timed out' : 'Load failed';
        var titleText = isTimeout ? 'Preview timed out' : 'Preview unavailable';
        var copyText = isTimeout
            ? 'The resume preview took too long to load. Try again or download the PDF directly.'
            : 'The resume preview could not be loaded. Try again or download the PDF directly.';

        var wrap = document.createElement('div');
        wrap.className = 'rsheet-error';

        var kicker = document.createElement('p');
        kicker.className = 'rsheet-error-kicker';
        kicker.textContent = kickerText;

        var title = document.createElement('h3');
        title.className = 'rsheet-error-title';
        title.textContent = titleText;

        var copy = document.createElement('p');
        copy.className = 'rsheet-error-copy';
        copy.textContent = copyText;

        var actions = document.createElement('div');
        actions.className = 'rsheet-error-actions';

        var retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'pill-btn pill-btn--filled rsheet-retry';
        retryBtn.textContent = 'Retry';
        retryBtn.addEventListener('click', function () {
            if (loading || !activeTile || !activeTrack) return;
            loadIntoSheet(activeTile, activeTrack);
        });

        var dlLink = document.createElement('a');
        dlLink.className = 'pill-btn pill-btn--outline rsheet-error-download';
        dlLink.href = tile.getAttribute('href') || '';
        dlLink.setAttribute('download', tile.getAttribute('download') || '');
        dlLink.innerHTML = 'Download PDF <span class="arrow arrow--down" aria-hidden="true"></span>';

        actions.appendChild(retryBtn);
        actions.appendChild(dlLink);
        wrap.appendChild(kicker);
        wrap.appendChild(title);
        wrap.appendChild(copy);
        wrap.appendChild(actions);

        panel.innerHTML = '';
        panel.appendChild(wrap);
        panel.hidden = false;
        if (window.Gel) window.Gel.scan(panel);
        statusEl.textContent = titleText + '. ' + copyText;
        body.scrollTop = 0;
    }

    // The stylesheet, loaded once and ready before the first render.
    function styles() {
        if (cssReady) return cssReady;
        cssReady = new Promise(function (resolve) {
            var link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = CSS_URL;
            var settled = false;
            var timer = null;
            var done = function () {
                if (settled) return;
                settled = true;
                if (timer) clearTimeout(timer);
                cssLoaded = true;
                resolve();
            };
            link.addEventListener('load', done);
            link.addEventListener('error', done);
            timer = setTimeout(done, 1500);
            shadow.appendChild(link);
        });
        return cssReady;
    }

    function load(track, ctrl) {
        if (cache[track]) return Promise.resolve(cache[track]);
        var timedOut = false;
        var timer = setTimeout(function () {
            timedOut = true;
            if (ctrl) ctrl.abort();
        }, LOAD_MS);
        return fetch('/assets/resumes/html/' + track + '.html', { credentials: 'same-origin', signal: ctrl ? ctrl.signal : undefined })
            .then(function (res) {
                clearTimeout(timer);
                if (!res.ok) throw new Error('resume ' + res.status);
                return res.text();
            })
            .then(function (text) {
                var doc = new DOMParser().parseFromString(text, 'text/html');
                var src = doc.querySelector('main.sheet');
                if (!src) throw new Error('resume markup');
                // An article, not a second main landmark inside the dialog.
                var sheet = doc.createElement('article');
                sheet.className = 'sheet';
                while (src.firstChild) sheet.appendChild(src.firstChild);
                cache[track] = sheet;
                return sheet;
            })
            .catch(function (err) {
                clearTimeout(timer);
                if (timedOut) throw timeoutError();
                throw err;
            });
    }

    // The page load, raced against the same limit, for a fetch that ignores
    // its abort signal.
    function withLimit(p) {
        var timer = null;
        return Promise.race([
            p.then(function (val) {
                clearTimeout(timer);
                return val;
            }, function (err) {
                clearTimeout(timer);
                throw err;
            }),
            new Promise(function (resolve, reject) {
                timer = setTimeout(function () { reject(timeoutError()); }, LOAD_MS + 100);
            })
        ]);
    }

    function open(tile) {
        if (!dialog) build();
        if (closing && dialog.open) dialog.close();
        var wasOpen = dialog.open;
        if (!wasOpen) reset();
        lastTile = tile;
        activeTile = tile;

        var name = tile.querySelector('.resume-track-name');
        dialog.querySelector('.rsheet-title').textContent = (name ? name.textContent.trim() : 'Resume') + ' one-pager';
        var dl = dialog.querySelector('.rsheet-download');
        dl.href = tile.getAttribute('href');
        dl.setAttribute('download', tile.getAttribute('download') || '');
        if (window.Gel) window.Gel.scan(dl);

        var theme = darkTheme() ? 'dark' : 'light';
        body.setAttribute('data-theme', theme);
        stage.setAttribute('data-theme', theme);

        if (!wasOpen) {
            measure();
            dialog.showModal();
            root.classList.add('rsheet-open');
            setBehind(1);
            try { body.focus({ preventScroll: true }); } catch { body.focus(); }
            // Two frames, so the rise starts from below the screen.
            requestAnimationFrame(function () {
                requestAnimationFrame(function () { if (dialog.open && !closing) dialog.classList.add('is-up'); });
            });
        }
    }

    function loadIntoSheet(tile, track) {
        cancelActive();
        activeTile = tile;
        activeTrack = track;

        if (cache[track] && cssLoaded) {
            showSheet(cache[track]);
            return;
        }

        loading = true;
        var reqId = requestId;
        var gen = generation;
        var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        activeController = ctrl;
        var titleText = dialog.querySelector('.rsheet-title').textContent || 'resume preview';
        showLoading(titleText);

        withLimit(Promise.all([load(track, ctrl), styles()])).then(function (res) {
            if (reqId !== requestId || gen !== generation || !dialog || !dialog.open || closing) return;
            loading = false;
            activeController = null;
            showSheet(res[0]);
        }, function (err) {
            if (reqId !== requestId || gen !== generation || !dialog || !dialog.open || closing) return;
            loading = false;
            activeController = null;
            showError(tile, Boolean(err && err.code === 'timeout'));
        });
    }

    function close() {
        cancelActive();
        if (!dialog || closing || !dialog.open) return;
        closing = true;
        dialog.classList.remove('is-up', 'is-dragging');
        root.classList.remove('rsheet-dragging');
        dialog.style.removeProperty('--rsheet-drag');
        setBehind(0);
        function done() {
            if (!closing) return;
            dialog.close();
            reset();
            if (lastTile && lastTile.isConnected) lastTile.focus({ preventScroll: true });
        }
        if (reduced()) done(); else setTimeout(done, CLOSE_MS);
    }

    function bindDrag(handle) {
        handle.addEventListener('pointerdown', function (e) {
            if (e.button > 0 || (e.target.closest && e.target.closest('a, button'))) return;
            var y0 = e.clientY;
            var dy = 0;
            var samples = [{ t: performance.now(), y: e.clientY }];
            var h = dialog.getBoundingClientRect().height;
            handle.setPointerCapture(e.pointerId);
            dialog.classList.add('is-dragging');
            root.classList.add('rsheet-dragging');
            function move(ev) {
                dy = Math.max(0, ev.clientY - y0);
                samples.push({ t: performance.now(), y: ev.clientY });
                dialog.style.setProperty('--rsheet-drag', dy + 'px');
                setBehind(1 - dy / h);
            }
            function up() {
                handle.removeEventListener('pointermove', move);
                handle.removeEventListener('pointerup', up);
                handle.removeEventListener('pointercancel', up);
                dialog.classList.remove('is-dragging');
                root.classList.remove('rsheet-dragging');
                // Speed over the last 100ms only, so a slow drag that ends in a
                // real flick counts and a tiny quick slide does not.
                var now = performance.now();
                var recent = samples.filter(function (s) { return now - s.t <= 100; });
                var first = recent.length ? recent[0] : samples[samples.length - 1];
                var last = samples[samples.length - 1];
                var speed = (last.y - first.y) / Math.max(1, last.t - first.t);
                if (dy > h * 0.25 || (dy >= FLICK_PX && speed > FLICK_SPEED)) {
                    close();
                } else {
                    dialog.style.removeProperty('--rsheet-drag');
                    setBehind(1);
                }
            }
            handle.addEventListener('pointermove', move);
            handle.addEventListener('pointerup', up);
            handle.addEventListener('pointercancel', up);
        });
    }

    // Capture phase, so the download (and its Ink Status check in
    // page-actions.js) only runs when the sheet is not taking the tap.
    document.addEventListener('click', function (e) {
        var tile = e.target.closest && e.target.closest('a.resume-track[download]');
        if (!tile || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button > 0) return;
        if (typeof window.HTMLDialogElement !== 'function' || !('attachShadow' in window.Element.prototype)) return;
        var track = trackOf(tile);
        if (!track) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        open(tile);
        loadIntoSheet(tile, track);
    }, true);

    // A router swap away from /resume closes the sheet and clears its state.
    window.addEventListener('page:ready', function () {
        generation++;
        cancelActive();
        activeTile = null;
        activeTrack = null;
        if (dialog && dialog.open) {
            closing = true;
            dialog.close();
        }
        reset();
    });

    window.ResumeSheet = { close: close };
})();
