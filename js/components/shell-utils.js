/**
 * Shared Shell Utilities
 *
 * Centralizes common shell UI helpers used across deferred component scripts:
 * stepper hold detection, homepage document detection, Apple platform checks,
 * SoundManager state/cue dispatch, and clipboard writes with textarea fallback.
 *
 * Loaded first in the shell bundle (before navbar.js) so every component
 * script can delegate to window.ShellUtils.
 *
 * @file js/components/shell-utils.js
 */
(function () {
    'use strict';

    if (window.ShellUtils) return;

    var SOUND_METHODS = {
        select: 'playSelectSound',
        hover: 'playHoverSound',
        tick: 'playTickSound',
        pick: 'playPickSound',
        drop: 'playDropSound',
        release: 'playReleaseSound',
        success: 'playSuccessSound',
        riser: 'playRiser',
        motif: 'playMotif',
        lightsaberIgnite: 'playLightsaberIgnite',
        lightsaberRetract: 'playLightsaberRetract'
    };

    function stepperHolds() {
        try {
            var overlay = document.querySelector('.text-reveal-container');
            return Boolean(overlay && !overlay.classList.contains('released'));
        } catch {
            return false;
        }
    }

    function isHomeDocument(doc) {
        try {
            var target = doc || document;
            if (!target) return false;
            var hasPreloader = typeof target.getElementById === 'function' && Boolean(target.getElementById('preloader'));
            var hasReveal = typeof target.querySelector === 'function' && Boolean(target.querySelector('.text-reveal-container'));
            return hasPreloader || hasReveal;
        } catch {
            return false;
        }
    }

    function isMac() {
        try {
            var p = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
            return /mac|iphone|ipad/i.test(p);
        } catch {
            return false;
        }
    }

    function soundOn() {
        try {
            return Boolean(
                window.SoundManager &&
                typeof window.SoundManager.getPrefs === 'function' &&
                window.SoundManager.getPrefs().master
            );
        } catch {
            return false;
        }
    }

    function playSound(name) {
        try {
            var sm = window.SoundManager;
            if (!sm || !name) return false;
            var method = SOUND_METHODS[name] || name;
            if (typeof sm[method] !== 'function') return false;
            var args = Array.prototype.slice.call(arguments, 1);
            sm[method].apply(sm, args);
            return true;
        } catch {
            return false;
        }
    }

    function copyFallback(text) {
        var area = null;
        try {
            area = document.createElement('textarea');
            area.value = text;
            area.setAttribute('readonly', '');
            area.style.position = 'fixed';
            area.style.opacity = '0';
            document.body.appendChild(area);
            area.select();
            return Boolean(typeof document.execCommand === 'function' && document.execCommand('copy'));
        } catch {
            return false;
        } finally {
            if (area && area.parentNode) {
                try { area.parentNode.removeChild(area); } catch { /* noop */ }
            }
        }
    }

    function copyText(text) {
        var value = text == null ? '' : String(text);
        try {
            if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                return Promise.resolve(navigator.clipboard.writeText(value)).then(
                    function () { return true; },
                    function () { return copyFallback(value); }
                );
            }
        } catch { /* fall through */ }
        return Promise.resolve(copyFallback(value));
    }

    try {
        window.ShellUtils = {
            stepperHolds: stepperHolds,
            isHomeDocument: isHomeDocument,
            isMac: isMac,
            soundOn: soundOn,
            playSound: playSound,
            copyText: copyText
        };
    } catch { /* noop */ }
})();
