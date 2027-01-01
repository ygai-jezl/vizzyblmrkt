# knowledge-scraper (Cloud Run Job)

The off-request worker for the Knowledge Ingestion & Vector Retrieval (RAG)
feature. It is an **isolated Node package** (its own `package.json` / build):
it does **not** import the main app's `@/lib/*`, because it ships as a container.

## What it does

Triggered per ingestion by `/api/admin/knowledge/ingest` (via `JobsClient.runJob`
with per-execution env overrides), it:

1. Reads the ticket coordinates from env (`TICKET_ID`, `TENANT_ID`, `CAMPAIGN_ID`,
   `REGION`, `INGEST_SOURCE`, `SOURCE_URI`, `INGEST_REF`).
2. **Collects** content:
   - `github`/`gitlab` → `git clone --depth 1` (token-auth for private repos), then
     reads text/code files (skips lockfiles, binaries, `node_modules`, big files).
     The token is the brand's own connection's. The Job's own (`GIT_TOKEN_GITHUB`,
     `GIT_TOKEN_GITLAB`) is for the copy's main brand alone: the app sends
     `USE_COPY_GIT_TOKEN=true` with that brand's runs, and without it, or when the
     brand can't be read, there is no token and only public repos read.
   - `docs_url`/`website` → same-origin shallow crawl over https, HTML → markdown.
     Each address, and each step of a redirect, must be on a public host
     (`src/ssrf.ts`). A page that is thin without its scripts is opened again in a
     headless browser (`src/render.ts`), whose only way out is a small proxy inside
     this Job (`src/gate.ts`): to public hosts, and nothing else. Without it a
     page could send that browser to the cloud's metadata server or another private
     address, because Playwright's route handler never sees where a redirect leads.
3. **Chunks** semantically (`src/chunk.ts`): markdown splits at `#`/`##`/`###` and
   fenced code (code fences kept atomic); code files split at top-level
   boundaries; ~1200-token cap; ~15% overlap on adjacent text chunks.
4. **Embeds** each chunk with Vertex `text-embedding-005` (`RETRIEVAL_DOCUMENT`,
   768-d) on the **regional** endpoint for the tenant's residency region (no
   `global` endpoint exists for this model).
5. **Writes** chunks to `campaigns/{campaignId}/knowledge_bases/{chunkId}` in the
   tenant's regional Firestore DB, with `embedding: FieldValue.vector(...)`, and
   advances the ticket `running → embedding → done|partial|failed`.
6. For a crawled site, **writes one page record** per page beside the chunks
   (`{owner}/{ownerId}/knowledge_pages/{ticketId}__{hash}`: address, title, path and
   up to 100 links to the same site), and removes the records a re-read no longer
   found. The app lists a source's pages from these, and the brand map reads which
   page links to which. A failure here is logged and never fails the ingest.
7. **Counts** what embedding cost, when the app passed `USAGE_METER_ENABLED=true`
   with the run: the input tokens Google reports for each chunk, added up over
   the whole job and written once, however the job ends, to the brand's usage
   meter as Search vectors (`src/embedUsage.ts`). A failed write never fails the
   ingest.

### Pictures of a public page

With `JOB_KIND=screens` a run does none of the above. It opens one public page (`PAGE_URL`) at a
computer's size and a phone's, and puts the two pictures, and a few words about them, at the one-time
addresses in `PUT_AT` (`src/screens.ts`). It is not told whose they are, opens no database and needs no
access to the files bucket, so its service account needs no new role. The page goes through the same gate
as every other, over https to public hosts only. It presses nothing: a notice that names itself as one
about cookies is hidden, never answered, and any other stays in the picture. `/api/admin/screens` in the app starts it ("Paste a link", `PRODUCT_SCREENS_ENABLED`), and its
pictures are deleted after a day if nobody keeps them.

## Keep in sync with the app

The region maps (`src/config.ts`) and the embedding request (`src/embed.ts`)
deliberately duplicate `src/lib/tenant/region.ts` and `src/lib/agents/embeddings.ts`.
The stored chunk shape must match `src/lib/types/knowledgeBase.ts`, and the page
record's must match what `listKnowledgePages` reads in `src/lib/tenant/knowledge.ts`.
The usage meter writes (`src/embedUsage.ts`, `src/productMap/usage.ts`) must match
`UsageMeterDoc` in `src/lib/types/usageMeter.ts`. Which addresses are private
(`src/ssrf.ts`) is a copy of the functions in `src/lib/security/ssrf.ts`, and a test in
the app compares the two. So does one for the sizes of a page's pictures (`src/screens.ts`,
`src/lib/productScreens/sizes.ts`).
If you change one, change the other.

## Limitations (documented, not silent)

- A site that opens only over plain http, or sends its visitors there, isn't read.
- Code chunking splits at top-level/line boundaries, not full language-aware AST
  blocks (a reasonable cross-language approximation).

## Build / test

```bash
npm install
npm run typecheck
npm test          # vitest, chunker unit tests
npm run build
```

## Provisioning + deploy

```bash
PROJECT=your-project-id bash deploy.sh
```

This creates the Artifact Registry repo (if missing), builds+pushes the image, and
creates/updates the `knowledge-scraper` Cloud Run Job (timeout 900s, 1 vCPU, 2Gi).

The crawler identifies itself as `YouGrowBot/1.0`. To name your deployment instead, set
`SCRAPER_USER_AGENT` when you run `deploy.sh` (it sets it on the job), for example
`SCRAPER_USER_AGENT="YouGrowBot/1.0 (+https://example.com/bot)" PROJECT=my-project bash deploy.sh`.
Set it on every deploy: each deploy replaces the job's environment.

IAM (grant separately):
- **Job runtime SA** (`JOB_SA`, else default compute SA): `roles/datastore.user`,
  `roles/aiplatform.user`, and secret access for `git-token-github` / `git-token-gitlab`.
- **App Hosting runtime SA**: `run.jobs.run` + `run.jobs.runWithOverrides` on this job (so the app can
  trigger it).

Secrets (optional, for private repos), with the viewer + secretAccessor + service-agent
versionManager triple:
```bash
firebase apphosting:secrets:set git-token-github --project <project>
firebase apphosting:secrets:set git-token-gitlab --project <project>
```
These two open whatever the account they came from can open, so the Job uses them only for the
brand named in the app's `ADMIN_BOOTSTRAP_TENANT_ID`. Every other brand connects its own GitHub or
GitLab in Settings › Connections.

After deploy, set in each `apphosting.<env>.yaml`:
`KNOWLEDGE_JOB_NAME=knowledge-scraper`, `KNOWLEDGE_JOB_LOCATION=<region>`, and flip
`KNOWLEDGE_RAG_ENABLED="true"` **after** the `knowledge_bases` vector index has built.
