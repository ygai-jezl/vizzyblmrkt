import { NextResponse } from "next/server";
import { listsAdmin } from "@/lib/audience/admin";
import { recordListsRequest } from "@/lib/lists/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** In lists on a person's page (LISTS_ENABLED): their entries with each list's stages and fields, and the lists they could join. */
export async function GET(req: Request, { params }: { params: Promise<{ personId: string }> }) {
  const gate = await listsAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  const { personId } = await params;
  const r = await recordListsRequest(gate.ctx, "person", personId);
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
