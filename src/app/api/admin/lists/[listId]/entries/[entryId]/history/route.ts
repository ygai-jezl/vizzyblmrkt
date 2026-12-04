import { NextResponse } from "next/server";
import { listsAdmin } from "@/lib/audience/admin";
import { entryHistoryRequest } from "@/lib/lists/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One entry's moves and changes in this list, newest first, from its record's own history. */
export async function GET(req: Request, { params }: { params: Promise<{ listId: string; entryId: string }> }) {
  const gate = await listsAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  const { listId, entryId } = await params;
  const r = await entryHistoryRequest(gate.ctx, listId, entryId);
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
