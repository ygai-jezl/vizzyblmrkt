import { count, parseOperatorArgs, printHeader, settleEnvironment, refuse } from "./lib/operatorCli";

/**
 * consent-mailchimp-retag.ts: bring each brand's Mailchimp audience in line with its consent record
 * (piece F2, decision 7). Everyone the record stops for all of the brand's marketing (a spam report,
 * a hard bounce, an unsubscribe from before the consent check, an admin's Withdraw, with nothing on
 * since) gets the brand's stop tag, which every broadcast leaves out; every member of a launch tag
 * (waitlist-<id>, weekly-<id>) the record doesn't allow for that launch is taken off it. A member the
 * record says nothing about whose sign-up for the launch is confirmed stays, and --apply writes their
 * agreement again from the sign-up. The logic is src/lib/consent/mailchimpRetag.ts.
 *
 * DRY RUN by default: per brand, what it would change, in counts. Pass --apply to change Mailchimp.
 * Safe to run again: it changes only what differs, so a second run finds nothing to do. It prints
 * counts only, never an address or an id. Brands with no Mailchimp are skipped.
 *
 *   GOOGLE_CLOUD_PROJECT=<your-project> npx tsx scripts/consent-mailchimp-retag.ts             # dry run
 *   GOOGLE_CLOUD_PROJECT=<your-project> npx tsx scripts/consent-mailchimp-retag.ts --apply     # change Mailchimp
 *   Optional: --tenant <tenantId> (repeatable)   --local (the emulators, a demo-* project only)
 *
 * Order per environment: the consent backfill applied (scripts/consent-backfill.ts), then this, dry
 * run, read the counts, --apply, and a dry run again, all BEFORE CONSENT_CHECK_ENABLED goes on: from
 * then on every stop and agreement keeps the tags in step, and a webhook's batch leaves any it ran out
 * of time for to the next run of this. Cost: one read per launch, opt-out row and person record, one
 * read per 100 people asked, and a few Mailchimp calls per launch tag (500 members a call).
 * Auth = Application Default Credentials (`gcloud auth application-default login`) and the brand's
 * Mailchimp settings (its own key, or MAILCHIMP_API_KEY and MAILCHIMP_AUDIENCE_ID for the shared one).
 */

const TOOL = "consent-mailchimp-retag";
const args = parseOperatorArgs(TOOL, process.argv.slice(2), ["tenant"], ["apply", "local"]);
const APPLY = args.has("apply");
const ONLY = new Set(args.all("tenant"));

async function main() {
  const where = settleEnvironment(TOOL, args.has("local"));
  printHeader(TOOL, where, [`mode=${APPLY ? "APPLY" : "dry run"}${ONLY.size ? ` tenants=${[...ONLY].join(",")}` : ""}`]);
  // Library code reads the settled environment, so it loads after it.
  const { listAllTenants } = await import("@/lib/tenant");
  const { retagBrand, retagLine } = await import("@/lib/consent/mailchimpRetag");

  const tenants = (await listAllTenants()).filter((t) => !ONLY.size || ONLY.has(t.id));
  if (ONLY.size && tenants.length < ONLY.size) refuse(TOOL, "A --tenant names no brand in this project.");
  let failed = 0;
  for (const t of tenants) {
    const ctx = { tenantId: t.id, region: t.region, source: "system" as const };
    try {
      const c = await retagBrand(ctx, { apply: APPLY });
      console.log(`  ${t.id} (${t.region}): ${retagLine(c, APPLY)}`);
      failed += c.failed;
    } catch (err) {
      failed += 1;
      console.error(`  ${t.id}: failed (${err instanceof Error ? err.name : "error"})`);
    }
  }
  console.log(
    APPLY
      ? `[${TOOL}] done: ${count(tenants.length, "brand")}${failed ? `, ${failed} failed (run it again to retry)` : ""}`
      : `[${TOOL}] dry run: ${count(tenants.length, "brand")} read, nothing changed. Add --apply to change Mailchimp.`,
  );
  process.exit(failed ? 1 : 0);
}

void main();
