import { z } from "zod";
import { lifecycleAdmin, readJson, respond } from "@/lib/connect/admin";
import { isLinesTurnedDownOn } from "@/lib/lifecycle/flags";
import { leaveAiLineOn } from "@/lib/lifecycle/turnedDown";
import { forgetReviewCount } from "@/lib/review/summary";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Id = z.string().trim().min(1).max(120);
const EmailSchema = z.object({ journeyId: Id, poolId: Id, itemId: Id }).strict();

/**
 * Not now on Review's card about a journey email whose AI lines keep being turned down
 * (LIFECYCLE_PICKS_LEARNING_ENABLED, Work task 54). Admins only. The journey is never touched: only
 * the day is kept, so the card stays away a while.
 */
export async function DELETE(req: Request) {
  if (!isLinesTurnedDownOn()) return respond({ status: 404, body: { error: "not_found" } });
  const gate = await lifecycleAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const parsed = EmailSchema.safeParse(await readJson(req));
  if (!parsed.success) return respond({ status: 400, body: { error: "invalid_input" } });
  try {
    await leaveAiLineOn(gate.ctx, parsed.data);
  } catch (err) {
    console.warn("[lifecycle] keeping Not now for an email's AI line failed:", err instanceof Error ? err.name : "error");
    return respond({ status: 503, body: { error: "not_saved" } });
  }
  forgetReviewCount(gate.ctx.tenantId);
  return respond({ status: 200, body: { ok: true } });
}
