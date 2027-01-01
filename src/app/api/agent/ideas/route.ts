import { NextResponse } from "next/server";
import { z } from "zod";
import { withInputs } from "@/lib/agents/inputs";
import { agentIdeas, ideasAgentGate } from "@/lib/ideas/agentView";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Query = z.object({ idea: z.string().regex(/^(?!__.*__$)[A-Za-z0-9_-]{1,128}$/).optional() });

/**
 * For Vizzy's get_ideas: what each of the brand's ideas is, who it's for, its price, what counts as a
 * yes and which claims it can prove, or one idea by its id. Read only. Gated by IDEA_OFFER_ENABLED.
 * With STAMP_INPUTS_ENABLED it also says, as `packPart`, the hash of the ideas it showed
 * (src/lib/agents/inputs.ts).
 */
export async function GET(req: Request) {
  const gate = await ideasAgentGate(req);
  if (!gate.ok) return NextResponse.json(gate.result.body, { status: gate.result.status });
  const parsed = Query.safeParse({ idea: new URL(req.url).searchParams.get("idea") ?? undefined });
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const r = await withInputs(gate.ctx, await agentIdeas(gate.ctx, parsed.data));
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
