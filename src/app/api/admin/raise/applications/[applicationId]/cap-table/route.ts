import { NextResponse } from "next/server";
import { applicationCapTableRead, applicationsAdmin } from "@/lib/raise/applications/api";
import { isApplicationsCapTableEnabled } from "@/lib/raise/capTable/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ applicationId: string }> };
const send = (status: number, body: unknown) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

/**
 * The cap table's figures for one application's money questions (RAISE_CAP_TABLE_ENABLED, with
 * application drafts), which its page asks for after it opens: read live from the brand's connected
 * cap table as the person asking. Any member. Its switches first (off = 404), then the gate.
 */
export async function GET(req: Request, { params }: Ctx) {
  if (!isApplicationsCapTableEnabled()) return send(404, { error: "not_found" });
  const gate = await applicationsAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  const r = await applicationCapTableRead(gate.ctx, (await params).applicationId);
  return send(r.status, r.body);
}
