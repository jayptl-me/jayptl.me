/**
 * Jay Patel Portfolio - Main JavaScript
 * Core functionality and component initialization
 * 
 * @file js/main.js
 * @author Jay Patel
 */

(function () {
'use strict';

// Theme management is owned by js/components/theme-toggle.js

// Navigation Management - REMOVED (no navigation in current HTML)

// Animation handled by components/scroll-reveal.js; removing duplicate logic

// Form Management - REMOVED (no forms in current HTML)

// Analytics utility functions - REMOVED (no GA setup)

// Initialize everything when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {

    // Hide/Show glass navbar based on scroll direction after reveal is released
    const glassNav = document.getElementById('glassNav');
    if (glassNav) {
        let lastY = window.scrollY;

        const onScroll = () => {
            const y = window.scrollY;
            const goingDown = y > lastY + 2; // small threshold
            const goingUp = y < lastY - 2;
            lastY = y;

            // Mobile sheet stays put while open; never auto-hide under the drawer.
            const isMobile = (() => {
                try {
                    return window.matchMedia && window.matchMedia('(max-width: 860px)').matches;
                } catch { return false; }
            })();
            if (isMobile && (glassNav.classList.contains('open') || glassNav.classList.contains('is-closing'))) {
                lastY = y;
                return;
            }

            // Only control visibility when reveal overlay is released.
            // Mobile mirrors desktop: visible on open, then same hide/show after release.
            const overlayReleased = document.querySelector('.text-reveal-container')?.classList.contains('released');
            if (overlayReleased) {
                if (goingDown) {
                    if (window.setNavbarAccessibility) {
                        window.setNavbarAccessibility(glassNav, true);
                    } else {
                        glassNav.classList.add('visible');
                    }
                } else if (goingUp) {
                    if (window.setNavbarAccessibility) {
                        window.setNavbarAccessibility(glassNav, false);
                    } else {
                        glassNav.classList.remove('visible');
                    }
                }
            }
        };

        let ticking = false;
        window.addEventListener('scroll', () => {
            if (!ticking) {
                window.requestAnimationFrame(() => {
                    onScroll();
                    ticking = false;
                });
                ticking = true;
            }
        }, { passive: true });
    }
});

// Handle page visibility changes
// Keep minimal visibility handlers if needed later

})();
