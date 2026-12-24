/**
 * Single source of truth for canonical site routes, HTML pages, and markdown
 * companions.
 *
 * Used by scripts/server.js (clean URLs, markdown routes, permanent redirects),
 * scripts/build.js (.htaccess rewrite rules and llms-full.txt ordering),
 * scripts/validate.js (HTML and markdown companion validation), and
 * tests/artifacts.test.mjs (artifact checks and read-only parity checks
 * against render.yaml and _redirects).
 *
 * Pure data module with zero filesystem I/O at load time.
 */

const PAGES = [
  { route: '/', html: 'index.html', md: 'index.md', mdRoute: '/index.md' },
  { route: '/about', html: 'pages/about.html', md: 'pages/about.md', mdRoute: '/about.md' },
  { route: '/resume', html: 'pages/resume.html', md: 'pages/resume.md', mdRoute: '/resume.md' },
  { route: '/privacy', html: 'pages/privacy.html', md: 'pages/privacy.md', mdRoute: '/privacy.md', llmsLast: true },
  { route: '/design-system', html: 'pages/design-system.html', md: null, mdRoute: null },
  { route: '/projects', html: 'pages/projects/index.html', md: 'pages/projects/index.md', mdRoute: '/projects.md' },
  { route: '/projects/aviz-health', html: 'pages/projects/aviz-health.html', md: 'pages/projects/aviz-health.md', mdRoute: '/projects/aviz-health.md' },
  { route: '/projects/swalook', html: 'pages/projects/swalook.html', md: 'pages/projects/swalook.md', mdRoute: '/projects/swalook.md' },
  { route: '/projects/genuinest', html: 'pages/projects/genuinest.html', md: 'pages/projects/genuinest.md', mdRoute: '/projects/genuinest.md' },
  { route: '/projects/vini-tini', html: 'pages/projects/vini-tini.html', md: 'pages/projects/vini-tini.md', mdRoute: '/projects/vini-tini.md' },
  { route: '/contact', html: 'pages/contact.html', md: 'pages/contact.md', mdRoute: '/contact.md' },
  { route: '/book', html: 'pages/book.html', md: 'pages/book.md', mdRoute: '/book.md' },
  { route: '/now', html: 'pages/now.html', md: 'pages/now.md', mdRoute: '/now.md' },
  { route: '/uses', html: 'pages/uses.html', md: 'pages/uses.md', mdRoute: '/uses.md' },
  { route: '/colophon', html: 'pages/colophon.html', md: 'pages/colophon.md', mdRoute: '/colophon.md' },
  { route: '/changelog', html: 'pages/changelog.html', md: 'pages/changelog.md', mdRoute: '/changelog.md' },
  { route: '/ai', html: 'pages/ai.html', md: 'pages/ai.md', mdRoute: '/ai.md' }
];

const ERROR_PAGES = [
  'pages/404.html',
  'pages/500.html'
];

// Clean URL routes -> dist HTML file (excludes homepage '/')
const ROUTES = Object.fromEntries(
  PAGES.filter((page) => page.route !== '/').map((page) => [page.route, `/${page.html}`])
);

// Predictable markdown URLs -> dist markdown file
const MD_ROUTES = Object.fromEntries(
  PAGES.filter((page) => page.md && page.mdRoute).map((page) => [page.mdRoute, `/${page.md}`])
);

// Legacy URLs, direct file paths, and uncanonical extensions -> 301 permanent redirect
function buildPermanentRedirects(pages) {
  const redirects = {};
  for (const page of pages) {
    if (page.route === '/') {
      redirects['/index.html'] = '/';
      continue;
    }
    const isTopLevel = !page.route.slice(1).includes('/');
    if (isTopLevel) {
      redirects[`${page.route}.html`] = page.route;
    }
    redirects[`/${page.html}`] = page.route;
    redirects[`/${page.html.replace(/\.html$/, '')}`] = page.route;
    if (page.html.endsWith('/index.html')) {
      const dirPrefix = `/${page.html.replace(/\/index\.html$/, '')}`;
      redirects[`${dirPrefix}.html`] = page.route;
      redirects[dirPrefix] = page.route;
    }
    if (page.md && page.mdRoute) {
      redirects[`/${page.md}`] = page.mdRoute;
    }
  }
  return redirects;
}

const PERMANENT_REDIRECTS = buildPermanentRedirects(PAGES);

// Static hosts intentionally publish only direct HTML paths and top-level HTML
// aliases. Node additionally handles extensionless file paths and markdown
// aliases; preserve each host's established behavior, not a fictitious parity.
const STATIC_PERMANENT_REDIRECTS = Object.fromEntries(
  PAGES.filter((page) => page.route !== '/').flatMap((page) => [
    ...(!page.route.slice(1).includes('/') ? [[`${page.route}.html`, page.route]] : []),
    [`/${page.html}`, page.route]
  ])
);
const NODE_ONLY_PERMANENT_REDIRECTS = Object.fromEntries(
  Object.entries(PERMANENT_REDIRECTS).filter(([source]) => !Object.hasOwn(STATIC_PERMANENT_REDIRECTS, source))
);

// Every shipped HTML file relative to dist/ (17 canonical pages + 2 error pages)
const HTML_FILES = [
  ...PAGES.map((page) => page.html),
  ...ERROR_PAGES
];

// Every markdown companion relative to dist/
const MD_COMPANIONS = PAGES.filter((page) => page.md).map((page) => page.md);

// Narrative order for dist/llms-full.txt (privacy policy placed last)
const LLMS_FULL_DOCUMENTS = [
  ...PAGES.filter((page) => page.md && !page.llmsLast),
  ...PAGES.filter((page) => page.md && page.llmsLast)
].map((page) => page.md);

// Physical directory index paths generated for static clean URL hosting
const STATIC_CLEAN_ROUTES = PAGES
  .filter((page) => page.route !== '/')
  .map((page) => `${page.route.slice(1)}/index.html`);

module.exports = {
  PAGES,
  ERROR_PAGES,
  ROUTES,
  MD_ROUTES,
  PERMANENT_REDIRECTS,
  STATIC_PERMANENT_REDIRECTS,
  NODE_ONLY_PERMANENT_REDIRECTS,
  HTML_FILES,
  MD_COMPANIONS,
  LLMS_FULL_DOCUMENTS,
  STATIC_CLEAN_ROUTES
};
