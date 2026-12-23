import { NextResponse } from "next/server";
import { agentNewsletter, newsletterAgentGate } from "@/lib/newsletter/agentApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** For Vizzy's get_newsletter: the brand's one newsletter, read only. Gated by NEWSLETTER_ONE_PER_BRAND_ENABLED. */
export async function GET(req: Request) {
  const gate = await newsletterAgentGate(req);
  if (!gate.ok) return NextResponse.json(gate.result.body, { status: gate.result.status });
  const r = await agentNewsletter(gate.ctx);
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
