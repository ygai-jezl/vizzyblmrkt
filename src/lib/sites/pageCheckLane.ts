import { forTenant } from "@/lib/tenant";
import { listAllTenants } from "@/lib/tenant/registry";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { isSitesPagesEnabled } from "./flags";
import { saveCheck } from "./launchPages";
import { checkPage, readPage, type PageReader } from "./pageCheck";

/**
 * The daily check of connected pages (Work task 20, SITES_PAGES_ENABLED), a lane of the scheduled
 * tick like Found live's: each connected page is read again once its last check is a day old. A
 * tick checks a few pages across a few brands, starting from a different brand each time, and stops
 * at its deadline. Only pages on a brand's verified domains are ever read (src/lib/sites/pageCheck.ts).
 */

export const PAGE_CHECKS = {
  EVERY_MS: 24 * 60 * 60_000,
  PAGES_PER_TICK: 20,
  BRANDS_PER_TICK: 25,
  PAGES_PER_BRAND: 10,
  /** Time a check needs: one page read can take its whole time limit. */
  MIN_LEFT_MS: 9_000,
  TICK_MS: 2 * 60_000,
} as const;

export interface PageCheckDeps {
  db?: FirestoreLike;
  clock?: () => number;
  listTenants?: () => Promise<Tenant[]>;
  read?: PageReader;
}

export interface PageCheckLaneResult {
  brands: number;
  checked: number;
  changed: number;
}

export async function runPageChecks(opts: { deadlineMs: number }, deps: PageCheckDeps = {}): Promise<PageCheckLaneResult> {
  const result: PageCheckLaneResult = { brands: 0, checked: 0, changed: 0 };
  if (!isSitesPagesEnabled()) return result;
  const clock = deps.clock ?? Date.now;
  const tenants = (await (deps.listTenants ?? listAllTenants)()).filter((t) => t.status !== "suspended");
  const offset = tenants.length ? Math.floor(clock() / PAGE_CHECKS.TICK_MS) % tenants.length : 0;
  const order = [...tenants.slice(offset), ...tenants.slice(0, offset)];
  for (const t of order) {
    if (result.brands >= PAGE_CHECKS.BRANDS_PER_TICK || result.checked >= PAGE_CHECKS.PAGES_PER_TICK) break;
    if (opts.deadlineMs - clock() < PAGE_CHECKS.MIN_LEFT_MS) break;
    const ctx: TenantContext = { tenantId: t.id, region: t.region, source: "system" };
    try {
      const repo = forTenant(ctx, deps.db);
      const connected = await repo.launchPages.find({ where: [["connected", "==", true]], limit: 200 });
      const due = connected.filter((p) => !p.lastCheck || clock() - Date.parse(p.lastCheck.at) >= PAGE_CHECKS.EVERY_MS).slice(0, PAGE_CHECKS.PAGES_PER_BRAND);
      if (!due.length) continue;
      result.brands += 1;
      const keys = new Map<string, string | null>();
      for (const page of due) {
        if (result.checked >= PAGE_CHECKS.PAGES_PER_TICK || opts.deadlineMs - clock() < PAGE_CHECKS.MIN_LEFT_MS) break;
        if (!keys.has(page.campaignId)) keys.set(page.campaignId, (await repo.pageKeys.getById(page.campaignId))?.keyId ?? null);
        const outcome = await checkPage(
          { url: page.url, campaignId: page.campaignId, pageKeyId: keys.get(page.campaignId) ?? null, allowedOrigins: t.allowedOrigins ?? [] },
          deps.read ?? readPage,
        );
        result.checked += 1;
        if (outcome !== page.lastCheck?.result) result.changed += 1;
        await saveCheck(ctx, page, outcome, { db: deps.db, nowMs: clock() });
      }
    } catch (err) {
      console.warn(`[page-checks] ${t.id} failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    }
  }
  return result;
}
