import { count, parseOperatorArgs, printHeader, refuse, settleEnvironment } from "./lib/operatorCli";

/**
 * consent-backfill.ts: put what each brand knew about consent before the record (piece F,
 * CONSENT_RECORD_ENABLED) on each person's record, one consent.recorded event per signal with
 * source "from before F" and the original time where one exists: confirmed sign-ups (and confirming
 * again), unsubscribes and spam reports, a product's one-click categories, each product user's basis
 * or unsubscribe, and the hand entries (whose own events from piece B are their proof, so nothing
 * new is written for them). The logic is src/lib/consent/backfill.ts.
 *
 * DRY RUN by default: per brand, how many signals of each kind it would write, and how many rows
 * make none. Pass --apply to write. Safe to run again: each event's key is fixed by its signal, so
 * nothing is written twice, and a run after a person's record was made puts their changes on it.
 * It prints counts only, never an address or an id.
 *
 *   GOOGLE_CLOUD_PROJECT=<your-project> npx tsx scripts/consent-backfill.ts                 # dry run
 *   GOOGLE_CLOUD_PROJECT=<your-project> npx tsx scripts/consent-backfill.ts --apply         # write
 *   Optional: --tenant <tenantId> (repeatable)   --before <ISO time>   --local (the emulators, a demo-* project only)
 *
 * Order per environment: CONSENT_RECORD_ENABLED on first (so new changes are recorded from now on),
 * then a dry run, read the counts, --apply, and a dry run again. That order is safe: per brand it
 * writes only signals from before the first change the record took live (or before --before, the
 * same for every brand), so a live sign-up, unsubscribe, Record or Withdraw is never copied; a hand
 * entry already on the record is skipped; and a grant from before never outranks an opt-out that
 * still holds today, or a live stop (its event is written as proof, the record left as it is).
 * "Recorded live" in the counts is what it left to the live writers. Each store is read by
 * document id within the brand, and the cut off by the event kind alone, so no new index is
 * needed. Cost: one read per sign-up, opt-out row, product user, person and consent event, and one
 * transaction per signal written. Auth = Application Default Credentials
 * (`gcloud auth application-default login`).
 */

const TOOL = "consent-backfill";
const args = parseOperatorArgs(TOOL, process.argv.slice(2), ["tenant", "before"], ["apply", "local"]);
const APPLY = args.has("apply");
const ONLY = new Set(args.all("tenant"));
const BEFORE = args.get("before") ?? null;
if (BEFORE !== null && !Number.isFinite(Date.parse(BEFORE))) refuse(TOOL, "--before needs a time, such as 2026-12-08T09:00:00Z.");

async function main() {
  const where = settleEnvironment(TOOL, args.has("local"));
  printHeader(TOOL, where, [`mode=${APPLY ? "APPLY" : "dry run"}${ONLY.size ? ` tenants=${[...ONLY].join(",")}` : ""}${BEFORE ? ` before=${new Date(BEFORE).toISOString()}` : " before=each brand's first live change"}`]);
  // Library code reads the settled environment, so it loads after it.
  const { listAllTenants } = await import("@/lib/tenant");
  const { backfillConsent, countsLine } = await import("@/lib/consent/backfill");

  const tenants = (await listAllTenants()).filter((t) => !ONLY.size || ONLY.has(t.id));
  if (ONLY.size && tenants.length < ONLY.size) refuse(TOOL, "A --tenant names no brand in this project.");
  let failed = 0;
  for (const t of tenants) {
    const ctx = { tenantId: t.id, region: t.region, source: "system" as const };
    try {
      const c = await backfillConsent(ctx, { apply: APPLY, before: BEFORE });
      console.log(`  ${t.id} (${t.region}): ${countsLine(c, APPLY)}`);
      failed += c.failed;
    } catch (err) {
      failed += 1;
      console.error(`  ${t.id}: failed (${err instanceof Error ? err.name : "error"})`);
    }
  }
  console.log(
    APPLY
      ? `[${TOOL}] done: ${count(tenants.length, "brand")}${failed ? `, ${failed} failed (run it again to retry)` : ""}`
      : `[${TOOL}] dry run: ${count(tenants.length, "brand")} read, nothing written. Add --apply to write.`,
  );
  process.exit(failed ? 1 : 0);
}

void main();
