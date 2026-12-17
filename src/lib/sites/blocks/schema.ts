import { z } from "zod";
import { PAGE_LOOK_KEYS } from "@/lib/looks/keys";

/**
 * The blocks an idea's page is made of (SITES_BLOCKS_ENABLED, website builder slice 5). Every field
 * is plain text with a length limit: it is drawn as text, never as markup, so nothing a brand types
 * can run on the page. The one link a brand types (the footer's contact) is an https address or an
 * email address, checked here on every save.
 *
 * In this slice a page has the six blocks in a fixed order; Count, Proof and FAQ can be hidden.
 * Reordering and more blocks come with slice 7, so each block already carries its own id.
 */

export const BLOCK_KINDS = ["hero", "waitlist", "count", "proof", "faq", "footer"] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];

/** The blocks a brand can hide. Hero, Waitlist and Footer always show. */
export const HIDEABLE_BLOCKS: readonly BlockKind[] = Object.freeze(["count", "proof", "faq"]);

/** The longest each field may be, in characters, and the most quotes and questions. */
export const BLOCK_LIMITS = {
  eyebrow: 60,
  heading: 90,
  lede: 240,
  button: 40,
  waitlistHeading: 80,
  waitlistLine: 200,
  countLine: 80,
  quote: 280,
  quoteName: 60,
  quoteFrom: 60,
  quotes: 3,
  question: 120,
  answer: 600,
  questions: 8,
  footerLine: 160,
  contact: 254,
} as const;

/** The Count block's line carries the number here. */
export const COUNT_TOKEN = "{count}";

// Control characters (but newlines, in fields that keep them), and the marks that flip the
// direction text is drawn in, which can make a line read as something it isn't.
const CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g;
const NEWLINES = /[\r\n]+/g;

/** A field of one line: newlines become spaces, controls go, then the ends are trimmed. */
export function cleanLine(text: string): string {
  return text.replace(NEWLINES, " ").replace(CONTROLS, "").replace(/\s+/g, " ").trim();
}

/** A field that may run to more than one line: as cleanLine, but newlines stay (two at most). */
export function cleanText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(CONTROLS, "")
    .split("\n")
    .map((l) => l.replace(/[\t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const line = (max: number) => z.string().transform(cleanLine).pipe(z.string().max(max));
const text = (max: number) => z.string().transform(cleanText).pipe(z.string().max(max));

const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/;

/** Whether a contact is an email address. */
export function isEmailContact(value: string): boolean {
  return EMAIL.test(value);
}

/** Whether a link is well formed: an https address with a host and no sign-in, or an email address. */
export function isSafeLink(value: string): boolean {
  if (!value) return false;
  if (isEmailContact(value)) return true;
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.username && !u.password && u.hostname.includes(".");
  } catch {
    return false;
  }
}

/** Where a contact goes when clicked: `mailto:` for an address, else the https address itself. */
export function contactHref(value: string): string {
  return isEmailContact(value) ? `mailto:${value}` : value;
}

/** The footer's contact: empty, or a well formed link. */
const contact = line(BLOCK_LIMITS.contact).refine((v) => v === "" || isSafeLink(v), { message: "link_not_safe" });

const blockId = z.string().regex(/^[a-z0-9_-]{1,40}$/);

export const HeroBlockSchema = z.object({
  id: blockId,
  kind: z.literal("hero"),
  /** A short line above the heading. */
  eyebrow: line(BLOCK_LIMITS.eyebrow),
  /** The page's one main heading. */
  heading: line(BLOCK_LIMITS.heading),
  /** The line under it. */
  lede: text(BLOCK_LIMITS.lede),
  /** The button's words; it takes people to the form. */
  button: line(BLOCK_LIMITS.button),
});

export const WaitlistBlockSchema = z.object({
  id: blockId,
  kind: z.literal("waitlist"),
  heading: line(BLOCK_LIMITS.waitlistHeading),
  line: text(BLOCK_LIMITS.waitlistLine),
});

export const CountBlockSchema = z.object({
  id: blockId,
  kind: z.literal("count"),
  hidden: z.boolean(),
  /** One line with {count} in it. */
  line: line(BLOCK_LIMITS.countLine).refine((v) => v.includes(COUNT_TOKEN), { message: "count_missing" }),
});

export const QuoteSchema = z.object({
  quote: text(BLOCK_LIMITS.quote),
  name: line(BLOCK_LIMITS.quoteName),
  from: line(BLOCK_LIMITS.quoteFrom),
});
export type Quote = z.infer<typeof QuoteSchema>;

export const ProofBlockSchema = z.object({
  id: blockId,
  kind: z.literal("proof"),
  hidden: z.boolean(),
  quotes: z.array(QuoteSchema).max(BLOCK_LIMITS.quotes),
});

export const QuestionSchema = z.object({
  question: line(BLOCK_LIMITS.question),
  answer: text(BLOCK_LIMITS.answer),
});
export type FaqItem = z.infer<typeof QuestionSchema>;

export const FaqBlockSchema = z.object({
  id: blockId,
  kind: z.literal("faq"),
  hidden: z.boolean(),
  items: z.array(QuestionSchema).max(BLOCK_LIMITS.questions),
});

export const FooterBlockSchema = z.object({
  id: blockId,
  kind: z.literal("footer"),
  line: text(BLOCK_LIMITS.footerLine),
  /** An email address or an https address, or empty for none. */
  contact,
});

export const BlockSchema = z.discriminatedUnion("kind", [HeroBlockSchema, WaitlistBlockSchema, CountBlockSchema, ProofBlockSchema, FaqBlockSchema, FooterBlockSchema]);
export type Block = z.infer<typeof BlockSchema>;
export type HeroBlock = z.infer<typeof HeroBlockSchema>;
export type WaitlistBlock = z.infer<typeof WaitlistBlockSchema>;
export type CountBlock = z.infer<typeof CountBlockSchema>;
export type ProofBlock = z.infer<typeof ProofBlockSchema>;
export type FaqBlock = z.infer<typeof FaqBlockSchema>;
export type FooterBlock = z.infer<typeof FooterBlockSchema>;

/** A page's blocks and its look: what a draft holds and what each version keeps. */
export const PageDraftSchema = z.object({
  look: z.enum(PAGE_LOOK_KEYS),
  blocks: z
    .array(BlockSchema)
    .length(BLOCK_KINDS.length)
    .refine((blocks) => blocks.every((b, i) => b.kind === BLOCK_KINDS[i]), { message: "blocks_out_of_order" })
    .refine((blocks) => new Set(blocks.map((b) => b.id)).size === blocks.length, { message: "block_ids_repeat" }),
});
export type PageDraft = z.infer<typeof PageDraftSchema>;

/** One block of a draft by its kind (a draft always has each of the six). */
export function blockOf<K extends BlockKind>(draft: PageDraft, kind: K): Extract<Block, { kind: K }> {
  const found = draft.blocks.find((b) => b.kind === kind);
  if (!found) throw new Error(`page draft has no ${kind} block`);
  return found as Extract<Block, { kind: K }>;
}

/**
 * Whether the editor draws a block: one the brand hid stays out, as visitors would see it, and
 * Proof or FAQ with no quote or question yet stays out until one is added. Count shows before
 * anyone has joined, so its line can be filled in.
 */
export function shownWhileEditing(block: Block): boolean {
  if ("hidden" in block && block.hidden) return false;
  if (block.kind === "proof") return block.quotes.length > 0;
  if (block.kind === "faq") return block.items.length > 0;
  return true;
}

/** Whether a block is drawn: a hideable block hidden by the brand, or Proof or FAQ left empty, isn't. */
export function isBlockShown(block: Block): boolean {
  if ("hidden" in block && block.hidden) return false;
  if (block.kind === "proof") return block.quotes.some((q) => q.quote !== "");
  if (block.kind === "faq") return block.items.some((q) => q.question !== "" && q.answer !== "");
  return true;
}
