import { NextResponse } from "next/server";
import { agentRaiseDocs, agentRaiseEvidence, raiseAgentGate } from "@/lib/raise/docs/agentApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * For Vizzy's get_raise_doc: the brand's decks, read only (VIZZY_RAISE_ENABLED). `docId` names one
 * deck; without it, the brand's only deck, or the list. `evidence=investor_seed` (or
 * investor_pre_seed, lender_loan) is get_raise_evidence: what those readers look for and what the
 * brand can show, with no deck (RAISE_NUMBERS_ENABLED). The brand comes from the signed canvas
 * token in `X-Canvas-Context`, never from the query.
 */
export async function GET(req: Request) {
  const gate = await raiseAgentGate(req);
  if (!gate.ok) return NextResponse.json(gate.result.body, { status: gate.result.status, headers: { "cache-control": "no-store" } });
  const params = new URL(req.url).searchParams;
  const evidence = params.get("evidence")?.trim();
  const docId = params.get("docId")?.trim() || null;
  const r = evidence ? await agentRaiseEvidence(gate.ctx, evidence) : await agentRaiseDocs(gate.ctx, docId);
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
