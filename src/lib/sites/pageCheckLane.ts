import { forTenant, type LivePageStores } from "@/lib/tenant";
import { listAllTenants, listOpenTenants } from "@/lib/tenant/registry";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { parsePageTagClaims } from "@/lib/types/pageTag";
import { runAddressPass, type AddressPassResult } from "./built/daily";
import { isSitesPagesEnabled, isSitesTagVerifyEnabled } from "./flags";
import { removePage, saveCheck } from "./launchPages";
import { checkPage, readPage, type PageReader } from "./pageCheck";
import { recheckPageAddress } from "./pageAddresses";
import { brandPageAddresses, type HomePageReader } from "./tagVerify";

/**
 * The daily check of connected pages (Work task 20, SITES_PAGES_ENABLED), a lane of the scheduled
 * tick like Found live's: each connected page is read again once its last check is a day old, and
 * each page seen on a visit is read once to confirm it. A seen page that isn't on a verified domain
 * leaves the list. One the check can't read stays, showing Couldn't reach it until its next visit:
 * a real page behind a bot screen keeps its visits, and a made-up one says so and is the first to
 * make room under the cap on seen pages. A tick checks a few pages across a few brands, starting from a different brand
 * each time, and stops at its deadline. Only pages on a brand's verified domains are ever read
 * (src/lib/sites/pageCheck.ts).
 */

export const PAGE_CHECKS = {
  EVERY_MS: 24 * 60 * 60_000,
  PAGES_PER_TICK: 20,
  BRANDS_PER_TICK: 25,
  PAGES_PER_BRAND: 10,
  /** Time a check needs: one page read, redirects and all, takes at most PAGE_READ_MS. */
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
  /** Seen pages dropped because they weren't on a verified domain. */
  dropped: number;
}

export async function runPageChecks(opts: { deadlineMs: number }, deps: PageCheckDeps = {}): Promise<PageCheckLaneResult> {
  const result: PageCheckLaneResult = { brands: 0, checked: 0, changed: 0, dropped: 0 };
  if (!isSitesPagesEnabled()) return result;
  const clock = deps.clock ?? Date.now;
  const tenants = await listOpenTenants(deps.listTenants);
  const offset = tenants.length ? Math.floor(clock() / PAGE_CHECKS.TICK_MS) % tenants.length : 0;
  const order = [...tenants.slice(offset), ...tenants.slice(0, offset)];
  for (const t of order) {
    if (result.brands >= PAGE_CHECKS.BRANDS_PER_TICK || result.checked >= PAGE_CHECKS.PAGES_PER_TICK) break;
    if (opts.deadlineMs - clock() < PAGE_CHECKS.MIN_LEFT_MS) break;
    const ctx: TenantContext = { tenantId: t.id, region: t.region, source: "system" };
    try {
      const repo = forTenant(ctx, deps.db);
      const [connected, unconfirmed] = await Promise.all([
        repo.launchPages.find({ where: [["connected", "==", true]], limit: 200 }),
        repo.launchPages.find({ where: [["connected", "==", false], ["lastCheck", "==", null]], limit: PAGE_CHECKS.PAGES_PER_BRAND }),
      ]);
      const dueConnected = connected.filter((p) => !p.lastCheck || clock() - Date.parse(p.lastCheck.at) >= PAGE_CHECKS.EVERY_MS);
      const due = [...unconfirmed, ...dueConnected].slice(0, PAGE_CHECKS.PAGES_PER_BRAND);
      if (!due.length) continue;
      result.brands += 1;
      const keys = new Map<string, string | null>();
      for (const page of due) {
        if (result.checked >= PAGE_CHECKS.PAGES_PER_TICK || opts.deadlineMs - clock() < PAGE_CHECKS.MIN_LEFT_MS) break;
        if (!keys.has(page.campaignId)) keys.set(page.campaignId, (await repo.pageKeys.getById(page.campaignId))?.keyId ?? null);
        const outcome = await checkPage(
          { url: page.url, campaignId: page.campaignId, pageKeyId: keys.get(page.campaignId) ?? null, allowedOrigins: brandPageAddresses(t, clock()) },
          deps.read ?? readPage,
        );
        result.checked += 1;
        if (!page.connected && outcome === "not_verified") {
          await removePage(ctx, page, { db: deps.db });
          result.dropped += 1;
          continue;
        }
        if (outcome !== page.lastCheck?.result) result.changed += 1;
        await saveCheck(ctx, page, outcome, { db: deps.db, nowMs: clock() });
      }
    } catch (err) {
      console.warn(`[page-checks] ${t.id} failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    }
  }
  return result;
}

/**
 * The weekly check of page addresses proven by a tag (SITES_TAG_VERIFY_ENABLED, Work task 34), in the
 * same lane: each proven address's home page is read again once its last check is a week old, and
 * an address that misses its tag two weeks running stops taking sign-ups, with the reason kept for
 * the Page & widget tab (src/lib/tenant/pageTags.ts). A tick checks at most a couple, from a
 * different brand each time, and stops at its deadline. Pending addresses wait for a person to
 * check them; dropped ones for a person to check again.
 */
export const TAG_CHECKS = {
  EVERY_MS: 7 * 24 * 60 * 60_000,
  PER_TICK: 2,
  MIN_LEFT_MS: PAGE_CHECKS.MIN_LEFT_MS,
  TICK_MS: PAGE_CHECKS.TICK_MS,
} as const;

export interface TagCheckLaneResult {
  brands: number;
  checked: number;
  /** Proven addresses that stopped taking sign-ups this tick. */
  dropped: number;
}

export async function runTagRechecks(
  opts: { deadlineMs: number },
  deps: Omit<PageCheckDeps, "read"> & { readHome?: HomePageReader } = {},
): Promise<TagCheckLaneResult> {
  const result: TagCheckLaneResult = { brands: 0, checked: 0, dropped: 0 };
  if (!isSitesTagVerifyEnabled()) return result;
  const clock = deps.clock ?? Date.now;
  const tenants = (await listOpenTenants(deps.listTenants)).filter((t) => (t.pageTagOrigins?.length ?? 0) > 0);
  const offset = tenants.length ? Math.floor(clock() / TAG_CHECKS.TICK_MS) % tenants.length : 0;
  const order = [...tenants.slice(offset), ...tenants.slice(0, offset)];
  for (const t of order) {
    if (result.checked >= TAG_CHECKS.PER_TICK || opts.deadlineMs - clock() < TAG_CHECKS.MIN_LEFT_MS) break;
    const due = parsePageTagClaims(t.pageTagClaims).filter((c) => c.state === "proven" && (!c.lastCheckAt || clock() - Date.parse(c.lastCheckAt) >= TAG_CHECKS.EVERY_MS));
    if (!due.length) continue;
    result.brands += 1;
    for (const claim of due) {
      if (result.checked >= TAG_CHECKS.PER_TICK || opts.deadlineMs - clock() < TAG_CHECKS.MIN_LEFT_MS) break;
      try {
        const out = await recheckPageAddress(t.id, claim, { db: deps.db, clock, ...(deps.readHome ? { read: deps.readHome } : {}) });
        result.checked += 1;
        if (out?.claim.state === "dropped") result.dropped += 1;
      } catch (err) {
        console.warn(`[tag-checks] ${t.id} failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
      }
    }
  }
  return result;
}

/**
 * The scheduled tick's page lane: the daily pass over brands' own addresses first (built/daily.ts),
 * then the weekly tag checks (a couple at most), then the daily page checks, sharing one read of the
 * brands. Each part does nothing with its switch off. A stopped brand's address is looked at too,
 * since that is how its pages leave it; nothing else here runs for one.
 */
export async function runPageLane(
  opts: { deadlineMs: number },
  deps: PageCheckDeps & LivePageStores & { readHome?: HomePageReader } = {},
): Promise<PageCheckLaneResult & { tags: TagCheckLaneResult; addresses: AddressPassResult }> {
  let listed: Promise<Tenant[]> | null = null;
  const listTenants = () => (listed ??= (deps.listTenants ?? listAllTenants)());
  const addresses = await runAddressPass(opts, { ...deps, controlDb: deps.db, listTenants });
  const tags = await runTagRechecks(opts, { ...deps, listTenants });
  const pages = await runPageChecks(opts, { ...deps, listTenants });
  return { ...pages, tags, addresses };
}
