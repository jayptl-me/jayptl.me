
/**
 * Reusable Navbar Component - Dynamic Island Architecture
 * Injects a universal floating island navbar with:
 * - Pod 1: Identity with profile avatar & live availability status indicator
 * - Pod 2: Desktop navigation rail with rich "Projects" case-study dropdown, direct links, and "More" dropdown
 *           plus the GooeyNav hover/active pill effect (js/components/gooey-nav.js, lazy-loaded)
 * - Pod 3: Command Deck chip, Talk Chip ("Book 15 min" + copy email), inline Lightsaber theme toggle,
 *           responsive Dynamic Island toggle
 * - Mobile Dynamic Island Morph: Top capsule fluidly expands into an interactive mini-hub with touch-driven
 *   Gooey metaball rail, featured work, and quick resources with zero background clipping.
 *
 * Fully supports dual design systems:
 * - Dark Mode: Liquid Glass with turquoise ramp (#00b8cc), deep blur, specular rim reflections
 * - Light Mode: Soft Calm Clay Light Play UI with skeuomorphic blue ramp (#2196f3), inner bevels, diffused dual shadows
 *
 * @file js/components/navbar.js
 */

(function () {
    'use strict';
  function buildNavHTML() {
    // Canonical clean URLs (matching server redirects and routes)
    const homeHref = '/';
    const projectsHref = '/projects';
    const aboutHref = '/about';
    const resumeHref = '/resume';
    const privacyHref = '/privacy';
    const designSystemHref = '/design-system';

    // Featured case study routes
    const avizHref = '/projects/aviz-health';
    const swalookHref = '/projects/swalook';
    const vinitiniHref = '/projects/vini-tini';
    const genuinestHref = '/projects/genuinest';

    const githubHref = 'https://github.com/jayptl-me';
    const linkedinHref = 'https://www.linkedin.com/in/jayptl-rq/';
    const email = 'hello@jayptl.me';
    const bookHref = '/book';
    const contactHref = '/contact';
    // 96px: sharp at 2.8x for the 34px slot; the 512px file was about 200 KB on every page.
    const avatarSrc = '/assets/logo-96.png';

    return `
      <header id="glassNav" class="glass-nav" aria-label="Primary Navigation" role="banner">
        <!-- Backdrop Scrim Overlay for mobile island expansion -->
        <div class="mobile-overlay" id="mobileOverlay" aria-hidden="true"></div>

        <div class="nav-island-container" id="navIslandContainer">
          <nav class="glass-nav-inner" role="navigation" aria-label="Primary">
            
            <!-- Left Pod: Identity & Live Status -->
            <a href="${homeHref}" id="glassNavBrand" class="nav-identity" tabindex="0">
              <div class="nav-avatar-wrap">
                <img src="${avatarSrc}" alt="" class="nav-avatar" width="34" height="34" loading="eager" />
                <span class="nav-status-dot" title="Available for work" aria-hidden="true"></span>
              </div>
              <div class="nav-identity-copy">
                <span class="nav-brand-name">Jay Patel</span>
                <span class="nav-brand-role">Software Engineer</span><span class="sr-only">, Home</span>
              </div>
            </a>

            <!-- Center Pod: Desktop Navigation Rail -->
            <div class="nav-rail">
              <!-- Projects Dropdown -->
              <div class="nav-dropdown" id="projectsDropdown">
                <button class="nav-link nav-rail-link nav-dropdown-toggle" type="button" aria-expanded="false" aria-controls="projectsMenu">
                  <span class="nav-text">Projects</span>
                  <svg class="dropdown-chevron" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">
                    <path d="M2.5 4.5L6 8L9.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
                  </svg>
                </button>
                <div class="dropdown-menu dropdown-menu--wide" id="projectsMenu">
                  <div class="dropdown-header">
                    <span class="dropdown-header-title">Selected Case Studies</span>
                  </div>
                  <div class="dropdown-grid">
                    <a href="${avizHref}" class="dropdown-card">
                      <div class="dropdown-card-icon aviz-icon">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
                      </div>
                      <div class="dropdown-card-info">
                        <div class="dropdown-card-title">Aviz Health</div>
                        <div class="dropdown-card-desc">Clinical AI engine</div>
                      </div>
                    </a>

                    <a href="${swalookHref}" class="dropdown-card">
                      <div class="dropdown-card-icon swalook-icon">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>
                      </div>
                      <div class="dropdown-card-info">
                        <div class="dropdown-card-title">Swalook CRM</div>
                        <div class="dropdown-card-desc">Enterprise salon SaaS</div>
                      </div>
                    </a>

                    <a href="${vinitiniHref}" class="dropdown-card">
                      <div class="dropdown-card-icon vinitini-icon">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>
                      </div>
                      <div class="dropdown-card-info">
                        <div class="dropdown-card-title">Vini-Tini</div>
                        <div class="dropdown-card-desc">Small language models</div>
                      </div>
                    </a>

                    <a href="${genuinestHref}" class="dropdown-card">
                      <div class="dropdown-card-icon genuinest-icon">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m4.93 4.93 4.24 4.24"/><path d="m14.83 9.17 4.24-4.24"/><path d="m14.83 14.83 4.24 4.24"/><path d="m9.17 14.83-4.24 4.24"/></svg>
                      </div>
                      <div class="dropdown-card-info">
                        <div class="dropdown-card-title">Genuinest</div>
                        <div class="dropdown-card-desc">Community commerce</div>
                      </div>
                    </a>
                  </div>
                  <div class="dropdown-footer">
                    <a href="${projectsHref}" class="dropdown-footer-link">
                      <span>Explore all 10+ projects</span>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
                    </a>
                  </div>
                </div>
              </div>

              <!-- Direct Nav Links -->
              <a href="${aboutHref}" class="nav-link nav-rail-link"><span class="nav-text">About</span></a>
              <a href="${resumeHref}" class="nav-link nav-rail-link"><span class="nav-text">Resume</span></a>

              <!-- More Dropdown -->
              <div class="nav-dropdown" id="moreDropdown">
                <button class="nav-link nav-rail-link nav-dropdown-toggle" type="button" aria-expanded="false" aria-controls="moreMenu">
                  <span class="nav-text">More</span>
                  <svg class="dropdown-chevron" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">
                    <path d="M2.5 4.5L6 8L9.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
                  </svg>
                </button>
                <div class="dropdown-menu" id="moreMenu">
                  <a href="/now" class="dropdown-item">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
                    <span>Now</span>
                  </a>
                  <a href="/uses" class="dropdown-item">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>
                    <span>Uses</span>
                  </a>
                  <a href="/ai" class="dropdown-item">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/></svg>
                    <span>AI</span>
                  </a>
                  <a href="/colophon" class="dropdown-item">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19V5a2 2 0 0 1 2-2h12v18H6a2 2 0 0 1-2-2zM8 7h6M8 11h6"/></svg>
                    <span>Colophon</span>
                  </a>
                  <a href="/changelog" class="dropdown-item">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12h4l3-8 4 16 3-8h4"/></svg>
                    <span>Changelog</span>
                  </a>
                  <a href="/contact" class="dropdown-item">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/></svg>
                    <span>Contact</span>
                  </a>
                  <a href="/book" class="dropdown-item">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M8 2v4M16 2v4M3 10h18"/></svg>
                    <span>Book a call</span>
                  </a>
                  <div class="dropdown-divider"></div>
                  <a href="${designSystemHref}" class="dropdown-item">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="4"/></svg>
                    <span>Design System</span>
                  </a>
                  <a href="${privacyHref}" class="dropdown-item">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                    <span>Privacy Policy</span>
                  </a>
                  <button type="button" class="dropdown-item dropdown-switch" role="switch" aria-checked="false" data-motion-switch>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12h4M17 12h4M9 12h6"/><circle cx="12" cy="12" r="9"/></svg>
                    <span>Reduce motion</span>
                    <span class="dropdown-switch-state" aria-hidden="true">Off</span>
                  </button>
                  <div class="dropdown-divider"></div>
                  <a href="${githubHref}" target="_blank" rel="noopener noreferrer" class="dropdown-item">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"/></svg>
                    <span>GitHub</span>
                  </a>
                  <a href="${linkedinHref}" target="_blank" rel="noopener noreferrer" class="dropdown-item">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z"/><rect x="2" y="9" width="4" height="12"/><circle cx="4" cy="4" r="2"/></svg>
                    <span>LinkedIn</span>
                  </a>
                </div>
              </div>
            </div>

            <!-- Right Pod: Quick Actions & Controls -->
            <div class="nav-controls">
              <button class="nav-deck-chip" type="button" data-deck-open aria-haspopup="dialog" aria-expanded="false" aria-controls="commandDeck">
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 16l4.5 4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
                <span class="sr-only">Open command deck</span>
                <span class="kbd nav-deck-keys" aria-hidden="true"></span>
              </button>

              <div class="talk-chip talk-chip--nav">
                <a href="${bookHref}" class="nav-cta-btn talk-chip-book-nav">
                  <span>Book 15 min</span><span class="sr-only"> call with Jay</span>
                </a>
                <button class="talk-chip-copy" type="button" data-copy="${email}" aria-label="Copy email ${email}">
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="2.5" y="5" width="19" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M3 7l9 6 9-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
                </button>
              </div>

              <button class="theme-toggle" id="themeToggle" aria-label="Toggle dark/light mode" tabindex="0">
                <svg class="lightsaber" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 24" aria-hidden="true" focusable="false">
                  <rect x="2" y="10" width="16" height="4" rx="1" fill="currentColor"/>
                  <rect x="18" y="9" width="6" height="6" rx="1" fill="currentColor" opacity="0.6"/>
                  <rect class="lightsaber-glow" x="24" y="9" width="36" height="6" rx="3"/>
                  <rect class="lightsaber-blade" x="24" y="10" width="36" height="4" rx="2"/>
                </svg>
              </button>

              <button class="nav-toggle" id="navToggle" aria-label="Toggle navigation" aria-expanded="false" aria-controls="islandExpandedContent">
                <span class="nav-toggle-bar"></span>
                <span class="nav-toggle-bar"></span>
                <span class="nav-toggle-bar"></span>
              </button>
            </div>

          </nav>

          <!-- Mobile Dynamic Island Expanded Body -->
          <div class="island-expanded-content" id="islandExpandedContent" aria-hidden="true" inert>
            <!-- Mobile Touch-Driven Gooey Rail -->
            <div class="mobile-gooey-rail-wrap">
              <nav class="mobile-gooey-rail" aria-label="Mobile Navigation">
                <a href="${homeHref}" class="nav-link mobile-rail-link"><span class="nav-text">Home</span></a>
                <a href="${projectsHref}" class="nav-link mobile-rail-link"><span class="nav-text">Projects</span></a>
                <a href="${aboutHref}" class="nav-link mobile-rail-link"><span class="nav-text">About</span></a>
                <a href="${resumeHref}" class="nav-link mobile-rail-link"><span class="nav-text">Resume</span></a>
                <a href="${contactHref}" class="nav-link mobile-rail-link"><span class="nav-text">Contact</span></a>
              </nav>
            </div>

            <!-- Scrollable Inner Viewport -->
            <div class="island-scroll-body" id="islandScrollBody">
              <div class="mobile-section-label">Featured Work</div>
              <div class="mobile-grid">
                <a href="${avizHref}" class="mobile-card">
                  <div class="mobile-card-icon aviz-icon">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
                  </div>
                  <div class="mobile-card-content">
                    <div class="mobile-card-title">Aviz Health</div>
                    <div class="mobile-card-desc">Clinical AI Engine</div>
                  </div>
                </a>

                <a href="${swalookHref}" class="mobile-card">
                  <div class="mobile-card-icon swalook-icon">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>
                  </div>
                  <div class="mobile-card-content">
                    <div class="mobile-card-title">Swalook CRM</div>
                    <div class="mobile-card-desc">Enterprise SaaS</div>
                  </div>
                </a>

                <a href="${vinitiniHref}" class="mobile-card">
                  <div class="mobile-card-icon vinitini-icon">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>
                  </div>
                  <div class="mobile-card-content">
                    <div class="mobile-card-title">Vini-Tini</div>
                    <div class="mobile-card-desc">Small Language Models</div>
                  </div>
                </a>

                <a href="${genuinestHref}" class="mobile-card">
                  <div class="mobile-card-icon genuinest-icon">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m4.93 4.93 4.24 4.24"/><path d="m14.83 9.17 4.24-4.24"/><path d="m14.83 14.83 4.24 4.24"/><path d="m9.17 14.83-4.24 4.24"/></svg>
                  </div>
                  <div class="mobile-card-content">
                    <div class="mobile-card-title">Genuinest</div>
                    <div class="mobile-card-desc">Community Commerce</div>
                  </div>
                </a>
              </div>

              <a href="${projectsHref}" class="mobile-all-projects">
                <span>Explore all 31 projects</span>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
              </a>

              <div class="mobile-section-label">Connect & Resources</div>
              <div class="mobile-social-row">
                <a href="${githubHref}" target="_blank" rel="noopener noreferrer" class="mobile-social-pill">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"/></svg>
                  <span>GitHub</span>
                </a>
                <a href="${linkedinHref}" target="_blank" rel="noopener noreferrer" class="mobile-social-pill">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z"/><rect x="2" y="9" width="4" height="12"/><circle cx="4" cy="4" r="2"/></svg>
                  <span>LinkedIn</span>
                </a>
                <a href="${designSystemHref}" class="mobile-social-pill">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 10 10 0 0 0 0-20"/><path d="M2 12h20"/></svg>
                  <span>Design System</span>
                </a>
                <a href="${privacyHref}" class="mobile-social-pill">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                  <span>Privacy</span>
                </a>
                <a href="${bookHref}" class="mobile-social-pill highlight">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M8 2v4M16 2v4M3 10h18"/></svg>
                  <span>Book 15 min</span>
                </a>
                <button type="button" class="mobile-social-pill" data-copy="${email}" aria-label="Copy email ${email}">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>
                  <span>Copy email</span>
                </button>
                <button type="button" class="mobile-social-pill" role="switch" aria-checked="false" data-motion-switch>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12h4M17 12h4M9 12h6"/><circle cx="12" cy="12" r="9"/></svg>
                  <span>Reduce motion</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- SVG Alpha-Threshold Filter for Gooey Effect (Natively 100% Transparent, zero black artifacts) -->
        <svg class="gooey-svg-filter" aria-hidden="true" style="position: absolute; width: 0; height: 0; pointer-events: none; overflow: hidden;">
          <defs>
            <filter id="gooeyNavFilter" x="-60%" y="-100%" width="220%" height="300%" color-interpolation-filters="sRGB">
              <feGaussianBlur in="SourceGraphic" stdDeviation="5" result="blur" />
              <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 19 -8" result="goo" />
              <feComposite in="SourceGraphic" in2="goo" operator="atop" />
            </filter>
          </defs>
        </svg>
      </header>
    `;
  }

  // Accessibility management for navbar visibility (called by scroll-reveal.js and overlay lifecycle)
  /**
   * Loads the GooeyNav effect (hover/active pill + bubble particles) for the
   * nav rails. Lazy and non-blocking: the effect script is only fetched
   * once the navbar has been injected, and failures degrade silently to the
   * plain rail.
   */
  function loadGooeyEffect() {
    if (document.getElementById('gooeyNavScript')) {
      if (window.initGooeyNav) {
        const nav = document.getElementById('glassNav');
        if (nav) window.initGooeyNav(nav);
      }
      return;
    }
    const script = document.createElement('script');
    script.id = 'gooeyNavScript';
    script.src = '/js/components/gooey-nav.js';
    script.defer = true;
    script.onerror = function () { script.remove(); };
    document.head.appendChild(script);
  }

  function focusSkipTarget(target) {
    if (!target) return;
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    try { target.focus({ preventScroll: true }); } catch { }
  }

  // Keyboard-only "Skip to content" link, shown on focus. Resolves <main>
  // at click time because the page router swaps it between pages.
  function insertSkipLink() {
    if (document.getElementById('skipToContent')) return;
    const link = document.createElement('a');
    link.id = 'skipToContent';
    link.className = 'skip-link';
    link.href = '#main-content';
    link.textContent = 'Skip to content';
    link.addEventListener('click', (e) => {
      const main = document.getElementById('main-content') || document.querySelector('main');
      if (!main) return;
      e.preventDefault();
      const overlay = document.querySelector('.text-reveal-container');
      if (overlay && !overlay.classList.contains('released')) {
        const target = document.getElementById('intro') || main;
        const comp = window.scrollRevealComponent;
        if (comp && typeof comp.releaseToTarget === 'function') {
          let focused = false;
          const onReleased = () => {
            if (focused) return;
            focused = true;
            focusSkipTarget(target);
          };
          comp.releaseToTarget(target, { onComplete: onReleased });
          if (overlay.classList.contains('released')) {
            onReleased();
          } else if (typeof MutationObserver === 'function') {
            const mo = new MutationObserver(() => {
              if (overlay.classList.contains('released')) {
                mo.disconnect();
                onReleased();
              }
            });
            mo.observe(overlay, { attributes: true, attributeFilter: ['class'] });
          }
          return;
        }
      }
      focusSkipTarget(main);
      main.scrollIntoView({ block: 'start' });
    });
    document.body.insertAdjacentElement('afterbegin', link);
  }

  function setNavbarAccessibility(nav, visible) {
    if (!nav) return;
    if (visible) {
      nav.classList.add('visible');
      nav.removeAttribute('aria-hidden');
      try { nav.inert = false; } catch { }
    } else {
      nav.classList.remove('visible');
      nav.setAttribute('aria-hidden', 'true');
      try { nav.inert = true; } catch { }

      // If focus is within the navbar when hiding, move it to body to avoid invisible focus trap
      if (nav.contains(document.activeElement)) {
        try { document.activeElement.blur(); } catch { }
      }
    }
  }

  function insertNav() {
    // If a glassNav already exists, replace it for consistency
    const existing = document.getElementById("glassNav");
    const html = buildNavHTML();

    if (existing) {
      existing.outerHTML = html;
    } else {
      document.body.insertAdjacentHTML("afterbegin", html);
    }

    const nav = document.getElementById("glassNav");
    if (!nav) return;
    if (window.Gel) window.Gel.scan(nav);
    insertSkipLink();

    // Command Deck chip shows the platform's shortcut.
    const deckChip = nav.querySelector('.nav-deck-chip');
    const deckKeys = nav.querySelector('.nav-deck-keys');
    if (deckKeys || deckChip) {
      const mac = /mac|iphone|ipad/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '');
      if (deckKeys) deckKeys.textContent = mac ? '\u2318K' : 'Ctrl K';
      if (deckChip) deckChip.setAttribute('aria-keyshortcuts', mac ? 'Meta+K' : 'Control+K');
    }

    // 1. Setup Dynamic Island mobile toggle
    const toggle = document.getElementById("navToggle");
    const expandedContent = document.getElementById("islandExpandedContent");
    const overlay = document.getElementById("mobileOverlay");

    if (toggle && expandedContent) {
      try { expandedContent.inert = true; } catch { }
      const onEsc = (e) => {
        if (e.key === 'Escape') {
          setOpen(false);
          setTimeout(() => toggle.focus({ preventScroll: true }), 0);
        }
      };

      let closeTimer = null;

      // While the island is open, the page behind the scrim is inert so
      // Tab stays inside the island. Only elements marked here are restored.
      const setPageInert = (on) => {
        if (on) {
          Array.from(document.body.children).forEach((el) => {
            if (el === nav || el.inert || /^(SCRIPT|STYLE|LINK|TEMPLATE)$/.test(el.tagName)) return;
            try { el.inert = true; } catch { }
            el.setAttribute('data-nav-inert', '');
          });
        } else {
          document.querySelectorAll('[data-nav-inert]').forEach((el) => {
            try { el.inert = false; } catch { }
            el.removeAttribute('data-nav-inert');
          });
        }
      };

      const setOpen = (open) => {
        if (closeTimer) {
          clearTimeout(closeTimer);
          closeTimer = null;
        }

        if (open) {
          nav.classList.remove('is-closing');
          nav.classList.add('open', 'visible');
          nav.removeAttribute('aria-hidden');
          try { nav.inert = false; } catch { }
          expandedContent.setAttribute('aria-hidden', 'false');
          try { expandedContent.inert = false; } catch { }
          toggle.setAttribute('aria-expanded', 'true');
          toggle.setAttribute('aria-label', 'Close menu');
          document.body.classList.add('no-scroll', 'nav-open');
          setPageInert(true);

          document.addEventListener('keydown', onEsc);
          // Re-measure gooey pill after island expansion transition begins & finishes
          requestAnimationFrame(() => {
            if (window.repositionGooeyNav) window.repositionGooeyNav();
          });
          setTimeout(() => {
            if (window.repositionGooeyNav) window.repositionGooeyNav();
          }, 80);
          setTimeout(() => {
            if (window.repositionGooeyNav) window.repositionGooeyNav();
          }, 240);
          setTimeout(() => {
            if (window.repositionGooeyNav) window.repositionGooeyNav();
          }, 360);

          const firstFocusable = expandedContent.querySelector('a, button, [tabindex]:not([tabindex="-1"])');
          if (firstFocusable) {
            setTimeout(() => firstFocusable.focus({ preventScroll: true }), 100);
          }
        } else {
          setPageInert(false);
          if (expandedContent.contains(document.activeElement)) {
            try { toggle.focus({ preventScroll: true }); } catch { }
          }
          document.removeEventListener('keydown', onEsc);

          nav.classList.remove('open');
          nav.classList.add('is-closing');
          expandedContent.setAttribute('aria-hidden', 'true');
          try { expandedContent.inert = true; } catch { }
          toggle.setAttribute('aria-expanded', 'false');
          toggle.setAttribute('aria-label', 'Open menu');

          closeTimer = setTimeout(() => {
            nav.classList.remove('is-closing');
            document.body.classList.remove('no-scroll', 'nav-open');
            // Restore desktop-like visibility: setOpen(true) forces
            // `visible`, so without this the bar stays stuck visible on
            // the unreleased hero stepper. Ground truth: hidden while
            // the stepper is unreleased, visible once released (or when
            // no stepper exists on the page).
            const ov = document.querySelector('.text-reveal-container');
            setNavbarAccessibility(nav, !ov || ov.classList.contains('released'));
            closeTimer = null;
          }, 280);
        }
      };

      toggle.addEventListener("click", () => {
        if (nav.classList.contains('is-closing')) return;
        const willOpen = !nav.classList.contains('open');
        setOpen(willOpen);
      });

      toggle.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          if (nav.classList.contains('is-closing')) return;
          const willOpen = !nav.classList.contains('open');
          setOpen(willOpen);
        }
      });

      if (overlay) {
        overlay.addEventListener("click", () => setOpen(false));
      }

      // Close when clicking the outer header padding or overlay backdrop
      nav.addEventListener("click", (e) => {
        if ((nav.classList.contains("open") || nav.classList.contains("is-closing")) && (e.target === nav || e.target === overlay)) {
          setOpen(false);
        }
      });

      // Close when clicking the identity brand while menu is open
      const brand = document.getElementById("glassNavBrand");
      if (brand) {
        brand.addEventListener("click", () => {
          if (nav.classList.contains("open") || nav.classList.contains("is-closing")) {
            setOpen(false);
          }
        });
      }

      expandedContent.querySelectorAll('a').forEach((link) => {
        link.addEventListener('click', () => {
          setOpen(false);
          setTimeout(() => toggle.focus({ preventScroll: true }), 0);
        });
      });

      const onResize = () => {
        if (window.innerWidth > 860 && (nav.classList.contains('open') || nav.classList.contains('is-closing'))) {
          setOpen(false);
        }
        if (window.repositionGooeyNav) {
          window.repositionGooeyNav();
        }
      };
      window.addEventListener('resize', onResize, { passive: true });
      window.addEventListener('orientationchange', onResize, { passive: true });

      // The audio panel is portalled onto body. Release the mobile island's
      // inert background first, so its modal can take ownership and focus.
      window.addEventListener('nav:popover-open', (e) => {
        if (e.detail && e.detail.source === 'audio' && nav.classList.contains('open')) setOpen(false);
      });

      const onNavigate = () => setOpen(false);
      window.addEventListener('hashchange', onNavigate);
      window.addEventListener('popstate', onNavigate);
    }

    // 2. Desktop dropdowns (Projects & More), disclosure pattern:
    // - Mouse: calm hover intent, opens after a 150ms rest, closes 300ms
    //   after the pointer leaves. Moving to the other menu while one is
    //   open switches straight away.
    // - Click/tap/keyboard: toggles. A click on a hover-opened menu keeps
    //   it open instead of closing it under the pointer.
    // - Light dismiss: outside click, Escape, focus leaving the menu,
    //   picking a link, a router page swap, or about a screen of scrolling.
    // - Only one popover at a time across the nav and the sound panel,
    //   coordinated through the `nav:popover-open` event.
    const HOVER_OPEN_DELAY = 150;
    const HOVER_CLOSE_DELAY = 300;
    const dropdowns = Array.from(nav.querySelectorAll('.nav-dropdown'));
    const finePointer = window.matchMedia ? window.matchMedia('(hover: hover) and (pointer: fine)') : null;
    const ddState = new Map();
    let scrollAnchor = null;

    const menuLinks = (dd) => Array.from(dd.querySelectorAll('.dropdown-menu a[href], .dropdown-menu [data-motion-switch]'));

    const onScrollWhileOpen = () => {
      if (scrollAnchor === null) return;
      if (Math.abs(window.scrollY - scrollAnchor) > window.innerHeight) closeAllDropdowns();
    };

    const clearTimers = (st) => {
      if (st.openTimer) { clearTimeout(st.openTimer); st.openTimer = null; }
      if (st.closeTimer) { clearTimeout(st.closeTimer); st.closeTimer = null; }
    };

    function closeDropdown(dd) {
      const st = ddState.get(dd);
      if (!st) return;
      clearTimers(st);
      if (!dd.classList.contains('open')) return;
      const active = document.activeElement;
      const focusInMenu = dd.contains(active) && active !== st.btn;
      dd.classList.remove('open');
      st.btn.setAttribute('aria-expanded', 'false');
      st.openedBy = null;
      // Never leave focus on a link inside the now hidden menu.
      if (focusInMenu) {
        try { st.btn.focus({ preventScroll: true }); } catch { }
      }
      if (!dropdowns.some((d) => d.classList.contains('open'))) {
        scrollAnchor = null;
        window.removeEventListener('scroll', onScrollWhileOpen);
      }
    }

    function closeAllDropdowns() {
      dropdowns.forEach((dd) => closeDropdown(dd));
    }

    function openDropdown(dd, openedBy) {
      const st = ddState.get(dd);
      if (!st) return;
      clearTimers(st);
      dropdowns.forEach((other) => { if (other !== dd) closeDropdown(other); });
      st.openedBy = openedBy;
      if (dd.classList.contains('open')) return;
      dd.classList.add('open');
      st.btn.setAttribute('aria-expanded', 'true');
      try {
        window.dispatchEvent(new CustomEvent('nav:popover-open', { detail: { source: 'nav' } }));
      } catch { }
      if (scrollAnchor === null) {
        scrollAnchor = window.scrollY;
        window.addEventListener('scroll', onScrollWhileOpen, { passive: true });
      }
    }

    dropdowns.forEach((dd) => {
      const btn = dd.querySelector('.nav-dropdown-toggle');
      if (!btn) return;
      const st = { btn, openTimer: null, closeTimer: null, openedBy: null };
      ddState.set(dd, st);

      btn.addEventListener('click', () => {
        const isOpen = dd.classList.contains('open');
        if (isOpen && st.openedBy === 'hover') {
          // The pointer already opened it; a click confirms, not toggles.
          st.openedBy = 'click';
          return;
        }
        if (isOpen) closeDropdown(dd);
        else openDropdown(dd, 'click');
      });

      dd.addEventListener('pointerenter', (e) => {
        if (e.pointerType !== 'mouse' || !(finePointer && finePointer.matches)) return;
        if (st.closeTimer) { clearTimeout(st.closeTimer); st.closeTimer = null; }
        if (dd.classList.contains('open')) return;
        if (dropdowns.some((d) => d !== dd && d.classList.contains('open'))) {
          openDropdown(dd, 'hover');
          return;
        }
        if (!st.openTimer) {
          st.openTimer = setTimeout(() => {
            st.openTimer = null;
            openDropdown(dd, 'hover');
          }, HOVER_OPEN_DELAY);
        }
      });

      dd.addEventListener('pointerleave', (e) => {
        if (e.pointerType !== 'mouse') return;
        if (st.openTimer) { clearTimeout(st.openTimer); st.openTimer = null; }
        if (!dd.classList.contains('open') || st.openedBy !== 'hover') return;
        // Keyboard focus on a menu link keeps it open; focus left on the
        // toggle by an earlier click does not.
        const active = document.activeElement;
        if (dd.contains(active) && active !== btn) return;
        st.closeTimer = setTimeout(() => {
          st.closeTimer = null;
          closeDropdown(dd);
        }, HOVER_CLOSE_DELAY);
      });

      dd.addEventListener('focusout', (e) => {
        const next = e.relatedTarget;
        if (next && !dd.contains(next)) closeDropdown(dd);
      });

      dd.addEventListener('keydown', (e) => {
        const links = menuLinks(dd);
        const idx = links.indexOf(document.activeElement);
        let target = null;
        if (e.key === 'ArrowDown') {
          if (!dd.classList.contains('open')) openDropdown(dd, 'click');
          target = links[idx < 0 ? 0 : Math.min(idx + 1, links.length - 1)];
        } else if (e.key === 'ArrowUp' && idx >= 0) {
          target = idx === 0 ? btn : links[idx - 1];
        } else if (e.key === 'Home' && idx >= 0) {
          target = links[0];
        } else if (e.key === 'End' && idx >= 0) {
          target = links[links.length - 1];
        }
        if (target) {
          e.preventDefault();
          try { target.focus({ preventScroll: true }); } catch { }
        }
      });

      // Picking a destination closes the menu; the router keeps the shell.
      dd.querySelectorAll('.dropdown-menu a[href]').forEach((link) => {
        link.addEventListener('click', () => closeDropdown(dd));
      });
    });

    // Light dismiss on outside click
    document.addEventListener('click', (e) => {
      dropdowns.forEach((dd) => {
        if (!dd.contains(e.target)) closeDropdown(dd);
      });
    });

    // Escape closes; focus inside the menu returns to its toggle
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeAllDropdowns();
    });

    // Another popover (the sound panel) opened: step aside
    window.addEventListener('nav:popover-open', (e) => {
      if (!e.detail || e.detail.source !== 'nav') closeAllDropdowns();
    });

    // 2.1 Current page: aria-current on every nav link, and the gooey pill
    // relocks onto the new page after a router swap.
    const normalizePath = (href) => {
      try {
        let path = new URL(href, window.location.href).pathname;
        path = path.replace(/index\.html$/, '').replace(/\.html$/, '');
        if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
        return path || '/';
      } catch {
        return href;
      }
    };
    const syncCurrentPage = () => {
      const current = normalizePath(window.location.href);
      nav.querySelectorAll('a[href^="/"]').forEach((a) => {
        if (normalizePath(a.getAttribute('href')) === current && a.id !== 'glassNavBrand') {
          a.setAttribute('aria-current', 'page');
        } else {
          a.removeAttribute('aria-current');
        }
      });
    };
    syncCurrentPage();

    window.addEventListener('page:ready', () => {
      closeAllDropdowns();
      syncCurrentPage();
      if (window.relockGooeyNav) window.relockGooeyNav();
    });
    window.addEventListener('popstate', () => closeAllDropdowns());

    // 2.4 Reduce motion switch (D-49): the visitor's choice beats the device.
    // The early theme scripts read the stored choice and set data-motion; the
    // build copies every reduced-motion rule under it; matchMedia answers to it.
    const MOTION_KEY = 'jayptl.motion';
    // When the device itself asks for less motion the site already honours it
    // everywhere and cannot undo it, so the switch shows On, says why, and is
    // not toggleable.
    const deviceReduces = () => {
      try {
        const native = window.matchMedia && window.matchMedia.native;
        return !!(native && native.call(window, '(prefers-reduced-motion: reduce)').matches);
      } catch { return false; }
    };
    const syncMotionSwitches = () => {
      const device = deviceReduces();
      const on = device || document.documentElement.getAttribute('data-motion') === 'reduce';
      nav.querySelectorAll('[data-motion-switch]').forEach((b) => {
        b.setAttribute('aria-checked', on ? 'true' : 'false');
        if (device) {
          b.setAttribute('aria-disabled', 'true');
          b.title = 'Your device already asks for less motion';
        } else {
          b.removeAttribute('aria-disabled');
          b.removeAttribute('title');
        }
        const state = b.querySelector('.dropdown-switch-state');
        if (state) state.textContent = device ? 'Device' : on ? 'On' : 'Off';
      });
    };
    nav.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('[data-motion-switch]');
      if (!b || b.getAttribute('aria-disabled') === 'true') return;
      const on = document.documentElement.getAttribute('data-motion') !== 'reduce';
      if (on) document.documentElement.setAttribute('data-motion', 'reduce');
      else document.documentElement.removeAttribute('data-motion');
      try {
        if (on) localStorage.setItem(MOTION_KEY, 'reduce');
        else localStorage.removeItem(MOTION_KEY);
      } catch { /* the choice still holds for this page */ }
      syncMotionSwitches();
      window.dispatchEvent(new CustomEvent('motion:change', { detail: { reduce: on } }));
    });
    syncMotionSwitches();

    // 2.5 Gooey hover/active nav effect (desktop & mobile rails)
    loadGooeyEffect();

    // 3. Visibility behavior with hero reveal overlay
    // Hidden during the stepper on all viewports, visible after release.
    const syncVisibility = () => {
      const ov = document.querySelector('.text-reveal-container');
      if (!ov || ov.classList.contains('released')) {
        setNavbarAccessibility(nav, true);
      } else {
        setNavbarAccessibility(nav, false);
      }
    };
    const overlayEl = document.querySelector('.text-reveal-container');
    const isReleased = overlayEl && overlayEl.classList.contains('released');
    if (!overlayEl || isReleased) {
      setNavbarAccessibility(nav, true);
    } else {
      setNavbarAccessibility(nav, false);
    }
    if (overlayEl && !isReleased) {
      try {
        const mo = new MutationObserver(() => {
          if (overlayEl.classList.contains('released')) {
            syncVisibility();
            mo.disconnect();
          }
        });
        mo.observe(overlayEl, { attributes: true, attributeFilter: ['class'] });
      } catch { /* noop */ }
    }
    try {
      const mq = window.matchMedia('(max-width: 860px)');
      const onBpChange = () => {
        // Never fight an open/closing menu: visibility is owned by
        // setOpen until the close transition fully settles.
        if (nav.classList.contains('open') || nav.classList.contains('is-closing')) return;
        syncVisibility();
      };
      if (mq && mq.addEventListener) mq.addEventListener('change', onBpChange);
      else window.addEventListener('resize', onBpChange, { passive: true });
    } catch { /* noop */ }
  }

  // Expose navbar accessibility function globally for other components
  window.setNavbarAccessibility = setNavbarAccessibility;

  // Safety net for the page-transition entry: if its script ever fails to
  // load, the render-blocking pre-hide would leave content invisible.
  setTimeout(function () {
    try {
      var html = document.documentElement;
      if (!html.classList.contains('pt-entering') && !html.classList.contains('pt-entered')) {
        html.classList.add('pt-entered');
      }
    } catch { /* noop */ }
  }, 2000);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', insertNav);
  } else {
    insertNav();
  }
})();
