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
        const navLinks = Array.from(glassNav.querySelectorAll('.nav-link[href^="#"]'));
        const sections = navLinks
            .map(a => document.querySelector(a.getAttribute('href')))
            .filter(Boolean);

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

        const setActiveLink = () => {
            // Only when overlay released
            const overlayReleased = document.querySelector('.text-reveal-container')?.classList.contains('released');
            if (!overlayReleased) return;
            const y = window.scrollY + 80; // offset for fixed nav height
            let active = null;
            for (const sec of sections) {
                const rect = sec.getBoundingClientRect();
                const top = rect.top + window.scrollY;
                if (y >= top) active = sec;
            }
            navLinks.forEach(a => a.classList.toggle('active', active && a.getAttribute('href') === '#' + active.id));
        };

        // Single scroll event listener for both handlers
        let ticking = false;
        window.addEventListener('scroll', () => {
            if (!ticking) {
                window.requestAnimationFrame(() => {
                    onScroll();
                    setActiveLink();
                    ticking = false;
                });
                ticking = true;
            }
        }, { passive: true });

        // Anchor click behavior: wait for overlay release, then smooth scroll
        navLinks.forEach(link => {
            link.addEventListener('click', (e) => {
                const targetId = link.getAttribute('href').slice(1);
                const target = document.getElementById(targetId);
                if (!target) return;
                const overlay = document.querySelector('.text-reveal-container');
                const released = overlay?.classList.contains('released');
                // If no overlay exists, scroll immediately
                if (!overlay) {
                    e.preventDefault();
                    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    return;
                }
                if (!released) {
                    e.preventDefault();
                    const comp = window.scrollRevealComponent;
                    if (comp && typeof comp.releaseToTarget === 'function') {
                        comp.releaseToTarget(target);
                    } else {
                        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }
                } else {
                    // Overlay already released
                    e.preventDefault();
                    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
            });
        });
    }
});

// Handle page visibility changes
// Keep minimal visibility handlers if needed later

})();
