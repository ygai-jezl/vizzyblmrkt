import { z } from "zod";

/**
 * A press release as data (PRESS_RELEASES_ENABLED, Work task 116): what it says, part by part, never
 * how it looks. Every copy of it is made from these parts (copy.ts), so a person, an agent and a press
 * release service all get the same words.
 *
 * It may be unfinished: any part can be empty, so nothing somebody has typed is ever refused. What
 * is still missing keeps Approve off (missing.ts). The press contact isn't here. It is kept once for
 * the brand, and only a copy carries it.
 */

export const RELEASE_LIMITS = {
  /** What somebody tells YouGrow the release is about. It is kept as the workflow's angle. */
  news: 4000,
  /** What a headline is best kept to: services cut or refuse longer ones. */
  headline: 70,
  /** What one may be while it's being written. */
  headlineMost: 250,
  place: 80,
  opening: 3000,
  words: 3000,
  quote: 1500,
  person: 120,
  role: 160,
  about: 3000,
  blocks: 40,
  company: 200,
  /** Numbers nobody gave, kept until somebody has looked at each. */
  unsure: 50,
} as const;
const L = RELEASE_LIMITS;

const words = (max: number) => z.string().trim().max(max).default("");
const id = z.string().min(1).max(40);
const numbers = z.array(z.string().min(1).max(40)).max(L.unsure);

/** Who said that the person quoted agreed to the words, and when. */
const AgreedSchema = z.object({ by: z.string().max(128).nullable(), at: z.string().max(40) });

const paragraph = z.object({ kind: z.literal("words"), id, text: words(L.words) });
const quote = { kind: z.literal("quote"), id, words: words(L.quote), /** Who said it, by their full name. */ person: words(L.person), /** What they do, such as "founder". */ role: words(L.role) };

const apart = (blocks: { id: string }[]) => new Set(blocks.map((b) => b.id)).size === blocks.length;
const OWN_ID = "Each block needs an id of its own";

const parts = {
  headline: words(L.headlineMost),
  /** Where the news comes from, usually a town. It opens the first line. */
  place: words(L.place),
  /** The day in the first line, as 2027-02-03. */
  date: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isDay, "Not a day")]).default(""),
  /** The first paragraph, which the place and the day lead into. */
  opening: words(L.opening),
  /** About the company: the same few lines at the end of every release. */
  about: words(L.about),
};

export const ReleaseSchema = z.object({
  /** One more with every save, so two people editing can't overwrite each other. */
  version: z.number().int().min(1),
  /** The language it is written in. The first line and the headings at the end follow it. */
  language: z.string().min(2).max(10),
  /** The brand's name when it was last saved, as the headings say it. */
  company: z.string().max(L.company),
  ...parts,
  /** The rest, in order: paragraphs and quotes. */
  blocks: z
    .array(z.discriminatedUnion("kind", [paragraph, z.object({ ...quote, /** Null: still a suggestion, so nobody may take it as said. */ agreed: AgreedSchema.nullable().default(null) })]))
    .max(L.blocks)
    .default([])
    .refine(apart, OWN_ID),
  /** Numbers an AI wrote that nobody gave it, until somebody says they are right. The ones its words no longer say are still here, and checks.ts leaves those out. */
  unsure: numbers.default([]),
  /** The admin who approved exactly these words, and when. Any change takes it off. */
  approved: AgreedSchema.nullable().default(null),
});
/** Version 0 is one nobody has saved yet (newRelease). It is never stored. */
export type Release = z.infer<typeof ReleaseSchema>;
export type ReleaseBlock = Release["blocks"][number];
export type ReleaseQuote = Extract<ReleaseBlock, { kind: "quote" }>;

/** Whether two quotes are the same words, by the same person, who does the same: what a tick stands for. A space round them is no change. */
export const isSameQuote = (a: Pick<ReleaseQuote, "words" | "person" | "role">, b: Pick<ReleaseQuote, "words" | "person" | "role">): boolean =>
  (["words", "person", "role"] as const).every((part) => a[part].trim() === b[part].trim());

/** What somebody changes of a release. Who approved it, who ticked a quote and its version are the server's to say. */
export const ReleaseWordsSchema = z.object({
  ...parts,
  blocks: z
    .array(z.discriminatedUnion("kind", [paragraph, z.object({ ...quote, /** The person agreed to these very words. */ agreed: z.boolean().default(false) })]))
    .max(L.blocks)
    .default([])
    .refine(apart, OWN_ID),
  /** Its `unsure` list, without the numbers they have said are right. Left out, the list stays as it is. */
  unsure: numbers.optional(),
});
export type ReleaseWords = z.infer<typeof ReleaseWordsSchema>;

/** What is sent to save a release as it stands. */
export const releaseWordsOf = ({ headline, place, date, opening, blocks, about, unsure }: Release): ReleaseWords => ({
  headline,
  place,
  date,
  opening,
  blocks: blocks.map((b) => (b.kind === "quote" ? { ...b, agreed: Boolean(b.agreed) } : b)),
  about,
  unsure,
});

/** Whether anything has been written in it. Its About is there from the start, so it doesn't count. */
export const hasWords = ({ headline, opening, blocks }: Release): boolean => Boolean(headline || opening || blocks.some((b) => (b.kind === "words" ? b.text : b.words)));

/** Whether a day like 2027-02-30 is a real one. */
function isDay(day: string): boolean {
  const at = new Date(`${day}T12:00:00Z`);
  return Number.isFinite(at.getTime()) && at.toISOString().slice(0, 10) === day;
}
