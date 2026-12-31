import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { draftOffer, IDEA_DRAFTS_A_DAY } from "@/lib/ideas/draftOffer";
import { isIdeaOfferEnabled } from "@/lib/ideas/flags";
import { oneLine } from "@/lib/ideas/offerWords";
import { aiUsage } from "@/lib/plans/meter";
import { takeIdeaDraft } from "@/lib/tenant";
import { OFFER_LIMITS } from "@/lib/types/campaign";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const words = (max: number) => z.string().max(4_000).transform(oneLine).pipe(z.string().max(max));

/** One sentence to draft from, or the lines as they stand to look for words that need proof. */
const Body = z
  .object({
    /** The idea's name, when it has one: a name makes claims too. */
    name: words(200).optional(),
    sentence: words(OFFER_LIMITS.what).pipe(z.string().min(1)).optional(),
    lines: z
      .object({ what: words(OFFER_LIMITS.what).nullable().optional(), audience: words(OFFER_LIMITS.audience).nullable().optional(), price: words(OFFER_LIMITS.price).nullable().optional() })
      .strict()
      .optional(),
  })
  .strict()
  .refine((b) => (b.sentence === undefined) !== (b.lines === undefined));

/**
 * Vizzy reads what an idea is (IDEA_OFFER_ENABLED, Work task 87), before the idea exists or after. It
 * saves nothing: the lines go back to the person, who changes and saves them. Admins only. Checks, in
 * order: same origin, the switch (404 while off), sign-in (401), admin (403), a strict body (400), the
 * brand's day (429 `drafts_used`), then the reading itself (502 `not_read`, and nothing is guessed).
 *
 * `{ sentence, name? }` answers `{ ok, draft }`; `{ lines, name? }` answers `{ ok, claims }`.
 */
export async function POST(req: Request) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  if (!isIdeaOfferEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (ctx.role !== "admin") return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const { name, sentence, lines } = parsed.data;
  // Nothing to read: no line and no name, so no word in them needs proof.
  if (lines && ![name, lines.what, lines.audience, lines.price].some(Boolean)) return NextResponse.json({ ok: true, claims: [] });
  if (!(await takeIdeaDraft(ctx.tenantId, new Date().toISOString().slice(0, 10), IDEA_DRAFTS_A_DAY))) {
    return NextResponse.json({ error: "drafts_used" }, { status: 429 });
  }
  const draft = await draftOffer({ name, sentence, ...lines }, aiUsage(ctx, "idea_offer"));
  if (!draft) return NextResponse.json({ error: "not_read" }, { status: 502 });
  return NextResponse.json(lines ? { ok: true, claims: draft.claims } : { ok: true, draft });
}
