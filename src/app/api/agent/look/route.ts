import { NextResponse } from "next/server";
import { withInputs } from "@/lib/agents/inputs";
import { agentLook, looksAgentGate } from "@/lib/looks/agentApi";
import { lookOriginFrom } from "@/lib/looks/view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * For Vizzy: the brand's look (picked or not, the six looks, whether new decks start in it and the
 * public links), so it can answer "what's our look?". No person's data. Auth: the signed canvas
 * capability token in `X-Canvas-Context`; gated by SITES_LOOKS_ENABLED. With STAMP_INPUTS_ENABLED it
 * also says, as `packPart`, the hash of what it showed (src/lib/agents/inputs.ts).
 */
export async function GET(req: Request) {
  const gate = looksAgentGate(req);
  if (!gate.ok) return NextResponse.json(gate.result.body, { status: gate.result.status });
  const r = await withInputs(gate.ctx, await agentLook(gate.ctx, {}, lookOriginFrom(req.headers)));
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
