/**
 * bq-anonymise.ts: run the BigQuery mirror's anonymising sweep (ADR-0036,
 * src/lib/analytics/anonymise.ts) by hand on one project and dataset, with your own credentials.
 * It runs the same script the app runs on its scheduled tick, so it is the way to check the sweep
 * on a seeded scratch dataset on dev before turning BQ_ANONYMISE_DELETED_ENABLED on.
 *
 * DRY RUN by default: it builds the list of documents due (a DELETE older than 25 hours, at most
 * 5,000 a table) and counts the documents and rows that would change, and changes nothing. Pass
 * --apply to rewrite them. It prints counts only, never an id or a value, and refuses a demo-*
 * project (the emulators have no BigQuery).
 *
 *   npx tsx scripts/bq-anonymise.ts --project <project> --dataset <dataset> --region us|eu|asia
 *   npx tsx scripts/bq-anonymise.ts --project <project> --dataset <dataset> --region us|eu|asia --apply
 * Optional:  --table signups|email_events   (both by default)
 *
 * --region sets the job's location (US, EU or asia-southeast1), which must match the dataset's.
 * Auth = Application Default Credentials (`gcloud auth application-default login`): you need
 * bigquery.jobs.create on the project, and to read (and with --apply, update) the changelog tables.
 */

import { count, parseOperatorArgs, printHeader, refuse } from "./lib/operatorCli";

const TOOL = "bq-anonymise";
const args = parseOperatorArgs(TOOL, process.argv.slice(2), ["project", "dataset", "region", "table"], ["apply"]);
const APPLY = args.has("apply");
const REGIONS = ["us", "eu", "asia"] as const;
const TABLES = ["signups", "email_events"] as const;
/** How long the script waits for each table's job. */
const WAIT_MS = 15 * 60_000;

async function main() {
  const project = args.get("project") ?? refuse(TOOL, "Pass --project <project>: the Google Cloud project that holds the dataset.");
  if (project.startsWith("demo-")) refuse(TOOL, `${project} only exists in the emulators, which have no BigQuery.`);
  const dataset = args.get("dataset") ?? refuse(TOOL, "Pass --dataset <dataset>, such as waitlist_us or a scratch copy.");
  const region = args.get("region") ?? refuse(TOOL, "Pass --region us, eu or asia: it sets the job's location.");
  if (!(REGIONS as readonly string[]).includes(region)) refuse(TOOL, "--region takes us, eu or asia.");
  const table = args.get("table");
  if (table && !(TABLES as readonly string[]).includes(table)) refuse(TOOL, "--table takes signups or email_events.");

  // Library code loads after the arguments are checked.
  const { mirrorTargetFor } = await import("@/lib/analytics/bigquery");
  const { SWEEP, sweepTable } = await import("@/lib/analytics/anonymise");
  const target = mirrorTargetFor(region as (typeof REGIONS)[number], project, dataset) ?? refuse(TOOL, "--project and --dataset take plain BigQuery ids.");
  const tables = table ? [table as (typeof TABLES)[number]] : [...TABLES];

  printHeader(TOOL, { project, target: `BigQuery dataset ${dataset} in ${target.location}, with Application Default Credentials` }, [
    `mode=${APPLY ? "APPLY" : "dry run"}`,
    `tables: ${tables.map((t) => `${t}_raw_changelog`).join(", ")}`,
    `due: documents with a DELETE older than ${SWEEP.WAIT_MINUTES / 60} hours, at most ${count(SWEEP.MAX_DOCS, "document")} a table`,
  ]);

  let trouble = 0;
  for (const collection of tables) {
    const r = await sweepTable(target, collection, { apply: APPLY, waitUntilMs: Date.now() + WAIT_MS });
    const what = APPLY ? `${count(r.docs, "document")} anonymised (${count(r.rows, "row")})` : `${count(r.docs, "document")} due (${count(r.rows, "row")} would change)`;
    console.log(`[${TOOL}] ${collection}: ${r.state}; ${what}; ${count(r.left, "document")} past the cap${r.error ? `; error ${r.error}` : ""}`);
    if (!["done", "capped"].includes(r.state)) trouble += 1;
  }
  if (!APPLY) console.log(`[${TOOL}] Dry run: nothing was changed. Run again with --apply to rewrite what is due.`);
  else console.log(`[${TOOL}] Run the dry run again: it should find nothing due.`);
  if (trouble > 0) {
    console.log(`[${TOOL}] ${count(trouble, "table")} didn't finish: missing (no dataset or table), denied (permissions), pending (still running in BigQuery), deferred (streaming buffer) or busy (another job); try again later.`);
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  // A short reason only: BigQuery's messages can name tables, never values, but keep it brief.
  console.error(`[${TOOL}] failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
  process.exit(1);
});
