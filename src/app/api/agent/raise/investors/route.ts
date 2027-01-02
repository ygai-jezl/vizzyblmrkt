import { NextResponse } from "next/server";
import { findAgentGate, findAgentRun } from "@/lib/raise/find/agentApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

/**
 * For Vizzy's find_investors, working for an admin: one search for investors through a tool the brand
 * connected and let Vizzy read, by filters in words, or with `add` one card waiting in Review from
 * the firms named. It also reads which of the brand's own investors fit what it is raising, and which
 * firms still need a person. The brand comes from the signed canvas token in `X-Canvas-Context`, never
 * the request. Nothing is in Companies until an admin adds the card.
 */
export async function POST(req: Request) {
  const gate = await findAgentGate(req);
  if (!gate.ok) return NextResponse.json(gate.result.body, { status: gate.result.status, headers: noStore });
  try {
    const r = await findAgentRun(gate.ctx, await req.json().catch(() => null));
    return NextResponse.json(r.body, { status: r.status, headers: noStore });
  } catch (err) {
    // A code only: never a filter or a firm.
    console.error(`[raise-find] agent failed tenant=${gate.ctx.tenantId} code=${err instanceof Error ? err.name : "error"}`);
    return NextResponse.json({ ok: false, error: "failed" }, { status: 500, headers: noStore });
  }
}
