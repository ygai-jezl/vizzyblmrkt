import { z } from "zod";
import { withoutEmailsOrLinks } from "@/lib/content/withoutEmailsOrLinks";
import type { RoomKit } from "../types";

/**
 * Your story's model (RAISE_ROOM_STORY_ENABLED): a short introduction at the top of every investor's
 * room page, above the files. One per brand, kept on its one room doc (`story`,
 * src/lib/raise/room/types.ts). Pure and client safe: zod only.
 *
 * Its words start from a deck's own headlines (./fill.ts) and a person changes them; no AI writes
 * them. Up to three of the deck's numbers sit with them, each as it was in the version they came
 * from, with its date and where it came from. It is for one kind of raise, as the room's list is:
 * a story written for an investor round never shows on a room for a loan or a grant.
 */

export const STORY_LIMITS = {
  /** The longest part: a deck's headline is at most 160. */
  part: 240,
  /** Numbers shown on the page. */
  numbers: 3,
  /** Numbers offered to choose from. */
  offered: 6,
} as const;
const L = STORY_LIMITS;

export const STORY_PART_KEYS = ["what", "problem", "solution", "ask", "money_for", "repays"] as const;
export type StoryPartKey = (typeof STORY_PART_KEYS)[number];

/** The parts of a story, in the order the page shows them, for an investor round, and for a loan or a grant. */
export const STORY_PARTS: Readonly<Record<RoomKit, readonly StoryPartKey[]>> = {
  investor: ["what", "problem", "solution", "ask"],
  funding: ["what", "money_for", "repays"],
};
/** The part the numbers sit before: the ask, or what the money is for. */
export const STORY_NUMBERS_BEFORE: Readonly<Record<RoomKit, StoryPartKey>> = { investor: "ask", funding: "money_for" };

/** A deck's number as the story keeps it: the words and date frozen in the version it came from. */
export const StoryNumberSchema = z.object({
  /** The deck's number block, so a save knows which ones are ticked. */
  id: z.string().regex(/^mb_[a-z0-9]{8}$/),
  /** "£31,400". */
  display: z.string().min(1).max(80),
  /** "Monthly recurring revenue". */
  name: z.string().max(80),
  /** "Nov 2026", "12 weeks to 20 Dec". */
  period: z.string().max(80).optional(),
  source: z.object({ kind: z.enum(["insights", "audience", "product", "connected", "typed"]), connector: z.string().max(60).optional() }),
  asOf: z.string().max(40),
});
export type StoryNumber = z.infer<typeof StoryNumberSchema>;

const Part = z.string().max(L.part).optional();

export const RoomStorySchema = z.object({
  /** On every investor's room page. Off until an admin turns it on. */
  on: z.boolean(),
  /** The list it was written for (ROOM_KITS; kept here so this file never imports the room's types at run time, and story.test.ts checks they match). */
  kit: z.enum(["investor", "funding"]),
  parts: z.object({ what: Part, problem: Part, solution: Part, ask: Part, money_for: Part, repays: Part }),
  numbers: z.array(StoryNumberSchema).max(L.numbers),
  /** The deck and version it was filled from; absent when a person wrote it from nothing. */
  deck: z.object({ id: z.string().regex(/^rd_[a-z0-9]{12}$/), n: z.number().int().min(1) }).optional(),
  /** The language of the deck it was filled from, when that isn't English. */
  language: z
    .string()
    .regex(/^(?!en$)[a-z]{2}$/)
    .optional(),
  at: z.string().max(40),
  by: z.string().max(128).optional(),
});
export type RoomStory = z.infer<typeof RoomStorySchema>;
export type StoryParts = RoomStory["parts"];

/** A part as kept: one line, no email address or link, cut to length. A name such as Acme.ai stays. */
export function cleanStoryPart(raw: string): string {
  return withoutEmailsOrLinks(raw).replace(/\s+/g, " ").trim().slice(0, L.part).trim();
}

/** The parts this kit has, cleaned, with the empty ones left out. */
export function cleanStoryParts(kit: RoomKit, raw: Partial<Record<StoryPartKey, string>>): StoryParts {
  const out: StoryParts = {};
  for (const key of STORY_PARTS[kit]) {
    const text = cleanStoryPart(raw[key] ?? "");
    if (text) out[key] = text;
  }
  return out;
}

/** Whether a story has any words or numbers to show for its own kit. */
export const storyHasWords = (s: Pick<RoomStory, "kit" | "parts" | "numbers">) => STORY_PARTS[s.kit].some((k) => !!s.parts[k]) || s.numbers.length > 0;

/**
 * The story an investor's page, Ask the room and Vizzy's "on the page" read: only while it is on, was
 * written for the room's own list and has something to show. Null otherwise.
 */
export function storyShown(room: { kit: RoomKit; story?: RoomStory } | null | undefined): RoomStory | null {
  const s = room?.story;
  return s && s.on && s.kit === room.kit && storyHasWords(s) ? s : null;
}
