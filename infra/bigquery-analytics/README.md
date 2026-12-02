# BigQuery hybrid-analytics provisioning

Provisions the GCP side of the Phase-2 hybrid analytics pipeline. The app code
(`src/lib/analytics/bigquery.ts`, the `/api/track/view` beacon, the hybrid seams
in `analytics.ts`/`email.ts`) is already deployed but **inert**:
`ANALYTICS_BQ_ENABLED` is `"false"` in `apphosting.yaml` and unset in `apphosting.<env>.yaml`.
Until you provision this and flip the flag, the dashboard stays on Firestore.

See the BigQuery add-on in `docs/self-host.md`, `docs/ARCHITECTURE-AND-DELIVERY.md` §7 for the design, and `setup.sh` (top comment) for details.

## What it creates (per project, per region us/eu/asia)

- **3 BigQuery datasets**: `waitlist_us` (US), `waitlist_eu` (EU),
  `waitlist_asia` (asia-southeast1). Same-region as each Firestore DB so PII
  stays in-region (no cross-region JOINs, only de-identified aggregates may
  ever cross, deferred).
- **6 `firestore-bigquery-export` instances**: `signups` + `email_events`,
  each × 3 regions. Each writes a `<col>_raw_changelog` + `<col>_raw_latest`.
- **Typed views** `signups_latest` + `email_events_latest` per dataset (the BQ
  code queries these; they `JSON_VALUE`-extract from the raw `data` column).
- **`widget_views` table** per dataset (app-owned, PII-free, partitioned by
  `ingest_day`, clustered by `tenant_id,campaign_id`), written by the beacon.
- **IAM** on the App Hosting runtime SA: `bigquery.jobUser` (project, which holds
  `bigquery.jobs.create`) + dataset-scoped `dataViewer` + `dataEditor` on each
  `widget_views` table, and the project custom role `yougrowChangelogRewriter`
  (`bigquery.tables.get`, `getData` and `updateData` only: no table delete or
  schema change) on each `signups_raw_changelog` and `email_events_raw_changelog`
  table, at table level, for the sweep below. `verify` shows these grants. A role
  deleted in the last 7 days is undeleted; one deleted longer ago keeps its id
  reserved for up to 44 days, and `iam` says to pick another with
  `BQ_REWRITER_ROLE_ID=<id>`.
- **Time travel of 48 hours** on each dataset (`timetravel` step), BigQuery's
  shortest, down from the default 7 days.
- **Least-privilege Eventarc invoker** (`serviceaccounts` step): each
  `firestore-bigquery-export` function already runs as its own dedicated per-instance
  SA (`ext-fsbq-<instance>@`, Firebase-managed, dataset-scoped). This step **reuses that
  same SA as the function's invoker**: grants it `run.invoker` on only its own service +
  Pub-Sub `tokenCreator`, then overrides the auth SA on the trigger's Pub-Sub **push
  subscription** off the broad default compute SA. (The trigger destination is a gen2
  Cloud Function, so `eventarc triggers update --service-account` is rejected; the push
  subscription is the writable lever.) The runtime SA is left untouched.

## Run order (a staging project first, validate, then production)

Run the steps **one at a time**: the extension deploy must finish before
`schema`/`backfill`/`validate` (they need the `*_raw_latest` views the extensions
create). `extensions` writes the `.env` files to the **repo-root** `extensions/`
and registers the 6 instances in the repo-root `firebase.json` automatically.

```bash
cd infra/bigquery-analytics
./setup.sh datasets   <project>
./setup.sh extensions <project>
# deploy from the repo root (where firebase.json lives); may prompt to enable
# APIs + accept the extension IAM, and provisions 6 Cloud Functions (~minutes):
( cd ../.. && firebase deploy --only extensions --project=<project> )
./setup.sh schema     <project>
./setup.sh serviceaccounts <project>
./setup.sh iam        <project>
./setup.sh timetravel <project>
./setup.sh backfill   <project>
./setup.sh validate   <project>
```

Then **flip the flag** for the env and deploy:

```yaml
# apphosting.<env>.yaml
- variable: ANALYTICS_BQ_ENABLED            { value: "true" }
- variable: NEXT_PUBLIC_ANALYTICS_BQ_ENABLED { value: "true" }
- variable: BQ_ANONYMISE_DELETED_ENABLED     { value: "true" }
```

`BQ_ANONYMISE_DELETED_ENABLED` is separate and needs `iam` and `timetravel` first
(see below). `npm run selfhost -- --apply addon:bigquery` runs both and turns it on.

Commit + push the live branch and let the backend roll out. Re-run the whole
sequence for each other project (e.g. production) once the first is validated.

## Gotchas

- **Extension param keys drift between versions.** If `firebase deploy --only
  extensions` rejects a key in a `.env`, run `firebase ext:install
  firebase/firestore-bigquery-export` once interactively to confirm the current
  names, then fix the `.env` files.
- **Trigger LOCATION must sit inside the source DB's location** (nam5 →
  `us-central1`, eur3 → `europe-west4`, asia-southeast1 → `asia-southeast1`),
  or Eventarc delivery silently fails.
- `schema` depends on the extensions having created `<col>_raw_latest`; run it
  **after** the extension deploy (the view exists at install, before any data).
- **Eventarc push 403 → no data reaches BigQuery.** The extension's trigger runs as
  the default compute SA, which Firebase does **not** reliably grant `run.invoker` on
  the function's Cloud Run service, so every push silently 403s. `serviceaccounts`
  fixes this by reusing each function's own dedicated SA as its invoker (with
  `run.invoker` on its service) and overriding the auth SA on the trigger's Pub-Sub push
  subscription off the compute SA. **Re-run `./setup.sh serviceaccounts <project>` after
  any `firebase deploy --only extensions`**, the deploy recreates the trigger +
  subscription, resetting the push auth SA back to the compute SA. Symptom of regression:
  403s in the `ext-fsbq-*` Cloud Run request logs + BigQuery tables stop growing.
- **Audit logs** (BigQuery DATA_READ/DATA_WRITE) are left as a deliberate manual
  step, see `iam`'s note.
- **Deleted rows are anonymised by a sweep** (ADR-0036,
  `BQ_ANONYMISE_DELETED_ENABLED`, `src/lib/analytics/anonymise.ts`). The extension
  keeps every version of a document in `<col>_raw_changelog`, and a DELETE row's
  `old_data` holds the whole record. In two windows a day (03:00 to 05:00 and
  15:00 to 17:00 UTC, a try on each 2 minute tick until a table has nothing
  left), the app runs one multi-statement query per table, entirely in BigQuery
  and with no query parameters, so no id or value reaches the job history. It
  finds documents with a DELETE older than 25 hours (reading only the DELETE
  rows' id, name, operation and time) and, only if any are due, rewrites every
  row up to each one's latest DELETE in one UPDATE: `data` and `old_data` keep only an allowlist (tenant, launch,
  status, times, amount referred, the UTM source, medium and campaign up to 100
  characters, the referrer's registered domain, whether they were referred; for
  email events tenant, launch, journey, step, arm, type and time) plus
  `"_anon":true`, the document's id and name (and an event's `signupId` and
  `personId`) become one random token, and `event_id` is cleared. A person who
  joined again keeps their later rows. Live documents are untouched; deleted
  ones were already out of the typed views. One count changes: an imported copy
  of a deleted document in the EU or Asia dataset (the backfill names it in
  `(default)`) stops counting as live, which corrects an overcount.
- **Timing**: anonymised within 35 hours of the delete (25 hours of wait, then up
  to 10 hours to the next window); each failed window adds 12 hours (47, 59, 71).
  The data processing agreement says "within three days", which holds even with
  three failed windows in a row. The earlier versions stay readable by time
  travel for 48 hours more, then 7 days in Google's fail-safe, which nobody can
  query: gone within about 12 days even then ("within 14 days" in the
  agreement). Needs `iam` (the table-level custom role) and `timetravel`. With
  the switch off, the changelog keeps every version, as before.
- **Slow jobs**: the lane waits for its jobs up to 100 seconds from the tick's
  start; a longer one finishes in BigQuery, and that table is held on that
  instance for 10 minutes so copies don't queue up behind it.
- **Why 25 hours**: the export's trigger events are kept 24 hours (Eventarc), and
  a failed write is retried 5 times from 60 seconds (its Cloud Tasks queue). A
  version that lands later than that, after its document was anonymised, stays
  live under the original id; `validate` would show BigQuery counting more than
  Firestore. A version still in the streaming buffer (BigQuery refuses to change
  rows streamed in the last 30 to 90 minutes) makes that try fail as a whole, and
  the next tick tries again.
- **Alerts**: WARNING log lines with `jsonPayload.code` `BQ_ANONYMISE_MISSING`
  (a dataset named in `BQ_DATASET_*` isn't there), `BQ_ANONYMISE_DENIED` (run
  `iam`), `BQ_ANONYMISE_WINDOW_LEFT` or `BQ_ANONYMISE_WINDOW_FAILED` (a window's
  last try ended with documents left, or didn't finish; a table held for that
  instance's own slow job doesn't count). A missing table fails the script's
  first statement with BigQuery's own notFound error: a dataset with no
  changelog table (`datasets` makes all three, but a copy without the EU or Asia
  region has no export there) is nothing to do, at INFO. Counts only.
- **Cost**: a try with nothing due reads only the id, name, operation and time
  columns (about 200 bytes a row) and runs no UPDATE; only a try with documents
  due reads `data` and `old_data`.
- **By hand**: `npx tsx scripts/bq-anonymise.ts --project <project> --dataset
  <dataset> --region us|eu|asia` runs the same sweep with your own credentials,
  as a dry run (counts only, no change); add `--apply` to rewrite. Use it on a
  seeded scratch dataset first.
