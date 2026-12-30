import { NextResponse } from "next/server";
import { getAdminContext } from "@/lib/auth/session";
import { isRefreshReasonLearningEnabled } from "@/lib/brandMap/flags";
import { answerRefreshReason } from "@/lib/content/blog/refreshReasons";
import { sameOriginGuard } from "@/lib/http/sameOrigin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * What an admin answers about one reason that makes a live article due
 * (REFRESH_REASON_LEARNING_ENABLED, Work task 53), with body { reason, answer }: "soon" takes the
 * offer to move it to look soon, "keep" leaves it due now, "now" moves it back. 409 when what the
 * page showed has changed.
 */
export async function POST(req: Request) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  if (!isRefreshReasonLearningEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (ctx.role !== "admin") return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const r = await answerRefreshReason(ctx, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
