import { NextResponse } from "next/server";
import { linkOrigin, roomLinkRequest, roomSendAdmin } from "@/lib/raise/room/sendApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const send = (r: { status: number; body: unknown }) => NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });

/** A person's room link (RAISE_ROOM_LINKS_ENABLED): `{ op: "make" | "new" | "off", personId }`. Admins only. */
export async function POST(req: Request) {
  const gate = await roomSendAdmin(req);
  if (!gate.ok) return gate.response;
  return send(await roomLinkRequest(gate.ctx, await req.json().catch(() => null), { origin: linkOrigin(req) }));
}
