import { NextResponse } from "next/server";
import { roomAdmin, roomAdminChange, roomRead } from "@/lib/raise/room/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const send = (r: { status: number; body: unknown }) => NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });

/** The data room (RAISE_ROOM_ENABLED): any member reads it. */
export async function GET(req: Request) {
  const gate = await roomAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  return send(await roomRead(gate.ctx));
}

/** One change: `{ op: "kit" | "item" | "hide" | "show" | "add" | "remove", ... }`. Admins only. */
export async function POST(req: Request) {
  const gate = await roomAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  return send(await roomAdminChange(gate.ctx, await req.json().catch(() => null)));
}
