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

    var stack = [];

    function topState() {
        return stack.length ? stack[stack.length - 1] : null;
    }

    // One listener for the whole stack: it always acts on the top dialog, so
    // stacked dialogs trap correctly and a lower close cannot disarm it.
    document.addEventListener('keydown', onKeydown);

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
        var state = topState();
        if (!state) return;
        var dialog = state.dialog;
        if (!dialog || !dialog.isConnected) {
            stack.pop();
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

        // A dialog activates once; re-activating the same element refreshes
        // its options instead of stacking a duplicate entry.
        var existing = -1;
        for (var i = 0; i < stack.length; i++) {
            if (stack[i].dialog === dialogEl) { existing = i; break; }
        }
        if (existing >= 0) {
            if (opts.opener) stack[existing].opener = opts.opener;
            if (typeof opts.onClose === 'function') stack[existing].onClose = opts.onClose;
        } else {
            if (opts.opener) opener = opts.opener;
            stack.push({
                dialog: dialogEl,
                opener: opener,
                onClose: typeof opts.onClose === 'function' ? opts.onClose : null
            });
        }

        if (opts.initialFocus) {
            var target = typeof opts.initialFocus === 'function'
                ? opts.initialFocus(dialogEl)
                : typeof opts.initialFocus === 'string'
                    ? dialogEl.querySelector(opts.initialFocus)
                    : opts.initialFocus;
            if (target) safeFocus(target);
        }
    }

    function deactivate(restoreFocus, dialogEl) {
        var idx = -1;
        if (dialogEl) {
            for (var i = stack.length - 1; i >= 0; i--) {
                if (stack[i].dialog === dialogEl) { idx = i; break; }
            }
            // Another dialog closed while this one is still open: leave the
            // surviving dialog's trap and opener focus untouched.
            if (idx < 0) return;
        } else {
            idx = stack.length - 1;
            if (idx < 0) return;
        }
        var wasTop = (idx === stack.length - 1);
        var entry = stack.splice(idx, 1)[0];
        var opener = entry.opener;
        var top = topState();

        // Only the closing dialog's own exit moves focus: the top entry
        // returns focus to its opener (or into the dialog below); a lower
        // close leaves focus in the survivor untouched.
        if (restoreFocus !== false && wasTop && opener && typeof opener.focus === 'function' && opener.isConnected) {
            safeFocus(opener);
        } else if (wasTop && top && typeof top.dialog.focus === 'function') {
            safeFocus(top.dialog);
        }
    }

    function isActive(dialogEl) {
        var top = topState();
        return Boolean(top && top.dialog === dialogEl);
    }

    window.DialogFocus = {
        activate: activate,
        deactivate: deactivate,
        isActive: isActive
    };
})();
