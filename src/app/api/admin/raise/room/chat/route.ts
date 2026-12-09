import { NextResponse } from "next/server";
import { roomChatAdmin, roomChatChange, roomChatRead } from "@/lib/raise/room/chat/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const send = (r: { status: number; body: unknown }) => NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });

/** Room › Ask the room (ROOM_CHAT_ENABLED): any member reads it. */
export async function GET(req: Request) {
  const gate = await roomChatAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  return send(await roomChatRead(gate.ctx));
}

/** One change: `{ op: "settings" | "link" | "try", ... }`. Admins only. */
export async function POST(req: Request) {
  const gate = await roomChatAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  return send(await roomChatChange(gate.ctx, await req.json().catch(() => null)));
}
