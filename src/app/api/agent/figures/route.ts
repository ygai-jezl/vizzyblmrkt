import { NextResponse } from "next/server";
import { withInputs } from "@/lib/agents/inputs";
import { agentFigures, figuresAgentGate } from "@/lib/brandFigures/agentApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * For Vizzy's get_brand_figures: what the brand can say from its own product's data, read only.
 * Gated by BRAND_FIGURES_ENABLED. With STAMP_INPUTS_ENABLED it also says, as `packPart`, the hash of
 * the figures it showed (src/lib/agents/inputs.ts).
 */
export async function GET(req: Request) {
  const gate = await figuresAgentGate(req);
  if (!gate.ok) return NextResponse.json(gate.result.body, { status: gate.result.status });
  const r = await withInputs(gate.ctx, await agentFigures(gate.ctx));
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
