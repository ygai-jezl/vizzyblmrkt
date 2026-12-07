import { NextResponse } from "next/server";
import { saidAdmin } from "@/lib/raise/said/admin";
import { decideThreeAlike } from "@/lib/raise/said/threeAlike";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Decide a Three alike card (RAISE_REASONS_ENABLED): `{ op: "make" | "dismiss", rev }`. Admins only.
 * Make saves the deck's next version with the fix, as a draft (one revise, the plan asked first).
 */
export async function POST(req: Request, { params }: { params: Promise<{ actionId: string }> }) {
  const gate = await saidAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const { actionId } = await params;
  const r = await decideThreeAlike(gate.ctx, actionId, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
