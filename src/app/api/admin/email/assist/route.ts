import { NextResponse } from "next/server";
import { handBack, withStampToken } from "@/lib/loops/handBack";
import { learnedFor } from "@/lib/loops/read";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { forTenant } from "@/lib/tenant";
import { draftCopy } from "@/lib/agents";
import { aiUsage } from "@/lib/plans/meter";
import { activeBrandVoiceText } from "@/lib/content/create/activeBrandVoice";
import { ideaAudience } from "@/lib/ideas/audience";
import { retrieveSemanticKnowledgeContext } from "@/lib/agents/knowledgeRetrieval";
import { countingTokens, keptForDraft, skillsForPiece } from "@/lib/brandSkills/writers/forPieces";
import { aboutEmail } from "@/lib/brandSkills/writers/piece";
import { resolveProductName } from "@/lib/types/campaign";
import { NotSkillsSchema } from "@/lib/types/brandSkill";
import type { Broadcast } from "@/lib/types/broadcast";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const AssistSchema = z.object({
  campaignId: z.string().min(1),
  brief: z.string().min(1).max(2000),
  variantCount: z.number().int().min(1).max(5).optional(),
  /** It is one of the launch's welcome emails, not one sent on its own. */
  inJourney: z.boolean().optional(),
  /** Skills someone said aren't for this email (BRAND_SKILLS_WRITERS_ENABLED). */
  notSkills: NotSkillsSchema,
});

/** Agent 3 — draft performance-informed copy variants for the composer. */
export async function POST(req: Request) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const parsed = AssistSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  const campaign = await forTenant(ctx).campaigns.getById(parsed.data.campaignId);
  if (!campaign) {
    return NextResponse.json({ error: "campaign_not_found" }, { status: 404 });
  }

  // Which of the brand's skills it follows, asked while the rest is read. Never throws; null with the switch off.
  const started = Date.now();
  const asking = skillsForPiece(ctx, {
    job: "emails",
    about: aboutEmail({ what: parsed.data.inJourney ? "One email in a waitlist's welcome journey." : "A one-off email to a waitlist.", launch: resolveProductName(campaign) || campaign.waitlistName, brief: parsed.data.brief }),
    not: parsed.data.notSkills,
  });

  // Feed prior-send performance to the model (best-effort).
  const prior = await forTenant(ctx).broadcasts.find({
    where: [["campaignId", "==", campaign.id]],
  });
  const performance = summarizePerformance(prior);

  // Best-effort RAG grounding: retrieve knowledge relevant to the brief. Never
  // blocks copy generation — any failure (flag off, no chunks, error) → no context.
  let knowledgeContext: string | undefined;
  try {
    const knowledge = await retrieveSemanticKnowledgeContext({
      ctx,
      ownerKind: "campaign",
      ownerId: campaign.id,
      queryText: parsed.data.brief,
    });
    knowledgeContext = knowledge?.formatted || undefined;
  } catch {
    knowledgeContext = undefined;
  }

  const skills = await asking;
  const { usage, tokens } = countingTokens(aiUsage(ctx, "email_copy"));
  const result = await draftCopy({
    campaign,
    brief: parsed.data.brief,
    variantCount: parsed.data.variantCount,
    performance,
    knowledgeContext,
    audience: await ideaAudience(ctx, campaign),
    // Tenant-global authored brand voice (no workspace on the launch path) — null ⇒ the launch's own tone, if picked.
    brandVoice: await activeBrandVoiceText(ctx.tenantId),
    ...(skills?.block ? { brandSkills: skills.block } : {}),
    usage,
  });
  // A templated draft followed nothing, so it says nothing about skills.
  const followed = result.source === "agent3" ? await keptForDraft(ctx, skills, { job: "emails", ms: Date.now() - started, tokens: tokens() }) : null;
  // Handed to the browser to save later: counted made once; the email's save checks no token yet, so none is signed (learning loops step 5, decision 20).
  const stampToken = await handBack(ctx, "email_copy", (await learnedFor(ctx, "email_copy")).stamp);
  return NextResponse.json(withStampToken({ ...result, ...(followed ? { skills: followed } : {}) }, stampToken));
}

function summarizePerformance(broadcasts: Broadcast[]): string {
  const sent = broadcasts
    .filter((b) => b.status === "sent" && b.stats?.openRate != null)
    .sort((a, b) => (b.sentAt ?? "").localeCompare(a.sentAt ?? ""))
    .slice(0, 5);
  if (sent.length === 0) return "No prior sends with reported stats yet.";
  const lines = sent.map(
    (b) =>
      `- "${b.name}": ${Math.round((b.stats?.openRate ?? 0) * 100)}% open` +
      (b.stats?.clickRate != null
        ? `, ${Math.round(b.stats.clickRate * 100)}% click`
        : ""),
  );
  return `Recent sends (newest first):\n${lines.join("\n")}`;
}
