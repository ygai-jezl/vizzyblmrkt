import { respond, workAdmin } from "@/lib/work/http";
import { keysOff } from "@/lib/work/keys/respond";
import { refuse } from "@/lib/work/result";
import { isWorkSessionId } from "@/lib/work/sessions/ids";
import { removeSession } from "@/lib/work/sessions/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * Remove a coding session (WORK_KEYS_ENABLED, K's Work slice, decision S14): its record and notes
 * go at once, and each task it worked on keeps a change row with the session's id and no words.
 * Its person, its key brand's admins and the organisation's owners only; a session the person
 * can't see answers 404.
 */
export async function DELETE(req: Request, { params }: Params) {
  const off = keysOff();
  if (off) return off;
  const gate = await workAdmin(req);
  if (!gate.ok) return gate.response;
  const { id } = await params;
  if (!isWorkSessionId(id)) return respond(refuse("session_missing"));
  return respond(await removeSession(gate.scope, id));
}
