import { NextResponse } from "next/server";
import { agentReadPublishers, publishersAgentGate } from "@/lib/publishers/agentApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * For Vizzy: the publishers a brand watches, each with this month's posts, those on the brand's
 * subjects and its top subjects. Read only. Auth: the signed canvas capability token in
 * `X-Canvas-Context`; gated by PUBLISHERS_ENABLED and the brand's access.
 */
export async function GET(req: Request) {
  const gate = await publishersAgentGate(req);
  if (!gate.ok) return NextResponse.json(gate.result.body, { status: gate.result.status });
  const r = await agentReadPublishers(gate.ctx);
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
