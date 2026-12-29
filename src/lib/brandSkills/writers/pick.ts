import { createHash } from "node:crypto";
import { z } from "zod";
import { generateJsonWithSchema, parseFirstJson } from "@/lib/agents/gemini";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { aiUsage } from "@/lib/plans/meter";
import type { TenantContext } from "@/lib/tenant/types";
import { BRAND_SKILL_LIMITS, type BrandSkillJob } from "@/lib/types/brandSkill";
import { cleanText, mayUseSkills, skillsOn, type OnSkill } from "../read";
import type { SkillsDeps } from "../store";

/**
 * Which of a brand's skills a draft follows (BRAND_SKILLS_WRITERS_ENABLED, Work task 86). The jobs
 * ticked on a skill narrow the list, then one small model call reads each skill's "Use when" beside
 * the brief and answers with numbers only: a job is broad and a skill is narrow, so ticks alone would
 * put a restock skill on every post. No skill ticked for the job means no call.
 */

/** A pick as a piece or an outline keeps it. */
export interface LastPick {
  from: string;
  skillIds: readonly string[];
}

/** One piece about to be written. */
export interface SkillAsk {
  /** The caller's own id for the piece. */
  id: string;
  job: BrandSkillJob;
  /** What is being written and why, in the brief's words. */
  about: string;
  /** Skills someone said aren't for it. */
  not?: readonly string[];
  /** Earlier picks for it: one from the same brief and the same skills is used again, with no call. */
  last?: ReadonlyArray<LastPick | null | undefined>;
}

export interface SkillPick {
  /** The skills that fit, best first. */
  skills: OnSkill[];
  /** What it was made from, to know the same again. */
  from: string;
}

export interface PickDeps extends SkillsDeps {
  generate?: typeof generateJsonWithSchema;
}

/** The longest brief the choice reads. */
const ABOUT_CHARS = 6_500;
/** A choice from a short list: enough to weigh it, too little to be slow. */
const THINKING = 256;

const SCHEMA = {
  type: "object",
  properties: {
    pieces: { type: "array", items: { type: "object", properties: { piece: { type: "integer" }, skills: { type: "array", items: { type: "integer" } } }, required: ["piece", "skills"] } },
  },
  required: ["pieces"],
};
const Answer = z.object({ pieces: z.array(z.object({ piece: z.number(), skills: z.array(z.number()) })) });

/** One line, unable to close or open the lists it sits in. */
const line = (s: string) => cleanText(s).replace(/\s+/g, " ").trim().replace(/<(?=\s*\/?\s*(?:skills|pieces)\b)/gi, " ");

const fromOf = (ask: SkillAsk, fits: readonly OnSkill[]) =>
  createHash("sha256")
    .update(JSON.stringify([ask.job, line(ask.about), fits.map((s) => `${s.id}@${s.on.version}`).sort()]))
    .digest("hex")
    .slice(0, 16);

export function pickPrompt(skills: readonly OnSkill[], asks: readonly SkillAsk[]): string {
  return renderPrompt("brand.skill_pick", {
    max: BRAND_SKILL_LIMITS.MAX_IN_A_DRAFT,
    skills: skills.map((s, i) => `${i + 1}. ${line(s.on.name)}\n   Use when: ${line(s.on.description)}`).join("\n"),
    pieces: asks.map((a, i) => `${i + 1}. ${line(a.about).slice(0, ABOUT_CHARS)}`).join("\n"),
  });
}

/**
 * The skills each piece follows, for one brand, in one call however many pieces there are. Throws
 * when the skills couldn't be read or the model didn't answer by `until`, so the caller can say so.
 * A piece the answer left out isn't in the map: that isn't the same as "none fits", which is kept.
 */
export async function pickSkills(ctx: TenantContext, asks: readonly SkillAsk[], until: number, deps: PickDeps = {}): Promise<Map<string, SkillPick>> {
  const picked = new Map<string, SkillPick>();
  const on = (await mayUseSkills(ctx)) ? await skillsOn(ctx, deps) : [];
  const open: Array<{ ask: SkillAsk; fits: OnSkill[]; from: string }> = [];
  for (const ask of asks) {
    const fits = on.filter((s) => s.on.jobs.includes(ask.job) && !ask.not?.includes(s.id));
    const from = fits.length ? fromOf(ask, fits) : "";
    const last = ask.last?.find((l) => l?.from === from);
    if (!fits.length) picked.set(ask.id, { skills: [], from });
    // The same brief and the same skills, in the same versions: what was picked then still holds.
    else if (last) picked.set(ask.id, { skills: last.skillIds.flatMap((id) => fits.find((s) => s.id === id) ?? []), from });
    else open.push({ ask, fits, from });
  }
  if (!open.length) return picked;

  const listed = on.filter((s) => open.some((o) => o.fits.includes(s)));
  const raw = await (deps.generate ?? generateJsonWithSchema)(pickPrompt(listed, open.map((o) => o.ask)), {
    schema: SCHEMA,
    timeoutMs: Math.max(1, until - Date.now()),
    temperature: 0,
    thinkingBudget: THINKING,
    usage: aiUsage(ctx, "skill_pick", { db: deps.db }),
  });
  const answer = Answer.safeParse(raw ? parseFirstJson(raw) : null);
  if (!answer.success) throw new Error("no answer");
  open.forEach(({ ask, fits, from }, i) => {
    const numbers = answer.data.pieces.find((p) => p.piece === i + 1)?.skills;
    if (!numbers) return;
    const skills = numbers.flatMap((n) => listed[n - 1] ?? []).filter((s, at, all) => fits.includes(s) && all.indexOf(s) === at);
    picked.set(ask.id, { skills: skills.slice(0, BRAND_SKILL_LIMITS.MAX_IN_A_DRAFT), from });
  });
  return picked;
}
