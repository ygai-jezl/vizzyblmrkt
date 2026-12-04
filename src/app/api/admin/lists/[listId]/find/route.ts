import { NextResponse } from "next/server";
import { listsAdmin } from "@/lib/audience/admin";
import { findCandidatesRequest } from "@/lib/lists/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Add to a list's Find: up to 20 people or companies by name (`?q=`), each saying whether they are already in it. */
export async function GET(req: Request, { params }: { params: Promise<{ listId: string }> }) {
  const gate = await listsAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  const { listId } = await params;
  const r = await findCandidatesRequest(gate.ctx, listId, new URL(req.url).searchParams.get("q") ?? "");
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
