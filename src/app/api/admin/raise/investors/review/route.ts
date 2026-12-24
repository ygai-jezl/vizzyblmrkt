import { NextResponse } from "next/server";
import { humanActor } from "@/lib/connectors/grants";
import { findAdmin, ReviewBody, searchedTooMuch } from "@/lib/raise/find/admin";
import { reviewInvestors } from "@/lib/raise/find/find";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

/**
 * The firms ticked, as one card waiting in Review, admins only: 201 `{ batch, gone, here, usage }`. The body
 * names firms by domain only; the search runs again here and the rows come from its answer (one more
 * of the brand's reads). `gone`: firms ticked that the tool no longer gives. Nothing is in Companies
 * until an admin adds the card.
 */
export async function POST(req: Request) {
  const gate = await findAdmin(req);
  if (!gate.ok) return gate.response;
  const ctx = gate.ctx;
  const body = ReviewBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "invalid_input" }, { status: 400, headers: noStore });
  if (!body.data.picked.length) return NextResponse.json({ error: "pick_some" }, { status: 400, headers: noStore });
  if (await searchedTooMuch(ctx)) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: noStore });
  try {
    const r = await reviewInvestors(ctx, humanActor(ctx), { connectionId: body.data.connectionId, ask: body.data.filters, picked: body.data.picked });
    if (!r.ok) return NextResponse.json({ error: r.error, ...(r.message ? { message: r.message } : {}), ...(r.usage ? { usage: r.usage } : {}) }, { status: r.status, headers: noStore });
    return NextResponse.json(r.value, { status: 201, headers: noStore });
  } catch (err) {
    console.error(`[raise-find] review failed tenant=${ctx.tenantId} code=${err instanceof Error ? err.name : "error"}`);
    return NextResponse.json({ error: "failed" }, { status: 500, headers: noStore });
  }
}
