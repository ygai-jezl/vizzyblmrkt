import { z } from "zod";

/**
 * Ask the room's model (ROOM_CHAT_ENABLED). Pure and client safe: zod only.
 *
 * The brand's settings live on its one room doc (`chat`, src/lib/raise/room/types.ts): on or off,
 * the brand map lines the founder ticked for investors, and the name a hand off gives. Each question
 * an investor asks is one `room_questions` row in the brand's region (src/lib/raise/room/chat/store.ts):
 * what they asked, what the page showed them, how it ended, the sources it rests on, and when it goes.
 */

export const ROOM_CHAT_LIMITS = {
  /** The longest question, in characters. */
  question: 500,
  /** Questions one room link may ask in a day (UTC). */
  perLinkDay: 20,
  /** Questions a brand's links may send to the model in a calendar month (UTC), Try it included. */
  perBrandMonth: 300,
  /** The questions a room page shows, newest last. */
  thread: 20,
  /** The longest reply kept or shown. */
  reply: 1200,
  /** Quotes the model may pick for one answer: each shows one of the brand's own sentences. */
  picks: 3,
  /** The longest of the brand's sentences an answer shows. */
  sentence: 400,
  /** The shortest quote a pick may be, in compared characters (quoteKey). */
  quoteMin: 8,
  quoteMax: 400,
  /** The name a hand off gives ("That's one for Alex directly"). */
  name: 40,
  /** People Ask the room can be off for, one by one. */
  off: 500,
  /** Links the Ask the room panel lists, newest first. */
  panelLinks: 50,
  /** A team member's own answer to a question (ROOM_QUESTIONS_ENABLED): as long as an FAQ answer. */
  answer: 1200,
  /** Questions a person's page reads, and shows (newest first). */
  personRead: 200,
  personShown: 50,
  /** Questions Review and the month's counts read, newest first. */
  recentRead: 1000,
  /** Review rows for questions it couldn't answer. */
  reviewRows: 20,
} as const;

/** Brand map lines a founder may tick for investors to be answered from. */
export const BRAND_LINE_KEYS = ["statement", "category", "audiences", "products", "use_cases", "is_not"] as const;
export type BrandLineKey = (typeof BRAND_LINE_KEYS)[number];

/** How a question ended. */
export const ROOM_OUTCOMES = ["answered", "handed_off", "declined", "capped"] as const;
export type RoomOutcome = (typeof ROOM_OUTCOMES)[number];

/** Why code turned a question down, before any model call (src/lib/raise/room/chat/declines.ts). */
export const DECLINE_KINDS = ["terms", "returns", "future", "advice", "other_investors", "lending"] as const;
export type DeclineKind = (typeof DECLINE_KINDS)[number];

/** Where an answer's words came from. */
export const SOURCE_KINDS = ["deck", "faq", "room", "brand", "story"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

/** An FAQ question's id, as src/lib/raise/said/faq.ts makes it (kept here so this file stays client safe; questions.test.ts checks they match). */
export const FAQ_ID = /^fq_[a-z0-9]{8}$/;

/** A link's id in room_questions: from its token's hash, never a working address. */
export const ROOM_LINK_ID = /^rl_[0-9a-f]{20}$/;
export const ROOM_QUESTION_ID = /^rqn_[a-z0-9]{16}$/;

/** The brand's Ask the room settings, kept on its room doc. */
export const RoomChatSettingsSchema = z.object({
  on: z.boolean(),
  lines: z.array(z.enum(BRAND_LINE_KEYS)).max(BRAND_LINE_KEYS.length),
  /** The name a hand off gives; none: "the <brand> team". */
  name: z.string().max(ROOM_CHAT_LIMITS.name).optional(),
  /** The deck for anyone not sent one, or whose Deck sent names a deck or version that has gone; none: no deck. */
  deckId: z.string().regex(/^rd_[a-z0-9]{12}$/).optional(),
  /** People it is off for, by person id: kept here, not on their link, so Switch off and Make link keep it off. */
  off: z.array(z.string().regex(/^ct_[0-9a-f]{40}$/)).optional(),
  at: z.string().max(40),
  by: z.string().max(128).optional(),
});
export type RoomChatSettings = z.infer<typeof RoomChatSettingsSchema>;

const PERSON_ID = /^ct_[0-9a-f]{40}$/;

/**
 * The settings as read from the room doc: each field on its own, so one bad field never drops the
 * others (a bad list of lines reads as none, the rest stay). The off list is read whole, however
 * long, so nobody turned off is ever turned back on by a read; writes keep it to ROOM_CHAT_LIMITS.off.
 */
export const RoomChatSettingsReadSchema = z.object({
  on: z.boolean().catch(false),
  lines: z
    .array(z.unknown())
    .catch([])
    .transform((a) => BRAND_LINE_KEYS.filter((k) => a.includes(k))),
  name: z.string().max(ROOM_CHAT_LIMITS.name).optional().catch(undefined),
  deckId: z.string().regex(/^rd_[a-z0-9]{12}$/).optional().catch(undefined),
  off: z
    .array(z.unknown())
    .optional()
    .catch(undefined)
    .transform((a) => (a ? a.filter((x): x is string => typeof x === "string" && PERSON_ID.test(x)) : undefined)),
  at: z.string().max(40).catch(""),
  by: z.string().max(128).optional().catch(undefined),
});

/**
 * A counter in room_counters: questions one link asked in a day (UTC), or questions a brand's links
 * sent to the model in a month. A count and a period only, never a person or words. Counted in a
 * transaction before each question, on its own document, never the room doc.
 */
export interface RoomCounter {
  id: string;
  tenantId: string;
  kind: "link_day" | "brand_month";
  /** "2026-12-09" for a day, "2026-12" for a month. */
  period: string;
  roomLinkId?: string;
  n: number;
  /** When Firestore's time to live removes it: 3 days on for a day, 40 days on for a month. */
  ttlAt: Date;
}

/** One source an answer rests on, as the page labels it. */
export const AnswerSourceSchema = z.object({
  kind: z.enum(SOURCE_KINDS),
  /** The deck's slide number, from 1. */
  slide: z.number().int().min(1).max(40).optional(),
  /** The FAQ question whose answer it quoted (an FAQ source only). */
  faq: z.string().regex(FAQ_ID).optional(),
});
export type AnswerSource = z.infer<typeof AnswerSourceSchema>;

/** One room question as kept. */
export interface RoomQuestion {
  id: string;
  tenantId: string;
  roomLinkId: string;
  personId: string;
  question: string;
  /** What the page showed them, word for word. */
  reply: string;
  outcome: RoomOutcome;
  declineKind?: DeclineKind;
  sources: AnswerSource[];
  /** Looked like an attempt to give the chat orders: kept for the log, never learned from, never in the FAQ. */
  trick: boolean;
  /** Over a cap: the link's 20 a day ("link"), or the brand's 300 a month ("brand"). Questions over a link's cap stay out of Review. */
  cap?: "link" | "brand";
  /** The answer's loop stamp, or why it has none (answered questions only). */
  made?: Record<string, unknown>;
  /**
   * The FAQ question it joined (ROOM_QUESTIONS_ENABLED): set once, in the same transaction that keeps a
   * team member's answer with the FAQ wording they confirmed, so it is counted in the FAQ once.
   */
  faqId?: string;
  /** A team member's own answer (Answer it), shown under the question on the investor's room page. */
  answer?: { text: string; by: string; at: string };
  /** Vizzy's draft of an answer, for a team member to check in Answer it. Never shown to the investor, never in the FAQ by itself. */
  draft?: { text: string; at: string; made?: Record<string, unknown> };
  /** A team member's Right or Wrong on an answer it gave (null once taken back). Never shown to the investor. */
  verdict?: { right: boolean; by: string; at: string } | null;
  /** Not now on its Review row: the row goes, the question stays on their page. */
  notNow?: { by: string; at: string };
  createdAt: string;
  /** When Firestore's time to live removes it: createdAt plus VIZZY_CHAT_DAYS. */
  ttlAt: Date;
}

/** A question and its reply as a room page shows them. */
export interface ThreadItem {
  question: string;
  outcome: RoomOutcome;
  /** ROOM_QUESTIONS_ENABLED: a team member's own answer is the last part, labelled "<who> answered". */
  /**
   * What the page shows under the question: for an answer, each of the brand's own sentences with
   * where it comes from ("From the deck, slide 6", "From Acme's FAQ"); otherwise the one reply.
   */
  parts: Array<{ text: string; label: string | null; own?: boolean }>;
}
