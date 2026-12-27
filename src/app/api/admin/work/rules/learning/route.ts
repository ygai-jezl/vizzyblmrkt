import { badInput, jsonBody, respond, TOO_BIG, workAdmin } from "@/lib/work/http";
import { RulesLearningBodySchema } from "@/lib/work/rules/body";
import { learningOff } from "@/lib/work/rules/respond";
import { pauseRules } from "@/lib/work/rules/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Pause or resume learning rules from the brand's recorded chats (WORK_SESSION_LEARNING_ENABLED),
 * from the ⋯ menu of the rules card on Work's Log. Kept rules stay in use. A brand's admins and its
 * organisation's owners may; a member is refused with 403.
 */
export async function POST(req: Request) {
  const off = learningOff();
  if (off) return off;
  const gate = await workAdmin(req);
  if (!gate.ok) return gate.response;
  const body = await jsonBody(req, 1_000);
  const parsed = RulesLearningBodySchema.safeParse(body === TOO_BIG ? undefined : body);
  if (!parsed.success) return badInput(parsed.error);
  return respond(await pauseRules(gate.scope, parsed.data.op === "pause"));
}
