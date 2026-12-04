import { NextResponse } from "next/server";
import { agentCompany, vizzyCompanyFieldsAgentGate } from "@/lib/audience/agentCompanies";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * For Vizzy: one of the brand's companies by name or web address (`q`), or our id for it
 * (`companyId`): its name, web address, how many people are linked to it and its values of the
 * Companies fields it may read (vizzyReadsCompanyField). Never anything about a person, and never
 * an email, phone, link or team member value. Auth: the signed canvas token; gated by
 * VIZZY_COMPANY_FIELDS_ENABLED.
 */
export async function GET(req: Request) {
  const gate = vizzyCompanyFieldsAgentGate(req);
  if (!gate.ok) return NextResponse.json(gate.result.body, { status: gate.result.status });
  const url = new URL(req.url);
  const r = await agentCompany(gate.ctx, { q: url.searchParams.get("q"), companyId: url.searchParams.get("companyId") });
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
