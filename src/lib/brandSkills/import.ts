import { BRAND_SKILL_LIMITS, countWords, type BrandSkillFile, type BrandSkillFinding, type BrandSkillJob } from "@/lib/types/brandSkill";
import { createHash } from "node:crypto";
import { checkSkill, fileKind, findingsIn, MAX_FINDINGS, textOf, type SkillCheck } from "./check";
import { headerSettings, readSkillMd } from "./format";
import type { SkillPackage } from "./unpack";

/** Reads one brought skill: its words, its files and what the check marks. Pure: nothing is kept here. */

export const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

const JOB_WORDS: Record<BrandSkillJob, RegExp> = {
  articles: /\b(articles?|blogs?|seo|long.?form|essays?)\b/i,
  posts: /\b(posts?|social|linkedin|instagram|tiktok|threads|tweets?|captions?)\b/i,
  newsletters: /\b(newsletters?|digests?|round.?ups?)\b/i,
  emails: /\b(emails?|e-mails?|onboarding sequence|drip)\b/i,
  pages: /\b(landing pages?|web ?pages?|web copy|website|home ?page|sign.?up pages?)\b/i,
  replies: /\b(repl(?:y|ies)|respond(?:ing)?|answer(?:ing)? (?:a |the )?(?:customers?|enquir\w+|questions?)|support tickets?)\b/i,
  investors: /\b(investors?|fundrais\w+|pitch|grants?|lenders?|loans?)\b/i,
  planning: /\b(plans?|planning|strategy|calendar|roadmap|brief(?:s|ing)?)\b/i,
};

/** Jobs its name and "use when" point to, for the person to confirm. */
export function suggestJobs(words: string): BrandSkillJob[] {
  return (Object.keys(JOB_WORDS) as BrandSkillJob[]).filter((j) => JOB_WORDS[j].test(words));
}

/** A name for people from the format's lowercase one: "market-stall-recap" reads "Market stall recap". */
export function readableName(name: string): string {
  if (!/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(name)) return name;
  const words = name.replace(/[-_]+/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export interface BroughtSkill {
  name: string;
  description: string;
  jobs: BrandSkillJob[];
  instructions: string;
  header: string;
  words: number;
  files: BrandSkillFile[];
  fileFindings: BrandSkillFinding[];
  filesWhole: boolean;
  check: SkillCheck;
}

export type BroughtResult = { ok: true; skill: BroughtSkill } | { ok: false; error: "not_text" | "bad_header" | "no_instructions" | "too_long_text" };

export function readPackage(pkg: SkillPackage): BroughtResult {
  const text = textOf(pkg.skillMd.bytes);
  if (text === null) return { ok: false, error: "not_text" };
  const read = readSkillMd(text);
  if (!read.ok) return { ok: false, error: read.error };
  const { skill } = read;
  if (!skill.instructions) return { ok: false, error: "no_instructions" };
  if (skill.instructions.length > BRAND_SKILL_LIMITS.MAX_INSTRUCTIONS) return { ok: false, error: "too_long_text" };

  const files = pkg.files.map((f): BrandSkillFile => ({ path: f.path, size: f.bytes.length, hash: sha256(f.bytes), kind: fileKind(f.path, f.bytes) })).sort((a, b) => a.path.localeCompare(b.path, "en"));
  const paths = new Set(["SKILL.md", ...files.map((f) => f.path)]);
  const kindOf = new Map(files.map((f) => [f.path, f.kind]));
  // Only files Vizzy could be shown are read for marks; the rest are named, never opened.
  const found = pkg.files.filter((f) => kindOf.get(f.path) === "text").reduce<BrandSkillFinding[]>((all, f) => {
    if (all.length <= MAX_FINDINGS) all.push(...findingsIn(textOf(f.bytes) ?? "", f.path, paths, MAX_FINDINGS - all.length));
    return all;
  }, []);
  const fileFindings = found.slice(0, MAX_FINDINGS);
  const filesWhole = found.length <= MAX_FINDINGS;
  return {
    ok: true,
    skill: {
      name: readableName(skill.name || (pkg.dir.split("/").pop() ?? "")),
      description: skill.description,
      jobs: skill.jobs.length ? skill.jobs : suggestJobs(`${skill.name.replace(/[-_]/g, " ")} ${skill.description}`),
      instructions: skill.instructions,
      header: skill.header,
      words: countWords(skill.instructions),
      files,
      fileFindings,
      filesWhole,
      check: checkSkill({ ...skill, settings: headerSettings(skill.header), files, fileFindings, filesWhole }),
    },
  };
}
