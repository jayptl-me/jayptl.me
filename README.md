# jayptl.me

Jay Patel's personal site: hand-written HTML, CSS and JavaScript, no framework. The home page scrolls up, from a lake in Ladakh into the clouds.

Live site: [jayptl.me](https://jayptl.me)

## Run locally

Requires [Bun](https://bun.sh) 1.4.4+ and [Node](https://nodejs.org) 26.

```bash
bun install
bun run build     # writes dist/
bun run serve     # shows dist/ the way the host does
```

`bun run drafts` builds with unpublished articles, for reading them locally.

## Verify

```bash
bun run test      # build, site checks, API tests, booking speed check
bun run lint
```

## What is in this repo

- `site/pages/`: one file per page. The first line holds its title, description and settings.
- `site/shell.html`: the frame around every page. `site/home.html`: the lake.
- `site/posts/`: articles in Markdown. `draft: true` keeps one out of the built site.
- `site/styles/`, `site/scripts/`, `site/assets/`, `site/root/`: styles, scripts, pictures and sounds, and files served from the top.
- `site/art/`: the clay drawings as shapes, and the script that turns them into pictures.
- `scripts/build.mjs`: builds everything, including the sitemap, feed, Markdown copies, `llms.txt` and the content security policy.
- `services/api/`: the API behind `api.jayptl.me`, deployed separately.

## After changing a page

Run `bun run sync`. It rewrites `render.yaml` (headers, redirects, routes) and the change dates in `site/dates.json`. The tests fail if `render.yaml` and the pages disagree.

## Contributing & security

See [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md) and [CHANGELOG.md](CHANGELOG.md).

## Licence

The code is under the MIT Licence, see [LICENSE](LICENSE). Photos, texts, drawings, sounds and client pictures are not: all rights reserved, see [NOTICE](NOTICE).
