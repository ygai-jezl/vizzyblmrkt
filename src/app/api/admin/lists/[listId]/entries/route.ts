import { NextResponse } from "next/server";
import { listsAdmin } from "@/lib/audience/admin";
import { addEntriesRequest, tableRequest } from "@/lib/lists/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

/**
 * A list's table (LISTS_ENABLED): 50 newest added first; `?stage=` one stage's, newest in it first;
 * `?sort=&dir=` or `?field=&value=` the 2,000 newest sorted or filtered in memory; `?q=` Find a name.
 */
export async function GET(req: Request, { params }: { params: Promise<{ listId: string }> }) {
  const gate = await listsAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  const { listId } = await params;
  const q = new URL(req.url).searchParams;
  const r = await tableRequest(gate.ctx, listId, {
    stage: q.get("stage"),
    sort: q.get("sort"),
    dir: q.get("dir"),
    field: q.get("field"),
    value: q.get("value"),
    q: q.get("q"),
    cursor: q.get("cursor"),
  });
  return NextResponse.json(r.body, { status: r.status, headers: noStore });
}

/** Add to a list (admins): `{ recordIds }` (up to 50) or `{ source }` (up to 2,000), at `stage`. Never adds consent. */
export async function POST(req: Request, { params }: { params: Promise<{ listId: string }> }) {
  const gate = await listsAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const { listId } = await params;
  const r = await addEntriesRequest(gate.ctx, listId, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status, headers: noStore });
}
