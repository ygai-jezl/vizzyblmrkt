import { NextResponse } from "next/server";
import { listsAdmin } from "@/lib/audience/admin";
import { changeEntryRequest, removeEntryRequest, undoRemovalRequest } from "@/lib/lists/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };
type Params = { params: Promise<{ listId: string; entryId: string }> };

/** Move (`{ stage, expect }`, a stale move answers 409) or set values (`{ values, expect? }`), admins only. */
export async function PATCH(req: Request, { params }: Params) {
  const gate = await listsAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const { listId, entryId } = await params;
  const r = await changeEntryRequest(gate.ctx, listId, entryId, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status, headers: noStore });
}

/** Remove from list (admins): answers the removal's id, for Undo. */
export async function DELETE(req: Request, { params }: Params) {
  const gate = await listsAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const { listId, entryId } = await params;
  const r = await removeEntryRequest(gate.ctx, listId, entryId);
  return NextResponse.json(r.body, { status: r.status, headers: noStore });
}

/** Undo a removal (admins): `{ undo: <the removal's id> }`. */
export async function POST(req: Request, { params }: Params) {
  const gate = await listsAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const { listId, entryId } = await params;
  const r = await undoRemovalRequest(gate.ctx, listId, entryId, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status, headers: noStore });
}
