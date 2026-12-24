import { NextResponse } from "next/server";
import { agentReadFile, brandSkillsAgentGate } from "@/lib/brandSkills/vizzy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** For Vizzy: one text file of a skill that is on (`?skill=&path=&from=`), never a script. Gated as the route above it. */
export async function GET(req: Request) {
  const gate = await brandSkillsAgentGate(req);
  const q = new URL(req.url).searchParams;
  const from = Number(q.get("from") ?? 0);
  const r = !gate.ok ? gate.result : await agentReadFile(gate.ctx, q.get("skill") ?? "", q.get("path") ?? "", Number.isSafeInteger(from) && from > 0 ? from : 0);
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
