import { z } from "zod";
import { NextResponse } from "next/server";
import { badInput, jsonBody, respond, workAdmin } from "@/lib/work/http";
import { isWorkTranscriptsEnabled } from "@/lib/work/flags";
import { keysOff } from "@/lib/work/keys/respond";
import { setTranscriptsByOwner } from "@/lib/work/sessions/page";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({ on: z.boolean() }).strict();

/**
 * Keep full transcripts of coding sessions, for the whole organisation (WORK_TRANSCRIPTS_ENABLED,
 * K's Work slice, decision S15): owners only, kept on the organisation's record with who changed
 * it, and a change row. Off, sessions keep their summaries and notes and no part is taken.
 */
export async function PUT(req: Request) {
  const off = keysOff();
  if (off) return off;
  if (!isWorkTranscriptsEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404, headers: { "cache-control": "no-store" } });
  const gate = await workAdmin(req);
  if (!gate.ok) return gate.response;
  const parsed = Body.safeParse(await jsonBody(req, 1_000));
  if (!parsed.success) return badInput(parsed.error);
  return respond(await setTranscriptsByOwner(gate.scope, parsed.data.on));
}
