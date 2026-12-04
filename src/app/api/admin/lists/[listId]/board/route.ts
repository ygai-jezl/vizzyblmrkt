import { NextResponse } from "next/server";
import { listsAdmin } from "@/lib/audience/admin";
import { boardRequest } from "@/lib/lists/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A list's board (LISTS_ENABLED): each stage's count and its 50 newest in stage; `?stage=&cursor=` for a column's next page. */
export async function GET(req: Request, { params }: { params: Promise<{ listId: string }> }) {
  const gate = await listsAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  const { listId } = await params;
  const q = new URL(req.url).searchParams;
  const r = await boardRequest(gate.ctx, listId, { stage: q.get("stage"), cursor: q.get("cursor") });
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
