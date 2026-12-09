import { NextResponse } from "next/server";
import { roomSendAdmin, roomSentRequest } from "@/lib/raise/room/sendApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const send = (r: { status: number; body: unknown }) => NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });

/** I sent it, on Send the room (RAISE_ROOM_LINKS_ENABLED): `{ personId }` sets Room shared and Last touch to today. Admins only. */
export async function POST(req: Request) {
  const gate = await roomSendAdmin(req);
  if (!gate.ok) return gate.response;
  return send(await roomSentRequest(gate.ctx, await req.json().catch(() => null)));
}
