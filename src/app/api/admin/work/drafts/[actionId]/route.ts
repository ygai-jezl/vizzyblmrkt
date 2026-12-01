import { z } from "zod";
import { badInput, jsonBody, respond, workAdmin } from "@/lib/work/http";
import { dismissDecisionDraft } from "@/lib/work/drafts";
import { keysOff } from "@/lib/work/keys/respond";
import { refuse } from "@/lib/work/result";
import { isAgentActionId } from "@/lib/types/agentAction";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ actionId: string }> };

/**
 * Dismiss a decision a coding agent drafted (WORK_KEYS_ENABLED), from Review's From your coding
 * agents: nothing is recorded on the task. `rev` is the draft as the person saw it: one that
 * changed since is refused. Choosing an option goes through the decisions route with `draft`, as
 * for Vizzy's drafts. Who dismissed it comes from the session, never from here.
 */
const DismissSchema = z.object({ decision: z.literal("dismiss"), rev: z.number().int().min(1) }).strict();

export async function POST(req: Request, { params }: Params) {
  const off = keysOff();
  if (off) return off;
  const gate = await workAdmin(req);
  if (!gate.ok) return gate.response;
  const { actionId } = await params;
  if (!isAgentActionId(actionId)) return respond(refuse("draft_missing"));
  const parsed = DismissSchema.safeParse(await jsonBody(req));
  if (!parsed.success) return badInput(parsed.error);
  return respond(await dismissDecisionDraft(gate.scope, { actionId, rev: parsed.data.rev }));
}
