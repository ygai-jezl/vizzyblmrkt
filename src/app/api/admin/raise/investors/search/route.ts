import { NextResponse } from "next/server";
import { humanActor } from "@/lib/connectors/grants";
import { findAdmin, SearchBody, searchedTooMuch } from "@/lib/raise/find/admin";
import { searchInvestors } from "@/lib/raise/find/find";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

/**
 * One search for investors, admins only, by the filters picked: it uses one of the brand's reads with
 * the tool. Each firm says whether it can be picked. Nothing found is kept. The brand is the
 * session's, and a refusal is in the connection's own words where it has them.
 */
export async function POST(req: Request) {
  const gate = await findAdmin(req);
  if (!gate.ok) return gate.response;
  const ctx = gate.ctx;
  const body = SearchBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "invalid_input" }, { status: 400, headers: noStore });
  if (await searchedTooMuch(ctx)) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: noStore });
  try {
    const r = await searchInvestors(ctx, humanActor(ctx), { connectionId: body.data.connectionId, ask: body.data.filters });
    if (!r.ok) return NextResponse.json({ error: r.error, ...(r.message ? { message: r.message } : {}) }, { status: r.status, headers: noStore });
    return NextResponse.json(r.value, { headers: noStore });
  } catch (err) {
    // A code only: never a filter or a firm.
    console.error(`[raise-find] search failed tenant=${ctx.tenantId} code=${err instanceof Error ? err.name : "error"}`);
    return NextResponse.json({ error: "failed" }, { status: 500, headers: noStore });
  }
}
