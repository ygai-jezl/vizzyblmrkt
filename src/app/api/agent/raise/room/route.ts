import { NextResponse } from "next/server";
import { roomAgentGate, roomAgentRead, roomAgentSuggest } from "@/lib/raise/room/vizzy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const send = (r: { status: number; body: unknown }) => NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });

/**
 * For Vizzy's get_raise_room and room_propose (RAISE_ROOM_VIZZY_ENABLED with VIZZY_RAISE_ENABLED): GET
 * reads the brand's data room (never a link or a file); POST saves one suggestion, Missing or Not
 * needed with a note, for an admin to confirm on the Room tab. The brand comes from the signed canvas
 * token in `X-Canvas-Context`, never the request. A suggestion is for admins.
 */
export async function GET(req: Request) {
  const gate = await roomAgentGate(req);
  if (!gate.ok) return send(gate.result);
  return send(await roomAgentRead(gate.ctx));
}

export async function POST(req: Request) {
  const gate = await roomAgentGate(req);
  if (!gate.ok) return send(gate.result);
  return send(await roomAgentSuggest(gate.ctx, await req.json().catch(() => null)));
}
