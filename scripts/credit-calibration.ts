/**
 * credit-calibration.ts: read only. What each brand's month cost Google, from its usage meter (token
 * kinds, web searches, images, search vectors and voice seconds at the list prices in
 * src/lib/plans/modelPrices.ts), set against the AI credits its actions earned
 * (src/lib/plans/credits.ts). For each action it prints the cost of a credit, flagging any outside
 * $0.008 to $0.012 (the anchor is about a cent a credit), and for each plan how full its
 * organisations' allowances got. Nothing is written. Counts and costs only, never a person.
 *
 *   GOOGLE_CLOUD_PROJECT=<your-project> npx tsx scripts/credit-calibration.ts --month 2026-12
 *   GOOGLE_CLOUD_PROJECT=demo-yougrow npx tsx scripts/credit-calibration.ts --local
 * Optional:  --month YYYY-MM (default this month, UTC)   --tenant <tenantId> (one brand)
 *
 * Run it on 2 to 4 weeks of token kinds before the price table is signed off. Check Google's prices
 * again first (PRICES_CHECKED_ON says when they were read).
 *
 * Auth = Application Default Credentials (`gcloud auth application-default login`).
 */

import type { UsageMeterDoc } from "@/lib/types/usageMeter";
import { count, parseOperatorArgs, printHeader, refuse, settleEnvironment } from "./lib/operatorCli";

const TOOL = "credit-calibration";
const args = parseOperatorArgs(TOOL, process.argv.slice(2), ["month", "tenant"], ["local"]);

const usd = (v: number) => `$${v.toFixed(v < 1 ? 4 : 2)}`;
const pct = (v: number | null) => (v === null ? "no limit" : `${Math.round(v * 100)}%`);

async function main() {
  const month = args.get("month") ?? new Date().toISOString().slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) refuse(TOOL, "--month takes YYYY-MM.");
  const where = settleEnvironment(TOOL, args.has("local"));
  // Imported after the environment is settled, so the library reads it.
  const tenantLib = await import("@/lib/tenant");
  const { usageMeterId } = await import("@/lib/plans/meter");
  const { brandMonthCost, calibrateActions, allowanceFullness, CENTS_PER_CREDIT } = await import("@/lib/plans/calibration");
  const { PRICES_CHECKED_ON } = await import("@/lib/plans/modelPrices");
  const { PRICES_PROVISIONAL } = await import("@/lib/plans/credits");
  const { allowanceLimit, planById } = await import("@/lib/plans/catalog");
  printHeader(TOOL, where, [`month=${month} (read only)`, `Google prices as read on ${PRICES_CHECKED_ON}${PRICES_PROVISIONAL ? "; the credit table is still provisional" : ""}`]);

  const only = args.get("tenant");
  const tenants = (await tenantLib.listAllTenants()).filter((t) => !only || t.id === only);
  const months: Array<ReturnType<typeof brandMonthCost> & { organisationId: string | null }> = [];
  let unread = 0;
  for (const t of tenants) {
    const ctx = { tenantId: t.id, region: t.region, source: "system" as const };
    const doc = (await tenantLib
      .forTenant(ctx)
      .usageMeters.getById(usageMeterId(t.id, month))
      .catch(() => {
        unread += 1;
        return null;
      })) as UsageMeterDoc | null;
    if (!doc) continue;
    months.push({ ...brandMonthCost(doc), organisationId: t.organisationId ?? null });
  }
  console.log(`[${TOOL}] ${count(months.length, "brand month")} read of ${count(tenants.length, "brand")}${unread ? `, ${count(unread, "meter")} that couldn't be read` : ""}.`);
  if (!months.length) return;

  const total = months.reduce((s, m) => s + m.total, 0);
  const credits = months.reduce((s, m) => s + m.credits.total, 0);
  const overhead = months.reduce((s, m) => s + m.overhead, 0);
  const unattributed = months.reduce((s, m) => s + m.unattributed, 0);
  console.log(`  Google cost ${usd(total)}, ${credits.toLocaleString("en-US")} credits earned${credits ? ` (${usd(total / credits)} a credit, overhead included)` : ""}.`);
  console.log(`  Free work (overhead) ${usd(overhead)}. Paid work with no action counted ${usd(unattributed)}.`);

  console.log(`\n  Each action, a credit's cost (flagged outside ${usd(CENTS_PER_CREDIT.low)} to ${usd(CENTS_PER_CREDIT.high)}):`);
  for (const a of calibrateActions(months)) {
    const per = a.perCredit === null ? "no credits" : `${usd(a.perCredit)} a credit`;
    console.log(`  ${a.flagged ? "!" : " "} ${a.label}: ${a.count.toLocaleString("en-US")} done, ${a.credits.toLocaleString("en-US")} credits, ${usd(a.cost)}, ${per}`);
  }

  // Each organisation's month against its allowance, by plan (read only: brands listed now).
  const byOrg = new Map<string, number>();
  for (const m of months) if (m.organisationId) byOrg.set(m.organisationId, (byOrg.get(m.organisationId) ?? 0) + m.credits.total);
  const byPlan = new Map<string, number[]>();
  for (const [orgId, used] of byOrg) {
    const org = await tenantLib.getOrganisation(orgId).catch(() => null);
    const plan = org ? planById(org.plan) : null;
    if (!org || !plan) continue;
    const users = plan.perUser.includes("aiCreditsPerMonth") ? (await tenantLib.organisationUserIds(org).catch(() => new Set<string>())).size : null;
    const full = allowanceFullness(used, allowanceLimit(plan, "aiCreditsPerMonth", users, org));
    if (full !== null) byPlan.set(plan.name, [...(byPlan.get(plan.name) ?? []), full]);
  }
  if (byPlan.size) {
    console.log("\n  How full each plan's allowance got (organisations with credits this month):");
    for (const [plan, fulls] of byPlan) {
      const sorted = [...fulls].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)] ?? null;
      console.log(`    ${plan}: ${count(sorted.length, "organisation")}, median ${pct(median)}, highest ${pct(sorted.at(-1) ?? null)}`);
    }
  }
}

main().catch((err) => {
  console.error(`[${TOOL}] failed:`, err instanceof Error ? err.message : err);
  process.exit(1);
});
