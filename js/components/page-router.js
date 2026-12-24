/**
 * Page Router, bespoke seamless navigation for the static site.
 *
 * Intercepts same-origin document navigations, fetches the next document,
 * swaps the content region in place, and updates history, so the browser
 * tab spinner never appears and the shell (navigation, theme, audio,
 * cursor) persists across pages.
 *
 * Design constraints honoured:
 * - Hand-written vanilla JS, zero dependencies, zero network calls beyond
 *   the destination document plus its own declared assets.
 * - Pure static hosting safe: consumes the same dist/*.html files that
 *   full navigations use. No server API.
 * - Progressive enhancement: links stay real, no-JS and fetch failures
 *   fall back to standard navigation. Homepage entry always uses a full
 *   load so its opening cinema runs from a clean state.
 *
 * @file js/components/page-router.js
 */
(function () {
    'use strict';

    var CACHE_LIMIT = 8;
    var CACHE_TTL = 60000;
    var FETCH_TIMEOUT = 8000;
    var ASSET_TIMEOUT = 3000;
    var COVER_DURATION = 380;
    var UNCOVER_DURATION = 600;

    var cache = new Map(); // url -> { text, at }
    var navigating = false;
    var navGen = 0;
    var activeController = null;
    var currentKey = normalize(window.location.href);
    var renderedComplete = true;
    var pendingNativeHash = null;
    var activePreloads = [];
    var activeMorph = null;

    try {
        if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    } catch { /* advisory */ }

    function reduceMotion() {
        try {
            return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        } catch {
            return false;
        }
    }

    function isHomeDocument(doc) {
        try {
            return Boolean(doc.getElementById('preloader') || doc.querySelector('.text-reveal-container'));
        } catch {
            return false;
        }
    }

    function sameOrigin(url) {
        try {
            return new URL(url, window.location.href).origin === window.location.origin;
        } catch {
            return false;
        }
    }

    function normalize(url) {
        try {
            var u = new URL(url, window.location.href);
            u.hash = '';
            return u.href;
        } catch {
            return null;
        }
    }

    /**
     * Whether the router owns navigation for this anchor. Pages owning the
     * opening cinema (homepage in either direction) stay on full loads.
     */
    function handles(anchor) {
        if (!anchor || !anchor.href) return false;
        if (anchor.target === '_blank') return false;
        if (anchor.hasAttribute('download')) return false;
        try {
            if (anchor.origin !== window.location.origin) return false;
        } catch {
            if (!sameOrigin(anchor.href)) return false;
        }
        var href = anchor.getAttribute('href') || '';
        if (href.charAt(0) === '#') return false;
        if (/^(mailto|tel|sms):/i.test(href)) return false;
        var dest;
        try {
            dest = new URL(anchor.href, window.location.href);
        } catch {
            return false;
        }
        var current;
        try {
            current = new URL(window.location.href);
        } catch {
            return false;
        }
        // Same-document hash moves stay native.
        if (dest.pathname === current.pathname && dest.search === current.search) return false;
        // Homepage entry always boots clean so its cinema runs once, fully.
        var path = dest.pathname.replace(/\/+$/, '') || '/';
        if (path === '/') return false;
        if (isHomeDocument(document)) {
            // Homepage exit is owned: the stepper is torn down in teardownHome().
        }
        return true;
    }

    function fetchDocument(url, externalSignal) {
        var cached = cache.get(url);
        if (cached && (Date.now() - cached.at) < CACHE_TTL) return Promise.resolve(cached.text);
        var controller = null;
        try { controller = new AbortController(); } catch { /* noop */ }
        var rejectDeadline;
        var deadline = new Promise(function (_, reject) { rejectDeadline = reject; });
        var abort = function () {
            if (controller) {
                try { controller.abort(); } catch { /* noop */ }
            }
            rejectDeadline(new Error('navigation cancelled or timed out'));
        };
        var timer = setTimeout(abort, FETCH_TIMEOUT);
        if (externalSignal) {
            if (externalSignal.aborted) abort();
            else externalSignal.addEventListener('abort', abort, { once: true });
        }
        function cleanup() {
            clearTimeout(timer);
            if (externalSignal) externalSignal.removeEventListener('abort', abort);
        }
        var options = { credentials: 'same-origin', headers: { Accept: 'text/html' } };
        if (controller) options.signal = controller.signal;
        var request;
        try {
            if (externalSignal && externalSignal.aborted) throw new Error('cancelled');
            request = Promise.resolve(fetch(url, options));
        } catch (err) {
            request = Promise.reject(err);
        }
        request = request.then(function (res) {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            var type = res.headers ? (res.headers.get('content-type') || '') : '';
            if (type && type.indexOf('text/html') === -1) throw new Error('non-html');
            return res.text();
        });
        return Promise.race([request, deadline]).then(function (text) {
            cleanup();
            if (externalSignal && externalSignal.aborted) throw new Error('cancelled');
            if (cache.size >= CACHE_LIMIT) {
                var oldest = cache.keys().next();
                if (!oldest.done) cache.delete(oldest.value);
            }
            cache.set(url, { text: text, at: Date.now() });
            return text;
        }, function (err) {
            cleanup();
            throw err;
        });
    }

    var warmed = new Set();

    function discardPreloads() {
        activePreloads.forEach(function (link) {
            if (link.parentNode) link.parentNode.removeChild(link);
        });
        activePreloads = [];
    }

    // Active navigation already needs these bytes. Begin fetching while the
    // cover plays, but do not apply CSS or execute scripts until the swap.
    // Hold only this navigation's preloads and leave document/font hints alone.
    function preloadRouteAssets(doc) {
        var assets = [];
        try {
            Array.from(doc.querySelectorAll('link[rel="stylesheet"][href^="/css/pages/"]')).forEach(function (link) {
                assets.push({ href: link.getAttribute('href'), as: 'style' });
            });
            Array.from(doc.querySelectorAll('script[defer][src^="/js/"]')).forEach(function (script) {
                assets.push({ href: script.getAttribute('src'), as: 'script' });
            });
        } catch { return; }
        var head = document.head || document.documentElement;
        assets.forEach(function (asset) {
            var href = asset.href;
            if (!href) return;
            var existing = asset.as === 'style'
                ? Array.from(document.querySelectorAll('link[rel="stylesheet"][href]')).some(function (link) { return link.getAttribute('href') === href; })
                : Array.from(document.querySelectorAll('script[src]')).some(function (script) { return script.getAttribute('src') === href; });
            if (existing || Array.from(document.querySelectorAll('link[rel="preload"][href]')).some(function (link) {
                return link.getAttribute('href') === href && link.getAttribute('as') === asset.as;
            })) return;
            var link = document.createElement('link');
            link.rel = 'preload';
            link.as = asset.as;
            link.href = href;
            try { head.appendChild(link); activePreloads.push(link); } catch { /* noop */ }
        });
    }

    function prefetchAssets(doc) {
        var connection = null;
        try {
            connection = (navigator.connection || navigator.mozConnection ||
                navigator.webkitConnection) || null;
        } catch { connection = null; }
        if (connection && (connection.saveData || /(^|-)2g$/.test(connection.effectiveType || ''))) return;

        var assets = [];
        try {
            Array.from(doc.querySelectorAll('link[rel="stylesheet"][href^="/css/"]')).forEach(function (link) {
                assets.push({ href: link.getAttribute('href'), as: 'style' });
            });
            Array.from(doc.querySelectorAll('script[defer][src^="/js/"]')).forEach(function (script) {
                assets.push({ href: script.getAttribute('src'), as: 'script' });
            });
        } catch { return; }

        var added = 0;
        assets.forEach(function (asset) {
            var href = asset.href;
            if (!href || warmed.has(href) || added >= 12) return;
            if (document.querySelector('link[rel="stylesheet"][href="' + href + '"]') ||
                document.querySelector('script[src="' + href + '"]')) {
                warmed.add(href);
                return;
            }
            var link = document.createElement('link');
            link.rel = 'prefetch';
            link.as = asset.as;
            link.href = href;
            warmed.add(href);
            added += 1;
            try {
                (document.head || document.documentElement).appendChild(link);
            } catch { /* noop */ }
        });
    }

    function prefetch(url) {
        var key = normalize(url);
        if (!key) return Promise.resolve();
        var cached = cache.get(key);
        if (cached && (Date.now() - cached.at) < CACHE_TTL) {
            prefetchAssets(parseDocument(cached.text));
            return Promise.resolve();
        }
        return fetchDocument(key).then(function (text) {
            prefetchAssets(parseDocument(text));
        }).catch(function () { /* fire and forget */ });
    }

    function parseDocument(text) {
        try {
            var parser = new DOMParser();
            var doc = parser.parseFromString(text, 'text/html');
            if (!doc || !doc.querySelector('main')) return null;
            return doc;
        } catch {
            return null;
        }
    }

    function ensureVeil() {
        var veil = document.getElementById('ptVeil');
        if (!veil) {
            veil = document.createElement('div');
            veil.className = 'pt-veil';
            veil.id = 'ptVeil';
            veil.setAttribute('aria-hidden', 'true');
            document.body.insertBefore(veil, document.body.firstChild);
        } else {
            veil.style.display = '';
        }
        return veil;
    }

    function teardownHome() {
        try {
            if (window.scrollRevealComponent && typeof window.scrollRevealComponent.destroy === 'function') {
                window.scrollRevealComponent.destroy();
            }
        } catch { /* noop */ }
        try {
            window.scrollRevealComponent = null;
        } catch { /* noop */ }
        try {
            var preloader = document.getElementById('preloader');
            if (preloader && preloader.parentNode) preloader.parentNode.removeChild(preloader);
        } catch { /* noop */ }
        try {
            document.body.classList.remove('preloading', 'no-scroll', 'nav-open');
        } catch { /* noop */ }
    }

    function syncHead(doc) {
        try { document.title = doc.title || document.title; } catch { /* noop */ }
        function setMeta(selector, attr, value) {
            if (value == null) return;
            try {
                var el = document.head.querySelector(selector);
                if (el) el.setAttribute(attr, value);
            } catch { /* noop */ }
        }
        try {
            var canon = doc.querySelector('link[rel="canonical"]');
            setMeta('link[rel="canonical"]', 'href', canon && canon.getAttribute('href'));
        } catch { /* noop */ }
        try {
            var desc = doc.querySelector('meta[name="description"]');
            setMeta('meta[name="description"]', 'content', desc && desc.getAttribute('content'));
        } catch { /* noop */ }
        try {
            var ogUrl = doc.querySelector('meta[property="og:url"]');
            setMeta('meta[property="og:url"]', 'content', ogUrl && ogUrl.getAttribute('content'));
            var ogTitle = doc.querySelector('meta[property="og:title"]');
            setMeta('meta[property="og:title"]', 'content', ogTitle && ogTitle.getAttribute('content'));
            var ogDesc = doc.querySelector('meta[property="og:description"]');
            setMeta('meta[property="og:description"]', 'content', ogDesc && ogDesc.getAttribute('content'));
        } catch { /* noop */ }
        try {
            var md = doc.querySelector('link[rel="alternate"][type="text/markdown"]');
            var curMd = document.head.querySelector('link[rel="alternate"][type="text/markdown"]');
            if (md && curMd) curMd.setAttribute('href', md.getAttribute('href'));
            else if (md && !curMd) document.head.appendChild(md.cloneNode(false));
            else if (!md && curMd && curMd.parentNode) curMd.parentNode.removeChild(curMd);
        } catch { /* noop */ }
        try {
            var fresh = doc.querySelectorAll('script[type="application/ld+json"]');
            var stale = document.head.querySelectorAll('script[type="application/ld+json"]');
            for (var i = 0; i < stale.length; i++) {
                if (stale[i].parentNode) stale[i].parentNode.removeChild(stale[i]);
            }
            for (var j = 0; j < fresh.length; j++) {
                var clone = document.createElement('script');
                clone.type = 'application/ld+json';
                clone.textContent = fresh[j].textContent;
                document.head.appendChild(clone);
            }
        } catch { /* noop */ }
    }

    function currentPageStyles() {
        try {
            return Array.from(document.querySelectorAll('link[rel="stylesheet"][href^="/css/pages/"]'));
        } catch {
            return [];
        }
    }

    function syncPageStyles(doc) {
        var wanted = [];
        try {
            wanted = Array.from(doc.querySelectorAll('link[rel="stylesheet"][href^="/css/pages/"]'))
                .map(function (l) { return l.getAttribute('href'); })
                .filter(Boolean);
        } catch { wanted = []; }
        var existing = currentPageStyles();
        var keep = {};
        wanted.forEach(function (h) { keep[h] = true; });
        existing.forEach(function (link) {
            var href = link.getAttribute('href');
            if (!keep[href] && link.parentNode) link.parentNode.removeChild(link);
        });
        var pending = [];
        wanted.forEach(function (href) {
            if (document.querySelector('link[rel="stylesheet"][href="' + href + '"]')) return;
            var link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = href;
            var done = new Promise(function (resolve) {
                var settled = false;
                function settle() { if (!settled) { settled = true; resolve(); } }
                link.onload = settle;
                link.onerror = settle;
                setTimeout(settle, ASSET_TIMEOUT);
            });
            try {
                insertPageStyle(link);
            } catch { /* noop */ }
            pending.push(done);
        });
        return Promise.all(pending);
    }

    /* Home links main.css and its critical block at the top of the body, not in
       the head (D-81), so page CSS appended to the head would sit before them and
       lose every tie. Put it after the last stylesheet in that run instead. On
       every other page main.css is in the head and page CSS is appended there,
       as before. */
    function insertPageStyle(link) {
        var main = document.querySelector('link[rel="stylesheet"][href="/css/main.css"]');
        if (!main || main.parentNode === document.head) {
            (document.head || document.documentElement).appendChild(link);
            return;
        }
        var anchor = main;
        var next = anchor.nextElementSibling;
        while (next && (next.tagName === 'STYLE' ||
            (next.tagName === 'LINK' && /(^|\s)stylesheet(\s|$)/i.test(next.getAttribute('rel') || '')))) {
            anchor = next;
            next = anchor.nextElementSibling;
        }
        anchor.parentNode.insertBefore(link, anchor.nextSibling);
    }

    function currentScriptSrcs() {
        var set = {};
        try {
            Array.from(document.querySelectorAll('script[src]')).forEach(function (s) {
                var src = s.getAttribute('src');
                if (src) set[src] = true;
            });
        } catch { /* noop */ }
        return set;
    }

    function loadMissingScripts(doc) {
        var have = currentScriptSrcs();
        var missing = [];
        try {
            Array.from(doc.querySelectorAll('script[defer][src^="/js/"]')).forEach(function (s) {
                var src = s.getAttribute('src');
                if (src && !have[src] && missing.indexOf(src) === -1) missing.push(src);
            });
        } catch { missing = []; }
        if (!missing.length) return Promise.resolve();
        var pending = missing.map(function (src) {
            return new Promise(function (resolve) {
                var script = document.createElement('script');
                script.src = src;
                // Dynamic scripts are force-async by default. async=false puts
                // this one in the ordered list, so all of them fetch together
                // and execute in insertion order.
                script.async = false;
                var settled = false;
                function settle() { if (!settled) { settled = true; resolve(); } }
                script.onload = settle;
                script.onerror = settle;
                setTimeout(settle, ASSET_TIMEOUT);
                try {
                    document.body.appendChild(script);
                } catch {
                    settle();
                }
            });
        });
        return Promise.all(pending);
    }

    function swapBody(doc, visible) {
        var freshMain = doc.querySelector('main');
        var liveMain = document.querySelector('main');
        if (!freshMain || !liveMain) return false;
        var imported = document.importNode(freshMain, true);
        try {
            // Fresh content starts hidden for the staged entry, except under
            // a card-to-cover morph, whose snapshot must see the page.
            if (!visible) imported.classList.add('pt-swapped');
        } catch { /* noop */ }
        liveMain.parentNode.replaceChild(imported, liveMain);
        // Sprite marks point into an inline sprite that lives outside <main>,
        // so bring it along when the page being left has none.
        try {
            var sprite = doc.getElementById('doodleSprite');
            if (sprite && !document.getElementById('doodleSprite')) {
                document.body.insertBefore(document.importNode(sprite, true), document.body.firstChild);
            }
        } catch { /* noop */ }
        try {
            var liveFooters = Array.from(document.querySelectorAll('body > footer'));
            liveFooters.forEach(function (f) {
                if (f.parentNode) f.parentNode.removeChild(f);
            });
            var freshFooters = Array.from(doc.querySelectorAll('body > footer'));
            var anchor = document.querySelector('main');
            freshFooters.forEach(function (f) {
                var node = document.importNode(f, true);
                if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(node, anchor.nextSibling);
                else document.body.appendChild(node);
                anchor = node;
            });
        } catch { /* noop */ }
        try {
            var freshBody = doc.body;
            if (freshBody) {
                var cls = freshBody.getAttribute('class');
                if (cls != null) {
                    document.body.setAttribute('class', cls);
                    document.body.classList.remove('preloading', 'no-scroll', 'nav-open');
                } else {
                    document.body.removeAttribute('class');
                }
                var dt = freshBody.getAttribute('data-transition');
                if (dt != null) document.body.setAttribute('data-transition', dt);
                else document.body.removeAttribute('data-transition');
            }
        } catch { /* noop */ }
        return true;
    }

    function reinitComponents() {
        try {
            if (window.SplitText && typeof window.SplitText.init === 'function') window.SplitText.init();
        } catch { /* noop */ }
        try {
            if (window.ParticleText && typeof window.ParticleText.init === 'function') window.ParticleText.init();
        } catch { /* noop */ }
        try {
            if (window.Doodle && typeof window.Doodle.init === 'function') window.Doodle.init();
        } catch { /* noop */ }
        try {
            if (window.ProjectsFilter && typeof window.ProjectsFilter.init === 'function') window.ProjectsFilter.init();
        } catch { /* noop */ }
        try {
            var nav = document.getElementById('glassNav');
            if (nav && window.setNavbarAccessibility) {
                var overlay = document.querySelector('.text-reveal-container');
                window.setNavbarAccessibility(nav, !overlay || overlay.classList.contains('released'));
            }
        } catch { /* noop */ }
    }

    function stageEntry(gen) {
        if (gen !== navGen) return;
        try {
            var html = document.documentElement;
            html.classList.remove('pt-exiting', 'pt-covering');
            if (reduceMotion()) {
                html.classList.add('pt-entered');
                var swapped = document.querySelector('main.pt-swapped');
                if (swapped) swapped.classList.remove('pt-swapped');
                var v = document.getElementById('ptVeil');
                if (v && v.parentNode) v.parentNode.removeChild(v);
                return;
            }
            var main = document.querySelector('main');
            var items = [];
            if (main) {
                var kids = main.children;
                for (var i = 0; i < kids.length && items.length < 24; i++) items.push(kids[i]);
            }
            var footer = document.querySelector('body > footer');
            if (footer) items.push(footer);
            items.forEach(function (el, idx) {
                try {
                    if (!el.classList.contains('pt-item')) el.classList.add('pt-item');
                    el.style.setProperty('--pt-index', String(idx));
                } catch { /* noop */ }
            });
            html.classList.add('pt-entering', 'pt-uncovering');
            var veil = document.getElementById('ptVeil');
            var settled = false;
            function settle() {
                if (settled || gen !== navGen) return;
                settled = true;
                html.classList.remove('pt-uncovering', 'pt-entering');
                html.classList.add('pt-entered');
                var vv = document.getElementById('ptVeil');
                if (vv && vv.parentNode) vv.parentNode.removeChild(vv);
                var sw = document.querySelector('main.pt-swapped');
                if (sw) sw.classList.remove('pt-swapped');
            }
            setTimeout(function () {
                if (gen !== navGen) return;
                items.forEach(function (el) {
                    try { el.classList.add('pt-in'); } catch { /* noop */ }
                });
            }, 120);
            if (veil && window.PixelSwap && typeof window.PixelSwap.dissolve === 'function') {
                try {
                    window.PixelSwap.dissolve(veil, {
                        pattern: 'center',
                        pixelSize: 50,
                        duration: UNCOVER_DURATION,
                        pixelDuration: 440,
                        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
                        onComplete: settle
                    });
                } catch {
                    settle();
                }
            } else {
                settle();
            }
            setTimeout(settle, UNCOVER_DURATION + 500);
        } catch { /* never trap the page veiled */ }
    }

    function focusContent(url) {
        try {
            var main = document.querySelector('main');
            if (!main) return;
            var heading = main.querySelector('h1, h2');
            var target = heading || main;
            if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
            target.focus({ preventScroll: true });
        } catch { /* noop */ }
        try {
            var region = document.getElementById('routerLive');
            if (!region) {
                region = document.createElement('div');
                region.id = 'routerLive';
                region.className = 'sr-only';
                region.setAttribute('aria-live', 'polite');
                region.setAttribute('role', 'status');
                document.body.appendChild(region);
            }
            region.textContent = 'Loaded: ' + (document.title || url);
        } catch { /* noop */ }
    }

    function trackPageView(url) {
        try {
            if (window.analyticsManager && typeof window.analyticsManager.trackPageView === 'function') {
                window.analyticsManager.trackPageView(url);
            } else if (typeof window.trackEvent === 'function') {
                window.trackEvent('page_view', { page_path: url });
            }
        } catch { /* analytics never breaks navigation */ }
    }

    function cover() {
        if (reduceMotion()) return Promise.resolve();
        try {
            var html = document.documentElement;
            html.classList.remove('pt-entered');
            html.classList.add('pt-exiting', 'pt-covering');
            var veil = ensureVeil();
            if (veil && window.PixelSwap && typeof window.PixelSwap.reveal === 'function') {
                return new Promise(function (resolve) {
                    var done = false;
                    function settle() { if (!done) { done = true; resolve(); } }
                    try {
                        window.PixelSwap.reveal(veil, {
                            pattern: 'edges',
                            pixelSize: 50,
                            duration: COVER_DURATION,
                            pixelDuration: 320,
                            easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
                            onComplete: settle
                        });
                    } catch {
                        settle();
                    }
                    setTimeout(settle, COVER_DURATION + 200);
                });
            }
        } catch { /* noop */ }
        return Promise.resolve();
    }

    /* ---- Card to Cover (docs/motion-zen.md section 6a, 520ms) ----------
       A project card with data-morph grows into the case study's hero
       ([data-morph-target]) through a same-document view transition, and
       its title morphs into the page title. Every other navigation, and
       every browser without view transitions, keeps the pixel veil. */
    var MORPH_NAMES = ['case-cover', 'case-title'];

    function canMorph() {
        return typeof document.startViewTransition === 'function' && !reduceMotion();
    }

    function morphSource(anchor) {
        try {
            var card = anchor.closest('[data-morph]');
            if (!card) return null;
            return { card: card, title: card.querySelector('h3, [data-morph-title]') };
        } catch {
            return null;
        }
    }

    function nameMorph(parts) {
        if (!parts) return;
        if (parts.card) parts.card.style.viewTransitionName = MORPH_NAMES[0];
        if (parts.title) parts.title.style.viewTransitionName = MORPH_NAMES[1];
    }

    function clearMorph(parts) {
        if (!parts) return;
        if (parts.card) parts.card.style.viewTransitionName = '';
        if (parts.title) parts.title.style.viewTransitionName = '';
    }

    function closeMorph(operation, cancel) {
        if (!operation || operation.closed) return;
        operation.closed = true;
        if (cancel && operation.vt && typeof operation.vt.skipTransition === 'function') {
            try { operation.vt.skipTransition(); } catch { /* noop */ }
        }
        clearMorph(operation.source);
        clearMorph(operation.target);
        if (activeMorph === operation) {
            activeMorph = null;
            document.documentElement.classList.remove('pt-morphing');
        }
    }

    function morphSwap(doc, source, gen) {
        var html = document.documentElement;
        html.classList.add('pt-morphing');
        nameMorph(source);
        var operation = { source: source, target: null, vt: null, closed: false };
        activeMorph = operation;
        try {
            operation.vt = document.startViewTransition(function () {
                if (gen !== navGen) return;
                if (isHomeDocument(document)) teardownHome();
                if (!swapBody(doc, true)) throw new Error('no-main');
                renderedComplete = false;
                var hero = document.querySelector('[data-morph-target]');
                if (hero) {
                    operation.target = { card: hero, title: hero.querySelector('h1') };
                    nameMorph(operation.target);
                }
                syncHead(doc);
                try { window.scrollTo(0, 0); } catch { /* noop */ }
                return syncPageStyles(doc).then(function () {
                    if (gen === navGen) return loadMissingScripts(doc);
                });
            });
        } catch (err) {
            closeMorph(operation, false);
            throw err;
        }
        operation.vt.finished.then(function () {
            closeMorph(operation, false);
        }, function () {
            closeMorph(operation, false);
        });
        return operation.vt.updateCallbackDone.then(function () {
            return gen === navGen ? doc : null;
        });
    }

    function settleMorphEntry() {
        var html = document.documentElement;
        html.classList.remove('pt-exiting', 'pt-covering', 'pt-entering', 'pt-uncovering');
        html.classList.add('pt-entered');
        var sw = document.querySelector('main.pt-swapped');
        if (sw) sw.classList.remove('pt-swapped');
    }

    function clearNativeHash() {
        if (!pendingNativeHash) return;
        clearTimeout(pendingNativeHash.timer);
        pendingNativeHash = null;
    }

    function rememberNativeHash(anchor) {
        if (anchor.hasAttribute('download') || (anchor.target && anchor.target !== '_self')) return;
        var destination;
        try { destination = new URL(anchor.href, window.location.href); }
        catch { return; }
        if (normalize(destination.href) !== normalize(window.location.href) ||
            !destination.hash || destination.href === window.location.href) return;
        // Preserve the preceding hashless entry's scroll position without
        // changing its existing router or component state.
        try {
            var state = history.state;
            if (state == null || (typeof state === 'object' && !Array.isArray(state))) {
                history.replaceState(Object.assign({}, state || {}, { routerHashY: window.scrollY || 0 }), '');
            }
        } catch { /* native navigation remains available */ }
        clearNativeHash();
        var mark = { href: destination.href, timer: null };
        pendingNativeHash = mark;
        mark.timer = setTimeout(function () {
            if (pendingNativeHash === mark) pendingNativeHash = null;
        }, 1000);
    }

    function restoreFragment(url, state) {
        var hash = new URL(url, window.location.href).hash;
        if (hash.length > 1) {
            try {
                var id = decodeURIComponent(hash.slice(1));
                var element = document.getElementById(id) || document.getElementsByName(id)[0];
                if (element) element.scrollIntoView({ block: 'start', behavior: 'instant' });
            } catch { /* a non-anchor fragment may belong to a local component */ }
        } else if (state && Number.isFinite(state.routerHashY)) {
            window.scrollTo({ top: state.routerHashY, left: 0, behavior: 'instant' });
        }
    }

    function supersedeNavigation() {
        clearNativeHash();
        navGen += 1;
        if (activeController) {
            try { activeController.abort(); } catch { /* noop */ }
            activeController = null;
        }
        discardPreloads();
        closeMorph(activeMorph, true);
        navigating = false;
        // Invalidate any pending staged-entry callbacks before clearing their veil.
        var html = document.documentElement;
        html.classList.remove('pt-exiting', 'pt-covering', 'pt-entering', 'pt-uncovering', 'pt-morphing');
        html.classList.add('pt-entered');
        var veil = document.getElementById('ptVeil');
        if (veil && veil.parentNode) veil.parentNode.removeChild(veil);
        Array.from(document.querySelectorAll('main .pt-item, .site-footer.pt-item')).forEach(function (item) {
            item.classList.add('pt-in');
        });
        var swapped = document.querySelector('main.pt-swapped');
        if (swapped) swapped.classList.remove('pt-swapped');
    }

    function navigate(url, opts) {
        opts = opts || {};
        var push = opts.push !== false;
        var key = normalize(url);
        if (!key) {
            window.location.assign(url);
            return Promise.resolve(false);
        }
        var hash = '';
        try { hash = new URL(url, window.location.href).hash || ''; } catch { hash = ''; }
        if (navigating && push) return Promise.resolve(false);
        window.dispatchEvent(new CustomEvent('page:router-start'));
        supersedeNavigation();
        var gen = navGen;
        navigating = true;
        var navController = null;
        try {
            navController = new AbortController();
        } catch { navController = null; }
        activeController = navController;

        var morph = push && opts.morph && canMorph() ? opts.morph : null;
        var coverPromise = push && !morph ? cover() : Promise.resolve();
        // Parse as soon as the document arrives, then overlap route downloads
        // with the cover without mutating the departing page's active assets.
        var parsedDocPromise = fetchDocument(key, navController ? navController.signal : null).then(function (text) {
            if (gen !== navGen) return null;
            var doc = parseDocument(text);
            if (!doc) throw new Error('unparseable');
            if (isHomeDocument(doc)) throw new Error('home-entry');
            preloadRouteAssets(doc);
            return doc;
        });
        return Promise.all([coverPromise, parsedDocPromise]).then(function (results) {
            if (gen !== navGen || !results[1]) return null;
            var doc = results[1];
            // The cue promises a client-side swap, and only here is the swap
            // known to be possible; the reload fallback must not start it.
            window.dispatchEvent(new CustomEvent('page:transition-start'));
            if (morph) return morphSwap(doc, morph, gen);
            if (isHomeDocument(document)) teardownHome();
            if (!swapBody(doc)) throw new Error('no-main');
            renderedComplete = false;
            syncHead(doc);
            return syncPageStyles(doc).then(function () {
                if (gen !== navGen) return null;
                return loadMissingScripts(doc);
            }).then(function () {
                return gen === navGen ? doc : null;
            });
        }).then(function (doc) {
            if (gen !== navGen || !doc) return false;
            if (push) {
                history.pushState({ router: true, y: 0 }, '', key + hash);
            } else if (typeof opts.y === 'number') {
                // popstate restores after paint
            }
            try {
                reinitComponents();
            } catch { /* noop */ }
            try {
                window.scrollTo(0, push ? 0 : (typeof opts.y === 'number' ? opts.y : 0));
            } catch { /* noop */ }
            // Deep links (Command Deck project jumps) land on their target
            // while the veil still covers the page.
            if (push && hash.length > 1) {
                try {
                    var landing = document.getElementById(decodeURIComponent(hash.slice(1)));
                    if (landing) landing.scrollIntoView({ block: 'start', behavior: 'instant' });
                } catch { /* noop */ }
            }
            currentKey = key;
            renderedComplete = true;
            if (morph) settleMorphEntry();
            else stageEntry(gen);
            focusContent(key);
            trackPageView(key);
            try {
                window.dispatchEvent(new CustomEvent('page:ready', { detail: { url: key } }));
            } catch { /* noop */ }
            if (activeController === navController) activeController = null;
            navigating = false;
            discardPreloads();
            return true;
        }).catch(function () {
            if (gen !== navGen) return false;
            supersedeNavigation();
            window.location.assign(key + hash);
            return false;
        });
    }

    function bindClicks() {
        document.addEventListener('click', function (e) {
            if (e.defaultPrevented) return;
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            if (typeof e.button === 'number' && e.button !== 0) return;
            var anchor = e.target && e.target.closest ? e.target.closest('a[href]') : null;
            if (!anchor) return;
            if (!handles(anchor)) {
                rememberNativeHash(anchor);
                return;
            }
            e.preventDefault();
            // The router still owns repeated in-scope links while busy; do
            // not let the default browser or fallback veil navigate instead.
            if (navigating) return;
            try {
                var state = history.state || {};
                state.y = window.scrollY || 0;
                history.replaceState(state, '');
            } catch { /* noop */ }
            navigate(anchor.href, { push: true, morph: morphSource(anchor) });
        }, true);
    }

    function bindPopstate() {
        window.addEventListener('popstate', function (e) {
            var url = window.location.href;
            var key = normalize(url);
            if (!key) return;
            // Homepage entries always boot clean.
            if (/^\/$/.test(new URL(url, window.location.href).pathname.replace(/\/+$/, '') || '/')) {
                supersedeNavigation();
                window.location.reload();
                return;
            }
            if (key === currentKey && renderedComplete) {
                // A hash-only Back or a Back to the still-rendered page must
                // preserve its unsaved DOM rather than fetching it again.
                var nativeClick = pendingNativeHash && pendingNativeHash.href === url;
                clearNativeHash();
                if (navigating) supersedeNavigation();
                // Native anchor clicks already scroll in the browser. On
                // Back/Forward our manual scrollRestoration disables history
                // positioning, so restore actual fragment targets ourselves.
                if (!nativeClick) restoreFragment(url, e.state);
                return;
            }
            var y = e.state && typeof e.state.y === 'number' ? e.state.y : 0;
            navigate(url, { push: false, y: y });
        });
    }

    function bindPageLifecycle() {
        window.addEventListener('hashchange', clearNativeHash);
        window.addEventListener('page:full-load-start', function () {
            supersedeNavigation();
        });
        window.addEventListener('pageshow', function (e) {
            if (!e || !e.persisted) return;
            var partial = !renderedComplete;
            supersedeNavigation();
            if (partial) { window.location.reload(); return; }
            currentKey = normalize(window.location.href);
        });
    }

    function bindPrefetch() {
        var timer = null;
        document.addEventListener('pointerover', function (e) {
            if (navigating) return;
            var anchor = e.target && e.target.closest ? e.target.closest('a[href]') : null;
            if (!anchor) return;
            if (!handles(anchor)) return;
            if (timer) clearTimeout(timer);
            timer = setTimeout(function () { prefetch(anchor.href); }, 80);
        }, { passive: true });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () {
            bindClicks();
            bindPopstate();
            bindPageLifecycle();
            bindPrefetch();
        });
    } else {
        bindClicks();
        bindPopstate();
        bindPageLifecycle();
        bindPrefetch();
    }

    window.PageRouter = {
        handles: handles,
        navigate: navigate,
        prefetch: prefetch,
        loadMissingScripts: loadMissingScripts,
        swapBody: swapBody,
        syncPageStyles: syncPageStyles
    };
})();
