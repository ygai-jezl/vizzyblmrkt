# pages-server

The Cloud Run service that serves the pages brands built in their own editor and published
(`SITES_HOSTING_ENABLED`), at `<brand's name>.<SITES_PAGES_HOST>/<idea>/`. It stands apart from the
app because a published page is code someone else wrote. The root `AGENTS.md` rules apply.

## Rules here

- No added packages: Node and this folder only. It ships as a container (`Dockerfile`).
- It reads one bucket (`SITES_LIVE_BUCKET`), the copy of what is live, and nothing else. Never give
  it a way to write, to read a database, or to name a draft.
- It holds no key, sets no cookie, reads no body and keeps nothing about a visitor.
- Every answer carries the safety rules in `src/headers.mjs`, errors and redirects too. Loosening one
  is a decision: ask first, and add it to `docs/DECISIONS.md`.
- Anything that isn't live is the same plain Not found, so an address never says what exists.
- When it can't read what is live, it says so (503). It never serves from a list a minute old: a page
  that was taken down would show again.
- Keep Node current: `Dockerfile` names one exact release and its digest. Move it to the newest
  `24.x` when Node has a security release, then run the set up again. Nothing else rebuilds it.
- The shapes it reads are written by `src/lib/tenant/livePageStore.ts` in the app. Change both
  together: `src/lib/sites/built/pagesServer.test.ts` reads what the app writes.

## Settings (environment variables)

| Name | What it is |
| --- | --- |
| `SITES_PAGES_HOST` | The host brands' names go in front of, such as `pages.example.com`. The app has the same one. |
| `PAGES_APP_ORIGIN` | The app's own address, such as `https://app.example.com`. |
| `SITES_LIVE_BUCKET` | The bucket the app puts live pages in. The app has the same one. |
| `OLD_ANALYTICS_COOKIE_DOMAIN` | Empty, or a domain above the pages host that once had Google Analytics cookies for every host under it. They are cleared from visitors' browsers. |
| `PAGES_LOCAL_FOLDER` | `npm run local` only: the folder to read instead of a bucket. |

## Commands

```bash
npx vitest run src/lib/sites/built/pagesServer.test.ts   # its tests, from the repo's root
npm run local                                             # runs it on LOCAL_PAGES_PORT (3012)
```

## Deploy

Ask first: name the project. `infra/sites-hosting/setup.mjs up` builds and deploys it with
everything around it (`npm run selfhost -- --project <id> --apply addon:sites-hosting` does that and
the app's settings). Its image is named by what is in this folder, so running it again deploys a
change and nothing else. Its flags are in `infra/sites-hosting/plan.mjs`: only the balancer can reach
it, and its identity can only read the live bucket. `--dry-run` prints the commands.
