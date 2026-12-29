import type { AiUsage } from "@/lib/agents/gemini";
import type { TenantContext } from "@/lib/tenant/types";
import { PieceSkillsSchema, type BrandSkillJob, type PieceSkills } from "@/lib/types/brandSkill";
import { allIn } from "@/lib/content/blog/outlineEvidence";
import type { BlogOutline, ContentNode, ContentPlan } from "@/lib/types/contentPlan";
import { isBrandSkillsWritersEnabled } from "../flags";
import { inTime } from "../inTime";
import { mayUseSkills, skillsOn } from "../read";
import { keepWriterUses } from "../uses";
import type { SkillsDeps } from "../store";
import { readSkills, type SkillsRead } from "./block";
import { pickSkills, type PickDeps, type SkillAsk } from "./pick";
import { aboutNode, isArticle, jobOfNode } from "./piece";

/**
 * What a writer does about the brand's skills (BRAND_SKILLS_WRITERS_ENABLED, Work task 86): ask for
 * the skills its pieces follow, put `block` in its prompt, then keep what was used on the piece.
 * Skills never stop a draft: when they can't be checked in time it is written without them, and the
 * piece says so.
 */

/** The longest a draft waits to know its skills and read them. */
export const SKILLS_MS = 6_000;
/** Kept of that for reading the ones picked. */
const READ_MS = 1_000;
/** Kept of that for putting them together, once the files that came in time are here. */
const LAST_MS = 200;

export interface SkillsForPiece extends SkillsRead {
  from: string;
  unread: boolean;
}

const NONE: SkillsForPiece = { block: "", used: [], leftOut: null, files: [], from: "", unread: false };

/** What each piece's writer follows, by the piece's id. Null with the switch off: then nothing is read or kept. Never throws. */
export async function skillsForPieces(ctx: TenantContext, asks: readonly SkillAsk[], deps: PickDeps = {}): Promise<Map<string, SkillsForPiece> | null> {
  if (!isBrandSkillsWritersEnabled()) return null;
  try {
    return await inTime(readForPieces(ctx, asks, Date.now() + SKILLS_MS, deps), SKILLS_MS);
  } catch (err) {
    console.warn("[brand-skills] a draft is written without checking the skills", err instanceof Error ? err.message.slice(0, 200) : "error");
    return new Map(asks.map((a) => [a.id, { ...NONE, unread: true }]));
  }
}

async function readForPieces(ctx: TenantContext, asks: readonly SkillAsk[], until: number, deps: PickDeps): Promise<Map<string, SkillsForPiece>> {
  const picked = await pickSkills(ctx, asks, until - READ_MS, deps);
  const read = asks.map(async (ask): Promise<[string, SkillsForPiece]> => {
    const pick = picked.get(ask.id);
    if (!pick) return [ask.id, { ...NONE, unread: true }];
    return [ask.id, pick.skills.length ? { ...(await readSkills(ctx, pick.skills, ask.job, until - LAST_MS, deps)), from: pick.from, unread: false } : { ...NONE, from: pick.from }];
  });
  return new Map(await Promise.all(read));
}

/** The same for one piece. */
export async function skillsForPiece(ctx: TenantContext, ask: Omit<SkillAsk, "id">, deps: PickDeps = {}): Promise<SkillsForPiece | null> {
  return (await skillsForPieces(ctx, [{ ...ask, id: "1" }], deps))?.get("1") ?? null;
}

/** The pick as a piece or an article's outline keeps it, for the next one to use again. Null when there was nothing to pick from. */
export function lastPick(skills: { from: string; used: ReadonlyArray<{ skillId: string }>; leftOut: PieceSkills["leftOut"] } | null | undefined): { from: string; skillIds: string[] } | null {
  return skills?.from ? { from: skills.from, skillIds: [...skills.used.map((u) => u.skillId), ...(skills.leftOut ? [skills.leftOut.skillId] : [])] } : null;
}

/**
 * Asks which skills a piece in a content workflow follows, once however many times it is called: an
 * article's outline and its text share the answer. Null for a piece no writer drafts on its own, or
 * with the switch off: then nothing is read. Never throws. `clippings` names what a newsletter issue
 * is written from.
 */
export type AskSkills = () => Promise<SkillsForPiece | null>;

export function skillsForNode(ctx: TenantContext, plan: Pick<ContentPlan, "name" | "scope" | "strategy" | "blog">, node: Pick<ContentNode, "type" | "channel" | "role" | "brief" | "skills">, deps: PickDeps = {}, clippings = ""): AskSkills | null {
  const job = jobOfNode(node);
  if (!job || !isBrandSkillsWritersEnabled()) return null;
  let asked: Promise<SkillsForPiece | null> | null = null;
  const last = [lastPick(node.skills), isArticle(node) ? plan.blog?.outline?.skills : null];
  return () => (asked ??= skillsForPiece(ctx, { job, about: aboutNode(plan, node, clippings), not: node.skills?.not, last }, deps));
}

/**
 * Whether a skill YouGrow's outline was planned with has since been changed, turned off or unticked
 * for articles, so its sections keep an order nobody asks for now. A person's outline is theirs, and
 * one whose skills can't be checked in `ms` stands. The page asks this too, to say so before anyone
 * writes from it. A changed brief is no reason: it never makes a new outline, and the page has a button for that.
 */
export async function outlineSkillsChanged(ctx: TenantContext, outline: Pick<BlogOutline, "by" | "skills">, deps: SkillsDeps = {}, ms = READ_MS): Promise<boolean> {
  if (outline.by === "person" || !outline.skills?.used.length || !isBrandSkillsWritersEnabled()) return false;
  try {
    const on = await inTime(mayUseSkills(ctx).then((may) => (may ? skillsOn(ctx, deps) : [])), ms);
    return !allIn(outline.skills.used, on.filter((s) => s.on.jobs.includes("articles")).map((s) => ({ skillId: s.id, version: s.on.version })));
  } catch (err) {
    console.warn("[brand-skills] an outline's skills couldn't be checked", err instanceof Error ? err.message.slice(0, 200) : "error");
    return false;
  }
}

/** What the piece keeps once it is written, with each use kept for the testing lab. */
export async function keptSkills(ctx: TenantContext, skills: SkillsForPiece, draft: { job: BrandSkillJob; ms: number; tokens: number }, deps: SkillsDeps = {}): Promise<PieceSkills> {
  const { used, leftOut, files, unread, from } = skills;
  return PieceSkillsSchema.parse({ used: await keepWriterUses(ctx, used, draft, deps), leftOut, files, unread, from });
}

/** The writer's usage, adding up the tokens its calls used for the kept use. */
export function countingTokens(usage: AiUsage): { usage: AiUsage; tokens: () => number } {
  let total = 0;
  return {
    tokens: () => total,
    usage: {
      ...usage,
      recordModel: (tokens, model, opts) => {
        total += typeof tokens === "number" ? tokens : tokens.total;
        return usage.recordModel(tokens, model, opts);
      },
    },
  };
}
