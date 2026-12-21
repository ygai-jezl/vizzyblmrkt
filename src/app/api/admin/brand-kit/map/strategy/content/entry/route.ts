import { brandMapAdmin } from "@/lib/brandMap/adminApi";
import { isContentPlanActionsEnabled } from "@/lib/contentStrategy/flags";
import { entryFromRequest } from "@/lib/contentStrategy/adminApi";
import { isRateLimited } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A few a minute per brand: each may start a refresh review, which reads the article and searches. */
const ENTRY_LIMIT = { prefix: "content_plan_entry", burstLimit: 5, hourlyLimit: 60 };

/**
 * Start refresh, or Done for a combine, on an entry of the approved content plan
 * (CONTENT_PLAN_ACTIONS_ENABLED): origin, switch, sign-in and admin, as every change to the plan.
 */
export async function POST(req: Request) {
  const g = await brandMapAdmin(req, { on: isContentPlanActionsEnabled, offError: "content_plan_actions_disabled" });
  if (!g.ok) return g.response;
  if (await isRateLimited(`tenant:${g.ctx.tenantId}`, ENTRY_LIMIT)) return Response.json({ error: "rate_limited" }, { status: 429 });
  return entryFromRequest(g.ctx, await req.json().catch(() => null));
}
