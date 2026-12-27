# jayptl.me

Jay Patel's personal portfolio website uses hand-written HTML, CSS, and JavaScript with zero frontend frameworks. The site includes Markdown twins and an OpenAPI 3.1 description.

Live site: [jayptl.me](https://jayptl.me)

## Run locally

Requires [Bun](https://bun.sh) 1.4.4+ and [Node](https://nodejs.org) 26+.

```bash
bun install
bun run build
bun run serve:dist
```

## Verify

```bash
bun run test        # clean build + node:test suite + booking perf check
bun run lint        # oxlint
```

## What is in this repo

- `index.html` and `pages/`: home, about, resume, contact, book-a-call, now, uses, colophon, changelog, privacy, design system, and project case studies.
- `css/` and `js/`: modular stylesheets, early theme boot (`light`/`dark`), navbar, and interactive components.
- `markdown/`: Markdown twins of pages, served when a client sends `Accept: text/markdown` (`Vary: Accept`).
- `llms.txt` and `openapi.json`: machine-readable index and OpenAPI 3.1 description.
- `services/api/`: separate backend API service (`api.jayptl.me`), intentionally deployed separately from the static site (`render.yaml`).
- `scripts/` and `tests/`: build, optimization, local preview server (`scripts/server.js`), and `node:test` suites.

## Notes

- Static production hosts use `render.yaml`, `_headers`, `_redirects`, and `.htaccess` parity files; `scripts/server.js` mirrors those behaviours locally.
- External edge settings (such as bot allowlists and `www` → apex redirects) live in the DNS/CDN dashboard rather than in this repo.

## Contributing & security

- Bug reports and improvements: see [CONTRIBUTING.md](CONTRIBUTING.md).
- Security reports: see [SECURITY.md](SECURITY.md) (private GitHub Security Advisories).
- Site updates: see [CHANGELOG.md](CHANGELOG.md).

## Licence

MIT Licence. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
