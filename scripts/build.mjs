// Builds dist/ from site/. No framework: pages are filled into one shell, scripts are joined and squeezed, and every address, feed and safety rule is worked out from the same list of pages.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { minify } from 'terser';
import postcss from 'postcss';
import cssnano from 'cssnano';

const ROOT = new URL('..', import.meta.url).pathname, SITE = ROOT + 'site/', DIST = ROOT + 'dist/', HOST = 'https://jayptl.me';
const read = f => fs.readFileSync(SITE + f, 'utf8');
const write = (f, s) => { fs.mkdirSync(path.dirname(DIST + f), { recursive: true }); fs.writeFileSync(DIST + f, s); };
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]);
const esc = s => String(s).replace(/&(?!amp;|lt;|gt;|quot;|#)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const day = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const PERSON = { '@type': 'Person', '@id': HOST + '/#person', name: 'Jay Patel', url: HOST + '/' };

/* ---------- writing: a small, strict reader for the few marks the articles use ---------- */
const inline = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/)[^)\s]+)\)/g, '<a href="$2">$1</a>');
export const article = text => text.trim().split(/\n(```[\s\S]*?\n```)(?:\n|$)|\n{2,}/).filter(x => x?.trim()).map(x => {
  x = x.trim();
  if (x.startsWith('```')) return `<pre tabindex="0"><code>${esc(x.replace(/^```.*\n/, '').replace(/\n```$/, ''))}</code></pre>`;
  if (x.startsWith('## ')) return `<h2>${inline(x.slice(3))}</h2>`;
  if (x.startsWith('- ')) return `<ul class="ticks">${x.split(/\n(?=- )/).map(l => `<li>${inline(l.slice(2))}</li>`).join('')}</ul>`;
  return `<p>${inline(x.replace(/\n/g, ' '))}</p>`;
}).join('\n');
export function post(file, raw) {
  const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/); if (!m) throw new Error(`${file}: the head between --- is missing`);
  const h = Object.fromEntries(m[1].split('\n').map(l => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]));
  if (!h.title || !h.description || !/^\d{4}-\d\d-\d\d$/.test(h.date || '')) throw new Error(`${file}: needs title, description and date`);
  if (h.description.length > 160) throw new Error(`${file}: the description is longer than 160 letters`);
  return { ...h, draft: h.draft === 'true', slug: path.basename(file, '.md'), min: Math.max(1, Math.round(m[2].split(/\s+/).length / 220)), html: article(m[2]), text: m[2].trim() };
}

/* ---------- pages ---------- */
const HEAD = '<h1>%h</h1><p>%p</p>';
const DOWN = () => read('pages/now.html').match(/<a class="on-down"[\s\S]*?<\/a>/)[0];
const top = (h, p, extra = '') => `<header class="head">${HEAD.replace('%h', () => h).replace('%p', () => p)}${extra}${DOWN()}</header><span id="next"></span>`;
export function pages({ drafts = false } = {}) {
  const list = walk(SITE + 'pages').filter(f => f.endsWith('.html')).map(f => { const raw = fs.readFileSync(f, 'utf8'), i = raw.indexOf('-->'), id = f.slice((SITE + 'pages/').length, -5); return { id, route: id === 'work' ? '/projects' : '/' + id, ...JSON.parse(raw.slice(4, i)), main: raw.slice(i + 4) }; });
  const posts = fs.readdirSync(SITE + 'posts').filter(f => f.endsWith('.md')).map(f => post(f, read('posts/' + f))).filter(p => drafts || !p.draft).sort((a, b) => b.date.localeCompare(a.date));
  if (posts.length) {
    list.push({ id: 'blog', route: '/blog', title: 'Writing', search: 'Writing by Jay Patel: Notes from Real Builds', type: 'Blog', sky: 'clouds', desc: 'Notes by Jay Patel from real builds: what was made, what broke and what it cost.', main: top('Things I found out by building.', 'Short notes from real work. No tips from the internet, only what I did and what happened.') + `\n<section><h2>Notes</h2><div class="posts">${posts.map(p => `<a class="card post" href="/blog/${p.slug}"><h3>${inline(p.title)}</h3><p>${inline(p.description)}</p><p class="mt"><span>${p.draft ? 'Draft' : day(p.date)}</span><span>${p.min} min</span></p></a>`).join('')}</div></section>` });
    for (const p of posts) list.push({ id: 'blog/' + p.slug, route: '/blog/' + p.slug, title: p.title, search: p.title + ' | Jay Patel', type: 'BlogPosting', sky: 'clouds', desc: p.description, date: p.date, updated: p.updated || p.date, robots: p.draft ? 'noindex' : undefined, main: top(inline(p.title), inline(p.description), `<p class="mt"><span>${p.draft ? 'Draft, not published' : day(p.date)}</span><span>${p.min} min</span></p>`) + `\n<article class="read">\n${p.html}\n</article><section><p><a href="/blog">All notes</a></p></section>`, text: p.text });
  }
  return { list, posts };
}
const ICONS = '<link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="apple-touch-icon" href="/assets/apple-touch-icon.png"><link rel="manifest" href="/site.webmanifest"><link rel="alternate" type="application/rss+xml" title="Jay Patel, writing" href="/feed.xml">';
const THEME = "try{var l=localStorage.getItem('light'),h=new Date().getHours();if(l==='night'||(!l&&(h>=19||h<6)))document.documentElement.classList.add('n');if(localStorage.getItem('calm')==='1')document.documentElement.classList.add('calm')}catch(e){}";
// The free booking server sleeps when nobody comes. The first page of a visit knocks at once, so it wakes while people look around.
const STILL = "(function(){var d=document.documentElement,W=0,H=0;function f(){if(innerWidth!==W||Math.abs(innerHeight-H)>H*.25){W=innerWidth;H=innerHeight;d.style.setProperty('--vh',H/100+'px')}}f();addEventListener('resize',f)})();"; // one height for the whole visit: a browser bar that comes or goes moves nothing
const WAKE = "if(location.hostname==='jayptl.me')try{var w=+sessionStorage.getItem('woke')||0;if(Date.now()-w>6e5){sessionStorage.setItem('woke',Date.now());fetch('https://api.jayptl.me/v1/health',{credentials:'omit',priority:'low'}).catch(function(){try{sessionStorage.removeItem('woke')}catch(e){}})}}catch(e){}";
const AHEAD = '<script type="speculationrules">{"prefetch":[{"where":{"and":[{"href_matches":"/*"},{"not":{"href_matches":"/*.pdf"}}]},"eagerness":"moderate"}]}</script>';
const share = id => { const f = `assets/share/${id.replace('/', '-')}.jpg`; return `${HOST}/${fs.existsSync(SITE + f) ? f : 'assets/share/index.jpg'}`; };
function graph(p) {
  const url = HOST + p.route, parent = p.id.startsWith('blog/') ? ['Writing', '/blog'] : p.id.startsWith('projects/') ? ['Work', '/projects'] : null, crumbs = [['Home', '/'], ...(parent ? [parent] : []), [p.title, p.route]];
  const main = { '@type': p.type, url, name: p.title, description: p.desc, author: PERSON };
  if (/Article|BlogPosting/.test(p.type)) Object.assign(main, { headline: p.title, image: share(p.id), mainEntityOfPage: url });
  if (p.date) Object.assign(main, { datePublished: p.date, dateModified: p.updated });
  return { '@context': 'https://schema.org', '@graph': [main, { '@type': 'BreadcrumbList', itemListElement: crumbs.map(([name, r], i) => ({ '@type': 'ListItem', position: i + 1, name, item: HOST + r })) }] };
}
function head(p) {
  const url = HOST + p.route, m = (k, v) => `<meta ${k} content="${esc(v)}">`;
  return `<title>${esc(p.search)}</title>${m('name="description"', p.desc)}<link rel="canonical" href="${url}">${m('property="og:type"', p.date ? 'article' : 'website')}${m('property="og:url"', url)}${m('property="og:title"', p.search)}${m('property="og:description"', p.desc)}${m('property="og:image"', share(p.id))}${m('property="og:image:width"', '1200')}${m('property="og:image:height"', '630')}${m('name="twitter:card"', 'summary_large_image')}${p.robots ? m('name="robots"', p.robots) : `<link rel="alternate" type="text/markdown" href="${p.route}.md">`}${ICONS}<script type="application/ld+json">${JSON.stringify(graph(p)).replace(/</g, '\\u003c')}</script>`;
}
/** Plain text copy of a page, for people and machines that prefer it. */
const ENTITIES = { amp: '&', lt: '<', gt: '>', '#39': "'", rsquo: "'" };
function stripTagBlocks(html, tags) {
  let out = html;
  for (const tag of tags) {
    const open = new RegExp(`<${tag}\\b`, 'i'), close = `</${tag}>`;
    while (true) {
      const m = open.exec(out);
      if (!m) break;
      const end = out.toLowerCase().indexOf(close, m.index);
      if (end < 0) break;
      out = out.slice(0, m.index) + out.slice(end + close.length);
    }
  }
  return out;
}
function stripTags(html) {
  let prev, out = html;
  do { prev = out; out = out.replace(/<[^>]*>/g, ' '); } while (out !== prev);
  return out;
}
export const plain = (p, html = p.main) => {
  const body = p.text || stripTags(stripTagBlocks(html, ['script', 'style', 'svg', 'canvas', 'noscript', 'button', 'dialog', 'h1'])
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/g, '\n\n## $1\n\n')
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/g, '\n\n### $1\n\n')
    .replace(/<li[^>]*>/g, '\n- ')
    .replace(/<a [^>]*href="([^"#]+)"[^>]*>([\s\S]*?)<\/a>/g, (x, u, t) => `[${stripTags(t).replace(/\s+/g, ' ').trim()}](${u.startsWith('/') ? HOST + u : u})`)
    .replace(/<\/(p|div|section|header|dt|dd|summary|article)>/g, '\n'))
    .replace(/&(amp|lt|gt|#39|rsquo);/g, (_, e) => ENTITIES[e])
    .replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return `# ${p.title}\n\n${p.desc}\n\nSource: ${HOST}${p.route}\n\n${body}\n`;
};

/* ---------- safety: what a page may load, and from where ---------- */
const hash = s => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;
export const inlineScripts = html => [...html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)].filter(m => !/type="application\/ld\+json"/.test(m[1])).map(m => m[2]);
export const policy = hashes => ["default-src 'none'", `script-src 'self' ${hashes.join(' ')} https://www.googletagmanager.com https://static.cloudflareinsights.com https://eu-assets.i.posthog.com`, "style-src 'self' 'unsafe-inline'", "img-src 'self' data: https://www.google-analytics.com https://www.googletagmanager.com", "font-src 'self'", "media-src 'self'", "connect-src 'self' https://api.jayptl.me https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com https://cloudflareinsights.com https://eu.i.posthog.com https://eu-assets.i.posthog.com", "manifest-src 'self'", "frame-src 'self'", "base-uri 'none'", "form-action 'self'", "object-src 'none'"].join('; ');
export const HEADERS = csp => ({ 'Content-Security-Policy': `${csp}; frame-ancestors 'self'; upgrade-insecure-requests`, 'Strict-Transport-Security': 'max-age=31536000', 'X-Frame-Options': 'SAMEORIGIN', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Permissions-Policy': 'accelerometer=(), browsing-topics=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-site' });
const OLD = ['about', 'resume', 'privacy', 'terms', 'design-system', 'contact', 'book', 'now', 'uses', 'colophon', 'changelog', 'ai'], OLDWORK = ['aviz-health', 'swalook', 'genuinest', 'vini-tini', 'arms', 'mintcool', 'sickcv'];
// The old site's short CV addresses stand in sent applications: they must never die. The Markdown copies had their own folder.
const CVS = ['fde', 'fullstack', 'frontend', 'backend', 'mobile', 'ai', 'web3'], OLDMD = ['about', 'ai', 'book', 'changelog', 'colophon', 'contact', 'design-system', 'now', 'privacy', 'resume', 'terms', 'uses', 'projects/aviz-health', 'projects/genuinest', 'projects/swalook', 'projects/vini-tini', 'projects/arms', 'projects/mintcool', 'projects/sickcv'];
export const REDIRECTS = [['/index.html', '/'], ['/pages', '/'], ['/pages/', '/'], ['/work', '/projects'], ['/work.html', '/projects'], ['/pages/work.html', '/projects'], ['/projects.html', '/projects'], ['/pages/projects/index.html', '/projects'], ['/rss.xml', '/feed.xml'], ['/security.txt', '/.well-known/security.txt'], ['/assets/favicon.ico', '/favicon.ico'], ['/assets/share-card.png', '/assets/share/index.jpg'], ['/assets/logo-512.png', '/assets/android-chrome-512x512.png'], ...CVS.map(c => [`/resumes/${c}.pdf`, `/assets/resumes/${c}.pdf`]), ['/markdown/index.md', '/index.md'], ['/pages/index.md', '/index.md'], ['/markdown/pages/projects/index.md', '/projects.md'], ['/pages/projects/index.md', '/projects.md'], ...OLDMD.flatMap(p => [[`/markdown/pages/${p}.md`, `/${p}.md`], [`/pages/${p}.md`, `/${p}.md`]]), ...OLD.flatMap(p => [[`/${p}.html`, `/${p}`], [`/pages/${p}.html`, `/${p}`]]), ...OLDWORK.flatMap(p => [[`/projects/${p}.html`, `/projects/${p}`], [`/pages/projects/${p}.html`, `/projects/${p}`]])];
export function renderYaml(list, csp) {
  const q = s => JSON.stringify(s), rows = Object.entries(HEADERS(csp)).map(([name, value]) => ['/*', name, value]);
  rows.push(['/assets/*', 'Cache-Control', 'public, max-age=604800'], ['/css/*', 'Cache-Control', 'public, max-age=3600'], ['/js/*', 'Cache-Control', 'public, max-age=3600'], ['/index.md', 'Link', `<${HOST}/>; rel="canonical"`]);
  for (const c of CVS) rows.push([`/assets/resumes/${c}.pdf`, 'X-Robots-Tag', 'noindex'], [`/assets/resumes/${c}.pdf`, 'Link', `<${HOST}/resume>; rel="canonical"`]);
  for (const p of list.filter(x => !x.robots)) rows.push([`${p.route}.md`, 'Link', `<${HOST}${p.route}>; rel="canonical"`]);
  return `# Written by "bun run build --sync". Change scripts/build.mjs, not this file.\nservices:\n  - type: web\n    name: jayptl.me\n    runtime: static\n    branch: main\n    autoDeployTrigger: commit\n    buildCommand: bun install --frozen-lockfile && bun run test:deploy\n    staticPublishPath: ./dist\n    headers:\n${rows.map(([p, n, v]) => `      - path: ${q(p)}\n        name: ${n}\n        value: ${q(v)}`).join('\n')}\n    routes:\n${REDIRECTS.map(([a, b]) => `      - type: redirect\n        source: ${a}\n        destination: ${b}`).join('\n')}\n${list.filter(p => !['404', '500'].includes(p.id)).map(p => `      - type: rewrite\n        source: ${p.route}\n        destination: ${p.route}/index.html`).join('\n')}\n`;
}

/* ---------- the build ---------- */
const js = async (files, wrap) => { const src = files.map(f => read(`scripts/${f}.js`).replace(/^export /gm, '')).join('\n;'), out = await minify(wrap ? wrap(src) : src, { module: !wrap, compress: { passes: 2 }, format: { comments: false } }); return out.code + '\n'; };
const css = async s => (await postcss([cssnano({ disable: ['calc'], options: { merge: { rules: false } } })]).process(s, { from: undefined })).css;
const calm = s => s + [...s.matchAll(/@media\(prefers-reduced-motion:reduce\)\{((?:[^{}]*\{[^{}]*\})+)\}/g)].map(m => m[1].replace(/([^{}]+)\{/g, (x, sel) => sel.split(',').map(t => (t.trim().startsWith('::view') ? 'html.calm' : 'html.calm ') + t.trim()).join(',') + '{')).join('');

export async function build({ drafts = false, sync = false } = {}) {
  fs.rmSync(DIST, { recursive: true, force: true });
  for (const [from, to] of [['assets', 'assets'], ['root', '']]) for (const f of walk(SITE + from)) { const r = path.join(to, f.slice((SITE + from).length + 1)); fs.mkdirSync(path.dirname(DIST + r), { recursive: true }); fs.copyFileSync(f, DIST + r); }
  const { list, posts } = pages({ drafts }), shell = read('shell.html');
  write('css/site.css', await css(calm(['look', 'more', 'hands-on', 'stage'].map(f => read(`styles/${f}.css`)).join('\n'))));
  const cssv = createHash('sha256').update(fs.readFileSync(DIST + 'css/site.css')).digest('hex').slice(0, 10); // a new look never meets an old, still cached stylesheet
  write('css/find.css', await css(calm(read('styles/find.css'))));
  const [page, home] = await Promise.all([js(['data', 'scene', 'device', 'doodle', 'sound', 'jelly', 'letters', 'drop', 'page', 'moods', 'more', 'hands-on'], s => `(()=>{const water=()=>null;\n${s}\n})();`), js(['home-start', 'scene', 'device', 'water', 'snow', 'doodle', 'sound', 'jelly', 'home'])]);
  write('js/page.js', page); write('js/home.js', home);
  for (const f of ['find', 'consent', 'parts', 'site-api', 'slot-picker', 'toys', 'face', 'door']) write(`js/${f}.js`, await js([f], s => s));
  const found = JSON.parse(read('find.json')); if (posts.length) found.push(['Writing', 'notes from real builds', 'blog', 'Pages'], ...posts.map(p => [p.title, p.description.slice(0, 74), 'blog/' + p.slug, 'Pages'])); write('js/find-data.js', `window.FIND=${JSON.stringify(found)};\n`);
  const files = new Map(), y = JSON.parse(read('commits.json')), said = `${y.total.toLocaleString('en-US')} GitHub contributions from ${day(y.from)} to ${day(y.to)}`, first = new Date(y.from + 'T00:00:00Z').getUTCDay();
  const year = `<div class="year" role="img" aria-label="${said}">${'<i class="no"></i>'.repeat(first)}${[...y.levels].map(l => `<i${l > 0 ? ` class="l${+l}"` : ''}></i>`).join('')}</div><p class="say">${said}, saved when this page was built.</p>`;
  for (const p of list) {
    const cur = p.id.startsWith('projects/') ? '/projects' : p.id === 'book' ? '/contact' : p.route;
    let body = shell.replace('{{sky}}', p.sky).replace('{{cls}}', p.cls || '').replace(`href="${cur}">`, `href="${cur}" aria-current="page">`).replace('{{main}}', () => p.main).replace('{{year}}', () => year);
    if (!posts.length) body = body.replace('<a href="/blog">Writing</a>', '');
    files.set(['404', '500'].includes(p.id) ? p.id + '.html' : p.route.slice(1) + '/index.html', { p, html: `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">{{csp}}${head(p)}<script>${THEME}${STILL}${WAKE}</script><link rel="stylesheet" href="/css/site.css?v=${cssv}"><link rel="preload" as="font" type="font/woff2" href="/assets/audiowide-400.woff2" crossorigin><link rel="preload" as="font" type="font/woff2" href="/assets/space-grotesk-400.woff2" crossorigin>${AHEAD}</head>\n<body data-page="${p.id}" data-base="/"${p.dev ? ` data-dev="${p.dev.join(' ')}"` : ''}>${body.trim()}\n${(p.scripts || []).map(s => `<script defer src="/js/${s}"></script>`).join('')}<script defer src="/js/page.js"></script><script defer src="/js/consent.js"></script></body></html>\n` });
  }
  const front = { id: 'index', route: '/', title: 'Jay Patel', search: 'Jay Patel: Full-Stack, Mobile and AI Engineer in India' };
  const lake = read('home.html').replace('{{head}}', () => `<script>${WAKE}</script><title>${front.search}</title>${ICONS}<meta name="google-site-verification" content="WRSBYcfmzOThZ42IcC3dColvfP6XC7D791PNuq87SC0"><link rel="modulepreload" href="/js/home.js">`).replace('{{style}}', await css(read('styles/home.css'))).replace('<meta charset="utf-8">', '<meta charset="utf-8">{{csp}}').replace('</html>', '<script defer src="/js/consent.js"></script></html>');
  files.set('index.html', { p: front, html: lake });
  const hashes = [...new Set([...files.values()].flatMap(f => inlineScripts(f.html)).map(hash))].sort(), csp = policy(hashes);
  for (const [f, { html }] of files) write(f, html.replace('{{csp}}', () => `<meta http-equiv="Content-Security-Policy" content="${csp}">`));

  // when a page's own words change, its date changes; nothing else moves it
  const DATES = SITE + 'dates.json', dates = fs.existsSync(DATES) ? JSON.parse(fs.readFileSync(DATES, 'utf8')) : {}, now = new Date().toISOString().slice(0, 10), open = [front, ...list.filter(p => !p.robots)];
  for (const p of open) { const h = createHash('sha1').update(p.main || read('home.html')).digest('hex').slice(0, 12); if (dates[p.id]?.h !== h) dates[p.id] = { h, d: now }; }
  if (sync) fs.writeFileSync(DATES, JSON.stringify(dates, null, 1) + '\n');
  write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${open.map(p => `<url><loc>${HOST}${p.route}</loc><lastmod>${dates[p.id].d}</lastmod></url>`).join('\n')}\n</urlset>\n`);
  write('feed.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>Jay Patel, writing</title><link>${HOST}${posts.length ? '/blog' : '/'}</link><description>Notes from real builds.</description><language>en</language><atom:link href="${HOST}/feed.xml" rel="self" type="application/rss+xml"/>${posts.filter(p => !p.draft).slice(0, 20).map(p => `<item><title>${esc(p.title)}</title><link>${HOST}/blog/${p.slug}</link><guid>${HOST}/blog/${p.slug}</guid><pubDate>${new Date(p.date + 'T06:00:00Z').toUTCString()}</pubDate><description>${esc(p.html)}</description></item>`).join('')}</channel></rss>\n`);
  const copies = list.filter(p => !p.robots).map(p => [p, plain(p).replace('{{year}}', said + '.')]); for (const [p, t] of copies) write(p.route.slice(1) + '.md', t); write('index.md', read('index.md'));
  write('llms.txt', `# Jay Patel\n\n> Jay Patel makes whole products, from the first sketch to the servers, in Anand, India.\n\nEvery page also exists as plain Markdown at the address below. All of them in one file: ${HOST}/llms-full.txt\n\n## Pages\n\n- [Home](${HOST}/index.md): Who Jay Patel is, and four works.\n${copies.map(([p]) => `- [${p.title}](${HOST}${p.route}.md): ${p.desc}`).join('\n')}\n\n## Contact\n\n- hello@jayptl.me\n`);
  write('llms-full.txt', [read('index.md'), ...copies.map(([, t]) => t)].join('\n---\n\n'));
  if (sync) fs.writeFileSync(ROOT + 'render.yaml', renderYaml(list, csp));
  return { list, posts, csp, files: [...files.keys()] };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) { const r = await build({ drafts: process.argv.includes('--drafts'), sync: process.argv.includes('--sync') }); console.log(`${r.files.length} pages, ${r.posts.length} articles, ${(walk(DIST).reduce((n, f) => n + fs.statSync(f).size, 0) / 1048576).toFixed(1)} MB in dist`); }
