import { NextResponse } from "next/server";
import { roomStoryAdmin, roomStoryChange, roomStoryRead } from "@/lib/raise/room/story/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const send = (r: { status: number; body: unknown }) => NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });

/** Room › Your story (RAISE_ROOM_STORY_ENABLED): any member reads it. */
export async function GET(req: Request) {
  const gate = await roomStoryAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  return send(await roomStoryRead(gate.ctx));
}

/** One change: `{ op: "fill" | "save" | "preview" | "on", ... }`. Admins only. */
export async function POST(req: Request) {
  const gate = await roomStoryAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  return send(await roomStoryChange(gate.ctx, await req.json().catch(() => null)));
}
