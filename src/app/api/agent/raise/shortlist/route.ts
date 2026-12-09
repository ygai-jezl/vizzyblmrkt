import { NextResponse } from "next/server";
import { fitAgentGate, fitAgentRead } from "@/lib/raise/shortlist/agentApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const send = (r: { status: number; body: unknown }) => NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });

/**
 * For Vizzy's investor_fit_read (RAISE_SHORTLIST_ENABLED): the firms of the people on the brand's
 * board with their fields, the brand's category and its decks' round. GET reads them all; POST
 * narrows them with `where` conditions. Never a person. The brand comes from the signed canvas
 * token in `X-Canvas-Context`, never the request. Read only.
 */
export async function GET(req: Request) {
  const gate = await fitAgentGate(req);
  if (!gate.ok) return send(gate.result);
  return send(await fitAgentRead(gate.ctx, null));
}

export async function POST(req: Request) {
  const gate = await fitAgentGate(req);
  if (!gate.ok) return send(gate.result);
  return send(await fitAgentRead(gate.ctx, await req.json().catch(() => ({ bad: true }))));
}
