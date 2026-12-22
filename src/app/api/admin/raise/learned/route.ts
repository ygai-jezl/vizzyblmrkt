import { NextResponse } from "next/server";
import { z } from "zod";
import {
  editIntroRules,
  forgetIntroRules,
  goBackIntroRules,
  keepIntroRules,
  setIntroLearningPaused,
  undoIntroRules,
  type IntroActionError,
  type IntroActionResult,
} from "@/lib/loops/introActions";
import { introLearnedView, type IntroLearnedView } from "@/lib/loops/introView";
import { INTRO_FORGOTTEN_REFUSED, INTRO_PAGE_OLD, INTRO_WORDS_REMOVED } from "@/lib/loops/introWords";
import { INTRO_SCOPES } from "@/lib/loops/registry";
import { saidAdmin } from "@/lib/raise/said/admin";
import { isIntroLearningOn } from "@/lib/raise/said/flags";
import { forgetReviewCount } from "@/lib/review/summary";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * What Vizzy learned from your intros (RAISE_INTRO_LEARNING_ENABLED, Work task 32 piece 2).
 * - GET, for any member: the card on the Raise kit (introLearnedView).
 * - POST, admins only: Undo, Edit the rules, Forget, Pause and Resume, Keep these rules and Go back.
 *   What investors said's gate (switch, origin, sign in, admin), then intro learning on, then a
 *   strict body. Off, the route doesn't exist (404).
 * The member comes from the session, never the body.
 */

const json = (status: number, body: unknown) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

const Scope = z.enum(INTRO_SCOPES);
const CardOrScope = z.union([z.object({ cardId: z.string().min(1).max(64) }).strict(), z.object({ scope: Scope }).strict()]);
const Lines = z.array(z.string().max(1000)).max(20);

const Body = z.discriminatedUnion("op", [
  z.object({ op: z.literal("undo"), scope: Scope }).strict(),
  z.object({ op: z.literal("edit"), scope: Scope, rules: Lines }).strict(),
  z.object({ op: z.literal("forget"), scope: Scope }).strict(),
  z.object({ op: z.literal("pause") }).strict(),
  z.object({ op: z.literal("resume") }).strict(),
  z.object({ op: z.literal("keep"), target: CardOrScope }).strict(),
  z.object({ op: z.literal("go_back"), target: CardOrScope }).strict(),
]);

/**
 * A card page opened before rules only (21 Dec) still sends `examples` with Edit, and draws each
 * channel's `examples` after every change. Its Save is asked to reload, plainly, and keeps nothing;
 * the GET gives each channel an empty list, so that page doesn't break on its next draw. Take both
 * out after 31 Jan 2027, when no such page is still open.
 */
const OldCardEdit = z.object({ op: z.literal("edit"), examples: z.unknown() }).passthrough();
const withOldCardExamples = (view: IntroLearnedView) => ({ ...view, channels: view.channels.map((c) => ({ ...c, examples: [] as string[] })) });

const STATUS: Record<IntroActionError, number> = {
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
const MESSAGES: Partial<Record<IntroActionError, string>> = { words_removed: INTRO_WORDS_REMOVED, forgotten: INTRO_FORGOTTEN_REFUSED };

function answer(r: IntroActionResult, tenantId: string): NextResponse {
  // A change to the rules can close a Go back card, so Review's cached count is read afresh.
  if (r.ok) {
    forgetReviewCount(tenantId);
    return json(200, r);
  }
  const message = r.message ?? MESSAGES[r.error];
  return json(STATUS[r.error], { error: r.error, ...(message ? { message } : {}) });
}

export async function GET(req: Request) {
  const gate = await saidAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  if (!isIntroLearningOn()) return json(404, { error: "not_found" });
  return json(200, withOldCardExamples(await introLearnedView(gate.ctx)));
}

export async function POST(req: Request) {
  const gate = await saidAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  if (!isIntroLearningOn()) return json(404, { error: "not_found" });
  const raw: unknown = await req.json().catch(() => null);
  if (OldCardEdit.safeParse(raw).success) return json(409, { error: "page_old", message: INTRO_PAGE_OLD });
  const parsed = Body.safeParse(raw);
  if (!parsed.success) return json(400, { error: "invalid_input" });
  const ctx = gate.ctx;
  const body = parsed.data;
  switch (body.op) {
    case "undo":
      return answer(await undoIntroRules(ctx, body.scope), ctx.tenantId);
    case "edit":
      return answer(await editIntroRules(ctx, body.scope, { rules: body.rules }), ctx.tenantId);
    case "forget":
      return answer(await forgetIntroRules(ctx, body.scope), ctx.tenantId);
    case "pause":
    case "resume":
      return answer(await setIntroLearningPaused(ctx, body.op === "pause"), ctx.tenantId);
    case "keep":
      return answer(await keepIntroRules(ctx, body.target), ctx.tenantId);
    case "go_back":
      return answer(await goBackIntroRules(ctx, body.target), ctx.tenantId);
  }
}
