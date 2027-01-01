# knowledge-scraper

The Cloud Run Job that reads a website, docs site or git repo into a brand's knowledge: collect,
chunk, embed with Vertex `text-embedding-005`, and write vectors to the tenant's regional
Firestore database. `README.md` in this folder has the detail. The root `AGENTS.md` rules apply.

## Rules here

- It is its own package (own `package.json`, `node_modules` and build) and ships as a container.
  Never import the app (`@/lib/*`).
- It is the one place outside `src/lib/tenant` that uses `firebase-admin` directly. It has no
  tenant context, so it stamps `tenantId` on every write itself. Keep it that way.
- `JOB_KIND` says which of three jobs a run is (`src/index.ts`): none is the knowledge read, `product_map`
  reads a product's code, and `screens` takes pictures of one public page (`src/screens.ts`). A
  `screens` run opens no database: it is told a page and one-time addresses to put its files at.
- Keep it in step with the app, and change both sides together:
  - `src/config.ts` and `src/embed.ts` copy `src/lib/tenant/region.ts` and
    `src/lib/agents/embeddings.ts` in the app.
  - The chunk shape matches `src/lib/types/knowledgeBase.ts`; page records match what
    `listKnowledgePages` reads in `src/lib/tenant/knowledge.ts`.
  - The usage meter writes (`src/embedUsage.ts`, `src/productMap/usage.ts`) match
    `UsageMeterDoc` in `src/lib/types/usageMeter.ts`.
  - The sizes of a page's pictures, and how sharp they are (`src/screens.ts`), match `SCREEN_DENSITY` in
    `src/lib/tenant/waitingScreens.ts`; `src/lib/productScreens/worker.sync.test.ts` compares them.
  - Which addresses are private (`src/ssrf.ts`) is a copy of `src/lib/security/ssrf.ts`;
    `src/lib/security/ssrf.sync.test.ts` in the app compares them.
- Every fetch goes through the SSRF guard in `src/ssrf.ts`. Don't bypass it, and re-check each
  redirect. The headless browser goes out only through `src/gate.ts`: a route handler in
  `src/render.ts` is no guard by itself, since Playwright never asks it about a redirect's next hop.
- The root `npm run lint` and `npm test` skip this folder. Test it here.

## Commands (run inside this folder)

```bash
npm ci              # its locked dependencies; adding one is ask first
npm run typecheck
npm test            # Vitest: chunker, config, embed, pages, screens, git token and web guard tests
npm run build
```

## Deploy: ask first

`PROJECT=<id> bash deploy.sh` builds and pushes an image and creates or updates the job in that
project. Never run it without the user's yes. Set `SCRAPER_USER_AGENT` on every deploy if the
deployment names its own crawler, since each deploy replaces the job's environment. Service
accounts and roles: `infra/knowledge/setup.sh` (also ask first) and `README.md`.
