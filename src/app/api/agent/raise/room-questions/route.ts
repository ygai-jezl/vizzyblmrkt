import { NextResponse } from "next/server";
import { learnedFor } from "@/lib/loops/read";
import { roomQuestionsAgentChange, roomQuestionsAgentGate, roomQuestionsAgentRead } from "@/lib/raise/room/chat/questionsApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const send = (r: { status: number; body: unknown }) => NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });

/**
 * For Vizzy's get_room_questions and answer_raise_faq on a room question (ROOM_QUESTIONS_ENABLED with
 * VIZZY_RAISE_ENABLED): what investors asked Ask the room. `?personId=ct_...` for one person, else the
 * brand's newest. The brand comes from the signed canvas token in `X-Canvas-Context`, never the
 * request. A draft is for admins.
 */
export async function GET(req: Request) {
  const gate = await roomQuestionsAgentGate(req);
  if (!gate.ok) return send(gate.result);
  const personId = new URL(req.url).searchParams.get("personId");
  return send(await roomQuestionsAgentRead(gate.ctx, personId || null));
}

export async function POST(req: Request) {
  const gate = await roomQuestionsAgentGate(req);
  if (!gate.ok) return send(gate.result);
  // What made a drafted answer (LOOPS_ENABLED): Vizzy's raise writing, kept on the answer, as the FAQ's.
  const { stamp } = await learnedFor(gate.ctx, "raise_write", { by: "vizzy" });
  return send(await roomQuestionsAgentChange(gate.ctx, await req.json().catch(() => null), { made: "unstamped" in stamp ? null : stamp }));
}
