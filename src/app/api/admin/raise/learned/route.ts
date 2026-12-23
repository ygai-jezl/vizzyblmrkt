import { NextResponse } from "next/server";
import { z } from "zod";
import { INTRO_EDIT_LOOP } from "@/lib/loops/editLoops/intro";
import { learnedGet, learnedPost, type LearnedAnswer } from "@/lib/loops/editLoops/handler";
import type { IntroLearnedView } from "@/lib/loops/introView";
import { INTRO_PAGE_OLD } from "@/lib/loops/introWords";
import { saidAdmin } from "@/lib/raise/said/admin";
import { isIntroLearningOn } from "@/lib/raise/said/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * What Vizzy learned from your intros (RAISE_INTRO_LEARNING_ENABLED, Work task 32 piece 2), the
 * intro loop's card as every edit loop's is (src/lib/loops/editLoops/handler.ts; the same as
 * /api/admin/loops/learned with loop "intro").
 * - GET, for any member: the card on the Raise kit.
 * - POST, admins only: Undo, Edit the rules, Forget, Pause and Resume, Keep these rules and Go back.
 *   What investors said's gate (switch, origin, sign in, admin), then intro learning on, then a
 *   strict body. Off, the route doesn't exist (404).
 * The member comes from the session, never the body.
 */

const json = (status: number, body: unknown) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
const send = (a: LearnedAnswer) => json(a.status, a.body);

/**
 * A card page opened before rules only (21 Dec) still sends `examples` with Edit, and draws each
 * channel's `examples` after every change. Its Save is asked to reload, plainly, and keeps nothing;
 * the GET gives each channel an empty list, so that page doesn't break on its next draw. Take both
 * out after 31 Jan 2027, when no such page is still open.
 */
const OldCardEdit = z.object({ op: z.literal("edit"), examples: z.unknown() }).passthrough();
const withOldCardExamples = (view: IntroLearnedView) => ({ ...view, channels: view.channels.map((c) => ({ ...c, examples: [] as string[] })) });

export async function GET(req: Request) {
  const gate = await saidAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  if (!isIntroLearningOn()) return json(404, { error: "not_found" });
  const a = await learnedGet(gate.ctx, INTRO_EDIT_LOOP);
  return a.status === 200 ? json(200, withOldCardExamples(a.body as IntroLearnedView)) : send(a);
}

export async function POST(req: Request) {
  const gate = await saidAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  if (!isIntroLearningOn()) return json(404, { error: "not_found" });
  const raw: unknown = await req.json().catch(() => null);
  if (OldCardEdit.safeParse(raw).success) return json(409, { error: "page_old", message: INTRO_PAGE_OLD });
  return send(await learnedPost(gate.ctx, INTRO_EDIT_LOOP, raw));
}
