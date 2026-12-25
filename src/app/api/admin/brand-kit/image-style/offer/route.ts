import { NextResponse } from "next/server";
import { z } from "zod";
import { imageStyleAdmin } from "@/lib/content/imageStyle/admin";
import { isImagePicksLearningOn } from "@/lib/content/imageStyle/flags";
import { STYLE_OFFER_WORDS } from "@/lib/content/imageStyle/offerWords";
import { keepChannelStyle } from "@/lib/content/imageStyle/offers";
import { setTenantImageChannel } from "@/lib/tenant/control";
import { ImageStyleChannelSchema, ImageStyleIdSchema } from "@/lib/types/imageStyle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KeepSchema = z.object({ channel: ImageStyleChannelSchema }).strict();
const UseSchema = z.object({ channel: ImageStyleChannelSchema, styleId: ImageStyleIdSchema }).strict();

/**
 * Use the style Image style offers for a channel (IMAGE_PICKS_LEARNING_ENABLED, Work task 54).
 * Admin-only. It becomes that channel's own; nothing else in the brand's style changes, whatever the
 * page that asked had loaded.
 */
export async function POST(req: Request) {
  if (!isImagePicksLearningOn()) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const g = await imageStyleAdmin(req);
  if (!g.ok) return g.response;
  const parsed = UseSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  return NextResponse.json({ imageStyle: await setTenantImageChannel(g.ctx.tenantId, parsed.data, undefined, { updatedBy: g.ctx.userId }) });
}

/**
 * Keep the style a channel has instead. Admin-only. The style is never touched: only the day is
 * kept, so the offer stays away a while.
 */
export async function DELETE(req: Request) {
  if (!isImagePicksLearningOn()) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const g = await imageStyleAdmin(req);
  if (!g.ok) return g.response;
  const parsed = KeepSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  try {
    await keepChannelStyle(g.ctx, parsed.data.channel);
  } catch (err) {
    console.warn("[image style] keeping a channel's style failed:", err instanceof Error ? err.name : "error");
    return NextResponse.json({ error: "not_saved", message: STYLE_OFFER_WORDS.keepFailed }, { status: 503 });
  }
  return NextResponse.json({ ok: true });
}
