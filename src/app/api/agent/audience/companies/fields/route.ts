import { NextResponse } from "next/server";
import { agentCompanyFieldList, vizzyCompanyFieldsAgentGate } from "@/lib/audience/agentCompanies";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * For Vizzy: the brand's Companies fields it may read (select, multi select, status, checkbox,
 * number, currency and date, and text fields an admin let it read while text fields are on), with
 * their options, no values, and how to filter by them. Auth: the signed canvas token; gated by
 * VIZZY_COMPANY_FIELDS_ENABLED.
 */
export async function GET(req: Request) {
  const gate = vizzyCompanyFieldsAgentGate(req);
  if (!gate.ok) return NextResponse.json(gate.result.body, { status: gate.result.status });
  const r = await agentCompanyFieldList(gate.ctx);
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
