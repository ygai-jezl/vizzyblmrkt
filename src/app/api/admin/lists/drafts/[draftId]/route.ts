import { NextResponse } from "next/server";
import { listsAdmin } from "@/lib/audience/admin";
import { dismissDraftRequest, readDraftRequest } from "@/lib/lists/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };
type Params = { params: Promise<{ draftId: string }> };

/** A list Vizzy filled in (LISTS_VIZZY_ENABLED), as New list or List settings opens it: admins only. */
export async function GET(req: Request, { params }: Params) {
  const gate = await listsAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const r = await readDraftRequest(gate.ctx, (await params).draftId);
  return NextResponse.json(r.body, { status: r.status, headers: noStore });
}

/** Dismiss it: nothing is made. */
export async function DELETE(req: Request, { params }: Params) {
  const gate = await listsAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const r = await dismissDraftRequest(gate.ctx, (await params).draftId);
  return NextResponse.json(r.body, { status: r.status, headers: noStore });
}
