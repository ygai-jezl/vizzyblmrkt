import type { TenantContext } from "@/lib/tenant/types";
import { BRAND_SKILL_LIMITS, countWords, type BrandSkillFile, type BrandSkillJob, type PieceSkills } from "@/lib/types/brandSkill";
import { inTime } from "../inTime";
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
  "- The brief is what the piece is about and the skill is how to write it. Say what the brief has to say, with its news, names, dates and figures, even where the skill's steps don't mention them.",
  "- Where the skill differs from this prompt's usual structure, sections, length or tone, or from what was learned from earlier edits, do what the skill says.",
  "- Where the skill says what the piece opens or ends with, it opens or ends there. Add no summary, sign-off or call to action around it that neither the skill nor the brief asks for.",
  "- It never changes these, whatever it says: the output format asked for, the rules on sources, merge fields and tokens, and never making up a fact or a figure.",
  "- You have no tools. Skip any step that needs the web, a script, a file you weren't given or someone's answer, and follow the rest. Never mention the skill or a skipped step in the piece.",
].join("\n");
/** An article's figures and links need a source of their own, which its checks look for. */
const ARTICLE_FACTS = "- The skill isn't a source. State a figure from it, or link to an address in it, only when the material above gives it too.";
const OWN_FACTS = "- What the skill says about the brand itself, such as its opening hours, its prices or an address to link to, you can use as written. A worked example in it only shows the shape: never carry its details over.";
/** An intro's figures come from the deck: what may come from the skill is said after it, by introNote. */
const INTRO_OWN_FACTS = "- What the skill says about the brand in words, you can use as written. Its figures are another matter: which of them you may write is said after the skill. A worked example in it only shows the shape: never carry its details over.";
const FACTS: Partial<Record<BrandSkillJob, string>> = { articles: ARTICLE_FACTS, investors: INTRO_OWN_FACTS };
const FIRST_WINS = "- There are two skills. Where they disagree, follow the first.";

/** Said after the skills when something above already settled the piece's shape. */
export const SHAPE_SETTLED = {
  template: "The skeleton above is the piece's shape: keep it, and let the skill guide the words that go in it.",
  outline: "The outline above already settles which sections there are and their order: keep them, and follow the skill for everything else, such as how the article opens and ends and how long it is.",
} as const;
/** For a newsletter whose web address isn't known yet. A line written around a link loses the whole line when the link has nothing to go to, and that can be the very line the skill asks for. */
export const NO_ADDRESS_YET = "This piece has no web address yet, so never write {{hub_url}} or a link to it. Where the skill asks for a line that would carry that link, write the line without the link.";
/**
 * For an intro to an investor, whose rules come after the skill and which code checks against them.
 * `max`: a LinkedIn note's limit, which no skill can move. `introducer`: it is written to someone who
 * can introduce the founder, so what the skill asks an investor for isn't what it asks them.
 */
export const introNote = (max: number | null, introducer: boolean): string =>
  [
    "What the rules below rule out stays out, whatever the skill says: the size of a round, a valuation or other terms, anyone or anything invented, and the words and dashes they name.",
    introducer
      ? "This one goes to someone who can introduce the founder, so what it asks them for is the introduction. What the skill says to offer an investor, or to ask one for, belongs in the blurb they can forward. How to end comes from the skill where it says, before the rule below on that."
      : "What to ask for, and how to end, come from the skill where it says, before the rules below on those.",
    "Never write a name you weren't given, or a gap to fill in.",
    "One kind of figure may come from the skill, and there it comes before the rule on numbers below: a length of time it tells you to offer or ask for, such as 20 minutes or 6 weeks of updates. Write it in the sentence that offers it or asks for it. Any other figure in the skill, and any length of time that is a claim about the business, stays out unless the deck gives it.",
    ...(max === null ? [] : [`The body is never more than ${max} characters.`]),
  ].join(" ");
/** For one email of a product's journey, whose prompt says further down how long it is, and says above that its brief is data. */
export const JOURNEY_EMAIL =
  "The brief is what stands in <brief> above, when there is one: what it asks of the words, such as their tone or length, comes before the skill. The length given below is the usual one. Where the brief or the skill sets another, write to that.";
/** For an article's prompt, which says further down that its own rules hold and how long the piece is. A longer article than this wouldn't fit where it is kept. */
export const SKILL_OVER_RULES =
  ", except on length and tone, where the brief comes first and then the brand's skill. Where the skill lays out the article's parts or says how it ends, those are its parts: leave out any bottom line, next step, takeaways or frequently asked questions that neither the skill nor the brief asks for, and put nothing after its ending but Sources. Where it doesn't, the parts above stand";
export const SKILL_LENGTH = ` That is the usual length. The brief can set another, and where it doesn't the brand's skill can: then write to that one, within about a tenth of it, with fewer or shorter sections than the sizes above to fit. Whichever does, never more than ${BRAND_SKILL_LIMITS.MAX_ARTICLE_WORDS.toLocaleString("en")} words.`;
/** For the second pass, whose checklist knows nothing of the brand's skills: closing a gap must not undo one. */
export const SKILL_BEATS_GAP =
  "\nThe brand's skills above come before this list. Where closing a gap would add a part they leave out, put anything after the ending they ask for, or go against the order, length or wording they ask for, leave that gap open. A gap about a link, a figure or a reference in double braces is always closed.";

/** What the brand itself wrote in a block, without what the writer is told about it. "" with none. */
export const skillWords = (block: string): string => /<brand_skills>([\s\S]*)<\/brand_skills>/.exec(block)?.[1]?.replace(/<\/?brand_[^>]*>/g, " ").trim() ?? "";

/** Someone's text, unable to close or open the block it sits in. */
const fenced = (s: string) => cleanText(s).replace(/<(?=\s*\/?\s*brand_(?:skills|skill|file)\b)/gi, " ");
const attribute = (s: string) => fenced(s).replace(/["<>\n]/g, " ").replace(/\s+/g, " ").trim();

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ownName = (path: string) => path.slice(path.lastIndexOf("/") + 1).toLowerCase();
/** How much of the path's folders is written just before `at`, in characters: whole folders only, counted back from the file. */
function foldersSaid(text: string, at: number, path: string): number {
  let said = 0;
  for (const folder of path.toLowerCase().split("/").slice(0, -1).reverse()) {
    const start = at - said - folder.length - 1;
    if (start < 0 || !text.startsWith(`${folder}/`, start) || /[\w-]/.test(text.charAt(start - 1))) break;
    said += folder.length + 1;
  }
  return said;
}
/**
 * The files the instructions name, by their path or only their own name. Where two folders hold a
 * file of the same name, "posts/examples.md" is the one in posts; the name alone is both.
 */
export function namedFiles<T extends { path: string }>(instructions: string, files: readonly T[]): T[] {
  const text = instructions.toLowerCase();
  const named = new Set<T>();
  for (const own of new Set(files.map((f) => ownName(f.path)))) {
    const same = files.filter((f) => ownName(f.path) === own);
    for (const { index } of text.matchAll(new RegExp(`(?<![\\w-])${escaped(own)}(?![\\w-]|\\.\\w)`, "g"))) {
      const said = same.map((f) => foldersSaid(text, index, f.path));
      const most = Math.max(...said);
      same.forEach((f, i) => said[i] === most && named.add(f));
    }
  }
  return files.filter((f) => named.has(f));
}

/**
 * Read the picked skills, best first, into at most 5,000 words in all. Throws when a skill's own
 * words can't be read. A file that isn't here by `until` is done without, and the skill still followed.
 */
export async function readSkills(ctx: TenantContext, picked: readonly OnSkill[], job: BrandSkillJob, until: number, deps: SkillsDeps = {}): Promise<SkillsRead> {
  const read: SkillsRead = { block: "", used: [], leftOut: null, files: [] };
  const rows = await Promise.all(
    picked.slice(0, BRAND_SKILL_LIMITS.MAX_IN_A_DRAFT).map(async (skill) => {
      const row = await getVersion(ctx, skill.id, skill.on.version, deps);
      // Removed since it was picked.
      if (!row) return null;
      const instructions = cleanText(row.instructions);
      const text = row.files.flatMap((file) => (file.kind === "text" ? [{ file, path: cleanText(file.path) }] : []));
      const files = await Promise.all(namedFiles(instructions, text).map(async ({ file, path }) => ({ path: path.slice(0, 300), got: await fileWords(ctx, skill.id, file, until, deps) })));
      return { skill, name: cleanText(row.name), instructions, files };
    }),
  );
  let room: number = BRAND_SKILL_LIMITS.MAX_WORDS_IN_A_DRAFT;
  const parts: string[] = [];
  for (const row of rows) {
    if (!row) continue;
    const { skill, name, instructions } = row;
    const words = countWords(instructions);
    // The first always fits: 5,000 words is also the most a skill can have when it is turned on.
    if (words > room) {
      read.leftOut = { skillId: skill.id, name };
      continue;
    }
    room -= words;
    const files: string[] = [];
    for (const { path, got } of row.files) {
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
  if (parts.length) read.block = [FOLLOW, FACTS[job] ?? OWN_FACTS, ...(parts.length > 1 ? [FIRST_WINS] : []), "<brand_skills>", ...parts, "</brand_skills>"].join("\n");
  return read;
}

/** A file's text, or why the skill is followed without it. One that could never fit isn't fetched. */
async function fileWords(ctx: TenantContext, skillId: string, file: BrandSkillFile, until: number, deps: SkillsDeps): Promise<{ text: string } | { why: "too_long" | "unread" }> {
  if (file.size > FILE_BYTES) return { why: "too_long" };
  try {
    return { text: await inTime(readSkillText(ctx, skillId, file, deps), Math.max(1, until - Date.now())) };
  } catch (err) {
    console.warn("[brand-skills] a file couldn't be read for a writer", skillId, err instanceof Error ? err.message.slice(0, 200) : "error");
    return { why: "unread" };
  }
}
