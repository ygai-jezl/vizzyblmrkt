import { NextResponse } from "next/server";
import { personQuestionsRead, roomQuestionChange, roomQuestionsAdmin } from "@/lib/raise/room/chat/questionsApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const send = (r: { status: number; body: unknown }) => NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });

/** One person's Ask the room questions (ROOM_QUESTIONS_ENABLED), `?personId=ct_...`: any member reads them. */
export async function GET(req: Request) {
  const gate = await roomQuestionsAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  const personId = new URL(req.url).searchParams.get("personId") ?? "";
  const read = await personQuestionsRead(gate.ctx, personId);
  return read ? send({ status: 200, body: read }) : send({ status: 404, body: { error: "not_found" } });
}

/** One change: `{ op: "answer" | "verdict" | "not_now" | "three", ... }`. Admins only. */
export async function POST(req: Request) {
  const gate = await roomQuestionsAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  return send(await roomQuestionChange(gate.ctx, await req.json().catch(() => null)));
}
