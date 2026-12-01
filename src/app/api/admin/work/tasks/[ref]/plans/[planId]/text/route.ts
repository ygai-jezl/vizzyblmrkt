import { refParam, respond, workAdmin } from "@/lib/work/http";
import { keysOff } from "@/lib/work/keys/respond";
import { removePlanText } from "@/lib/work/plans";
import { refuse } from "@/lib/work/result";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ ref: string; planId: string }> };

/**
 * Remove a plan version's text (WORK_KEYS_ENABLED; admins and owners), when it holds a key, a
 * password or someone's personal details. The version, who wrote it and its decisions stay, and
 * its change row names the version, never its words. A task or version the person can't see
 * answers 404.
 */
export async function DELETE(req: Request, { params }: Params) {
  const off = keysOff();
  if (off) return off;
  const gate = await workAdmin(req);
  if (!gate.ok) return gate.response;
  const { ref: rawRef, planId } = await params;
  const ref = refParam(rawRef);
  if (ref === null) return respond(refuse("not_found"));
  return respond(await removePlanText(gate.scope, { ref, planId }));
}
