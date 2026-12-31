import { NextResponse } from "next/server";
import { AUTOPILOT_RUNNING, autopilotHolds } from "@/lib/autopilot/planLock";
import { REVIEW_RUNNING, reviewHolds } from "@/lib/content/blog/refreshHold";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { forTenant, isRateLimited } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { getContentPlan, setBlogOutline } from "@/lib/tenant/workspaceContent";
import type { ContentPlan } from "@/lib/types/contentPlan";
import { keepOutline, makeOutline, outlineOn } from "@/lib/content/blog/articleOutline";
import { briefOf } from "@/lib/content/blog/brief";
import { isBlogOutlineEnabled } from "@/lib/content/blog/flags";
import { isCitableBlogPlan } from "@/lib/content/blog/hubActions";
import { askOfPlan, loadArticleMap } from "@/lib/content/blog/mapActions";
import { evidenceItems } from "@/lib/content/blog/outlineEvidence";
import { changedOutline, OutlineEditSchema } from "@/lib/content/blog/outlineView";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ workspaceId: string; planId: string }> };

/** One model call each: bounded per brand, as research is. */
const OUTLINE_LIMIT = { prefix: "blog_outline", burstLimit: 4, hourlyLimit: 30 };

type Allowed = { ctx: TenantContext; workspaceId: string; plan: ContentPlan };

const no = (error: string, status: number) => NextResponse.json({ error }, { status });

/** The checks both share, up to who is asking. The answer to refuse with, or who they are. */
async function whoAsks(req: Request): Promise<NextResponse | TenantContext> {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  if (!isBlogOutlineEnabled()) return no("blog_outline_disabled", 503);
  const ctx = await getAdminContext();
  if (!ctx) return no("unauthorized", 401);
  if (!(await outlineOn(ctx))) return no("not_included", 403);
  return ctx;
}

/** The brand's own plan, when nothing else is working on its article. */
async function planToChange(ctx: TenantContext, params: RouteParams["params"]): Promise<NextResponse | Allowed> {
  const { workspaceId, planId } = await params;
  if (!(await forTenant(ctx).workspaces.getById(workspaceId))) return no("not_found", 404);
  const plan = await getContentPlan(ctx, workspaceId, planId);
  if (!plan) return no("not_found", 404);
  if (!isCitableBlogPlan(plan)) return no("not_a_blog_plan", 409);
  // The article autopilot is writing it, from an outline of its own.
  if (autopilotHolds(plan)) return NextResponse.json(AUTOPILOT_RUNNING, { status: 409 });
  // A refresh review is reading the copy.
  if (await reviewHolds(ctx, plan.id)) return NextResponse.json(REVIEW_RUNNING, { status: 409 });
  return { ctx, workspaceId, plan };
}

/**
 * Make the article's outline from its SAVED brief, over the one there (the canvas saves first).
 * FLAG-GATED (503 until CREATE_BLOG_OUTLINE_ENABLED) and kept for brands with article_outline.
 */
export async function POST(req: Request, { params }: RouteParams) {
  const ctx = await whoAsks(req);
  if (ctx instanceof NextResponse) return ctx;
  const got = await planToChange(ctx, params);
  if (got instanceof NextResponse) return got;
  if (await isRateLimited(`tenant:${ctx.tenantId}`, OUTLINE_LIMIT)) return no("rate_limited", 429);

  const { workspaceId, plan } = got;
  const map = await loadArticleMap(ctx, {}, { ask: askOfPlan(plan) }).catch(() => null);
  let ideasUnread = false;
  const outline = await makeOutline(ctx, { workspaceId, plan, map }, { onIdeasUnread: () => (ideasUnread = true) });
  if (!outline || !(await keepOutline(ctx, { workspaceId, planId: plan.id, outline }))) return no("not_made", 502);
  return NextResponse.json({ outline, ...(ideasUnread ? { ideasUnread } : {}) });
}

/** Keep a person's change to the outline: theirs until they make it again. It calls no model. */
export async function PUT(req: Request, { params }: RouteParams) {
  const ctx = await whoAsks(req);
  if (ctx instanceof NextResponse) return ctx;
  const parsed = OutlineEditSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return no("invalid_input", 400);
  const got = await planToChange(ctx, params);
  if (got instanceof NextResponse) return got;

  const { workspaceId, plan } = got;
  const brief = briefOf(plan);
  if (!brief.outline) return no("no_outline", 409);
  // The press's sources can back a section too; which of them the writer may use is decided as it writes.
  const items = evidenceItems(brief, plan.knowledge.proofAssets ?? [], { press: true });
  const outline = changedOutline(parsed.data, brief.outline, items, new Date().toISOString());
  if (!(await setBlogOutline(ctx, workspaceId, plan.id, outline))) return no("not_found", 404);
  return NextResponse.json({ outline });
}
