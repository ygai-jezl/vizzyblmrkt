import { NextResponse } from "next/server";
import { isRoomCapTableEnabled } from "@/lib/raise/capTable/flags";
import { roomCapTableRead } from "@/lib/raise/capTable/room";
import { roomAdmin } from "@/lib/raise/room/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The cap table's lines under the data room's items (RAISE_CAP_TABLE_ENABLED, with the room): any
 * member reads them, read live from the brand's connected cap table and never kept. Its switches
 * first (off = 404), then the room's gate.
 */
export async function GET(req: Request) {
  if (!isRoomCapTableEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404, headers: { "cache-control": "no-store" } });
  const gate = await roomAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  const r = await roomCapTableRead(gate.ctx);
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
