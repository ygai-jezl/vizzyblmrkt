import { NextResponse } from "next/server";
import { newsletterAdmin } from "@/lib/newsletter/adminGate";
import { startWeeklyIssue } from "@/lib/newsletter/issue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Write this week's issue of the brand's newsletter: makes the week's plan once and answers where
 * its canvas opens. Anyone on the team may, as with any draft.
 */
export async function POST(req: Request) {
  const gate = await newsletterAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  const r = await startWeeklyIssue(gate.ctx);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json(r, { status: r.created ? 201 : 200 });
}
