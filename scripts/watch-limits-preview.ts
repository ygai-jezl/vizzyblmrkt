/**
 * watch-limits-preview.ts: what turning WATCH_LIMITS_ENABLED on would do to every brand
 * (src/lib/plans/limits.ts watchedLimit, src/lib/plans/catalog.ts watch). READ ONLY: it never
 * writes anything.
 *
 * For each brand it prints its plan, whether it may use Competitors with the switch off and on, how
 * many competitors it watches, and the competitor articles cap and the watched limit, off to on.
 * A brand that would watch more than its plan allows is flagged OVER: it keeps every competitor and
 * can add none until it is under. Plans count as on, as in the other plan dry runs.
 *
 *   GOOGLE_CLOUD_PROJECT=<your-project> npx tsx scripts/watch-limits-preview.ts
 * Optional:  --local (the emulators only)
 *
 * Export the deployment's own GRANTED_ONLY_FEATURES and FEATURE_MONTHLY_LIMITS first: the preview
 * reads them from this shell, and prints what it read.
 *
 * Auth = Application Default Credentials (`gcloud auth application-default login`).
 */

import { count, parseOperatorArgs, printHeader, settleEnvironment } from "./lib/operatorCli";

const TOOL = "watch-limits-preview";
const args = parseOperatorArgs(TOOL, process.argv.slice(2), [], ["local"]);

function say(line: string): void {
  console.log(`[${TOOL}] ${line}`);
}

async function main() {
  const where = settleEnvironment(TOOL, args.has("local"));
  // Imported after the environment is settled, so the library reads it.
  const { forTenant, listAllTenants } = await import("@/lib/tenant");
  const { previewSettingsLines, watchPreviewLine, watchPreviewOf } = await import("@/lib/plans/preview");

  printHeader(TOOL, where, previewSettingsLines());
  say("Read only: nothing is written.");

  const tenants = (await listAllTenants()).sort((a, b) => a.id.localeCompare(b.id));
  let over = 0;
  let gains = 0;
  let unread = 0;
  for (const t of tenants) {
    // Each brand's competitors are counted in its own region, through its own context.
    const watching = await forTenant({ tenantId: t.id, region: t.region, source: "system" })
      .competitors.count()
      .catch(() => null);
    if (watching === null) unread += 1;
    const p = watchPreviewOf(t, watching);
    if (p.over) over += 1;
    if (!p.before.competitors && p.after.competitors) gains += 1;
    say(watchPreviewLine(t.id, t.orgPlan ?? null, watching, p));
  }
  say(`${count(tenants.length, "brand")}: ${count(gains, "brand")} would gain Competitors, ${count(over, "brand")} would watch more than their plan allows.`);
  if (unread) say(`${count(unread, "brand")} couldn't be counted: run it again, or check those brands' regions.`);
}

main().catch((err) => {
  console.error(`[${TOOL}] failed:`, err instanceof Error ? err.message : err);
  process.exit(1);
});
