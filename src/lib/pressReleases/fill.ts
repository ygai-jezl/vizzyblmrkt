import type { generateJsonWithSchema } from "@/lib/agents/gemini";
import { retrieveSemanticKnowledgeContext } from "@/lib/agents/knowledgeRetrieval";
import { ideasBlock, ideasToTell } from "@/lib/brandContext/ideas";
import { countingTokens, skillsForNode, skillsOnPiece } from "@/lib/brandSkills/writers/forPieces";
import { pinOriginal } from "@/lib/content/create/aiOriginals";
import { resolveBrandVoiceText } from "@/lib/content/create/brandContext";
import type { FillDeps } from "@/lib/content/create/fillPlan";
import { fenceProof, sourcesOf } from "@/lib/content/create/generateNode";
import type { PostGap } from "@/lib/content/create/postGapWords";
import { lessNotProven } from "@/lib/ideas/claimWords";
import { localDateKey, resolveTimezone } from "@/lib/lifecycle/sendWindow";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { aiUsage, countAction } from "@/lib/plans/meter";
import { getTenantById } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { saveRelease, type ReleaseApproved } from "@/lib/tenant/workspaceContent";
import type { ContentNode, ContentPlan } from "@/lib/types/contentPlan";
import type { Workspace } from "@/lib/types/workspace";
import { mayWriteReleases } from "./access";
import { releaseBrand } from "./brand";
import { pressAbout } from "./details";
import { isRelease, newsOf } from "./kind";
import { releaseDraft } from "./text";
import type { Release } from "./types";
import { RELEASE_PROMPT_ID, writeRelease } from "./write";

/**
 * Writes a press release with AI and keeps it (PRESS_RELEASES_ENABLED, Work task 116), for its own
 * page and for Vizzy. What the writer reads is gathered here, and never the press contact. The
 * release is saved over the version it was read from: when somebody saved meanwhile, theirs stays.
 * One that couldn't be written changes nothing and counts nothing.
 */

export type ReleaseFilled = { ok: true; node: ContentNode; plan: ContentPlan; release: Release } | { ok: false; status: number; error: string; /** Somebody else's, saved meanwhile. */ release?: Release };

export interface FillReleaseDeps extends Pick<FillDeps, "db" | "quick" | "deadlineMs" | "by" | "skills"> {
  /** The model, and the brand's knowledge (tests give stand-ins). */
  model?: typeof generateJsonWithSchema;
  retrieve?: typeof retrieveSemanticKnowledgeContext;
  now?: () => Date;
}

/** Why a release couldn't be saved or approved, as an API answers it. */
export const REFUSED_STATUS: Record<Extract<ReleaseApproved, { ok: false }>["error"], number> = { not_found: 404, not_a_release: 409, unreadable: 409, changed: 409, not_ready: 409, too_long: 413, too_big: 413, forbidden: 403 };

/** How long the model has. Vizzy's turn has to end sooner than somebody waiting on the page. */
const timeFor = ({ deadlineMs, quick }: FillReleaseDeps) => (deadlineMs ? Math.max(1_000, deadlineMs - Date.now() - 3_000) : quick ? 60_000 : 100_000);

export async function fillRelease(ctx: TenantContext, { workspace, plan, node }: { workspace: Pick<Workspace, "id" | "brandVoice">; plan: ContentPlan; node: ContentNode }, deps: FillReleaseDeps = {}): Promise<ReleaseFilled> {
  const { db } = deps;
  if (!(await mayWriteReleases(ctx, db))) return { ok: false, status: 403, error: "not_included" };
  const stored = node.release ?? null;
  // Its words are there, and this copy of the app can't read the parts they came from.
  if (node.body && !stored) return { ok: false, status: REFUSED_STATUS.unreadable, error: "unreadable" };

  const started = Date.now();
  const tenant = await getTenantById(ctx.tenantId, db);
  const brand = releaseBrand(tenant);
  const news = newsOf(plan, node);
  const topic = plan.knowledge.groundingScope === "scoped" ? plan.scope.topics[0] : undefined;
  const [about, ideas, knowledge, skills] = await Promise.all([
    stored?.about || pressAbout(ctx, db),
    ideasToTell(ctx, db),
    (deps.retrieve ?? retrieveSemanticKnowledgeContext)({ ctx, ownerKind: "workspace", ownerId: workspace.id, queryText: news.slice(0, 2000), limit: 8, bypassEnabledFlag: true, ...(topic ? { filter: { topic } } : {}) }, db ? { db } : {}).catch(() => null),
    skillsForNode(ctx, plan, node, { ...deps.skills, ...(db ? { db } : {}) })?.() ?? null,
  ]);
  const proof = plan.knowledge.proofAssets;
  const background = (told: string) => [fenceProof(proof), told, knowledge?.formatted].filter(Boolean).join("\n\n");
  const brandVoice = resolveBrandVoiceText({ tenantBrandVoice: tenant?.brandVoice, workspaceBrandVoice: workspace.brandVoice });
  const counted = countingTokens(aiUsage(ctx, "press_release_write", { db, tenant }));
  const written = await writeRelease(
    {
      ...brand,
      news,
      background: background(ideasBlock(ideas)),
      // A claim nothing proves yet is no fact to write from.
      facts: background(lessNotProven(ideasBlock(ideas))),
      about,
      brandVoice,
      skills: skills?.block ?? "",
      today: localDateKey((deps.now?.() ?? new Date()).getTime(), resolveTimezone(tenant?.timeZone)),
      stored,
    },
    { usage: counted.usage, timeoutMs: timeFor(deps), ...(deps.model ? { generate: deps.model } : {}) },
  );
  if (!written) return { ok: false, status: 502, error: "generation_failed" };

  const made = (await learnedFor(ctx, "press_release_write", { promptId: RELEASE_PROMPT_ID, ...(deps.by ? { by: deps.by } : {}) }, { db })).stamp;
  const warnings: PostGap[] = ideas ? [] : ["ideas_unread"];
  const drafted = { made, warnings, skills: await skillsOnPiece(ctx, node, skills && { skills, ms: Date.now() - started, tokens: counted.tokens() }, { db }) };
  const saved = await saveRelease(ctx, { workspaceId: workspace.id, planId: plan.id }, written.words, stored?.version ?? 0, brand, { unsure: written.unsure, drafted }, db);
  if (!saved.ok) return { ok: false, status: REFUSED_STATUS[saved.error], error: saved.error, ...("release" in saved ? { release: saved.release } : {}) };

  const { release } = saved;
  const piece = saved.plan.graph.nodes.find((n) => isRelease(saved.plan, n))!;
  await countMade(ctx, "press_release_write", made, { type: "content_plan", db });
  await countAction(ctx, "press_release", 1, { db });
  // What the AI wrote, beside the release somebody will approve, for YouGrow to learn from.
  const followed = (skills?.used ?? []).map(({ skillId, version }) => ({ skillId, version }));
  await pinOriginal(
    ctx,
    {
      plan,
      node: piece,
      body: releaseDraft(release),
      madeBy: {
        purpose: "press_release_write",
        promptId: RELEASE_PROMPT_ID,
        sources: sourcesOf({ brand_voice: brandVoice ?? "", knowledge: knowledge?.chunks, proof, ideas: ideas ?? [], brief: news, brand_skill: followed }),
        ...(followed.length ? { skills: followed } : {}),
      },
    },
    { db },
  ).catch((err) => console.error("[ai originals] pinning a press release failed", err));
  return { ok: true, node: piece, plan: saved.plan, release };
}
