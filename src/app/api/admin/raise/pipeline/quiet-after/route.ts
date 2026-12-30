import { NextResponse } from "next/server";
import { raiseAdmin } from "@/lib/raise/pipeline/admin";
import { setQuietAfter } from "@/lib/raise/pipeline/quietAfter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The board's Quiet after (INVESTOR_QUIET_LEARNING_ENABLED, Work task 53): an admin sets the days
 * without a touch before someone is quiet, { from, to }, one of 7, 14, 21 or 30. 409 when it isn't
 * `from` any more.
 */
export async function PUT(req: Request) {
  const gate = await raiseAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const r = await setQuietAfter(gate.ctx, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
