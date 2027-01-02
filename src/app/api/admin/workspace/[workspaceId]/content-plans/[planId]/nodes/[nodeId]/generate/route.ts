import { NextResponse } from "next/server";
import { AUTOPILOT_RUNNING, autopilotHolds } from "@/lib/autopilot/planLock";
import { REVIEW_RUNNING, reviewHolds } from "@/lib/content/blog/refreshHold";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { forTenant } from "@/lib/tenant";
import { getContentPlan } from "@/lib/tenant/workspaceContent";
import { fillPlanNode } from "@/lib/content/create/fillPlan";
import { isReleasePlan } from "@/lib/pressReleases/kind";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteParams = {
  params: Promise<{ workspaceId: string; planId: string; nodeId: string }>;
};

/**
 * Fill ONE node (progressive generation). Bounded: exactly one node per request,
 * no loop — the client drives the sequence over empty nodes. When the last empty
 * node is filled, the plan flips to "ready".
 */
export async function POST(req: Request, { params }: RouteParams) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { workspaceId, planId, nodeId } = await params;

  const ws = await forTenant(ctx).workspaces.getById(workspaceId);
  if (!ws) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const plan = await getContentPlan(ctx, workspaceId, planId);
  if (!plan) return NextResponse.json({ error: "not_found" }, { status: 404 });
  // A press release is written from its own page (PRESS_RELEASES_ENABLED), over the version somebody had open.
  if (isReleasePlan(plan)) return NextResponse.json({ error: "press_release" }, { status: 409 });
  // The article autopilot is writing it: nothing saves over the run until it ends or a person takes over.
  if (autopilotHolds(plan)) return NextResponse.json(AUTOPILOT_RUNNING, { status: 409 });
  // A refresh review is reading the copy: a rewrite would replace what it is about to propose changes to.
  if (await reviewHolds(ctx, plan.id)) return NextResponse.json(REVIEW_RUNNING, { status: 409 });
  const r = await fillPlanNode(ctx, { workspace: ws, plan, nodeId });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  // The outline made on the way, when one was: the canvas shows it on the brief.
  return NextResponse.json({ node: r.node, ...(r.outline ? { outline: r.outline } : {}) });
}
