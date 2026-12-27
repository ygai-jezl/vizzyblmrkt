import { NextResponse } from "next/server";
import { findAdmin } from "@/lib/raise/find/admin";
import { readFindState } from "@/lib/raise/find/find";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

/**
 * Find investors on the investor board, admins only: `{ show: "suggest", tool }` before a tool that
 * finds investors is connected, `{ show: "button", tools }` after, or `{ show: "nothing" }` for a
 * funding board, a brand not set up for raising, or one that said Not for us. Asks no tool anything.
 */
export async function GET(req: Request) {
  const gate = await findAdmin(req);
  if (!gate.ok) return gate.response;
  try {
    return NextResponse.json(await readFindState(gate.ctx), { headers: noStore });
  } catch (err) {
    console.error(`[raise-find] state failed tenant=${gate.ctx.tenantId} code=${err instanceof Error ? err.name : "error"}`);
    return NextResponse.json({ error: "failed" }, { status: 500, headers: noStore });
  }
}
