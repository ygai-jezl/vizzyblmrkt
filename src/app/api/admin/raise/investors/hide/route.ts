import { NextResponse } from "next/server";
import { findAdmin } from "@/lib/raise/find/admin";
import { hideRaiseFindSuggestion } from "@/lib/tenant/control";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

/**
 * Not for us, admins only: the board's suggestion to connect a tool that finds investors is hidden
 * for the whole brand. The tool stays in Browse under Connections, and once one is connected the
 * board shows Find investors as usual.
 */
export async function POST(req: Request) {
  const gate = await findAdmin(req);
  if (!gate.ok) return gate.response;
  const { tenantId, userId } = gate.ctx;
  if (!userId || userId.includes("@")) return NextResponse.json({ error: "forbidden" }, { status: 403, headers: noStore });
  try {
    await hideRaiseFindSuggestion(tenantId, userId);
    return NextResponse.json({ hidden: true }, { headers: noStore });
  } catch (err) {
    console.error(`[raise-find] hide failed tenant=${tenantId} code=${err instanceof Error ? err.name : "error"}`);
    return NextResponse.json({ error: "failed" }, { status: 500, headers: noStore });
  }
}
