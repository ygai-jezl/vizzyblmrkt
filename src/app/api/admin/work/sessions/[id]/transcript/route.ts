import { NextResponse } from "next/server";
import { respond, workAdmin } from "@/lib/work/http";
import { isWorkTranscriptsEnabled } from "@/lib/work/flags";
import { keysOff } from "@/lib/work/keys/respond";
import { refuse } from "@/lib/work/result";
import { dayIn } from "@/lib/work/schedule";
import { isWorkSessionId } from "@/lib/work/sessions/ids";
import { transcriptPageView } from "@/lib/work/sessions/page";
import { readSession } from "@/lib/work/sessions/service";
import { readTranscript, TRANSCRIPT_INCLUDES, type TranscriptInclude } from "@/lib/work/sessions/transcript";
import { namesFor } from "@/lib/work/agentApi";
import { FORMER_TEAM_MEMBER } from "@/lib/team/former";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const NUMBER = /^\d{1,6}$/;

/**
 * One page of a coding session's transcript for the session page (WORK_TRANSCRIPTS_ENABLED, K's
 * Work slice, decision S13): `?part=2&page=3`, `include=tool_calls,tool_results` and `find=`. Its
 * person, its key brand's admins and the organisation's owners only; everyone else who sees the
 * session reads who may, and anyone else reads not found.
 */
export async function GET(req: Request, { params }: Params) {
  const off = keysOff();
  if (off) return off;
  if (!isWorkTranscriptsEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404, headers: { "cache-control": "no-store" } });
  const gate = await workAdmin(req);
  if (!gate.ok) return gate.response;
  const { id } = await params;
  if (!isWorkSessionId(id)) return respond(refuse("session_missing"));
  const q = new URL(req.url).searchParams;
  const num = (k: string) => {
    const v = q.get(k);
    return v && NUMBER.test(v) ? Number(v) : undefined;
  };
  const include = (q.get("include") ?? "")
    .split(",")
    .filter((x): x is TranscriptInclude => (TRANSCRIPT_INCLUDES as readonly string[]).includes(x));
  const scope = gate.scope;
  const seen = await readSession(scope, id);
  if (!seen) return respond(refuse("session_missing"));
  const s = seen.facts.session;
  const r = await readTranscript(scope, s, { part: num("part"), page: num("page"), include, find: q.get("find") }, {});
  if (!r.ok) return respond(refuse(r.error === "transcript_forbidden" ? "transcript_forbidden" : r.error === "transcript_none" ? "transcript_none" : "transcript_part_missing"));
  const tz = scope.session.timeZone;
  const person = s.userId === scope.userId ? "You" : ((await namesFor(scope, [s.userId], {}))[s.userId] ?? FORMER_TEAM_MEMBER);
  return NextResponse.json(transcriptPageView(r.value, { person, timeZone: tz, today: dayIn(new Date(), tz) }), { headers: { "cache-control": "no-store" } });
}
