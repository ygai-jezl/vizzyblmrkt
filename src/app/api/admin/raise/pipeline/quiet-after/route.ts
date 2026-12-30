import { NextResponse } from "next/server";
import { raiseAdmin } from "@/lib/raise/pipeline/admin";
import type { ApiResult } from "@/lib/raise/pipeline/board";
import { keepQuietAfter, setQuietAfter } from "@/lib/raise/pipeline/quietAfter";
import type { TenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The board's Quiet after (INVESTOR_QUIET_LEARNING_ENABLED, Work task 53): an admin sets the days
 * without a touch before someone is quiet, { from, to }, one of 7, 14, 21 or 30. 409 when it isn't
 * `from` any more.
 */
export const PUT = (req: Request) => answer(req, setQuietAfter);

/** Keep it at `from`, where the board offered `to`: the offer rests a while. 409 when that isn't offered any more. */
export const POST = (req: Request) => answer(req, keepQuietAfter);

async function answer(req: Request, act: (ctx: TenantContext, raw: unknown) => Promise<ApiResult>): Promise<Response> {
  const gate = await raiseAdmin(req, { mutate: true, quietAfter: true });
  if (!gate.ok) return gate.response;
  const r = await act(gate.ctx, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
