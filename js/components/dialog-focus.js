/**
 * Shared Dialog Keyboard and Focus Helper.
 *
 * Centralizes modal focus capture, Tab / Shift+Tab focus trapping across
 * visible enabled descendants, Escape dismissal, and opener focus return
 * without intercepting Enter or Space on native controls.
 *
 * Usage:
 *   window.DialogFocus.activate(dialogEl, { onClose: closeFn });
 *   window.DialogFocus.deactivate(true);  // restore opener focus
 *   window.DialogFocus.deactivate(false); // skip focus restore (e.g. navigation)
 *
 * @file js/components/dialog-focus.js
 */
(function () {
    'use strict';

    if (window.DialogFocus) return;

    var FOCUSABLE_SELECTOR = [
        'a[href]',
        'area[href]',
        'button:not([disabled])',
        'input:not([disabled]):not([type="hidden"])',
        'select:not([disabled])',
        'textarea:not([disabled])',
        'iframe',
        'object',
        'embed',
        '[contenteditable="true"]',
        '[contenteditable=""]',
        '[tabindex]:not([tabindex="-1"])'
    ].join(',');

    var state = null;

    function isVisible(el, boundary) {
        if (!el || !el.isConnected) return false;
        if (el.disabled || el.hasAttribute('disabled')) return false;
        if (typeof el.tabIndex === 'number' && el.tabIndex < 0) return false;
        if (el.closest && el.closest('[hidden], [inert]')) return false;

        var node = el;
        while (node && node.nodeType === 1) {
            if (node.hidden) return false;
            try {
                var style = window.getComputedStyle(node);
                if (style && (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse')) {
                    return false;
                }
            } catch { /* ignore style errors in minimal DOMs */ }
            if (node === boundary) break;
            node = node.parentElement;
        }
        return true;
    }

    function getFocusable(container) {
        if (!container || typeof container.querySelectorAll !== 'function') return [];
        var nodes = container.querySelectorAll(FOCUSABLE_SELECTOR);
        var out = [];
        for (var i = 0; i < nodes.length; i++) {
            if (isVisible(nodes[i], container)) out.push(nodes[i]);
        }
        return out;
    }

    function safeFocus(el) {
        if (!el || typeof el.focus !== 'function' || !el.isConnected) return;
        try {
            el.focus({ preventScroll: true });
        } catch {
            try { el.focus(); } catch { /* noop */ }
        }
    }

    function onKeydown(e) {
        if (!state) return;
        var dialog = state.dialog;
        if (!dialog || !dialog.isConnected) {
            deactivate(false);
            return;
        }

        if (e.key === 'Escape') {
            e.preventDefault();
            if (typeof state.onClose === 'function') state.onClose();
            return;
        }

        if (e.key === 'Tab') {
            var focusables = getFocusable(dialog);
            if (!focusables.length) {
                e.preventDefault();
                return;
            }
            var first = focusables[0];
            var last = focusables[focusables.length - 1];
            var current = document.activeElement;
            var inside = current && dialog.contains(current);

            if (focusables.length === 1) {
                e.preventDefault();
                safeFocus(first);
                return;
            }

            if (e.shiftKey) {
                if (!inside || current === first) {
                    e.preventDefault();
                    safeFocus(last);
                }
            } else if (!inside || current === last) {
                e.preventDefault();
                safeFocus(first);
            }
        }
    }

    function activate(dialogEl, options) {
        if (!dialogEl) return;
        var opts = options || {};
        var currentActive = document.activeElement;
        var opener = currentActive;

        // If replacing or reopening an already-active dialog, remove the old
        // listener so it cannot leak, and preserve the original opener when
        // focus was inside (or dropped by removing) the previous dialog.
        if (state) {
            var prevDialog = state.dialog;
            var prevOpener = state.opener;
            document.removeEventListener('keydown', onKeydown);
            var lostToPrev = !currentActive ||
                currentActive === document.body ||
                !currentActive.isConnected ||
                (prevDialog && (!prevDialog.isConnected || prevDialog.contains(currentActive)));
            if (lostToPrev && prevOpener && prevOpener.isConnected) {
                opener = prevOpener;
            }
        }

        if (opts.opener) opener = opts.opener;

        state = {
            dialog: dialogEl,
            opener: opener,
            onClose: typeof opts.onClose === 'function' ? opts.onClose : null
        };

        document.addEventListener('keydown', onKeydown);

        if (opts.initialFocus) {
            var target = typeof opts.initialFocus === 'function'
                ? opts.initialFocus(dialogEl)
                : typeof opts.initialFocus === 'string'
                    ? dialogEl.querySelector(opts.initialFocus)
                    : opts.initialFocus;
            if (target) safeFocus(target);
        }
    }

    function deactivate(restoreFocus) {
        if (!state) return;
        var opener = state.opener;
        document.removeEventListener('keydown', onKeydown);
        state = null;

        if (restoreFocus !== false && opener && typeof opener.focus === 'function' && opener.isConnected) {
            safeFocus(opener);
        }
    }

    window.DialogFocus = {
        activate: activate,
        deactivate: deactivate
    };
})();
