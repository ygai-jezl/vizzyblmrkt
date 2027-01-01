import type { TenantContext } from "@/lib/tenant/types";
import type { ContentGraph, ContentPlan } from "@/lib/types/contentPlan";
import { EbookDocSchema } from "@/lib/types/contentPlan";
import type { Workspace } from "@/lib/types/workspace";
import { listTemplates } from "@/lib/tenant/workspaceContent";
import { activeBrandVoiceText } from "./activeBrandVoice";
import { architectEbookPlan, architectPlan, architectPost, architectRelease, architectSequence } from "./architect";
import { isEbookEnabled } from "./ebook";
import { retrieveSemanticKnowledgeContext } from "@/lib/agents/knowledgeRetrieval";
import { contentMatrixLabel } from "@/lib/content/contentMatrix";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { aiUsage } from "@/lib/plans/meter";
import type { Made } from "@/lib/types/loopStamp";
import { PRESS_RELEASE_CHANNEL } from "@/lib/pressReleases/kind";

/**
 * The Architect: a plan's graph skeleton (one grounded Gemini call). Shared by the
 * Create wizard's generate route and Vizzy's `content_plan` canvas kind (nav v2
 * phase 4). It returns the graph; the caller saves it. Brand voice comes from
 * activeBrandVoiceText, so the brand voice wins over a programme's own voice.
 */

/** A laid out graph, with the stamp its made count used where the model laid it out (an eBook's is the book's, and a post or a press release on its own is laid out in code, so none). */
export type ArchitectResult = { ok: true; graph: ContentGraph; made?: Made } | { ok: false; status: number; error: string };

export async function runArchitect(
  ctx: TenantContext,
  args: { workspace: Pick<Workspace, "id" | "brandVoice" | "audience">; plan: ContentPlan; /** An unattended run's deadline for the model call. */ deadlineMs?: number },
): Promise<ArchitectResult> {
  const { workspace: ws, plan } = args;
  const templates = async () =>
    (await listTemplates(ctx, ws.id)).map((t) => ({ id: t.id, channel: t.channel, blockType: t.blockType, tier: t.tier }));

  // One post on its own (CAROUSELS_ENABLED): laid out here, with no model asked and nothing looked up for one.
  const hubChannel = plan.topology.hubChannel;
  if (hubChannel === "linkedin") {
    const { spark, topics } = plan.scope;
    // A template that can't be read is left for a person to choose on the canvas.
    return { ok: true, graph: architectPost({ name: plan.name, spark, topicLabels: topics.map(contentMatrixLabel), templates: await templates().catch(() => []) }) };
  }

  // So is one press release (PRESS_RELEASES_ENABLED).
  if (hubChannel === PRESS_RELEASE_CHANNEL) return { ok: true, graph: architectRelease({ name: plan.name, spark: plan.scope.spark }) };

  // Ground the architect: query = spark + topics; scoped → pre-filter by first topic.
  const scopedTopic = plan.knowledge.groundingScope === "scoped" ? plan.scope.topics[0] : undefined;
  const queryText = [plan.scope.spark, ...plan.scope.topics.map(contentMatrixLabel)].filter(Boolean).join(" — ") || plan.name;
  const rag = await retrieveSemanticKnowledgeContext({
    ctx,
    ownerKind: "workspace",
    ownerId: ws.id,
    queryText,
    limit: 8,
    bypassEnabledFlag: true,
    ...(scopedTopic ? { filter: { topic: scopedTopic } } : {}),
  }).catch(() => null);

  // The active brand voice (tenant-global authored voice, else the programme's own).
  const brandVoice = await activeBrandVoiceText(ctx.tenantId, ws.brandVoice);

  // Three architects: an eBook plan finalizes the authored book onto a hub+spoke canvas;
  // an email sequence builds a linear drip; everything else builds the hub-and-spoke graph.
  if (hubChannel === "ebook") {
    // Finalize is an eBook path — the same server flag as the studio routes.
    if (!isEbookEnabled()) return { ok: false, status: 503, error: "ebook_disabled" };
    // The book is authored in the studio; finalizing needs a draft.
    const ebook = EbookDocSchema.safeParse(plan.ebookDraft);
    if (!ebook.success) return { ok: false, status: 400, error: "ebook_not_authored" };
    return {
      ok: true,
      graph: await architectEbookPlan({
        spark: plan.scope.spark,
        spokeChannels: plan.topology.spokeChannels,
        ebook: ebook.data,
        templates: await templates(),
      }),
    };
  }
  // A graph the model laid out is counted made as it is handed back for its caller to save (LOOPS_ENABLED, learning loops step 5).
  const made = async (graph: ContentGraph): Promise<ArchitectResult> => {
    const stamp = (await learnedFor(ctx, "architect")).stamp;
    await countMade(ctx, "architect", stamp, { type: "content_plan" });
    return { ok: true, graph, made: stamp };
  };
  if (plan.strategy.objective === "email_sequence" && plan.strategy.sequenceType) {
    return made(
      await architectSequence({
        sequenceType: plan.strategy.sequenceType,
        spark: plan.scope.spark,
        topicLabels: plan.scope.topics.map(contentMatrixLabel),
        knowledgeContext: rag?.formatted ?? "",
        brandVoice,
        audience: ws.audience ?? null,
        usage: aiUsage(ctx, "architect"),
      }),
    );
  }
  return made(
    await architectPlan({
      objective: plan.strategy.objective,
      spark: plan.scope.spark,
      topicLabels: plan.scope.topics.map(contentMatrixLabel),
      hubChannel,
      spokeChannels: plan.topology.spokeChannels,
      knowledgeContext: rag?.formatted ?? "",
      brandVoice,
      audience: ws.audience ?? null,
      templates: await templates(),
      ...(args.deadlineMs ? { deadlineMs: args.deadlineMs } : {}),
      usage: aiUsage(ctx, "architect"),
    }),
  );
}
