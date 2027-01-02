import { NextResponse } from "next/server";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { forTenant } from "@/lib/tenant";
import { createContentPlan, listContentPlans } from "@/lib/tenant/workspaceContent";
import { wakeLiveWatch } from "@/lib/content/blog/liveWatchWake";
import { IntakeSchema, planFromIntake } from "@/lib/content/create/intake";
import { syncPlanPageSoftly } from "@/lib/content/blog/pageActions";
import { reconcileWithSavedMap } from "@/lib/content/blog/mapActions";
import { cameFromOf } from "@/lib/content/blog/cameFrom";
import { briefWithPick } from "@/lib/brandStrategy/basedOn";
import { usedPick } from "@/lib/nextUp/pick";
import { briefWithRun } from "@/lib/autopilot/runs";
import { isTheirFiguresEnabled } from "@/lib/content/blog/flags";
import { isWhatsNewProduct } from "@/lib/whatsNew/newsletter";
import { brandHasWhatsNew } from "@/lib/whatsNew/access";
import { angleDraftIdOf, pairUsedAngle } from "@/lib/aiDrafts/places/angle";
import { mayMakeCarousels } from "@/lib/carousel/access";
import { isPostPlan } from "@/lib/content/create/ownPost";
import { mayWriteReleases } from "@/lib/pressReleases/access";
import { isReleasePlan } from "@/lib/pressReleases/kind";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Create a ContentPlan from intake (graph empty; the Architect builds it next). */
export async function POST(req: Request, { params }: { params: Promise<{ workspaceId: string }> }) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { workspaceId } = await params;
  const ws = await forTenant(ctx).workspaces.getById(workspaceId);
  if (!ws) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const parsed = IntakeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_input", issues: parsed.error.issues.map((i) => i.path.join(".")) },
      { status: 400 },
    );
  }
  const fields = planFromIntake(parsed.data);
  // A LinkedIn post on its own is for a brand that may make carousels (CAROUSELS_ENABLED).
  if (isPostPlan(fields) && !(await mayMakeCarousels(ctx))) return NextResponse.json({ error: "not_included" }, { status: 403 });
  // A press release is for a brand that may write them (PRESS_RELEASES_ENABLED).
  if (isReleasePlan(fields) && !(await mayWriteReleases(ctx))) return NextResponse.json({ error: "not_included" }, { status: 403 });
  // A brand without whats_new keeps none, as with the switch off (brandHasWhatsNew).
  if (fields.whatsNewFrom && !(await brandHasWhatsNew(ctx))) delete fields.whatsNewFrom;
  // The product a newsletter takes What's new from is one of this brand's (NEWSLETTER_WHATS_NEW_ENABLED).
  if (fields.whatsNewFrom && !(await isWhatsNewProduct(ctx, fields.whatsNewFrom))) {
    return NextResponse.json({ error: "product_not_found" }, { status: 400 });
  }
  // A subject and question named by id are checked against the saved map before they're kept.
  if (fields.blog) fields.blog = await reconcileWithSavedMap(ctx, fields.blog);
  // Written from one of Next up's picks: the brief says what the pick came from, read from the stored pick.
  if (fields.blog) fields.blog = await briefWithPick(ctx, fields.blog);
  // Write it from Next up's sort: the competitors' questions are read from the stored run too, never only from the page.
  const runId = parsed.data.blog?.runId;
  if (fields.blog && runId && isTheirFiguresEnabled()) fields.blog = await briefWithRun(ctx, fields.blog, runId);
  // Where the article came from, from what the brand has stored: never what the page says (RULE_RESULTS_KEPT_ENABLED).
  const cameFrom = await cameFromOf(ctx, fields, { runId });
  const plan = await createContentPlan(ctx, workspaceId, { ...fields, ...(cameFrom ? { cameFrom } : {}) });
  // A suggested angle the wizard sent back is used as written or as edited (AI_DRAFTS_KEPT_ENABLED; soft).
  await pairUsedAngle(ctx, { id: angleDraftIdOf(body?.angleDraftId), spark: fields.scope.spark, planId: plan.id });
  // Written from one of Next up's picks: the pick counts kept once (LOOPS_ENABLED), read on the server by the brief's question.
  if (fields.blog?.primaryRef) await usedPick(ctx, fields.blog.primaryRef);
  // A plan made with its article's address: Found live checks it at its next look.
  if (plan.strategy.hubUrl) await wakeLiveWatch(ctx);
  // A new blog article is a planned page on the brand map (its pages switch on).
  await syncPlanPageSoftly(ctx, { workspaceId, planId: plan.id, plan });
  return NextResponse.json({ plan });
}

/** List the workspace's content plans (newest first). */
export async function GET(req: Request, { params }: { params: Promise<{ workspaceId: string }> }) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { workspaceId } = await params;
  const ws = await forTenant(ctx).workspaces.getById(workspaceId);
  if (!ws) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const plans = await listContentPlans(ctx, workspaceId);
  return NextResponse.json({ plans });
}
