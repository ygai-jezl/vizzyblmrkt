import { NextResponse } from "next/server";
import { briefAdmin } from "@/lib/raise/brief/admin";
import { readInvestorFirms } from "@/lib/raise/brief/read";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

/**
 * The investors on the brand's own lists (RAISE_BRIEF_ENABLED), admins only: `{ show: true, brief,
 * firms, total, complete, stage }`, each firm with what its list says beside what the brand is raising,
 * or `{ show: false }` for a brand with no investor board. It reads and changes nothing.
 */
export async function GET(req: Request) {
  const gate = await briefAdmin(req);
  if (!gate.ok) return gate.response;
  try {
    return NextResponse.json(await readInvestorFirms(gate.ctx), { headers: noStore });
  } catch (err) {
    console.error(`[raise-brief] firms failed tenant=${gate.ctx.tenantId} code=${err instanceof Error ? err.name : "error"}`);
    return NextResponse.json({ error: "failed" }, { status: 500, headers: noStore });
  }
}
