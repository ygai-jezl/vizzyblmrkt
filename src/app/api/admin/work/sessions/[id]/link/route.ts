import { z } from "zod";
import { badInput, jsonBody, refParam, respond, TOO_BIG, workAdmin } from "@/lib/work/http";
import { keysOff } from "@/lib/work/keys/respond";
import { refuse } from "@/lib/work/result";
import { isWorkSessionId } from "@/lib/work/sessions/ids";
import { linkSessionByPerson, unlinkSessionByPerson } from "@/lib/work/sessions/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const LinkBodySchema = z.object({ ref: z.number().int().min(1).max(999_999) }).strict();

/**
 * Link a coding session to a task (WORK_KEYS_ENABLED, K's Work slice, decision S4): POST, from
 * Today's "Not linked to a task yet", with the task's number. DELETE `?ref=76` unlinks it from that
 * task, on the task. Anyone who sees the session and the task; each writes a change row on the
 * task with the session's id and no words.
 */
export async function POST(req: Request, { params }: Params) {
  const off = keysOff();
  if (off) return off;
  const gate = await workAdmin(req);
  if (!gate.ok) return gate.response;
  const { id } = await params;
  if (!isWorkSessionId(id)) return respond(refuse("session_missing"));
  const body = await jsonBody(req, 1_000);
  const parsed = LinkBodySchema.safeParse(body === TOO_BIG ? undefined : body);
  if (!parsed.success) return badInput(parsed.error);
  return respond(await linkSessionByPerson(gate.scope, id, parsed.data.ref));
}

export async function DELETE(req: Request, { params }: Params) {
  const off = keysOff();
  if (off) return off;
  const gate = await workAdmin(req);
  if (!gate.ok) return gate.response;
  const { id } = await params;
  if (!isWorkSessionId(id)) return respond(refuse("session_missing"));
  const ref = refParam(new URL(req.url).searchParams.get("ref") ?? "");
  if (ref === null) return respond(refuse("not_found"));
  return respond(await unlinkSessionByPerson(gate.scope, id, ref));
}
