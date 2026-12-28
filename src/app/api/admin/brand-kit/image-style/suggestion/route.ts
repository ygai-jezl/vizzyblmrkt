import { NextResponse } from "next/server";
import { z } from "zod";
import { clearTenantImageStyleSuggestion } from "@/lib/tenant/control";
import { getTenantById } from "@/lib/tenant";
import { imageStyleAdmin } from "@/lib/content/imageStyle/admin";
import { keepStyleDismissal } from "@/lib/content/imageStyle/picks";
import { isPicksKeptEnabled } from "@/lib/loops/picks/flags";
import { closeStyle, memberOf } from "@/lib/agentRecord/record";
import { forgetReviewCount } from "@/lib/review/summary";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DismissSchema = z.object({ suggestedAt: z.string().min(1).max(40) });

/**
 * Dismiss Vizzy's image style suggestion. Admin-only. Clears it only if it's still the one the
 * admin saw, so a newer suggestion survives; the saved style is never touched.
 */
export async function DELETE(req: Request) {
  const g = await imageStyleAdmin(req);
  if (!g.ok) return g.response;
  const parsed = DismissSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  // The styles Vizzy suggested and the ones the brand has, read before the first are cleared (PICKS_KEPT_ENABLED).
  const tenant = isPicksKeptEnabled() ? await getTenantById(g.ctx.tenantId).catch(() => null) : null;
  const suggested = tenant?.imageStyleSuggestion;
  const cleared = await clearTenantImageStyleSuggestion(g.ctx.tenantId, parsed.data.suggestedAt);
  // Dismissed by this admin (agent record); a newer suggestion already closed it as superseded.
  await closeStyle(g.ctx, "image_style.suggest", parsed.data.suggestedAt, { to: "declined", reason: "dismissed", by: memberOf(g.ctx) });
  if (cleared && suggested?.suggestedAt === parsed.data.suggestedAt) await keepStyleDismissal(g.ctx, suggested, tenant?.imageStyle ?? null);
  forgetReviewCount(g.ctx.tenantId);
  return NextResponse.json({ ok: true, cleared });
}
