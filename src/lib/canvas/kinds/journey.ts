import { z } from "zod";
import { forTenant } from "@/lib/tenant";
import { resolveProductName, type Campaign } from "@/lib/types/campaign";
import { draftCopy } from "@/lib/agents/creative";
import type { AiUsage } from "@/lib/agents/gemini";
import { aiUsage } from "@/lib/plans/meter";
import { activeBrandVoiceText } from "@/lib/content/create/activeBrandVoice";
import { JourneyGraphSchema, type JourneyGraph } from "@/lib/types/journey";
import { validateJourneyGraph } from "@/lib/email/delivery";
import { appendConvergentExit } from "@/lib/journey/exit";
import { upsertJourneyDraft } from "@/lib/journey/service";
import { legacyEditorMode } from "@/lib/journey/flags";
import { convertLegacyJourney, poolIdFor } from "@/lib/lifecycle/waitlist/convert";
import { waitlistJourneyId } from "@/lib/lifecycle/waitlist/ids";
import { createWaitlistJourney, saveLifecycleDraft } from "@/lib/lifecycle/service";
import { ideaAudience, type IdeaAudience } from "@/lib/ideas/audience";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { ideaWord } from "@/lib/nav/terms";
import { recordDraftCounted } from "@/lib/agentRecord/record";
import { recordJourneyDraft, savedFrom } from "@/lib/agentRecord/drafts";
import { launchJourneyPrint } from "@/lib/agentRecord/fingerprints";
import { followedByEmail, keepDraft } from "@/lib/aiDrafts/keep";
import { lifecycleDraftParts } from "@/lib/aiDrafts/places/journey";
import { launchGraphParts } from "@/lib/aiDrafts/places/launch";
import { launchDraftId, lifecycleDraftId } from "@/lib/types/aiDraft";
import { countingTokens, keptForJourney, skillsForPieces, type WrittenEmail } from "@/lib/brandSkills/writers/forPieces";
import { aboutEmail } from "@/lib/brandSkills/writers/piece";
import { journeySkillsSaid } from "@/lib/brandSkills/writers/said";
import type { JourneySkills } from "@/lib/types/brandSkill";
import type { CanvasAuthorArgs, CanvasAuthorOutcome, CanvasKind } from "../types";

/**
 * The `journey` canvas kind — wires the email Journey Canvas to the agent
 * authoring path. Reuses the EXISTING journey schema, validator, repository, and
 * Agent 3 (Creative Director) — it adds no new persistence or validation logic.
 */

/** Keeps the brand's skills the emails followed (BRAND_SKILLS_WRITERS_ENABLED), and says which. */
type Followed = () => Promise<JourneySkills | null>;

/** Fill each email node's copy via Agent 3, node by node. Never clobbers copy a
 *  human already wrote, so re-running on a partly-edited graph is safe. Each email
 *  follows the brand's skills that fit it, checked for all of them in one go:
 *  `followed` keeps which, and is asked once the journey is saved. */
async function fillContentWithAgent3(
  ctx: CanvasAuthorArgs["ctx"],
  campaign: Campaign,
  graph: JourneyGraph,
  brief: string,
  audience: IdeaAudience | null,
  brandVoice: string | null,
  usage: AiUsage,
): Promise<{ graph: JourneyGraph; followed: Followed }> {
  const at = new Date().toISOString();
  const started = Date.now();
  const emails = graph.nodes.filter((n) => n.type === "email");
  const toWrite = emails.filter((n) => !(n.data.subject ?? "").trim() || !(n.data.body ?? "").trim());
  const skills = await skillsForPieces(
    ctx,
    toWrite.map((n) => ({
      id: n.id,
      job: "emails" as const,
      about: aboutEmail({ what: `Email ${emails.indexOf(n) + 1} of ${emails.length} in a waitlist's welcome journey.`, launch: resolveProductName(campaign) || campaign.waitlistName, step: n.data.label, brief }),
    })),
  );
  const written: WrittenEmail[] = [];
  const nodes = await Promise.all(
    graph.nodes.map(async (node) => {
      if (node.type !== "email") return node;

      const subject = (node.data.subject ?? "").trim();
      const body = (node.data.body ?? "").trim();
      if (subject && body) return node; // human-authored — leave it alone

      const label = node.data.label?.trim();
      const stepBrief = label ? `${brief} — step: ${label}` : brief;
      const its = skills?.get(node.id);
      const counted = countingTokens(usage);
      const { variants, source } = await draftCopy({
        campaign,
        brief: stepBrief,
        variantCount: 1,
        audience,
        brandVoice,
        ...(its?.block ? { brandSkills: its.block } : {}),
        usage: counted.usage,
      });
      const variant = variants[0];
      if (its && source === "agent3") written.push({ key: node.id, skills: its, tokens: counted.tokens() });

      return {
        ...node,
        data: {
          ...node.data,
          subject: subject || variant?.subject || label || "Untitled",
          body: body || variant?.body || "",
          // Only stamp agent3 for genuine model output; the deterministic
          // fallback template is closer to "human", so don't over-claim.
          agentMeta: {
            source: source === "agent3" ? ("agent3" as const) : ("human" as const),
            at,
          },
        },
      };
    }),
  );
  const ms = Date.now() - started;
  return { graph: { ...graph, nodes }, followed: () => keptForJourney(ctx, written, emails.length, ms) };
}

/** The journey kind's request: its scope is a launch (legacy top-level `campaignId`, or `scope`). */
const JourneyInput = z.object({
  campaignId: z.string().min(1).optional(),
  scope: z.object({ campaignId: z.string().min(1) }).optional(),
  graph: z.unknown(),
});

function summaryFor(status: string, warnings: string[], said: string): string {
  const base =
    `I built the email journey and saved it as a ${status}. ` +
    `Open the Journey Canvas to review the copy, then click Activate when you're happy — ` +
    `I won't send anything to your subscribers until you do.${said}`;
  return warnings.length === 0 ? base : `${base} Heads up: ${warnings.join("; ")}.`;
}

export const journeyCanvasKind: CanvasKind<"journey"> = {
  kind: "journey",
  label: "email journey",

  async authorDraft({ ctx, input, brief, made }: CanvasAuthorArgs): Promise<CanvasAuthorOutcome> {
    const req = JourneyInput.safeParse(input);
    const campaignId = req.success ? (req.data.scope?.campaignId ?? req.data.campaignId) : undefined;
    if (!req.success || !campaignId) return { ok: false, status: 400, error: "invalid_input" };
    // The token's tenant scope: a wrong/cross-tenant id can only miss → 404.
    const campaign = await forTenant(ctx).campaigns.getById(campaignId);
    if (!campaign) return { ok: false, status: 404, error: "campaign_not_found" };

    const parsed = JourneyGraphSchema.safeParse(req.data.graph);
    if (!parsed.success) {
      return {
        ok: false,
        status: 422,
        error: "invalid_graph",
        issues: parsed.error.issues.map(
          (i) => `${i.path.join(".") || "(root)"}: ${i.message}`,
        ),
      };
    }

    // Guarantee the agent's graph ends in ONE terminal exit node that every
    // route converges into (LLM output can dangle). The hand-built canvas wires
    // exits by hand and never reaches this path.
    const converged = appendConvergentExit(parsed.data);
    // Who the launch is for, and the tenant-global authored brand voice (each resolved once; null leaves it out).
    const [audience, brandVoice] = await Promise.all([ideaAudience(ctx, campaign), activeBrandVoiceText(ctx.tenantId)]);
    const { graph: filled, followed } = await fillContentWithAgent3(ctx, campaign, converged, brief, audience, brandVoice, aiUsage(ctx, "journeys"));

    // Defense-in-depth: convergence adds a node + edges and upsertJourneyDraft
    // does NOT re-validate, so re-check the SAME schema (incl. the node/edge
    // caps) the human save path enforces — otherwise an over-cap draft would
    // persist here yet 400 the next time the operator saves on the canvas.
    const recheck = JourneyGraphSchema.safeParse(filled);
    if (!recheck.success) {
      return {
        ok: false,
        status: 422,
        error: "invalid_graph",
        issues: recheck.error.issues.map(
          (i) => `${i.path.join(".") || "(root)"}: ${i.message}`,
        ),
      };
    }

    // Validate after filling: an incomplete graph is a soft warning (the draft
    // still saves for the human to finish), NOT a hard failure. Activation
    // re-runs this same check, so a half-wired draft can never go live.
    const warnings: string[] = [];
    const valid = validateJourneyGraph(filled);
    if (!valid.ok) warnings.push(`journey_incomplete:${valid.reason}`);

    // A launch moved to the lifecycle engine (engine move): the same journey is
    // saved there as a DRAFT. Its live version only changes when a human publishes.
    if (campaign.waitlistEngine === "lifecycle") return saveMovedLaunchDraft(ctx, campaign, filled, warnings, made, followed);
    // Engine move D6: the original editor is retired; the launch has to move first.
    if (legacyEditorMode() !== "edit") return { ok: false, status: 409, error: "original_editor_retired" };

    const saved = await upsertJourneyDraft(ctx, campaignId, filled, {
      refuseIfActive: true,
    });
    if (!saved.ok) {
      return { ok: false, status: saved.error === "journey_active" ? 409 : 404, error: saved.error };
    }

    const url = `/admin/launches/${campaignId}/journey`;
    // The agent record: the launch's welcome emails, as Vizzy left them (soft, never fails the save).
    const recorded = await recordDraftCounted(ctx, {
      action: "launch_journey.draft",
      draft: { kind: "launch_journey", ref: saved.journey.id },
      launchId: campaignId,
      href: url,
      label: resolveProductName(campaign) || campaign.waitlistName,
      fingerprint: launchJourneyPrint(filled),
      // Vizzy's stamp: the person's answer counts once, where the record closes (learning loops step 5).
      made,
    });
    const skills = await followed();
    // Vizzy's emails kept beside what the team turns on (AI_DRAFTS_KEPT_ENABLED; soft, never fails the save).
    await keepDraft(ctx, { id: launchDraftId(saved.journey.id), kind: "canvas.journey", parts: () => launchGraphParts(filled), made, campaignId, skills: followedByEmail(skills) });
    return {
      ok: true,
      // One journey per launch: Vizzy's new draft of one whose open record it already counted is
      // not a new journey; one a person wrote, or whose draft was already answered, is (savedFrom).
      saved: savedFrom(recorded, !saved.created),
      id: saved.journey.id,
      status: saved.journey.status,
      url,
      summary: summaryFor(saved.journey.status, warnings, journeySkillsSaid(skills)),
      warnings,
      card: {
        kind: "journey",
        id: saved.journey.id,
        title: `${resolveProductName(campaign) || ideaWord(isIdeaWordsEnabled()).One}: email journey`,
        url,
        stats: [{ label: "emails", value: filled.nodes.filter((n) => n.type === "email").length }],
        warnings: warnings.length,
      },
    };
  },
};

async function saveMovedLaunchDraft(
  ctx: CanvasAuthorArgs["ctx"],
  campaign: Campaign,
  graph: JourneyGraph,
  warnings: string[],
  made: CanvasAuthorArgs["made"],
  followed: Followed,
): Promise<CanvasAuthorOutcome> {
  const { draft, report } = convertLegacyJourney({ graph }, { lenient: true });
  if (!draft) {
    return { ok: false, status: 422, error: "invalid_graph", issues: report.blocking.map((b) => `${b.code}: ${b.message}`) };
  }
  const id = waitlistJourneyId(campaign.id);
  const existing = await forTenant(ctx).lifecycleJourneys.getById(id);
  const saved = existing
    ? await saveLifecycleDraft(ctx, id, draft, { authoredBy: "agent", emailStyle: "keep" })
    : await createWaitlistJourney(ctx, { campaignId: campaign.id, draft }, { authoredBy: "agent" });
  if (!saved.ok) return { ok: false, status: saved.status, error: saved.error };
  const journey = saved.value.journey;
  // The agent record: the launch's welcome emails, in the store it used (soft, never fails the save).
  const recorded = await recordJourneyDraft(ctx, "launch_journey.draft", journey, { label: resolveProductName(campaign) || campaign.waitlistName, made });
  const skills = await followed();
  // Kept beside what the team publishes: Publish pairs it, as it does a product journey's.
  await keepDraft(ctx, { id: lifecycleDraftId(journey.id), kind: "canvas.journey", parts: () => lifecycleDraftParts(journey.draft), made, journeyId: journey.id, campaignId: campaign.id, skills: followedByEmail(skills, (nodeId) => `email:${poolIdFor(nodeId)}:control`) });
  const issues = saved.value.issues.map((i) => `${i.code}${i.nodeId ? `@${i.nodeId}` : ""}`);
  const all = [...warnings, ...issues.map((i) => `journey_issue:${i}`)];
  const url = `/admin/lifecycle/${journey.id}`;
  return {
    ok: true,
    // A launch on this engine has a blank welcome journey from the start, so whether its open
    // record kept Vizzy's stamp decides, not whether the journey exists (savedFrom).
    saved: savedFrom(recorded, Boolean(existing)),
    id: journey.id,
    status: journey.status,
    url,
    summary:
      // Vizzy relays this whatever the app calls a launch, so a launch with no name is "this waitlist".
      `I drafted the welcome emails for ${resolveProductName(campaign) || "this waitlist"}. Open the journey to review the copy, ` +
      `then Publish when you're happy. Nothing changes for your subscribers until you do.` +
      journeySkillsSaid(skills) +
      (all.length ? ` Heads up: ${all.join("; ")}.` : ""),
    warnings: all,
    card: {
      kind: "journey",
      id: journey.id,
      title: `${resolveProductName(campaign) || ideaWord(isIdeaWordsEnabled()).One}: welcome emails`,
      url,
      stats: [{ label: "emails", value: draft.graph.nodes.filter((n) => n.type === "email").length }],
      warnings: all.length,
    },
  };
}
