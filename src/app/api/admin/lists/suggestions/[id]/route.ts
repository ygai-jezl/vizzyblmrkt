import { NextResponse } from "next/server";
import { listsAdmin } from "@/lib/audience/admin";
import { decideMoveRequest } from "@/lib/lists/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A move Vizzy suggested on a person's page (LISTS_VIZZY_ENABLED): `{ decision: "confirm" | "dismiss" | "undo", rev }`. Admins only. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await listsAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const r = await decideMoveRequest(gate.ctx, (await params).id, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
