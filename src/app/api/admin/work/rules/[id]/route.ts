import { badInput, jsonBody, respond, respondChanged, TOO_BIG, workAdmin } from "@/lib/work/http";
import { refuse } from "@/lib/work/result";
import { RuleChangeBodySchema } from "@/lib/work/rules/body";
import { isWorkRuleId } from "@/lib/work/rules/ids";
import { learningOff, rulesOff } from "@/lib/work/rules/respond";
import { dropRule, editRule, keepRule, markInRepo, undoRule } from "@/lib/work/rules/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * Change one rule for the brand's coding agents (WORK_RULES_ENABLED), from the card on Work's Log:
 * keep, edit, drop, in the repo (WORK_SESSION_LEARNING_ENABLED), or undo either of the last two. A brand's admins and its organisation's owners may; a member is
 * refused with 403. Keeping words that let agents act without asking answers 409 `rule_confirm`,
 * with what they would stop asking about, until the person confirms it. Another brand's rule
 * answers not found.
 */
export async function POST(req: Request, { params }: Params) {
  const off = rulesOff();
  if (off) return off;
  const gate = await workAdmin(req);
  if (!gate.ok) return gate.response;
  const { id } = await params;
  if (!isWorkRuleId(id)) return respond(refuse("rule_missing"));
  const body = await jsonBody(req, 8_000);
  const parsed = RuleChangeBodySchema.safeParse(body === TOO_BIG ? undefined : body);
  if (!parsed.success) return badInput(parsed.error);
  const { scope } = gate;
  const change = parsed.data;
  switch (change.op) {
    case "keep":
      return respondChanged(scope, await keepRule(scope, id, change));
    case "edit":
      return respondChanged(scope, await editRule(scope, id, change));
    case "drop":
      return respondChanged(scope, await dropRule(scope, id, change));
    case "in_repo":
      return learningOff() ?? respondChanged(scope, await markInRepo(scope, id, change));
    case "undo":
      return respondChanged(scope, await undoRule(scope, id, change));
  }
}
