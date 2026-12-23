import { z } from "zod";
import { forgetReviewCount } from "@/lib/review/summary";
import type { TenantContext } from "@/lib/tenant/types";
import { INTRO_FORGOTTEN_REFUSED, INTRO_WORDS_REMOVED } from "../introWords";
import {
  editEditRules,
  forgetEditRules,
  goBackEditRules,
  keepEditRules,
  setEditLearningPaused,
  undoEditRules,
  type EditActionError,
  type EditActionResult,
} from "./actions";
import type { EditLoop } from "./types";
import { editLearnedView } from "./view";

/**
 * What an edit loop's learned card asks of the server (Work task 55), for the routes that serve it
 * (/api/admin/loops/learned, and /api/admin/raise/learned for intros), after each route's own gate:
 * GET reads the card, POST is Undo, Edit the rules, Forget, Pause and Resume, Keep these rules and Go
 * back, with a strict body. The member comes from the session, never the body. Server only.
 */

export interface LearnedAnswer {
  status: number;
  body: unknown;
}

const Lines = z.array(z.string().max(1000)).max(20);

/** The body a loop's card may send: one of the loop's own scopes, never a tenant or anything else. */
export function learnedBodyOf(loop: EditLoop) {
  const Scope = z.string().refine((s) => loop.scopes.includes(s));
  const CardOrScope = z.union([z.object({ cardId: z.string().min(1).max(64) }).strict(), z.object({ scope: Scope }).strict()]);
  return z.discriminatedUnion("op", [
    z.object({ op: z.literal("undo"), scope: Scope }).strict(),
    z.object({ op: z.literal("edit"), scope: Scope, rules: Lines }).strict(),
    z.object({ op: z.literal("forget"), scope: Scope }).strict(),
    z.object({ op: z.literal("pause") }).strict(),
    z.object({ op: z.literal("resume") }).strict(),
    z.object({ op: z.literal("keep"), target: CardOrScope }).strict(),
    z.object({ op: z.literal("go_back"), target: CardOrScope }).strict(),
  ]);
}

const STATUS: Record<EditActionError, number> = {
  switch: 404,
  scope: 400,
  nothing_to_undo: 409,
  nothing_to_forget: 409,
  forgotten: 409,
  words_removed: 409,
  moved: 409,
  not_found: 404,
  not_worse: 409,
  text_refused: 400,
  write_failed: 503,
};

/** Refusals a person can't fix by trying again, said plainly. */
const MESSAGES: Partial<Record<EditActionError, string>> = { words_removed: INTRO_WORDS_REMOVED, forgotten: INTRO_FORGOTTEN_REFUSED };

function answer(r: EditActionResult, tenantId: string): LearnedAnswer {
  // A change to the rules can close a Go back card, so Review's cached count is read afresh.
  if (r.ok) {
    forgetReviewCount(tenantId);
    return { status: 200, body: r };
  }
  const message = r.message ?? MESSAGES[r.error];
  return { status: STATUS[r.error], body: { error: r.error, ...(message ? { message } : {}) } };
}

/** The card, for any member. */
export async function learnedGet(ctx: TenantContext, loop: EditLoop): Promise<LearnedAnswer> {
  if (!loop.isOn()) return { status: 404, body: { error: "not_found" } };
  return { status: 200, body: await editLearnedView(ctx, loop) };
}

/** A person action, for admins (the route checks the role). */
export async function learnedPost(ctx: TenantContext, loop: EditLoop, raw: unknown): Promise<LearnedAnswer> {
  if (!loop.isOn()) return { status: 404, body: { error: "not_found" } };
  const parsed = learnedBodyOf(loop).safeParse(raw);
  if (!parsed.success) return { status: 400, body: { error: "invalid_input" } };
  const body = parsed.data;
  switch (body.op) {
    case "undo":
      return answer(await undoEditRules(ctx, loop, body.scope), ctx.tenantId);
    case "edit":
      return answer(await editEditRules(ctx, loop, body.scope, { rules: body.rules }), ctx.tenantId);
    case "forget":
      return answer(await forgetEditRules(ctx, loop, body.scope), ctx.tenantId);
    case "pause":
    case "resume":
      return answer(await setEditLearningPaused(ctx, loop, body.op === "pause"), ctx.tenantId);
    case "keep":
      return answer(await keepEditRules(ctx, loop, body.target), ctx.tenantId);
    case "go_back":
      return answer(await goBackEditRules(ctx, loop, body.target), ctx.tenantId);
  }
}
