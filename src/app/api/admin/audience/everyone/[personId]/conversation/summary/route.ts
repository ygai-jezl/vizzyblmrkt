import { NextResponse } from "next/server";
import { z } from "zod";
import { voiceSummaryAdmin } from "@/lib/audience/admin";
import { loadVoiceChat } from "@/lib/audience/voiceChat";
import { summarizeChat, type SummarizeError } from "@/lib/voiceInsights/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({ signupId: z.string().min(1).max(128) }).strict();

const noStore = { "cache-control": "no-store" };

/** Each refusal's status. */
const STATUS: Record<SummarizeError, number> = {
  disabled: 404,
  not_found: 404,
  not_under_notice: 409,
  not_waiting: 409,
  not_reading: 409,
  not_included: 403,
  nothing_found: 422,
  capped: 429,
  failed: 503,
};

/**
 * Sum up this chat (VOICE_INSIGHTS_ENABLED, ADR-0032): an admin asks AI to read one of a person's
 * voice chats now, one the tick passed over or gave up on. Only a chat saved under the notice is
 * read, while its launch reads chats with AI and the brand may use voice_insights. Admins only, as
 * reading the conversation is; off, the route doesn't exist.
 */
export async function POST(req: Request, { params }: { params: Promise<{ personId: string }> }) {
  const gate = await voiceSummaryAdmin(req);
  if (!gate.ok) return gate.response;
  const { personId } = await params;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400, headers: noStore });
  // The chat must be this person's, in this brand.
  const chat = await loadVoiceChat(gate.ctx, personId, parsed.data.signupId);
  if (!chat) return NextResponse.json({ error: "not_found" }, { status: 404, headers: noStore });
  const out = await summarizeChat(gate.ctx, parsed.data.signupId, { manual: true, by: { type: "member", id: gate.ctx.userId ?? null } });
  if (!out.ok) return NextResponse.json({ error: out.error }, { status: STATUS[out.error], headers: noStore });
  return NextResponse.json({ ok: true, insight: { summary: out.insight.summary, topics: out.insight.topics } }, { headers: noStore });
}
