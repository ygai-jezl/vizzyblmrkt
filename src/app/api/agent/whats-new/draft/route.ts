import { NextResponse } from "next/server";
import { agentDraftWhatsNew, whatsNewAgentGate } from "@/lib/whatsNew/agentApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * For Vizzy's draft_whats_new (NEWSLETTER_WHATS_NEW_ENABLED): a new What's new draft from a
 * product's merged pull requests, admins only. It saves a draft and nothing else: a person
 * approves it on the Weekly page. Body `{ productId? }`. The brand and the member come from the
 * signed canvas token in `X-Canvas-Context`.
 */
export async function POST(req: Request) {
  const gate = await whatsNewAgentGate(req);
  if (!gate.ok) return NextResponse.json(gate.result.body, { status: gate.result.status, headers: { "cache-control": "no-store" } });
  const r = await agentDraftWhatsNew(gate.ctx, await req.json().catch(() => ({})));
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
