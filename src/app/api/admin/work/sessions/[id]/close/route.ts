import { respond, workAdmin } from "@/lib/work/http";
import { keysOff } from "@/lib/work/keys/respond";
import { refuse } from "@/lib/work/result";
import { isWorkSessionId } from "@/lib/work/sessions/ids";
import { closeSessionByPerson } from "@/lib/work/sessions/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * Close a coding session (WORK_KEYS_ENABLED, K's Work slice, decision S17): its workstreams go
 * Done on Today. Anyone who sees the session; a closed one answers that it is closed already.
 */
export async function POST(req: Request, { params }: Params) {
  const off = keysOff();
  if (off) return off;
  const gate = await workAdmin(req);
  if (!gate.ok) return gate.response;
  const { id } = await params;
  if (!isWorkSessionId(id)) return respond(refuse("session_missing"));
  return respond(await closeSessionByPerson(gate.scope, id));
}
