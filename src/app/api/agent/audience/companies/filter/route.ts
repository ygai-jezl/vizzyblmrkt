import { NextResponse } from "next/server";
import { agentCompanyFilter, vizzyCompanyFieldsAgentGate } from "@/lib/audience/agentCompanies";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * For Vizzy: the brand's companies whose readable fields meet every condition (an option, options a
 * multi select holds, a range of numbers or days, whether a field is set), at most 50 of them with
 * their name, web address, how many people are linked and the values asked about, and how many
 * match in all. Read only. Auth: the signed canvas token; gated by VIZZY_COMPANY_FIELDS_ENABLED.
 */
export async function POST(req: Request) {
  const gate = vizzyCompanyFieldsAgentGate(req);
  if (!gate.ok) return NextResponse.json(gate.result.body, { status: gate.result.status });
  const r = await agentCompanyFilter(gate.ctx, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
