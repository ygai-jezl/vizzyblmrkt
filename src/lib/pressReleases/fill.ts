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
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { aiUsage, countAction } from "@/lib/plans/meter";
import { getTenantById } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { saveRelease, type ReleaseApproved } from "@/lib/tenant/workspaceContent";
import type { ContentNode, ContentPlan } from "@/lib/types/contentPlan";
import type { Workspace } from "@/lib/types/workspace";
import { mayWriteReleases } from "./access";
import { brandToday, releaseBrand } from "./brand";
import { changeRelease } from "./change";
import { pressAbout } from "./details";
import { isKept } from "./edit";
import { isRelease, newsOf, ownNews } from "./kind";
import { releaseDraft } from "./text";
import type { Release } from "./types";
import { RELEASE_PROMPT_ID, writeRelease } from "./write";

/**
 * Writes a press release with AI and keeps it (PRESS_RELEASES_ENABLED, Work task 116), for its own
 * page and for Vizzy, which can also change one the way somebody asks in the chat (reviseRelease).
 * What the AI reads is gathered here, and never the press contact. A release is saved over the
 * version it was read from: when somebody saved meanwhile, theirs stays. One that couldn't be
 * written changes nothing and counts nothing.
 */

type Refused = { ok: false; status: number; error: string; /** Somebody else's, saved meanwhile. */ release?: Release };
export type ReleaseFilled = { ok: true; node: ContentNode; plan: ContentPlan; release: Release } | Refused;
/** `wrote`: false when nothing was saved, as the release says all of it already. `stays`: some of what was asked is about words that only change on the release's own page. */
export type ReleaseRevised = { ok: true; plan: ContentPlan; was: Release; release: Release; wrote: boolean; stays: boolean } | Refused;

export interface FillReleaseDeps extends Pick<FillDeps, "db" | "quick" | "deadlineMs" | "by" | "skills"> {
  /** What somebody asked Vizzy for beside the news, for a release with nothing written yet. */
  asked?: string;
  /** The model, and the brand's knowledge (tests give stand-ins). */
  model?: typeof generateJsonWithSchema;
  retrieve?: typeof retrieveSemanticKnowledgeContext;
  now?: () => Date;
}

/** A release's place: its programme, its workflow and its piece. */
interface Where {
  workspace: Pick<Workspace, "id" | "brandVoice">;
  plan: ContentPlan;
  node: ContentNode;
}

/** Why a release couldn't be saved or approved, as an API answers it. */
export const REFUSED_STATUS: Record<Extract<ReleaseApproved, { ok: false }>["error"], number> = { not_found: 404, not_a_release: 409, unreadable: 409, changed: 409, not_ready: 409, too_long: 413, too_big: 413, forbidden: 403 };
const notSaved = (saved: Extract<Awaited<ReturnType<typeof saveRelease>>, { ok: false }>): Refused => ({ ok: false, status: REFUSED_STATUS[saved.error], error: saved.error, ...("release" in saved ? { release: saved.release } : {}) });

/** How long the model has. Vizzy's turn has to end sooner than somebody waiting on the page. */
const timeFor = ({ deadlineMs, quick }: FillReleaseDeps) => (deadlineMs ? Math.max(1_000, deadlineMs - Date.now() - 3_000) : quick ? 60_000 : 100_000);

/** Why no AI may write in this release. Null when it may. */
async function whyNot(ctx: TenantContext, node: ContentNode, db?: FirestoreLike): Promise<Refused | null> {
  if (!(await mayWriteReleases(ctx, db))) return { ok: false, status: 403, error: "not_included" };
  // Its words are there, and this copy of the app can't read the parts they came from.
  return node.body && !node.release ? { ok: false, status: REFUSED_STATUS.unreadable, error: "unreadable" } : null;
}

/** What the AI goes by, to write a release or to change one. `about` is what its knowledge is searched for. */
async function gather(ctx: TenantContext, { workspace, plan, node }: Where, about: string, deps: FillReleaseDeps) {
  const { db } = deps;
  const started = Date.now();
  const tenant = await getTenantById(ctx.tenantId, db);
  const topic = plan.knowledge.groundingScope === "scoped" ? plan.scope.topics[0] : undefined;
  const [ideas, knowledge, skills] = await Promise.all([
    ideasToTell(ctx, db),
    (deps.retrieve ?? retrieveSemanticKnowledgeContext)({ ctx, ownerKind: "workspace", ownerId: workspace.id, queryText: about.slice(0, 2000), limit: 8, bypassEnabledFlag: true, ...(topic ? { filter: { topic } } : {}) }, db ? { db } : {}).catch(() => null),
    skillsForNode(ctx, plan, node, { ...deps.skills, ...(db ? { db } : {}) })?.() ?? null,
  ]);
  const proof = plan.knowledge.proofAssets;
  const background = (told: string) => [fenceProof(proof), told, knowledge?.formatted].filter(Boolean).join("\n\n");
  return {
    brand: releaseBrand(tenant),
    ideas,
    knowledge,
    skills,
    proof,
    /** Its tokens count as writing a press release, whichever it is for. */
    counted: countingTokens(aiUsage(ctx, "press_release_write", { db, tenant })),
    ms: () => Date.now() - started,
    material: {
      background: background(ideasBlock(ideas)),
      // A claim nothing proves yet is no fact to write from.
      facts: background(lessNotProven(ideasBlock(ideas))),
      brandVoice: resolveBrandVoiceText({ tenantBrandVoice: tenant?.brandVoice, workspaceBrandVoice: workspace.brandVoice }),
      skills: skills?.block ?? "",
      today: brandToday(tenant, deps.now?.()),
    },
  };
}

export async function fillRelease(ctx: TenantContext, where: Where, deps: FillReleaseDeps = {}): Promise<ReleaseFilled> {
  const { db } = deps;
  const { workspace, plan, node } = where;
  const no = await whyNot(ctx, node, db);
  if (no) return no;
  const stored = node.release ?? null;
  // What Vizzy was asked for is in Vizzy's words, so it is no news a person wrote.
  const news = [newsOf(plan, node), deps.asked].filter(Boolean).join("\n\n");
  const [about, { brand, ideas, knowledge, skills, proof, counted, ms, material }] = await Promise.all([stored?.about || pressAbout(ctx, db), gather(ctx, where, news, deps)]);
  const written = await writeRelease({ ...material, ...brand, news, own: ownNews(plan, node), about, stored }, { usage: counted.usage, timeoutMs: timeFor(deps), ...(deps.model ? { generate: deps.model } : {}) });
  if (!written) return { ok: false, status: 502, error: "generation_failed" };

  const made = (await learnedFor(ctx, "press_release_write", { promptId: RELEASE_PROMPT_ID, ...(deps.by ? { by: deps.by } : {}) }, { db })).stamp;
  const warnings: PostGap[] = ideas ? [] : ["ideas_unread"];
  const drafted = { news: newsOf(plan, node), newsBy: node.newsBy, made, warnings, skills: await skillsOnPiece(ctx, node, skills && { skills, ms: ms(), tokens: counted.tokens() }, { db }) };
  const saved = await saveRelease(ctx, { workspaceId: workspace.id, planId: plan.id }, written.words, stored?.version ?? 0, brand, { unsure: written.unsure, approved: stored?.approved ?? null, drafted }, db);
  if (!saved.ok) return notSaved(saved);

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
        sources: sourcesOf({ brand_voice: material.brandVoice ?? "", knowledge: knowledge?.chunks, proof, ideas: ideas ?? [], brief: news, brand_skill: followed }),
        ...(followed.length ? { skills: followed } : {}),
      },
    },
    { db },
  ).catch((err) => console.error("[ai originals] pinning a press release failed", err));
  return { ok: true, node: piece, plan: saved.plan, release };
}

/**
 * Changes a release that is written the way somebody asked Vizzy to, and leaves the rest word for
 * word (change.ts). The AI's first draft stays what it is compared with once an admin approves it:
 * a change somebody asked for is theirs, as one they made by hand is. When nothing in it changed,
 * nothing is saved or counted, and an approval stands.
 */
export async function reviseRelease(ctx: TenantContext, where: Where & { stored: Release; change: string }, deps: FillReleaseDeps = {}): Promise<ReleaseRevised> {
  const { db } = deps;
  const { workspace, plan, node, stored, change } = where;
  const no = await whyNot(ctx, node, db);
  if (no) return no;
  const news = newsOf(plan, node);
  const { brand, counted, material } = await gather(ctx, where, `${change}\n\n${news}`, deps);
  const changed = await changeRelease({ ...material, company: brand.company, news, own: ownNews(plan, node), stored, change }, { usage: counted.usage, timeoutMs: timeFor(deps), ...(deps.model ? { generate: deps.model } : {}) });
  if (!changed) return { ok: false, status: 502, error: "generation_failed" };
  const { words, unsure, stays } = changed;
  if (isKept(words, stored)) return { ok: true, plan, was: stored, release: stored, wrote: false, stays };
  const saved = await saveRelease(ctx, { workspaceId: workspace.id, planId: plan.id }, words, stored.version, { ...brand, language: stored.language }, { unsure, approved: stored.approved }, db);
  if (!saved.ok) return notSaved(saved);
  // The same change asked for twice at once is made once.
  const wrote = saved.plan !== saved.before;
  if (wrote) await countAction(ctx, "press_release", 1, { db });
  return { ok: true, plan: saved.plan, was: stored, release: saved.release, wrote, stays };
}
