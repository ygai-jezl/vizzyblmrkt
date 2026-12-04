import { NextResponse } from "next/server";
import { agentLists, listsAgentGate } from "@/lib/lists/agentApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * For Vizzy's get_lists (LISTS_ENABLED): the brand's lists as counts by stage, with stale counts and
 * their fields' names, and with `personId` the person in view's own entries (values only where Vizzy
 * may read them). Never a name or an address. Read only. Auth: the signed canvas token in
 * `X-Canvas-Context`, which names the brand and the member asking.
 */
export async function GET(req: Request) {
  const gate = await listsAgentGate(req);
  if (!gate.ok) return NextResponse.json(gate.result.body, { status: gate.result.status, headers: { "cache-control": "no-store" } });
  const q = new URL(req.url).searchParams;
  const r = await agentLists(gate.ctx, { listId: q.get("listId"), personId: q.get("personId") });
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
