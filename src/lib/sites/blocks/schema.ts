import { z } from "zod";
import { PAGE_LOOK_KEYS } from "@/lib/looks/keys";

/**
 * The blocks an idea's page is made of (SITES_BLOCKS_ENABLED, website builder slice 5). Every field
 * is plain text with a length limit: it is drawn as text, never as markup, so nothing a brand types
 * can run on the page. The one link a brand types (the footer's contact) is an https address or an
 * email address, checked here on every save.
 *
 * A page is an ordered list of blocks, each with its own id: the Hero first, the Footer last, one
 * Waitlist, and each kind at most once. Slice 5 drew six blocks in a fixed order; with the full
 * editor (SITES_FULL_EDITOR_ENABLED, slice 7) people move, add, hide and remove blocks, and every
 * draft saved before still reads the same.
 *
 * A picture (the Hero's, and the Image band's) is held as the id of one of the brand's page
 * pictures, never as an address: the page looks the id up in that brand's own pictures when it is
 * drawn, so nothing typed can point a page at another address or at another brand's picture.
 */

/** Every kind of block this code knows: the Hero first and the Footer last, the others in the order Add a block lists them. */
export const BLOCK_KINDS = ["hero", "waitlist", "problem", "how_it_works", "benefits", "image_band", "count", "proof", "faq", "leaderboard", "status_check", "footer"] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];

/**
 * The blocks Vizzy writes and changes: slice 5's six. Its plan, its changes, its first drafts and
 * its canvas see only these, so what Vizzy sees stays the same as kinds are added.
 */
export const VIZZY_BLOCK_KINDS = ["hero", "waitlist", "count", "proof", "faq", "footer"] as const satisfies readonly BlockKind[];
export type VizzyBlockKind = (typeof VIZZY_BLOCK_KINDS)[number];

/** Whether Vizzy writes and changes a kind of block. */
export function isVizzyBlockKind(kind: BlockKind): kind is VizzyBlockKind {
  return (VIZZY_BLOCK_KINDS as readonly BlockKind[]).includes(kind);
}

/** The blocks every page has, and nobody can hide, move past the ends or remove: Hero first, Waitlist, Footer last. */
export const ALWAYS_ON = ["hero", "waitlist", "footer"] as const satisfies readonly BlockKind[];
export type AlwaysOnKind = (typeof ALWAYS_ON)[number];

/** A kind of block a brand can add, hide and remove. */
export type HideableKind = Exclude<BlockKind, AlwaysOnKind>;

/** Whether a kind is always on a page. */
export function isAlwaysOn(kind: BlockKind): kind is AlwaysOnKind {
  return (ALWAYS_ON as readonly BlockKind[]).includes(kind);
}

/** The blocks a brand can hide or remove: every kind but Hero, Waitlist and Footer. */
export const HIDEABLE_BLOCKS: readonly BlockKind[] = Object.freeze(BLOCK_KINDS.filter((k) => !isAlwaysOn(k)));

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
  /** Problem, How it works and Benefits. */
  sectionHeading: 90,
  paragraph: 600,
  stepTitle: 60,
  stepLine: 200,
  benefitTitle: 60,
  benefitLine: 240,
  /** How it works has 2 to 4 steps, and Benefits 2 to 4 items. */
  stepsMin: 2,
  steps: 4,
  benefitsMin: 2,
  benefits: 4,
  /** Leaderboard and Status check. */
  shortHeading: 80,
  shortLine: 200,
  /** A picture's description, and the Image band's caption. */
  pictureDescription: 200,
  caption: 160,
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

/**
 * A picture on the page: the id of one of the brand's page pictures, and what it shows for people
 * who can't see it (empty when it is only decoration, which the checks advise on).
 */
export const PictureSchema = z.object({
  id: z.string().regex(/^[0-9a-f-]{36}$/),
  description: line(BLOCK_LIMITS.pictureDescription),
});
export type Picture = z.infer<typeof PictureSchema>;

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
  /** A picture under the button (SITES_FULL_EDITOR_ENABLED), or none. */
  picture: PictureSchema.optional(),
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

export const ProblemBlockSchema = z.object({
  id: blockId,
  kind: z.literal("problem"),
  hidden: z.boolean(),
  /** The block isn't drawn until it has one. */
  heading: line(BLOCK_LIMITS.sectionHeading),
  body: text(BLOCK_LIMITS.paragraph),
});

export const StepSchema = z.object({
  title: line(BLOCK_LIMITS.stepTitle),
  line: text(BLOCK_LIMITS.stepLine),
});
export type Step = z.infer<typeof StepSchema>;

export const HowItWorksBlockSchema = z.object({
  id: blockId,
  kind: z.literal("how_it_works"),
  hidden: z.boolean(),
  heading: line(BLOCK_LIMITS.sectionHeading),
  /** Numbered on the page, in this order; a step without a title is left out. */
  steps: z.array(StepSchema).min(BLOCK_LIMITS.stepsMin).max(BLOCK_LIMITS.steps),
});

export const BenefitSchema = z.object({
  title: line(BLOCK_LIMITS.benefitTitle),
  line: text(BLOCK_LIMITS.benefitLine),
});
export type Benefit = z.infer<typeof BenefitSchema>;

export const BenefitsBlockSchema = z.object({
  id: blockId,
  kind: z.literal("benefits"),
  hidden: z.boolean(),
  heading: line(BLOCK_LIMITS.sectionHeading),
  /** An item without a title is left out. */
  items: z.array(BenefitSchema).min(BLOCK_LIMITS.benefitsMin).max(BLOCK_LIMITS.benefits),
});

/** The idea's own leaderboard: its rows are read when the page is drawn, never kept in a draft. */
export const LeaderboardBlockSchema = z.object({
  id: blockId,
  kind: z.literal("leaderboard"),
  hidden: z.boolean(),
  heading: line(BLOCK_LIMITS.shortHeading),
  line: text(BLOCK_LIMITS.shortLine),
});

/** Check your place, open on the page; the Waitlist then leaves out its own link to it. */
export const StatusCheckBlockSchema = z.object({
  id: blockId,
  kind: z.literal("status_check"),
  hidden: z.boolean(),
  heading: line(BLOCK_LIMITS.shortHeading),
  line: text(BLOCK_LIMITS.shortLine),
});

/** One wide picture with a caption. Visitors see it once it has a picture. */
export const ImageBandBlockSchema = z.object({
  id: blockId,
  kind: z.literal("image_band"),
  hidden: z.boolean(),
  /** None until one is chosen. */
  picture: PictureSchema.nullable(),
  caption: line(BLOCK_LIMITS.caption),
});

export const BlockSchema = z.discriminatedUnion("kind", [
  HeroBlockSchema,
  WaitlistBlockSchema,
  ProblemBlockSchema,
  HowItWorksBlockSchema,
  BenefitsBlockSchema,
  ImageBandBlockSchema,
  CountBlockSchema,
  ProofBlockSchema,
  FaqBlockSchema,
  LeaderboardBlockSchema,
  StatusCheckBlockSchema,
  FooterBlockSchema,
]);
export type Block = z.infer<typeof BlockSchema>;
export type HeroBlock = z.infer<typeof HeroBlockSchema>;
export type WaitlistBlock = z.infer<typeof WaitlistBlockSchema>;
export type CountBlock = z.infer<typeof CountBlockSchema>;
export type ProofBlock = z.infer<typeof ProofBlockSchema>;
export type FaqBlock = z.infer<typeof FaqBlockSchema>;
export type FooterBlock = z.infer<typeof FooterBlockSchema>;
export type ProblemBlock = z.infer<typeof ProblemBlockSchema>;
export type HowItWorksBlock = z.infer<typeof HowItWorksBlockSchema>;
export type BenefitsBlock = z.infer<typeof BenefitsBlockSchema>;
export type LeaderboardBlock = z.infer<typeof LeaderboardBlockSchema>;
export type StatusCheckBlock = z.infer<typeof StatusCheckBlockSchema>;
export type ImageBandBlock = z.infer<typeof ImageBandBlockSchema>;
/** A block Vizzy writes and changes. */
export type VizzyBlock = Extract<Block, { kind: VizzyBlockKind }>;

/**
 * A page's blocks and its look: what a draft holds and what each version keeps. The blocks are in
 * the page's order: the Hero first, the Footer last, one Waitlist, each kind at most once, and no
 * two with one id.
 */
export const PageDraftSchema = z.object({
  look: z.enum(PAGE_LOOK_KEYS),
  blocks: z
    .array(BlockSchema)
    .min(ALWAYS_ON.length)
    .max(BLOCK_KINDS.length)
    .refine((blocks) => blocks[0]?.kind === "hero", { message: "hero_not_first" })
    .refine((blocks) => blocks[blocks.length - 1]?.kind === "footer", { message: "footer_not_last" })
    .refine((blocks) => blocks.some((b) => b.kind === "waitlist"), { message: "waitlist_missing" })
    .refine((blocks) => new Set(blocks.map((b) => b.kind)).size === blocks.length, { message: "block_kind_repeats" })
    .refine((blocks) => new Set(blocks.map((b) => b.id)).size === blocks.length, { message: "block_ids_repeat" }),
});
export type PageDraft = z.infer<typeof PageDraftSchema>;

/** One of the blocks every draft has: Hero, Waitlist or Footer. */
export function blockOf<K extends AlwaysOnKind>(draft: PageDraft, kind: K): Extract<Block, { kind: K }> {
  const found = draft.blocks.find((b) => b.kind === kind);
  if (!found) throw new Error(`page draft has no ${kind} block`);
  return found as Extract<Block, { kind: K }>;
}

/** A block of a draft by its kind, or undefined when the page doesn't have one. */
export function findBlock<K extends BlockKind>(draft: PageDraft, kind: K): Extract<Block, { kind: K }> | undefined {
  return draft.blocks.find((b) => b.kind === kind) as Extract<Block, { kind: K }> | undefined;
}

/**
 * Whether the editor draws a block: one the brand hid stays out, as visitors would see it, and
 * Proof or FAQ with no quote or question yet stays out until one is added. Count shows before
 * anyone has joined, and Problem, How it works and Benefits before they have words, so each can be
 * filled in place.
 */
export function shownWhileEditing(block: Block): boolean {
  if ("hidden" in block && block.hidden) return false;
  if (block.kind === "proof") return block.quotes.length > 0;
  if (block.kind === "faq") return block.items.length > 0;
  return true;
}

/**
 * Whether a block is drawn: a hideable block hidden by the brand isn't, nor Proof or FAQ left empty,
 * Problem without its heading, How it works or Benefits without a titled step or item, or an Image
 * band without a picture. (A picture the brand has since deleted isn't drawn either: the page
 * finds that out when it looks the id up.)
 */
export function isBlockShown(block: Block): boolean {
  if ("hidden" in block && block.hidden) return false;
  if (block.kind === "proof") return block.quotes.some((q) => q.quote !== "");
  if (block.kind === "faq") return block.items.some((q) => q.question !== "" && q.answer !== "");
  if (block.kind === "problem") return block.heading !== "";
  if (block.kind === "how_it_works") return block.steps.some((s) => s.title !== "");
  if (block.kind === "benefits") return block.items.some((i) => i.title !== "");
  if (block.kind === "image_band") return block.picture !== null;
  return true;
}

/** The ids of the page pictures a draft holds: the Hero's and the Image band's, each once. */
export function pictureIdsOf(draft: PageDraft): string[] {
  const ids = new Set<string>();
  for (const block of draft.blocks) {
    if ((block.kind === "hero" || block.kind === "image_band") && block.picture) ids.add(block.picture.id);
  }
  return [...ids];
}
