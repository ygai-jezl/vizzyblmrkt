import { NextResponse } from "next/server";
import { z } from "zod";
import { resultsAgentGate } from "@/lib/metrics/agentGate";
import { pageResultsAnswer } from "@/lib/metrics/results";
import { isSitesPagesEnabled } from "@/lib/sites/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Query = z.object({
  launch: z.string().trim().min(1).max(200).regex(/^[^/]+$/),
  days: z.enum(["7", "30"]).default("7"),
});

/**
 * For Vizzy's get_page_results: an idea's page visits, sign-ups and sign-up rate over the last 7
 * or 30 days, per page and per source, with the meaning of every number. Totals only, never a
 * visit or a person. Gated by RESULTS_CHAT_ENABLED and SITES_PAGES_ENABLED.
 */
export async function GET(req: Request) {
  if (!isSitesPagesEnabled()) return NextResponse.json({ error: "sites_pages_disabled" }, { status: 503 });
  const gate = await resultsAgentGate(req);
  if (!gate.ok) return NextResponse.json(gate.result.body, { status: gate.result.status });
  const url = new URL(req.url);
  const parsed = Query.safeParse({
    launch: url.searchParams.get("launch") ?? undefined,
    days: url.searchParams.get("days") ?? undefined,
  });
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const r = await pageResultsAnswer(gate.ctx, { launch: parsed.data.launch, days: parsed.data.days === "30" ? 30 : 7 });
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
