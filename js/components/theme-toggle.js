/**
 * Theme Toggle Component
 * Provides manual control for toggling between light and dark themes
 * 
 * @file js/components/theme-toggle.js
 * @author Jay Patel
 */

(function () {
'use strict';

/* The saved theme: localStorage first, then the cookie (with migration to
   localStorage). Same rule as js/theme-detection.js and index.html. */
function readStoredTheme() {
    try {
        const stored = window.localStorage.getItem('user-theme-preference');
        if (stored === 'light' || stored === 'dark') {
            return stored;
        }
    } catch (e) {
        if (typeof console !== 'undefined' && console.warn) {
            console.warn('Failed to read theme preference from localStorage:', e);
        }
    }

    try {
        const cookies = document.cookie.split('; ');
        const themeCookie = cookies.find(row => row.startsWith('preferred-theme='));
        if (themeCookie) {
            const theme = themeCookie.split('=')[1];
            if (theme === 'light' || theme === 'dark') {
                try {
                    window.localStorage.setItem('user-theme-preference', theme);
                } catch {
                    // Silent fail for migration
                }
                return theme;
            }
        }
    } catch (e) {
        if (typeof console !== 'undefined' && console.warn) {
            console.warn('Failed to read theme preference from cookie:', e);
        }
    }

    return null;
}

/* On the home page the theme and the js flag are set by the one hashed head
   script (D-81). If that script was blocked (a hash drift, an edge rewrite),
   set both here, late but harmless: the saved theme still applies and the
   consent settings toggle, hidden under .no-js, comes back. Every other page
   loads js/theme-detection.js, so this finds nothing to do there. */
function applyHeadScriptFallback() {
    const root = document.documentElement;
    if (!root.hasAttribute('data-theme')) {
        let theme = readStoredTheme();
        if (!theme) {
            try { theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; } catch { theme = 'light'; }
        }
        root.setAttribute('data-theme', theme);
        root.style.colorScheme = theme;
    }
    if (root.classList.contains('no-js')) {
        root.classList.remove('no-js');
        root.classList.add('js');
    }
}

applyHeadScriptFallback();

// Canonical runtime theme manager shared across all pages
class ThemeManager {
    constructor() {
        this.mediaQuery = window.matchMedia
            ? window.matchMedia('(prefers-color-scheme: dark)')
            : { matches: false };
        this.userPreference = this.getThemePreference();
        this.init();
    }

    init() {
        const initialTheme = this.userPreference || (this.mediaQuery.matches ? 'dark' : 'light');
        this.applyTheme(initialTheme, { animate: false });

        const onSystemChange = (e) => {
            if (!this.userPreference) {
                this.applyTheme(e.matches ? 'dark' : 'light');
            }
        };
        if (this.mediaQuery && typeof this.mediaQuery.addEventListener === 'function') {
            this.mediaQuery.addEventListener('change', onSystemChange);
        } else if (this.mediaQuery && typeof this.mediaQuery.addListener === 'function') {
            this.mediaQuery.addListener(onSystemChange);
        }
    }

    applyTheme(theme, opts = {}) {
        const setDOMTheme = () => {
            document.documentElement.setAttribute('data-theme', theme);
            document.documentElement.style.colorScheme = theme;

            // Dispatch a custom event to notify other components of the theme change
            window.dispatchEvent(new CustomEvent('themechange', {
                detail: { theme }
            }));
        };

        const isNoop = document.documentElement.getAttribute('data-theme') === theme;
        const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const canViewTransition = Boolean(!isNoop && document.startViewTransition && !reduceMotion && opts.animate !== false);

        if (!canViewTransition) {
            setDOMTheme();
            return;
        }

        let origin = opts.origin;
        if (!origin) {
            const toggleBtn = document.querySelector('.theme-toggle');
            if (toggleBtn) {
                const rect = toggleBtn.getBoundingClientRect();
                origin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            } else {
                origin = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
            }
        }

        document.documentElement.classList.add('theme-transitioning');
        const transition = document.startViewTransition(() => {
            setDOMTheme();
        });

        const x = origin.x;
        const y = origin.y;
        const endRadius = Math.hypot(
            Math.max(x, window.innerWidth - x),
            Math.max(y, window.innerHeight - y)
        );

        transition.ready.then(() => {
            document.documentElement.animate(
                {
                    clipPath: [
                        `circle(0px at ${x}px ${y}px)`,
                        `circle(${endRadius}px at ${x}px ${y}px)`
                    ]
                },
                {
                    duration: 450,
                    easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
                    pseudoElement: '::view-transition-new(root)'
                }
            );
        }).catch(() => { });

        if (transition.finished) {
            transition.finished.finally(() => {
                document.documentElement.classList.remove('theme-transitioning');
            });
        } else {
            setTimeout(() => {
                document.documentElement.classList.remove('theme-transitioning');
            }, 500);
        }
    }

    toggleTheme(opts = {}) {
        const currentTheme = this.getCurrentTheme();
        const newTheme = currentTheme === 'dark' ? 'light' : 'dark';

        this.setThemePreference(newTheme);
        this.applyTheme(newTheme, { animate: true, origin: opts.origin });

        return newTheme;
    }

    setThemePreference(theme) {
        if (theme !== 'light' && theme !== 'dark') return;
        this.userPreference = theme;

        // Save to localStorage (primary method)
        try {
            window.localStorage.setItem('user-theme-preference', theme);
        } catch (e) {
            if (typeof console !== 'undefined' && console.warn) {
                console.warn('Failed to save theme preference to localStorage:', e);
            }
        }

        // Save to cookie as fallback for cross-session persistence
        try {
            document.cookie = `preferred-theme=${theme};path=/;max-age=31536000;SameSite=Lax`;
        } catch (e) {
            if (typeof console !== 'undefined' && console.warn) {
                console.warn('Failed to save theme preference to cookie:', e);
            }
        }
    }

    getThemePreference() {
        return readStoredTheme();
    }

    getCurrentTheme() {
        return document.documentElement.getAttribute('data-theme') || this.userPreference || (this.mediaQuery.matches ? 'dark' : 'light');
    }
}

window.themeManager = new ThemeManager();

class ThemeToggle {
    constructor() {
        // Bind handlers
        this.onDocumentClick = this.onDocumentClick.bind(this);
        this.onThemeChange = this.onThemeChange.bind(this);
        this.init();
    }

    init() {
        // Delegate clicks so dynamically-inserted toggles work
        document.addEventListener('click', this.onDocumentClick);

        // Listen for theme changes to update ARIA state
        window.addEventListener('themechange', this.onThemeChange);

        // Initialize state without startup animation and notify listeners
        window.themeManager.applyTheme(window.themeManager.getCurrentTheme(), { animate: false });
    }

    onDocumentClick(e) {
        const btn = e.target.closest && e.target.closest('.theme-toggle');
        if (!btn) return;
        e.preventDefault();

        // Calculate click/tap coordinates, or use button center for keyboard triggers
        let origin = null;
        if (typeof e.clientX === 'number' && typeof e.clientY === 'number' && (e.clientX !== 0 || e.clientY !== 0)) {
            origin = { x: e.clientX, y: e.clientY };
        } else {
            const rect = btn.getBoundingClientRect();
            origin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        }
        
        // Toggle theme with origin
        const newTheme = window.themeManager.toggleTheme({ origin });
        
        // Play lightsaber sound effect
        if (window.SoundManager) {
            if (newTheme === 'dark') {
                // Switching to dark mode - ignite the saber
                window.SoundManager.playLightsaberIgnite();
            } else {
                // Switching to light mode - retract the saber
                window.SoundManager.playLightsaberRetract();
            }
        }
    }

    onThemeChange(e) {
        const theme = (e && e.detail && e.detail.theme) || window.themeManager.getCurrentTheme();
        const toggles = Array.from(document.querySelectorAll('.theme-toggle'));
        toggles.forEach(btn => btn.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false'));
    }
}

document.addEventListener('DOMContentLoaded', () => {
    window.themeToggleComponent = new ThemeToggle();
});

})();
