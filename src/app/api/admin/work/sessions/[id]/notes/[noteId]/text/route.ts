import { respond, workAdmin } from "@/lib/work/http";
import { keysOff } from "@/lib/work/keys/respond";
import { refuse } from "@/lib/work/result";
import { isWorkSessionId, isWorkSessionNoteId } from "@/lib/work/sessions/ids";
import { removeSessionNoteText } from "@/lib/work/sessions/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; noteId: string }> };

/**
 * Remove a session note's text (WORK_KEYS_ENABLED, K's Work slice, decision S9; admins and owners),
 * when it holds a key, a password or someone's personal details. The note, who wrote it and when
 * stay. A session or note the person can't see answers 404.
 */
export async function DELETE(req: Request, { params }: Params) {
  const off = keysOff();
  if (off) return off;
  const gate = await workAdmin(req);
  if (!gate.ok) return gate.response;
  const { id, noteId } = await params;
  if (!isWorkSessionId(id)) return respond(refuse("session_missing"));
  if (!isWorkSessionNoteId(noteId)) return respond(refuse("session_note_missing"));
  return respond(await removeSessionNoteText(gate.scope, id, noteId));
}
