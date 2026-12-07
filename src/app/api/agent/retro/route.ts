import { NextResponse } from "next/server";
import { agentGetRetro, retroAgentGate, retroWeekFrom, RETRO_AGENT_WORDS } from "@/lib/work/retroAgent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

/**
 * For Vizzy's get_retro (LOOPS_RETRO_ENABLED with WORK_ENABLED, learning loops step 6): this
 * copy's weekly retro, the newest entry (or `?week=`, an ISO week or a day in it) and the one before
 * it, for one of the people who run the copy, in the brand it writes into, with no count across
 * brands. Read only. The brand and the person come from the signed canvas token in
 * `X-Canvas-Context`, never from the query. The one agent route that reads the retro
 * (src/lib/work/retroAgent.test.ts scans for it).
 */
export async function GET(req: Request) {
  const gate = await retroAgentGate(req);
  if (!gate.ok) return NextResponse.json(gate.result.body, { status: gate.result.status, headers: NO_STORE });
  const week = retroWeekFrom(new URL(req.url).searchParams.get("week"));
  if (week === false) return NextResponse.json({ error: "invalid_input", message: RETRO_AGENT_WORDS.badWeek }, { status: 400, headers: NO_STORE });
  const r = await agentGetRetro(gate.ctx, { week });
  return NextResponse.json(r.body, { status: r.status, headers: NO_STORE });
}
