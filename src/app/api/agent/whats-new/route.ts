import { NextResponse } from "next/server";
import { agentWhatsNew, whatsNewAgentGate } from "@/lib/whatsNew/agentApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * For Vizzy's get_whats_new (NEWSLETTER_WHATS_NEW_ENABLED): a product's latest What's new draft,
 * read only. `productId` names one; without it, the only product with What's new on, or the list
 * to ask from. The brand comes from the signed canvas token in `X-Canvas-Context`, never the query.
 */
export async function GET(req: Request) {
  const gate = await whatsNewAgentGate(req);
  if (!gate.ok) return NextResponse.json(gate.result.body, { status: gate.result.status, headers: { "cache-control": "no-store" } });
  const productId = new URL(req.url).searchParams.get("productId")?.trim() || null;
  const r = await agentWhatsNew(gate.ctx, productId);
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
