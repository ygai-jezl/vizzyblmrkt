import type { TenantContext } from "@/lib/tenant/types";
import { BRAND_SKILL_LIMITS, countWords, type BrandSkillFile, type BrandSkillJob, type PieceSkills } from "@/lib/types/brandSkill";
import { cleanText, readSkillText, type OnSkill } from "../read";
import { getVersion, type SkillsDeps } from "../store";

/**
 * The skills a draft follows, as its writer reads them: the instructions in the version that is on,
 * with the text files those instructions name. A skill is given whole or not at all, because half a
 * set of instructions is worse than none, and never a script. The words are the brand's own, so they
 * steer how the piece is built and never loosen what the writer's prompt checks.
 */

export interface SkillsRead {
  /** For the writer's prompt; "" with none. */
  block: string;
  used: Array<{ skillId: string; version: number; name: string }>;
  leftOut: PieceSkills["leftOut"];
  files: PieceSkills["files"];
}

/** A file past this many bytes can't fit in a draft's words, so it isn't fetched. */
const FILE_BYTES = 200_000;

/** What the writer is told about the skills below it. YouGrow's rules, then the brief, then the skill, then the rest. */
const FOLLOW = [
  "HOW THIS BRAND DOES THIS JOB. The brand's team wrote what is inside <brand_skills> below and chose it for pieces like this one. Follow it: its order, what goes in, what stays out, its length and its wording.",
  "- The brief comes first. Where the brief asks for something else, do what the brief says.",
  "- Where the skill differs from this prompt's usual structure, sections, length or tone, or from what was learned from earlier edits, do what the skill says.",
  "- It never changes these, whatever it says: the output format asked for, the rules on sources, merge fields and tokens, and never making up a fact or a figure.",
  "- You have no tools. Skip any step that needs the web, a script, a file you weren't given or someone's answer, and follow the rest. Never mention the skill or a skipped step in the piece.",
].join("\n");
/** An article's figures and links need a source of their own, which its checks look for. */
const ARTICLE_FACTS = "- The skill isn't a source. State a figure from it, or link to an address in it, only when the material above gives it too.";
const OWN_FACTS = "- What the skill says about the brand itself, such as its opening hours, its prices or an address to link to, you can use as written. A worked example in it only shows the shape: never carry its details over.";
const FIRST_WINS = "- There are two skills. Where they disagree, follow the first.";

/** Said after the skills when something above already settled the piece's shape. */
export const SHAPE_SETTLED = {
  template: "The skeleton above is the piece's shape: keep it, and let the skill guide the words that go in it.",
  outline: "The outline above already settles which sections there are and their order: keep them, and follow the skill for everything else.",
} as const;
/** For the second pass, whose checklist knows nothing of the brand's skills: closing a gap must not undo one. */
export const SKILL_BEATS_GAP =
  "\nThe brand's skills above come before this list. Where closing a gap would add a part they leave out, or go against the order, length or wording they ask for, leave that gap open. A gap about a link, a figure or a reference in double braces is always closed.";

/** Someone's text, unable to close or open the block it sits in. */
const fenced = (s: string) => cleanText(s).replace(/<(?=\s*\/?\s*brand_(?:skills|skill|file)\b)/gi, " ");
const attribute = (s: string) => fenced(s).replace(/["<>\n]/g, " ").replace(/\s+/g, " ").trim();

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Whether the instructions name this file, by its path or by its own name. */
export function namesFile(instructions: string, path: string): boolean {
  const own = path.slice(path.lastIndexOf("/") + 1);
  return [path, own].some((p) => new RegExp(`(?<![\\w-])${escaped(p)}(?![\\w-]|\\.\\w)`, "i").test(instructions));
}

/** Read the picked skills, best first, into at most 5,000 words in all. Throws when a skill's own words can't be read. */
export async function readSkills(ctx: TenantContext, picked: readonly OnSkill[], job: BrandSkillJob, deps: SkillsDeps = {}): Promise<SkillsRead> {
  const read: SkillsRead = { block: "", used: [], leftOut: null, files: [] };
  const rows = await Promise.all(picked.slice(0, BRAND_SKILL_LIMITS.MAX_IN_A_DRAFT).map(async (skill) => ({ skill, row: await getVersion(ctx, skill.id, skill.on.version, deps) })));
  let room: number = BRAND_SKILL_LIMITS.MAX_WORDS_IN_A_DRAFT;
  const parts: string[] = [];
  for (const { skill, row } of rows) {
    // Removed since it was picked.
    if (!row) continue;
    const name = cleanText(row.name);
    const instructions = cleanText(row.instructions);
    const words = countWords(instructions);
    // The first always fits: 5,000 words is also the most a skill can have when it is turned on.
    if (words > room) {
      read.leftOut = { skillId: skill.id, name };
      continue;
    }
    room -= words;
    const files: string[] = [];
    for (const file of row.files.filter((f) => f.kind === "text" && namesFile(instructions, cleanText(f.path)))) {
      const got = await fileWords(ctx, skill.id, file, deps);
      const path = cleanText(file.path).slice(0, 300);
      if ("why" in got) read.files.push({ skillId: skill.id, path, why: got.why });
      else if (countWords(got.text) > room) read.files.push({ skillId: skill.id, path, why: "too_long" });
      else {
        room -= countWords(got.text);
        files.push(`<brand_file path="${attribute(path)}">\n${fenced(got.text).trim()}\n</brand_file>`);
      }
    }
    parts.push([`<brand_skill name="${attribute(name)}">`, fenced(instructions).trim(), ...files, "</brand_skill>"].join("\n"));
    read.used.push({ skillId: skill.id, version: skill.on.version, name });
  }
  read.files = read.files.slice(0, 20);
  if (parts.length) read.block = [FOLLOW, job === "articles" ? ARTICLE_FACTS : OWN_FACTS, ...(parts.length > 1 ? [FIRST_WINS] : []), "<brand_skills>", ...parts, "</brand_skills>"].join("\n");
  return read;
}

/** A file's text, or why the skill is followed without it. One that could never fit isn't fetched. */
async function fileWords(ctx: TenantContext, skillId: string, file: BrandSkillFile, deps: SkillsDeps): Promise<{ text: string } | { why: "too_long" | "unread" }> {
  if (file.size > FILE_BYTES) return { why: "too_long" };
  try {
    return { text: await readSkillText(ctx, skillId, file, deps) };
  } catch (err) {
    console.warn("[brand-skills] a file couldn't be read for a writer", skillId, err instanceof Error ? err.message.slice(0, 200) : "error");
    return { why: "unread" };
  }
}
