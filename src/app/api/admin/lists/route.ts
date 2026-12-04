import { NextResponse } from "next/server";
import { listsAdmin } from "@/lib/audience/admin";
import { createListRequest, listIndexRequest } from "@/lib/lists/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

/** People › Lists (LISTS_ENABLED): each list in use with its counts per stage and stale counts, the archived ones, and the plan's room. */
export async function GET(req: Request) {
  const gate = await listsAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  const r = await listIndexRequest(gate.ctx);
  return NextResponse.json(r.body, { status: r.status, headers: noStore });
}

/** New list (admins): `{ template, name?, description?, object?, stages?, fields? }`, after the plan's lists allowance. */
export async function POST(req: Request) {
  const gate = await listsAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const r = await createListRequest(gate.ctx, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status, headers: noStore });
}
