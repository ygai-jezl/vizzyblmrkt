import { NextResponse } from "next/server";
import { learnedFor } from "@/lib/loops/read";
import { faqAgentChange, faqAgentGate, faqAgentRead } from "@/lib/raise/said/faqApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const send = (r: { status: number; body: unknown }) => NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });

/**
 * For Vizzy's get_raise_faq and edit_raise_faq (RAISE_REASONS_ENABLED with VIZZY_RAISE_ENABLED): the
 * brand's FAQ of questions investors asked. The brand comes from the signed canvas token in
 * `X-Canvas-Context`, never the request. Changes are for admins.
 */
export async function GET(req: Request) {
  const gate = await faqAgentGate(req);
  if (!gate.ok) return send(gate.result);
  return send(await faqAgentRead(gate.ctx));
}

export async function POST(req: Request) {
  const gate = await faqAgentGate(req);
  if (!gate.ok) return send(gate.result);
  // What made a drafted answer (LOOPS_ENABLED): Vizzy's raise writing, kept on the answer.
  const { stamp } = await learnedFor(gate.ctx, "raise_write", { by: "vizzy" });
  return send(await faqAgentChange(gate.ctx, await req.json().catch(() => null), { made: "unstamped" in stamp ? null : stamp }));
}
