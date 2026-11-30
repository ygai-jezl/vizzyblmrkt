import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { ContentPlan } from "@/lib/types/contentPlan";
import type { BrandMapPage, BrandMapPageFacts } from "@/lib/types/brandMapPage";
import { planPageId } from "@/lib/types/brandMapPage";
import { forTenant } from "@/lib/tenant";
import { getContentPlan } from "@/lib/tenant/workspaceContent";
import { isBrandMapPagesEnabled, isBrandMapScaleEnabled } from "@/lib/brandMap/flags";
import { recountForRows } from "@/lib/brandMap/recount";
import { articlesGone, pickWritten } from "@/lib/nextUp/done";
import { questionsNow } from "@/lib/contentStrategy/questions";
import { buildPlanPage, pageFingerprint } from "./pageRow";
import { softly } from "./mapActions";

/**
 * Keeping the brand map's page rows in step with the articles (BRAND_MAP_PAGES_ENABLED).
 * Every write that changes a blog plan calls a hook here after its own write: at most two
 * seconds, and a failure never fails it. A row that falls behind is brought up to date by
 * the plan's next save, or by "Read what's already there". Off: nothing is read or written.
 */

export interface PageDeps {
  db?: FirestoreLike;
  now?: () => Date;
  /**
   * With the map at any size on, the subjects a written or removed row points at (before and
   * after) are recounted. "Read what's already there" turns it off: a recount pass follows it.
   */
  recount?: boolean;
}

/** Recount what a row pointed at, before and after (the map at any size; never failing the write). */
async function recountAfter(ctx: TenantContext, rows: Array<Partial<BrandMapPage> | null | undefined>, deps: PageDeps): Promise<void> {
  if (!isBrandMapScaleEnabled() || deps.recount === false) return;
  await recountForRows(ctx, rows, { db: deps.db }).catch(() => 0);
}

export type PageSync = "written" | "unchanged" | "removed" | "off";

/** Which of the questions named are open now (for Done lately once an article is deleted). */
const openNowOf = (ctx: TenantContext, deps: PageDeps) => async (ids: string[]) => {
  const now = await questionsNow(ctx, ids, { db: deps.db });
  return new Set(ids.filter((id) => now.get(id)?.state === "open"));
};

/**
 * Bring a plan's row up to date: written when its facts changed, removed when the plan is
 * gone or no longer a blog article. Reads the plan fresh unless handed one just read.
 */
export async function syncPlanPage(
  ctx: TenantContext,
  args: { workspaceId: string; planId: string; plan?: ContentPlan | null },
  deps: PageDeps = {},
): Promise<PageSync> {
  if (!isBrandMapPagesEnabled()) return "off";
  const plan = args.plan !== undefined ? args.plan : await getContentPlan(ctx, args.workspaceId, args.planId, deps.db);
  const facts = plan ? buildPlanPage(plan) : null;
  if (!facts) return (await removePlanPage(ctx, args.planId, deps)) ? "removed" : "unchanged";
  return (await writePageRow(ctx, planPageId(args.planId), facts, deps)) ? "written" : "unchanged";
}

/** Write a row when its facts changed. True when it was written. */
export async function writePageRow(ctx: TenantContext, id: string, facts: BrandMapPageFacts, deps: PageDeps = {}): Promise<boolean> {
  const fingerprint = pageFingerprint(facts);
  const row: Omit<BrandMapPage, "id" | "tenantId"> = {
    ...facts,
    fingerprint,
    updatedAt: (deps.now ?? (() => new Date()))().toISOString(),
  };
  // Each attempt of the transaction decides afresh; the last one is what was written.
  let wrote = false;
  let before: BrandMapPage | null = null;
  await forTenant(ctx, deps.db).brandMapPages.upsert(
    id,
    () => {
      wrote = true;
      before = null;
      return row;
    },
    (current) => {
      wrote = current.fingerprint !== fingerprint;
      before = current;
      return wrote ? row : null;
    },
  );
  if (!wrote) return false;
  // The recount, and Next up keeping up beside it (NEXT_UP_KEEP_UP_ENABLED): a pick whose question
  // this article answers moves to Done lately. Together, so the hook never eats the recount's time
  // in a hook's bounded wait. Not in a bulk backfill, and never failing the write.
  await Promise.all([
    recountAfter(ctx, [before, facts], deps),
    deps.recount !== false && facts.kind === "article" ? pickWritten(ctx, facts, { db: deps.db, now: deps.now }) : null,
  ]);
  return true;
}

/** Remove an article's row (its plan was deleted). True when there was one. */
export async function removePlanPage(ctx: TenantContext, planId: string, deps: PageDeps = {}): Promise<boolean> {
  if (!isBrandMapPagesEnabled()) return false;
  const pages = forTenant(ctx, deps.db).brandMapPages;
  const id = planPageId(planId);
  const row = await pages.getById(id);
  if (!row) return false;
  await pages.delete(id);
  await recountAfter(ctx, [row], deps);
  // Next up keeps up (NEXT_UP_KEEP_UP_ENABLED): its question is open again, so it leaves Done lately
  // (after the recount, so a moved map's subjects already say which questions are open).
  await articlesGone(ctx, { planIds: [planId] }, { db: deps.db, openNow: openNowOf(ctx, deps) });
  return true;
}

/** Remove every article row of a programme (it was deleted). */
export async function removeWorkspacePages(ctx: TenantContext, workspaceId: string, deps: PageDeps = {}): Promise<number> {
  if (!isBrandMapPagesEnabled()) return 0;
  const removed = await forTenant(ctx, deps.db).brandMapPages.deleteWhere([["workspaceId", "==", workspaceId]]);
  // Next up keeps up (NEXT_UP_KEEP_UP_ENABLED): the programme's articles leave Done lately.
  await articlesGone(ctx, { workspaceId }, { db: deps.db, openNow: openNowOf(ctx, deps) });
  return removed;
}

/** The hooks' form of syncPlanPage: after the caller's own write, bounded, never throwing. */
export function syncPlanPageSoftly(
  ctx: TenantContext,
  args: { workspaceId: string; planId: string; plan?: ContentPlan | null },
  deps: PageDeps = {},
): Promise<PageSync | null> {
  if (!isBrandMapPagesEnabled()) return Promise.resolve(null);
  return softly("syncing an article's page", () => syncPlanPage(ctx, args, deps));
}

/** The hooks' form of removePlanPage. */
export function removePlanPageSoftly(ctx: TenantContext, planId: string, deps: PageDeps = {}): Promise<boolean | null> {
  if (!isBrandMapPagesEnabled()) return Promise.resolve(null);
  return softly("removing an article's page", () => removePlanPage(ctx, planId, deps));
}
