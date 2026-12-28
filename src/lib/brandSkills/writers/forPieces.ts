import type { AiUsage } from "@/lib/agents/gemini";
import type { TenantContext } from "@/lib/tenant/types";
import { PieceSkillsSchema, type BrandSkillJob, type PieceSkills } from "@/lib/types/brandSkill";
import { isBrandSkillsWritersEnabled } from "../flags";
import { inTime } from "../inTime";
import { keepWriterUses } from "../uses";
import type { SkillsDeps } from "../store";
import { readSkills, type SkillsRead } from "./block";
import { pickSkills, type PickDeps, type SkillAsk } from "./pick";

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

export interface SkillsForPiece extends SkillsRead {
  from: string;
  unread: boolean;
}

const NONE: SkillsForPiece = { block: "", used: [], leftOut: null, files: [], from: "", unread: false };

/** What each piece's writer follows, by the piece's id. Null with the switch off: then nothing is read or kept. Never throws. */
export async function skillsForPieces(ctx: TenantContext, asks: readonly SkillAsk[], deps: PickDeps = {}): Promise<Map<string, SkillsForPiece> | null> {
  if (!isBrandSkillsWritersEnabled()) return null;
  try {
    return await inTime(readForPieces(ctx, asks, Date.now() + SKILLS_MS - READ_MS, deps), SKILLS_MS);
  } catch (err) {
    console.warn("[brand-skills] a draft is written without checking the skills", err instanceof Error ? err.message.slice(0, 200) : "error");
    return new Map(asks.map((a) => [a.id, { ...NONE, unread: true }]));
  }
}

async function readForPieces(ctx: TenantContext, asks: readonly SkillAsk[], until: number, deps: PickDeps): Promise<Map<string, SkillsForPiece>> {
  const picked = await pickSkills(ctx, asks, until, deps);
  const read = asks.map(async (ask): Promise<[string, SkillsForPiece]> => {
    const pick = picked.get(ask.id);
    return [ask.id, pick?.skills.length ? { ...(await readSkills(ctx, pick.skills, ask.job, deps)), from: pick.from, unread: false } : { ...NONE, from: pick?.from ?? "" }];
  });
  return new Map(await Promise.all(read));
}

/** The same for one piece. */
export async function skillsForPiece(ctx: TenantContext, ask: Omit<SkillAsk, "id">, deps: PickDeps = {}): Promise<SkillsForPiece | null> {
  return (await skillsForPieces(ctx, [{ ...ask, id: "1" }], deps))?.get("1") ?? null;
}

/** A piece's last pick, for the next one to reuse. */
export function lastPick(skills: PieceSkills | null | undefined): SkillAsk["last"] {
  return skills?.from ? { from: skills.from, skillIds: [...skills.used.map((u) => u.skillId), ...(skills.leftOut ? [skills.leftOut.skillId] : [])] } : null;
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
