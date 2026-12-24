import { z } from "zod";
import { generateJsonWithSchema, parseFirstJson } from "@/lib/agents/gemini";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { handBack } from "@/lib/loops/handBack";
import { learnedFor } from "@/lib/loops/read";
import { aiUsage, countAction } from "@/lib/plans/meter";
import { getTenantById } from "@/lib/tenant";
import { takeSkillAdapt } from "@/lib/tenant/brandSkills";
import type { TenantContext } from "@/lib/tenant/types";
import { BRAND_SKILL_LIMITS, countWords, type BrandSkillFinding, type BrandSkillVersion } from "@/lib/types/brandSkill";
import { withoutHidden } from "./check";
import { checkVersion, getSkill, getVersion, type SkillsDeps, type SkillsResult } from "./store";

/**
 * Ask Vizzy to adapt it: one model call that rewrites a skill so it fits what Vizzy can do here. It
 * gets the skill's words and the lines the check marked, never a script or another file. The draft
 * goes back to the person beside the original, and nothing is saved until they save it.
 */

export interface AdaptedSkill {
  description: string;
  instructions: string;
  words: number;
  /** What changed, and what can't be done here, in plain sentences. */
  changes: string[];
}

export interface AdaptDeps extends SkillsDeps {
  generate?: typeof generateJsonWithSchema;
}

const TIMEOUT_MS = 100_000;
/** The answer is the whole skill again, so uncapped thinking on a long one ran past the time limit. */
const THINKING = 512;
const MAX_CHANGES = 12;

const SCHEMA = {
  type: "object",
  properties: { description: { type: "string" }, instructions: { type: "string" }, changes: { type: "array", items: { type: "string" } } },
  required: ["description", "instructions", "changes"],
};
const Answer = z.object({ description: z.string(), instructions: z.string(), changes: z.array(z.string()).default([]) });

const MARK: Partial<Record<BrandSkillFinding["kind"], string>> = {
  script: "a script, which never runs here",
  tool: "may ask for a tool or command",
  missing: "names a file that isn't in the skill",
};

/** The marked lines, for the prompt. */
export function markedLines(findings: readonly BrandSkillFinding[]): string {
  const marked = findings.filter((f) => f.file === null && MARK[f.kind]);
  return marked.map((f) => `- ${f.line === null ? "" : `Line ${f.line}, `}${MARK[f.kind]}: ${f.text}`).join("\n") || "- None";
}

/** The skill's text, unable to close the block it sits in. */
const fenced = (text: string) => withoutHidden(text).replace(/<(?=\/?\s*skill)/gi, " ");

export function adaptPrompt(row: BrandSkillVersion): string {
  return renderPrompt("brand.skill_adapt", {
    max_words: BRAND_SKILL_LIMITS.MAX_WORDS_ON.toLocaleString("en"),
    name: fenced(row.name),
    description: fenced(row.description),
    instructions: fenced(row.instructions),
    marked: fenced(markedLines(checkVersion(row).findings)),
    files: fenced(row.files.filter((f) => f.kind === "text").map((f) => `- ${f.path}`).join("\n") || "- None"),
  });
}

/** Draft an adapted version of the one the person is reading. */
export async function adaptSkill(ctx: TenantContext, id: string, version: number, deps: AdaptDeps = {}): Promise<SkillsResult<AdaptedSkill>> {
  const [skill, row] = await Promise.all([getSkill(ctx, id, deps), getVersion(ctx, id, version, deps)]);
  if (!skill || !row) return { ok: false, status: 404, error: "not_found" };
  if (skill.newest.version !== version) return { ok: false, status: 409, error: "newer_version" };
  if (skill.removing) return { ok: false, status: 409, error: "being_removed" };
  const day = (deps.now?.() ?? new Date()).toISOString().slice(0, 10);
  if (!(await takeSkillAdapt(ctx.tenantId, day, BRAND_SKILL_LIMITS.ADAPTS_A_DAY, deps.db))) return { ok: false, status: 429, error: "adapts_used" };

  const tenant = await getTenantById(ctx.tenantId, deps.db).catch(() => null);
  const raw = await (deps.generate ?? generateJsonWithSchema)(adaptPrompt(row), {
    schema: SCHEMA,
    timeoutMs: TIMEOUT_MS,
    temperature: 0.3,
    thinkingBudget: THINKING,
    usage: aiUsage(ctx, "skill_adapt", { db: deps.db, tenant }),
  }).catch(() => null);
  const answer = Answer.safeParse(raw ? parseFirstJson(raw) : null);
  const instructions = answer.success ? withoutHidden(answer.data.instructions).trim() : "";
  if (!answer.success || !instructions || instructions.length > BRAND_SKILL_LIMITS.MAX_INSTRUCTIONS) return { ok: false, status: 502, error: "not_adapted" };

  // Handed to the browser: counted made once, and as one action for AI credits.
  await handBack(ctx, "skill_adapt", (await learnedFor(ctx, "skill_adapt", { promptId: "brand.skill_adapt" })).stamp, { db: deps.db });
  await countAction(ctx, "skill_adapt", 1, { db: deps.db });
  return {
    ok: true,
    value: {
      description: withoutHidden(answer.data.description).replace(/\s+/g, " ").trim().slice(0, BRAND_SKILL_LIMITS.MAX_DESCRIPTION) || row.description,
      instructions,
      words: countWords(instructions),
      changes: answer.data.changes.map((c) => withoutHidden(c).trim().slice(0, 300)).filter(Boolean).slice(0, MAX_CHANGES),
    },
  };
}
