import { NextResponse } from "next/server";
import { listsAdmin } from "@/lib/audience/admin";
import { changeListRequest, getListRequest } from "@/lib/lists/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

/** One list (LISTS_ENABLED): its definition, counts and the team. Another brand's list answers 404. */
export async function GET(req: Request, { params }: { params: Promise<{ listId: string }> }) {
  const gate = await listsAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  const { listId } = await params;
  const r = await getListRequest(gate.ctx, listId);
  return NextResponse.json(r.body, { status: r.status, headers: noStore });
}

/** List settings (admins): `{ version, name?, description?, stages?, fields? }`, or `{ version, archived }` to archive or bring back. */
export async function PATCH(req: Request, { params }: { params: Promise<{ listId: string }> }) {
  const gate = await listsAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const { listId } = await params;
  const r = await changeListRequest(gate.ctx, listId, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status, headers: noStore });
}
