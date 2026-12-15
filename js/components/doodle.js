/**
 * Doodle System (Gate P redesign)
 * - Sprite is inlined once per page as <svg id="doodleSprite"> (canonical
 *   copy of assets/doodle-sprite.svg). No fetch: zero extra requests, no
 *   FOUC, works on file://. ensureSprite() only warns when a page uses
 *   <use href="#d-..."> without the inline sprite.
 * - Reset stickers toy: re-rolls sticker rotation (--r) within +/-12deg.
 * - Draw-on: opt-in INLINE svg.doodle-draw / svg.icon-draw only (sprite
 *   <use> clones live in shadow DOM and cannot be dash-animated). Shapes
 *   carry pathLength="1", so CSS animates dashoffset 1 -> 0; JS only
 *   staggers via --d and toggles .is-drawn on IntersectionObserver.
 * - Caps .sticker--idle to one sticker so the ambient bob never multiplies.
 * - Fills the footer "Updated <time>" from document.lastModified.
 * All effects are progressive enhancements; no-js keeps static art fully
 * drawn, and prefers-reduced-motion collapses to fully drawn.
 *
 * @file components/doodle.js
 */
(function () {
    'use strict';

    /* Owned handles so seamless revisits can re-scan without leaking. */
    var drawObserver = null;
    var caseRailScrollHandler = null;
    var caseRailResizeHandler = null;
    var caseRailLoadHandler = null;
    var caseRailResizeObserver = null;
    var caseRailRafId = null;
    var caseRailAttached = false;
    var caseRailAttachToken = 0;
    var caseRailMql = null;
    var caseRailMqlHandler = null;

    /* ---- Inline sprite guard (no fetch) ------------------------------------ */
    function ensureSprite() {
        if (document.getElementById('doodleSprite')) return;
        try {
            if (document.querySelector('use[href^="#d-"]')) {
                if (window.console && typeof console.warn === 'function') {
                    console.warn('[doodle] page uses #d-… symbols without an inline #doodleSprite');
                }
            }
        } catch { /* selector support varies; sprite check is advisory */ }
    }

    /* ---- Reset stickers toy ---------------------------------------------- */
    function randomRotation() {
        // Cap variance at the +/-12deg standing law (dossier 02 anti-pattern 8)
        return (Math.random() * 24 - 12).toFixed(1) + 'deg';
    }

    function initStickerReset() {
        var btn = document.getElementById('resetStickers');
        var zone = document.getElementById('stickerZone');
        if (!btn || !zone) return;
        btn.addEventListener('click', function () {
            var stickers = zone.querySelectorAll('.sticker');
            stickers.forEach(function (sticker) {
                sticker.style.setProperty('--r', randomRotation());
            });
            // Gentle feedback sound where available
            if (window.SoundManager && window.SoundManager.playDropSound) window.SoundManager.playDropSound();
        });
    }

    /* ---- Footer "Updated" date from document.lastModified ---------------- */
    function initUpdatedDate() {
        var el = document.getElementById('footerUpdated');
        if (!el) return;
        try {
            var d = new Date(document.lastModified);
            if (!isNaN(d.getTime())) {
                el.textContent = d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
                el.setAttribute('datetime', d.toISOString());
            }
        } catch { /* leave the fallback text */ }
    }

    /* ---- Case-study numbered side-rail scrollspy ------------------------- */
    function detachCaseRailScroll() {
        caseRailAttached = false;
        caseRailAttachToken += 1;
        if (caseRailRafId !== null) {
            try {
                if (typeof cancelAnimationFrame === 'function') {
                    cancelAnimationFrame(caseRailRafId);
                } else if (window && typeof window.cancelAnimationFrame === 'function') {
                    window.cancelAnimationFrame(caseRailRafId);
                }
            } catch { /* noop */ }
            caseRailRafId = null;
        }
        if (caseRailScrollHandler) {
            try { window.removeEventListener('scroll', caseRailScrollHandler); } catch { /* noop */ }
            caseRailScrollHandler = null;
        }
        if (caseRailResizeHandler) {
            try { window.removeEventListener('resize', caseRailResizeHandler); } catch { /* noop */ }
            caseRailResizeHandler = null;
        }
        if (caseRailLoadHandler) {
            try { window.removeEventListener('load', caseRailLoadHandler); } catch { /* noop */ }
            caseRailLoadHandler = null;
        }
        if (caseRailResizeObserver) {
            try { caseRailResizeObserver.disconnect(); } catch { /* noop */ }
            caseRailResizeObserver = null;
        }
    }

    function teardownCaseRail() {
        detachCaseRailScroll();
        if (caseRailMql && caseRailMqlHandler) {
            try {
                if (typeof caseRailMql.removeEventListener === 'function') {
                    caseRailMql.removeEventListener('change', caseRailMqlHandler);
                } else if (typeof caseRailMql.removeListener === 'function') {
                    caseRailMql.removeListener(caseRailMqlHandler);
                }
            } catch { /* noop */ }
        }
        caseRailMql = null;
        caseRailMqlHandler = null;
    }

    function initCaseRail() {
        teardownCaseRail();
        var rail = document.querySelector('.case-rail');
        if (!rail) return;
        var links = Array.from(rail.querySelectorAll('a'));
        var targets = links
            .map(function (a) {
                var el = document.querySelector(a.getAttribute('href'));
                return el ? { link: a, el: el } : null;
            })
            .filter(Boolean);
        if (targets.length < 2) return;

        var body = (typeof rail.closest === 'function' ? rail.closest('.case-body') : null)
            || document.querySelector('.case-body');
        var offsets = [];
        var activeIndex = -1;
        var lastRead = '';
        var ticking = false;
        var needMeasure = false;

        // Layout reads only. Runs on attach, resize, load, fonts.ready, and .case-body resize.
        var measureOffsets = function () {
            needMeasure = false;
            var scrollY = window.scrollY || 0;
            var tops = targets.map(function (t) {
                return t.el.getBoundingClientRect().top + scrollY;
            });
            offsets = targets.map(function (t, i) {
                var top = tops[i];
                var end = i + 1 < targets.length
                    ? tops[i + 1]
                    : top + (t.el.offsetHeight || 0);
                return { top: top, end: end };
            });
        };

        // Scroll path: reads only window.scrollY and skips redundant DOM writes.
        var update = function () {
            if (!offsets.length) return;
            var pos = (window.scrollY || 0) + 140; // offset for fixed nav
            var nextIndex = 0;
            for (var i = 0; i < offsets.length; i++) {
                if (pos >= offsets[i].top) {
                    nextIndex = i;
                }
            }
            if (nextIndex !== activeIndex) {
                for (var j = 0; j < targets.length; j++) {
                    targets[j].link.classList.toggle('active', j === nextIndex);
                }
                activeIndex = nextIndex;
                lastRead = '';
            }
            // Reading progress through the active section, as a readout
            // (no easing of its own; it follows the scroll).
            var current = offsets[nextIndex];
            var read = Math.max(0, Math.min(1, (pos - current.top) / Math.max(1, current.end - current.top)));
            var formatted = read.toFixed(3);
            if (formatted !== lastRead) {
                targets[nextIndex].link.style.setProperty('--read', formatted);
                lastRead = formatted;
            }
        };

        var frame = function () {
            ticking = false;
            caseRailRafId = null;
            if (!caseRailAttached) return;
            if (needMeasure) measureOffsets();
            update();
        };

        var queue = function () {
            if (ticking || !caseRailAttached) return;
            ticking = true;
            var raf = typeof requestAnimationFrame === 'function'
                ? requestAnimationFrame
                : (window && typeof window.requestAnimationFrame === 'function' ? window.requestAnimationFrame : null);
            if (raf) {
                var id = raf(frame);
                if (ticking) {
                    caseRailRafId = id;
                }
            } else {
                frame();
            }
        };

        var remeasure = function () {
            if (!caseRailAttached) return;
            needMeasure = true;
            queue();
        };

        var onScroll = function () {
            queue();
        };

        var attach = function () {
            if (caseRailAttached) return;
            caseRailAttached = true;
            var token = ++caseRailAttachToken;
            ticking = false;
            needMeasure = false;
            activeIndex = -1;
            lastRead = '';

            measureOffsets();
            update();

            window.addEventListener('scroll', onScroll, { passive: true });
            window.addEventListener('resize', remeasure, { passive: true });
            window.addEventListener('load', remeasure);
            caseRailScrollHandler = onScroll;
            caseRailResizeHandler = remeasure;
            caseRailLoadHandler = remeasure;

            var RO = typeof window.ResizeObserver === 'function'
                ? window.ResizeObserver
                : (typeof ResizeObserver === 'function' ? ResizeObserver : null);
            if (RO && body) {
                try {
                    caseRailResizeObserver = new RO(remeasure);
                    caseRailResizeObserver.observe(body);
                } catch {
                    caseRailResizeObserver = null;
                }
            }

            try {
                if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
                    document.fonts.ready.then(function () {
                        if (caseRailAttached && token === caseRailAttachToken) {
                            remeasure();
                        }
                    });
                }
            } catch { /* noop */ }
        };

        if (typeof window.matchMedia === 'function') {
            var mql = window.matchMedia('(min-width: 1024px)');
            var onMediaChange = function (e) {
                if (e && e.matches) {
                    attach();
                } else {
                    detachCaseRailScroll();
                }
            };
            caseRailMql = mql;
            caseRailMqlHandler = onMediaChange;
            if (typeof mql.addEventListener === 'function') {
                mql.addEventListener('change', onMediaChange);
            } else if (typeof mql.addListener === 'function') {
                mql.addListener(onMediaChange);
            }
            if (mql.matches) {
                attach();
            }
        } else if (window.innerWidth >= 1024) {
            attach();
        }
    }

    /* ---- Hand-drawn draw-on (pathLength=1 CSS, zero measuring) ------------- */
    /* Opt-in: add class="doodle-draw" (or "icon-draw") to an INLINE svg (not
       a <use> sprite instance, shadow-DOM clones can't be dash-animated).
       Every stroked shape carries pathLength="1", so doodle.css hides
       strokes with stroke-dashoffset:1 and draws them to 0 on .is-drawn.
       JS only staggers children via --d and flips the class on first
       reveal. Respects prefers-reduced-motion (collapses to fully drawn). */
    function prefersReducedMotion() {
        return Boolean(window.matchMedia &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    function createDrawObserver() {
        var io = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (!entry.isIntersecting) return;
                var el = entry.target;
                io.unobserve(el);
                var shapes = el.tagName.toLowerCase() === 'svg'
                    ? el.querySelectorAll('path, circle, ellipse, line, polyline, polygon, rect')
                    : [el];
                shapes.forEach(function (s, i) {
                    s.style.setProperty('--d', (Math.min(i, 12) * 90) + 'ms');
                });
                // Two frames so per-shape --d values apply before the flip.
                requestAnimationFrame(function () {
                    requestAnimationFrame(function () {
                        el.classList.add('is-drawn');
                    });
                });
            });
        }, { threshold: 0.4 });
        return io;
    }

    function initDoodleDraw() {
        if (drawObserver) {
            try { drawObserver.disconnect(); } catch { /* noop */ }
            drawObserver = null;
        }
        var drawings = document.querySelectorAll('.doodle-draw, .icon-draw');
        if (!drawings.length) return;
        if (prefersReducedMotion() || !('IntersectionObserver' in window)) {
            drawings.forEach(function (el) { el.classList.add('is-drawn'); });
            return;
        }
        drawObserver = createDrawObserver();
        drawings.forEach(function (el) {
            if (!el.classList.contains('is-drawn')) drawObserver.observe(el);
        });
    }

    /* Draw-on for a drawing added after the scan (Ink Mark helper). */
    function draw(el) {
        if (!el || el.classList.contains('is-drawn')) return;
        if (prefersReducedMotion() || !('IntersectionObserver' in window)) {
            el.classList.add('is-drawn');
            return;
        }
        if (!drawObserver) drawObserver = createDrawObserver();
        drawObserver.observe(el);
    }

    /* ---- Cap ambient idle bob to ONE sticker ----------------------------- */
    function capIdleStickers() {
        var idle = document.querySelectorAll('.sticker--idle');
        idle.forEach(function (el, i) {
            if (i > 0) el.classList.remove('sticker--idle');
        });
    }

    function init() {
        ensureSprite();
        initDoodleDraw();
        capIdleStickers();
        initStickerReset();
        initUpdatedDate();
        initCaseRail();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    /* Re-scan hook for seamless revisits (same document shell). */
    try {
        window.Doodle = { init: init, draw: draw };
    } catch { /* noop */ }
})();
