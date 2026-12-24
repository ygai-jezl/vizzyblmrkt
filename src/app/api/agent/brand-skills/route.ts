import { NextResponse } from "next/server";
import { agentListSkills, agentLoadSkill, brandSkillsAgentGate } from "@/lib/brandSkills/vizzy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * For Vizzy: the brand's skills that are on (names and "use when"), or one of them whole with
 * `?skill=<id or name>`. Read only. Auth: the signed canvas capability token in `X-Canvas-Context`
 * (the brand comes from it); gated by BRAND_SKILLS_ENABLED and the brand's plan.
 */
export async function GET(req: Request) {
  const gate = await brandSkillsAgentGate(req);
  const asked = new URL(req.url).searchParams.get("skill");
  const r = !gate.ok ? gate.result : asked === null ? await agentListSkills(gate.ctx) : await agentLoadSkill(gate.ctx, asked);
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
