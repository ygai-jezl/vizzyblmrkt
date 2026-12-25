import { NextResponse } from "next/server";
import { z } from "zod";
import { imageStyleAdmin } from "@/lib/content/imageStyle/admin";
import { isImagePicksLearningOn } from "@/lib/content/imageStyle/flags";
import { STYLE_OFFER_WORDS } from "@/lib/content/imageStyle/offerWords";
import { keepChannelStyle } from "@/lib/content/imageStyle/offers";
import { IMAGE_STYLE_CHANNELS } from "@/lib/types/imageStyle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KeepSchema = z.object({ channel: z.enum(IMAGE_STYLE_CHANNELS) }).strict();

/**
 * Keep the style a channel has when Image style offers another (IMAGE_PICKS_LEARNING_ENABLED, Work
 * task 54). Admin-only. The style is never touched: only the day is kept, so the offer stays away a
 * while. Using the offer is a Save, through ../route.ts.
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
