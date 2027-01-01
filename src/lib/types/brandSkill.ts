import { z } from "zod";

/**
 * Brand skills (BRAND_SKILLS_ENABLED): how a brand does one job, written down once. A skill follows
 * the open Agent Skills shape (SKILL.md: a name, when to use it, instructions) and adds the jobs it
 * is for. What is always true about the brand stays in Brand voice.
 *
 * Two regional collections: `brand_skills` holds one document per skill with what a list needs, and
 * `brand_skill_versions` holds each version's words, never changed once saved. Pure: the page and
 * the server share it.
 */

export const BRAND_SKILL_LIMITS = {
  /** Skills a brand can keep. */
  MAX_SKILLS: 50,
  /** Skills on at once: each one's name and "use when" are read on every message. */
  MAX_ON: 20,
  /** Longest instructions that can be turned on. Longer ones can still be saved and exported. */
  MAX_WORDS_ON: 5_000,
  /** The open format's own caps. */
  MAX_NAME: 64,
  MAX_DESCRIPTION: 1_024,
  /** A backstop that keeps a version inside one database document. */
  MAX_INSTRUCTIONS: 200_000,
  MAX_HEADER: 20_000,
  /** Adapted drafts a brand can ask for in a day. */
  ADAPTS_A_DAY: 20,
  /** A backstop, not an expected size. */
  MAX_VERSIONS: 400,
  /** Skills one draft can follow, and the words of them it can read in all (BRAND_SKILLS_WRITERS_ENABLED). */
  MAX_IN_A_DRAFT: 2,
  MAX_WORDS_IN_A_DRAFT: 5_000,
  /** An article's length when a skill asks for a long one: past this it may not fit where it is kept, in a language with long words. */
  MAX_ARTICLE_WORDS: 2_400,
} as const;

export const BRAND_SKILL_JOBS = ["articles", "posts", "newsletters", "emails", "pages", "replies", "investors", "planning"] as const;
export const BrandSkillJob = z.enum(BRAND_SKILL_JOBS);
export type BrandSkillJob = z.infer<typeof BrandSkillJob>;

export const BRAND_SKILL_JOB_LABEL: Record<BrandSkillJob, string> = {
  articles: "Articles",
  posts: "Posts",
  newsletters: "Newsletters",
  emails: "Emails",
  pages: "Pages",
  replies: "Replies",
  investors: "Investors and funding",
  planning: "Planning",
};

/** The jobs whose writers follow a brand's skills (BRAND_SKILLS_WRITERS_ENABLED), and what each writer is called. */
export const BRAND_SKILL_WRITERS: Partial<Record<BrandSkillJob, string>> = { articles: "article", posts: "post", newsletters: "newsletter", emails: "email", investors: "investor intro" };

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const unixLines = (s: string) => s.replace(/\r\n?/g, "\n").trim();

/** What a person writes: the words of one version. */
export const BrandSkillWordsSchema = z.object({
  name: z.string().transform(oneLine).pipe(z.string().min(1).max(BRAND_SKILL_LIMITS.MAX_NAME)),
  /** "Use when": how a skill is picked for a job. */
  description: z.string().transform(oneLine).pipe(z.string().min(1).max(BRAND_SKILL_LIMITS.MAX_DESCRIPTION)),
  jobs: z
    .array(BrandSkillJob)
    .max(BRAND_SKILL_JOBS.length)
    .default([])
    .transform((jobs) => BRAND_SKILL_JOBS.filter((j) => jobs.includes(j))),
  instructions: z.string().transform(unixLines).pipe(z.string().min(1).max(BRAND_SKILL_LIMITS.MAX_INSTRUCTIONS)),
});
export type BrandSkillWords = z.infer<typeof BrandSkillWordsSchema>;

/** A save carries the version it was written from, so two people saving at once never lose one. */
export const BrandSkillSaveSchema = BrandSkillWordsSchema.extend({ base: z.number().int().min(1) });

/**
 * What the check says about a skill (src/lib/brandSkills/check.ts): nothing marked, lines that
 * mention tools or files YouGrow may not have, or scripts, which never run here.
 */
export const BrandSkillLook = z.enum(["ready", "needs_look", "cant_run"]);
export type BrandSkillLook = z.infer<typeof BrandSkillLook>;

/** One thing the check marked. `file` null is the instructions; `line` null has no one line. */
export const BrandSkillFindingSchema = z.object({
  kind: z.enum(["script", "tool", "hidden", "missing", "setting", "link"]),
  file: z.string().nullable(),
  line: z.number().int().nullable(),
  text: z.string(),
});
export type BrandSkillFinding = z.infer<typeof BrandSkillFindingSchema>;

/** A file that came with a skill, kept byte for byte in the private bucket under its hash. Only `text` could be shown to Vizzy. */
export const BrandSkillFileSchema = z.object({
  path: z.string(),
  size: z.number().int().min(0),
  hash: z.string(),
  kind: z.enum(["text", "script", "test", "other"]),
});
export type BrandSkillFile = z.infer<typeof BrandSkillFileSchema>;

/** One version's place in a list: everything but its instructions. */
const VersionFaceSchema = z.object({
  version: z.number().int().min(1),
  name: z.string(),
  description: z.string(),
  jobs: z.array(BrandSkillJob).default([]),
  words: z.number().int().min(0),
  look: BrandSkillLook.default("ready"),
  /** False when the check marked more than its list holds, so it can't be turned on. */
  checked: z.boolean().default(true),
});
export type BrandSkillFace = z.infer<typeof VersionFaceSchema>;

export const BrandSkillSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  newest: VersionFaceSchema,
  /** The version in use, or null while the skill is off. */
  on: VersionFaceSchema.nullable().default(null),
  /** Someone who can't turn skills on saved a version that no admin has decided on yet. */
  waiting: z.boolean().default(false),
  source: z.enum(["written", "imported"]).default("written"),
  /** Someone is removing it, or its files couldn't go yet: it is off, and can only be removed. */
  removing: z.boolean().default(false),
  createdBy: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** When an admin last turned it on, kept after it goes off; null = never. */
  turnedOnAt: z.string().nullable().default(null),
  turnedOnBy: z.string().nullable().default(null),
});
export type BrandSkill = z.infer<typeof BrandSkillSchema>;

export const BrandSkillVersionSchema = VersionFaceSchema.extend({
  id: z.string(),
  tenantId: z.string(),
  skillId: z.string(),
  instructions: z.string(),
  /** SKILL.md header settings YouGrow doesn't use, as YAML, kept so an export gives them back. */
  header: z.string().default(""),
  /** Files that came with the skill. Every version carries the same list. */
  files: z.array(BrandSkillFileSchema).default([]),
  /** What those files' own text held when they arrived, and whether that list is all of it. */
  fileFindings: z.array(BrandSkillFindingSchema).default([]),
  filesWhole: z.boolean().default(true),
  /** The SKILL.md exactly as it was brought: version 1 of an import, and copies of it. */
  original: BrandSkillFileSchema.nullable().default(null),
  /** The version this one is a copy of, when someone went back. */
  copyOf: z.number().int().nullable().default(null),
  createdBy: z.string().nullable().default(null),
  createdAt: z.string(),
});
export type BrandSkillVersion = z.infer<typeof BrandSkillVersionSchema>;
/** A version as the page lists it. */
export type BrandSkillVersionLine = Pick<BrandSkillVersion, "version" | "name" | "copyOf" | "createdAt">;

/** One skill used in one answer or one draft (`brand_skill_uses`): no words and no person. */
export interface BrandSkillUse {
  id: string;
  tenantId: string;
  skillId: string;
  version: number;
  /** Vizzy, in a chat, or one of the app's writers (BRAND_SKILLS_WRITERS_ENABLED). */
  by: "vizzy" | "writer";
  /** A writer's: the job it was picked for. */
  job?: BrandSkillJob;
  /** The whole answer's or draft's time and tokens, not the skill's share. */
  ms: number;
  tokens: number;
  /** Someone said it wasn't right for that ask. */
  notForThis: boolean;
  createdAt: string;
}

/** A skill an answer used, for the line under it. `useId` null: the use wasn't kept. */
export interface BrandSkillUsed {
  skillId: string;
  name: string;
  useId: string | null;
}

const SkillId = z.string().max(64);

/**
 * What a piece in a content workflow keeps about its skills (BRAND_SKILLS_WRITERS_ENABLED): the
 * server's own record, never a canvas save's. It describes the words as the writer last made them.
 */
export const PieceSkillsSchema = z.object({
  /** The skills they were written with, the one that fits best first. */
  used: z
    .array(z.object({ skillId: SkillId, version: z.number().int().min(1), name: z.string().max(200), useId: z.string().max(64).nullable().default(null) }))
    .max(BRAND_SKILL_LIMITS.MAX_IN_A_DRAFT)
    .default([]),
  /** A second skill that fits too, left out because both together were too long. */
  leftOut: z.object({ skillId: SkillId, name: z.string().max(200) }).nullable().default(null),
  /** Files a used skill's instructions name that the writer did without. */
  files: z.array(z.object({ skillId: SkillId, path: z.string().max(300), why: z.enum(["too_long", "unread"]) })).max(20).default([]),
  /** The skills couldn't be checked, so the words were written without them. */
  unread: z.boolean().default(false),
  /** What the pick was made from: the brief and the skills that were on. The same again reuses it. */
  from: z.string().max(64).default(""),
  /** Skills someone said weren't for this piece. They stay off it, whatever its brief becomes. */
  not: z.array(SkillId).max(BRAND_SKILL_LIMITS.MAX_SKILLS).default([]),
  /** The skills of a draft that failed a check, when plain words that followed none stand in its place. */
  stopped: z.array(z.object({ skillId: SkillId, name: z.string().max(200) })).max(BRAND_SKILL_LIMITS.MAX_IN_A_DRAFT).optional(),
});
export type PieceSkills = z.infer<typeof PieceSkillsSchema>;

/**
 * The same for the carousel on a LinkedIn post (CAROUSELS_ENABLED), which has its own: a skill that
 * isn't for the slides may still be for the post. `ask` is what was asked for when they were picked,
 * so a slide changed later follows the ones the others do.
 */
export const CarouselSkillsSchema = PieceSkillsSchema.extend({ ask: z.string().max(1_500).default("") });
export type CarouselSkills = z.infer<typeof CarouselSkillsSchema>;

/** Skills a screen was told aren't for what it drafts, sent with the next draft it asks for. */
export const NotSkillsSchema = z.array(SkillId).max(BRAND_SKILL_LIMITS.MAX_SKILLS).optional();

/** What a drafted journey's emails followed (BRAND_SKILLS_WRITERS_ENABLED), for the line in its editor and for Vizzy to say. */
export interface JourneySkills extends Pick<PieceSkills, "leftOut" | "files" | "unread"> {
  /** Each skill once, with the emails it was used in, by their ids in the journey. */
  used: Array<PieceSkills["used"][number] & { emails: string[] }>;
  /** How many emails the journey has. */
  of: number;
  /** Emails the skills couldn't be checked for, when they could for others. `unread` is every one. */
  unreadIn: number;
}

/** A piece's skills with one more that isn't for it. The oldest goes when the list is full. */
export function withNotForPiece(skills: PieceSkills | null | undefined, skillId: string): PieceSkills {
  const now = skills ?? PieceSkillsSchema.parse({});
  return { ...now, not: [...now.not.filter((id) => id !== skillId), skillId].slice(-BRAND_SKILL_LIMITS.MAX_SKILLS) };
}

/** Counts words by spaces, and each Chinese, Japanese or Thai character as one, so length is never read as zero. */
export function countWords(text: string): number {
  const dense = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/gu)?.length ?? 0;
  const rest = text.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/gu, " ");
  return dense + (rest.match(/\S+/g)?.length ?? 0);
}

/**
 * Whether the instructions read as things that are always true, which belong in Brand voice: at
 * least three lines, and most of them say always or never. A suggestion on the page, never a block.
 */
export function readsAsAlwaysTrue(instructions: string): boolean {
  const lines = instructions.split("\n").filter((l) => /\p{L}/u.test(l) && !l.trimStart().startsWith("#"));
  return lines.length >= 3 && lines.filter((l) => /\b(always|never)\b/i.test(l)).length / lines.length >= 0.6;
}
