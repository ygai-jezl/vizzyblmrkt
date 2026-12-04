import { NextResponse } from "next/server";
import { agentRaiseUpdates, updatesAgentGate } from "@/lib/raise/updates/agentApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * For Vizzy's get_raise_update: the brand's investor updates, read only (VIZZY_RAISE_ENABLED with
 * RAISE_UPDATES_ENABLED). `updateId` names one; without it, the newest draft, or the list. The
 * brand comes from the signed canvas token in `X-Canvas-Context`, never from the query.
 */
export async function GET(req: Request) {
  const gate = await updatesAgentGate(req);
  if (!gate.ok) return NextResponse.json(gate.result.body, { status: gate.result.status, headers: { "cache-control": "no-store" } });
  const updateId = new URL(req.url).searchParams.get("updateId")?.trim() || null;
  const r = await agentRaiseUpdates(gate.ctx, updateId);
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
