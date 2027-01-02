import { run } from "./pipeline";
import { runProductMap } from "./productMap/run";
import { runScreens } from "./screens";

/**
 * Cloud Run Job entrypoint. Reads the ticket coordinates from env (set as a
 * per-execution containerOverride by /api/admin/knowledge/ingest), runs the
 * ingest→chunk→embed→write pipeline, and updates the ticket. Exit non-zero on
 * failure so Cloud Run records the execution as failed (the pipeline has already
 * marked the ticket "failed" with lastError before this rethrows).
 */
// One image, three jobs: JOB_KIND=product_map runs repo analysis ("Learn from your repo"),
// JOB_KIND=screens takes pictures of one public page, and anything else is knowledge ingestion.
const [job, name] =
  process.env.JOB_KIND === "product_map" ? [runProductMap, "product map"] : process.env.JOB_KIND === "screens" ? [runScreens, "screens"] : [run, "ingestion"];
job()
  .then(() => {
    console.log(`[knowledge-scraper] ${name} complete`);
    process.exit(0);
  })
  .catch((err) => {
    // Messages are already credential-scrubbed by the clone layer.
    console.error(`[knowledge-scraper] ${name} failed:`, err instanceof Error ? err.message : err);
    process.exit(1);
  });
