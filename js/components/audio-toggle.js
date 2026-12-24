/**
 * Audio Toggle Component
 * Bespoke HUD control for the full site score. Mounts inside the
 * floating nav next to the theme toggle, falls back to a fixed
 * corner button when the nav is absent.
 *
 * Default off. Every switch persists to SoundManager prefs and
 * announces through the soundchange event.
 *
 * @file js/components/audio-toggle.js
 * @author Jay Patel
 */
(function () {
    'use strict';

    function prefs() {
        try {
            if (window.SoundManager && typeof window.SoundManager.getPrefs === 'function') {
                return window.SoundManager.getPrefs();
            }
        } catch { /* noop */ }
        return { master: false, ambience: false, bed: false, motifs: false, level: 'low' };
    }

    function setMaster(on) {
        try {
            if (window.SoundManager) return window.SoundManager.setMasterEnabled(on);
        } catch { /* noop */ }
        return on;
    }

    function setBed(on) {
        try {
            if (window.SoundManager) return window.SoundManager.setBedEnabled(on);
        } catch { /* noop */ }
        return on;
    }

    function setMotifs(on) {
        try {
            if (window.SoundManager) return window.SoundManager.setMotifsEnabled(on);
        } catch { /* noop */ }
        return on;
    }

    function setLevel(level) {
        try {
            if (window.SoundManager) return window.SoundManager.setVolumeLevel(level);
        } catch { /* noop */ }
        return level;
    }

    function speakerSVG() {
        return '' +
            '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">' +
            '<path d="M4 9v6h4l5 4V5L8 9H4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>' +
            '<g class="audio-waves">' +
            '<path d="M16 9c1.2 1.5 1.2 4.5 0 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
            '<path d="M18.2 7c2 2.4 2 7.6 0 10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity="0.6"/>' +
            '</g>' +
            '<line class="audio-slash" x1="3" y1="3" x2="21" y2="21" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
            '</svg>';
    }

    // A locked row says so instead of vanishing from the keyboard: aria-disabled
    // keeps it in the tab order and speaks "unavailable", while a native
    // `disabled` drops the row from Tab, which is how a screen-reader user
    // reaches it at all. The reason is one shared node, never one per row,
    // so a focus pass is not nagged by the same sentence four times.
    function lock(row, locked) {
        if (!row) return;
        if (locked) {
            row.setAttribute('aria-disabled', 'true');
            row.setAttribute('aria-describedby', 'audioLockedWhy');
        } else {
            row.removeAttribute('aria-disabled');
            row.removeAttribute('aria-describedby');
        }
    }

    function buildPanel() {
        var panel = document.createElement('div');
        panel.className = 'audio-panel';
        panel.id = 'audioPanel';
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', 'Sound options');
        panel.hidden = true;
        panel.innerHTML = '' +
            '<p class="audio-panel-title hud-label">Sound</p>' +
            '<div class="audio-row">' +
            '<span id="audioMasterLabel">Master</span>' +
            '<button type="button" class="audio-switch" id="audioMasterSwitch" role="switch" aria-checked="false" aria-labelledby="audioMasterLabel">Off</button>' +
            '</div>' +
            '<div class="audio-row">' +
            '<span id="audioAmbienceLabel">Weather ambience</span>' +
            '<button type="button" class="audio-switch" id="audioAmbienceSwitch" role="switch" aria-checked="false" aria-labelledby="audioAmbienceLabel">Off</button>' +
            '</div>' +
            '<div class="audio-row">' +
            '<span id="audioBedLabel">Serene bed</span>' +
            '<button type="button" class="audio-switch" id="audioBedSwitch" role="switch" aria-checked="false" aria-labelledby="audioBedLabel">Off</button>' +
            '</div>' +
            '<div class="audio-row">' +
            '<span id="audioMotifLabel">Motifs</span>' +
            '<button type="button" class="audio-switch" id="audioMotifSwitch" role="switch" aria-checked="false" aria-labelledby="audioMotifLabel">Off</button>' +
            '</div>' +
            '<div class="audio-row">' +
            '<span id="audioLevelLabel">Volume</span>' +
            '<div class="audio-seg" role="group" aria-labelledby="audioLevelLabel">' +
            '<button type="button" class="audio-seg-btn" id="audioLevelLow" aria-pressed="true">Low</button>' +
            '<button type="button" class="audio-seg-btn" id="audioLevelMed" aria-pressed="false">Med</button>' +
            '</div>' +
            '</div>' +
            '<p class="audio-hint">Synthesized live; the dark pond loads one small file when sound is on. No tracking.</p>' +
            '<span class="sr-only" id="audioLockedWhy">Turn Master on to change this.</span>';
        return panel;
    }

    function sync(btn, panel) {
        var p = prefs();
        try {
            btn.setAttribute('aria-label', p.master ? 'Sound options (on)' : 'Sound options (off)');
            btn.classList.toggle('is-on', p.master);
        } catch { /* noop */ }
        if (!panel) return;
        try {
            var master = panel.querySelector('#audioMasterSwitch');
            var ambience = panel.querySelector('#audioAmbienceSwitch');
            var bed = panel.querySelector('#audioBedSwitch');
            var motif = panel.querySelector('#audioMotifSwitch');
            var low = panel.querySelector('#audioLevelLow');
            var med = panel.querySelector('#audioLevelMed');
            if (master) {
                master.setAttribute('aria-checked', p.master ? 'true' : 'false');
                master.textContent = p.master ? 'On' : 'Off';
                master.classList.toggle('is-on', p.master);
            }
            if (bed) {
                bed.setAttribute('aria-checked', p.bed ? 'true' : 'false');
                bed.textContent = p.bed ? 'On' : 'Off';
                bed.classList.toggle('is-on', p.bed);
                lock(bed, !p.master);
            }
            if (ambience) {
                ambience.setAttribute('aria-checked', p.ambience ? 'true' : 'false');
                ambience.textContent = p.ambience ? 'On' : 'Off';
                ambience.classList.toggle('is-on', p.ambience);
                lock(ambience, !p.master);
            }
            if (motif) {
                motif.setAttribute('aria-checked', p.motifs ? 'true' : 'false');
                motif.textContent = p.motifs ? 'On' : 'Off';
                motif.classList.toggle('is-on', p.motifs);
                lock(motif, !p.master);
            }
            if (low && med) {
                var isMed = p.level === 'med';
                low.classList.toggle('is-on', !isMed);
                low.setAttribute('aria-pressed', isMed ? 'false' : 'true');
                med.classList.toggle('is-on', isMed);
                med.setAttribute('aria-pressed', isMed ? 'true' : 'false');
            }
        } catch { /* noop */ }
    }

    var mounted = null;

    function mount() {
        if (mounted && mounted.btn.isConnected && mounted.panel.isConnected) return true;
        if (mounted) {
            mounted.dispose();
            mounted = null;
        }
        // Do not replace unrelated controls if another controller owns both.
        if (document.getElementById('audioToggle') || document.getElementById('audioPanel')) return false;

        var host = null;
        try {
            var nav = document.getElementById('glassNav');
            host = nav ? nav.querySelector('.nav-controls') : null;
        } catch { host = null; }

        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'audio-toggle';
        btn.id = 'audioToggle';
        btn.setAttribute('aria-label', 'Sound options (off)');
        btn.setAttribute('aria-haspopup', 'dialog');
        btn.setAttribute('aria-expanded', 'false');
        btn.setAttribute('aria-controls', 'audioPanel');
        btn.innerHTML = speakerSVG();

        var panel = buildPanel();

        var MOBILE_BREAKPOINT = 860;
        var listeners = [];
        function listen(target, event, handler) {
            target.addEventListener(event, handler);
            listeners.push(function () { target.removeEventListener(event, handler); });
        }
        function dispose() {
            closePanel(false);
            listeners.forEach(function (remove) { remove(); });
            btn.remove();
            panel.remove();
        }

        function positionPanel() {
            if (panel.hidden || panel.classList.contains('audio-panel--floating')) return;
            var vw = window.innerWidth || document.documentElement.clientWidth || 0;
            if (vw <= MOBILE_BREAKPOINT) {
                panel.style.top = '';
                panel.style.right = '';
                return;
            }
            try {
                var rect = btn.getBoundingClientRect();
                var panelWidth = panel.offsetWidth || 232;
                var vh = window.innerHeight || document.documentElement.clientHeight || 0;
                var top = Math.max(12, Math.round(rect.bottom + 10));
                if (vh > 0) {
                    top = Math.min(top, Math.max(12, vh - panel.offsetHeight - 12));
                }
                var right = Math.round(vw - rect.right);
                right = Math.max(12, Math.min(right, Math.max(12, vw - panelWidth - 12)));
                panel.style.top = top + 'px';
                panel.style.right = right + 'px';
            } catch { /* noop */ }
        }

        function closePanel(restoreFocus, navigating) {
            if (panel.hidden) return;
            // A router transition owns the next focus target; ordinary dialog
            // dismissal still restores its trigger when focus was inside.
            restoreFocus = !navigating && (restoreFocus || panel.contains(document.activeElement));
            panel.hidden = true;
            btn.setAttribute('aria-expanded', 'false');
            if (window.DialogFocus) {
                window.DialogFocus.deactivate(restoreFocus, panel);
            } else if (restoreFocus) {
                try { btn.focus({ preventScroll: true }); } catch { /* noop */ }
            }
        }

        function togglePanel() {
            if (!panel.hidden) {
                closePanel(true);
                return;
            }
            panel.hidden = false;
            btn.setAttribute('aria-expanded', 'true');
            // One popover at a time: nav dropdowns step aside.
            try {
                window.dispatchEvent(new CustomEvent('nav:popover-open', { detail: { source: 'audio' } }));
            } catch { /* noop */ }
            sync(btn, panel);
            positionPanel();
            if (window.DialogFocus) {
                window.DialogFocus.activate(panel, {
                    opener: btn,
                    modal: true,
                    onClose: function () { closePanel(true); },
                    initialFocus: '#audioMasterSwitch'
                });
            } else {
                var first = panel.querySelector('.audio-switch');
                if (first) {
                    try { first.focus({ preventScroll: true }); } catch { /* noop */ }
                }
            }
        }

        btn.addEventListener('click', function (e) {
            e.stopPropagation();
            // Plain click toggles master for speed. Long panel stays
            // available through the options below, not hidden here.
            // Single click on the icon toggles the panel so bed and
            // motifs stay discoverable. Master flips inside the panel.
            togglePanel();
        });

        panel.addEventListener('click', function (e) {
            var t = e.target && e.target.closest ? e.target.closest('button') : null;
            if (!t) return;
            if (t.getAttribute('aria-disabled') === 'true') return;
            if (t.id === 'audioMasterSwitch') {
                var next = !prefs().master;
                setMaster(next);
                if (next && window.SoundManager) {
                    try { window.SoundManager.playSuccessSound(); } catch { /* silent */ }
                }
            } else if (t.id === 'audioBedSwitch') {
                setBed(!prefs().bed);
            } else if (t.id === 'audioAmbienceSwitch' && window.SoundManager) {
                window.SoundManager.setAmbienceEnabled(!prefs().ambience);
            } else if (t.id === 'audioMotifSwitch') {
                setMotifs(!prefs().motifs);
            } else if (t.id === 'audioLevelLow') {
                setLevel('low');
            } else if (t.id === 'audioLevelMed') {
                setLevel('med');
            }
            sync(btn, panel);
        });

        listen(document, 'click', function (e) {
            if (panel.hidden) return;
            if (panel.contains(e.target) || btn.contains(e.target)) return;
            // An inert background pointer press can blur the active switch
            // before this click. A genuine modal still returns to its opener;
            // a nonmodal fallback or suspended lower dialog keeps its old rule.
            closePanel(panel.getAttribute('aria-modal') === 'true');
        });

        listen(document, 'keydown', function (e) {
            if (window.DialogFocus) return;
            if (e.key === 'Escape' && !panel.hidden) {
                closePanel(true);
            }
        });

        listen(window, 'soundchange', function () {
            sync(btn, panel);
        });

        listen(window, 'themechange', function () {
            sync(btn, panel);
        });

        listen(window, 'resize', function () {
            if (!panel.hidden) positionPanel();
        });

        listen(window, 'nav:popover-open', function (e) {
            if (panel.hidden) return;
            if (e.detail && e.detail.source === 'audio') return;
            closePanel(false);
        });

        // Release the body portal and its inert scope before the SPA replaces
        // main and focuses the destination heading (including browser Back).
        listen(window, 'page:transition-start', function () {
            if (!panel.hidden) closePanel(false, true);
        });
        // Retain the late fallback for non-router page-ready notifications.
        listen(window, 'page:ready', function () {
            if (!panel.hidden) closePanel(false);
        });

        if (host) {
            try {
                var themeBtn = host.querySelector('.theme-toggle');
                if (themeBtn && themeBtn.parentNode) {
                    themeBtn.parentNode.insertBefore(btn, themeBtn.nextSibling);
                } else {
                    host.appendChild(btn);
                }
                // Portal the panel onto body so ancestor backdrop-filter and
                // mobile drawer clipping on #glassNav never trap fixed layout.
                document.body.appendChild(panel);
                if (window.Gel) window.Gel.scan(btn);
                sync(btn, panel);
                mounted = { btn: btn, panel: panel, dispose: dispose };
                return true;
            } catch { /* fall through to floating */ }
        }

        // Fallback floating control when the island nav is absent.
        try {
            btn.classList.add('audio-toggle--floating');
            panel.classList.add('audio-panel--floating');
            document.body.appendChild(btn);
            document.body.appendChild(panel);
            if (window.Gel) window.Gel.scan(btn);
            sync(btn, panel);
            mounted = { btn: btn, panel: panel, dispose: dispose };
            return true;
        } catch {
            dispose();
            return false;
        }
    }

    function init() {
        if (mount()) return;
        // Navbar injects async, so retry briefly until it lands.
        var tries = 0;
        var timer = setInterval(function () {
            tries += 1;
            if (mount() || tries > 20) {
                clearInterval(timer);
            }
        }, 250);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
    window.addEventListener('page:ready', function () {
        // Router swaps main but keeps the shell. Re mount is cheap
        // and keeps the toggle alive across soft navigations.
        try { mount(); } catch { /* noop */ }
    });
})();
