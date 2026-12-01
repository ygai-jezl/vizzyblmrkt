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
- **IAM** on the App Hosting runtime SA: `bigquery.jobUser` (project) +
  dataset-scoped `dataViewer` + `dataEditor` on each `widget_views` table, and
  `dataEditor` on each `signups_raw_changelog` and `email_events_raw_changelog`
  table (table level, never the dataset), for the sweep below.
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
- **Deleted rows are anonymised by a daily sweep** (ADR-0036,
  `BQ_ANONYMISE_DELETED_ENABLED`, `src/lib/analytics/anonymise.ts`). The extension
  keeps every version of a document in `<col>_raw_changelog`, and a DELETE row's
  `old_data` holds the whole record. Once a day per region and table (from 03:00
  UTC), the app finds documents with a DELETE older than 3 hours and rewrites every
  row up to it: `data` and `old_data` keep only an allowlist (tenant, launch,
  status, times, amount referred, UTM tags, the referrer's host, whether they were
  referred; for email events tenant, launch, journey, step, arm, type and time)
  plus `"_anon":true`, and the document's id and name (and an event's `signupId`
  and `personId`) become one random token. A person who joined again keeps their
  later rows. The typed views already leave deleted documents out, so analytics
  don't change. Timing: anonymised within 27 hours of the delete (3 hours of
  wait, then the next daily run; a run that is missed or capped carries on the
  next day), the earlier versions readable by time travel for 48 hours more, then
  7 days in Google's fail-safe, which nobody can query. Needs `iam`
  (the table-level `dataEditor`) and `timetravel`. With the switch off, the
  changelog keeps every version, as before.
- **Streaming buffer**: BigQuery refuses to change rows streamed in the last 30 to
  90 minutes. The sweep's 3 hour wait keeps clear of it; a clash leaves those rows
  for the next day.
