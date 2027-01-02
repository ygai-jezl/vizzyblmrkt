import { z } from "zod";
import { EmailLayoutSchema, MAX_EMAIL_BLOCKS } from "@/lib/types/emailLayout";
import { ChartSchema, FormatInputsSchema, ImageFormatIdSchema } from "@/lib/types/imageStyle";
import { MadeSchema } from "@/lib/types/loopStamp";
import type { ArticleFormat } from "@/lib/types/competitor";
import { BRAND_SKILL_LIMITS, CarouselSkillsSchema, PieceSkillsSchema } from "@/lib/types/brandSkill";
import { CarouselFilesSchema, CarouselSchema } from "@/lib/carousel/types";
import { ReleaseSchema } from "@/lib/pressReleases/types";

/**
 * A ContentPlan — the "Create" pillar's saved, recallable workflow. An operator
 * gives strategic guidance (objective / spark / topics / hub + spoke channels) and
 * an Architect agent builds a NODE GRAPH on a canvas: a Hub (newsletter/blog), the
 * Pre-Hub + Post-Hub promo blocks, and a channel-native Spoke per selected channel.
 * Each node fills progressively (its own short request) so the canvas builds live
 * and the plan is resumable from Firestore.
 *
 * Stored at workspaces/{workspaceId}/content_plans/{id} in the tenant's REGIONAL
 * DB (same pattern + tenant boundary as templates / idea_items — callers MUST
 * `verifyWorkspace(ctx, workspaceId)` first; every doc also stamps tenantId +
 * workspaceId as defence-in-depth).
 *
 * DISTRIBUTE-SHAPED: every ContentNode carries `{channel, body, scheduledAt}` so the
 * later Distribute pillar maps a node straight to a per-channel job (mirroring the
 * EmailJob / Broadcast shape) without a translation layer.
 */

export const ContentPlanStatus = z.enum([
  "draft", // intake captured, no graph yet
  "generating", // architect/nodes being filled
  "ready", // graph built + nodes filled
  "scheduled", // handed to Distribute
  "archived",
]);
export type ContentPlanStatus = z.infer<typeof ContentPlanStatus>;

export const ContentObjective = z.enum([
  "newsletter_signups",
  "product_launch",
  "brand_visibility",
  "email_sequence",
]);
export type ContentObjective = z.infer<typeof ContentObjective>;

/**
 * The 7 email-sequence archetypes (only meaningful when objective === "email_sequence").
 * Each maps to a canvas blueprint + a copy framework — see src/lib/content/create/
 * sequenceBlueprints.ts. `welcome` is the Context-Mapping-Matrix "new_signup" scenario.
 */
export const SequenceType = z.enum([
  "welcome",
  "lead_nurture",
  "cold_outbound",
  "abandoned_cart",
  "post_purchase",
  "upsell",
  "win_back",
]);
export type SequenceType = z.infer<typeof SequenceType>;

/**
 * A node's role. The hub-and-spoke objectives use promo_pre/hub/promo_post/spoke; the
 * email_sequence objective uses trigger/email/wait/condition (a linear drip with
 * branch splits). All additive so pre-existing saved plans still parse.
 */
export const ContentNodeType = z.enum([
  "promo_pre",
  "hub",
  "promo_post",
  "spoke",
  "trigger",
  "email",
  "wait",
  "condition",
]);
export type ContentNodeType = z.infer<typeof ContentNodeType>;

/** Per-node generation lifecycle (drives the canvas status chip). */
export const ContentNodeStatus = z.enum([
  "empty", // skeleton placed, not generated
  "generating",
  "generated",
  "error",
  "approved", // operator-approved final copy
]);
export type ContentNodeStatus = z.infer<typeof ContentNodeStatus>;

/** Per-node DISTRIBUTION lifecycle (Distribute pillar). Kept SEPARATE from `status` so it
 *  never perturbs generation gating (hubApproved / progress counts / schedulable checks).
 *  Null until the node is scheduled. Written ONLY by the schedule route + Distribute worker
 *  (updateContentPlanNode), never by canvas editing. */
export const ContentDistributionStatus = z.enum([
  "scheduled", // queued on campaign_scheduled_posts
  "posting", // worker claimed it (in-flight)
  "posted", // published successfully (terminal)
  "failed", // terminally failed to post (parked / retries exhausted)
]);
export type ContentDistributionStatus = z.infer<typeof ContentDistributionStatus>;

// Caps keep a saved graph bounded (anti-poisoning): a plan can't carry a runaway
// node count or megabyte bodies. The spider-web can reach 5 core angles × up to 8
// channels = 40 spokes + hub + 2 promos = 43; 60 leaves room for a few manual adds.
const MAX_NODES = 60;
const MAX_EDGES = 80;
const MAX_BODY_CHARS = 20000;
// eBook hub caps. A whole book lives in ONE plan doc (chapters copied onto the hub
// node at finalize), so bound it well under Firestore's 1MB doc limit: 16 chapters ×
// 16k HTML chars ≈ 256KB of prose + a few dozen image REFS (filenames, not bytes).
const MAX_CHAPTERS = 16;
const MAX_IMAGES_PER_CHAPTER = 8;
const MAX_CHAPTER_CHARS = 16000;

/** Operator-facing eBook image aspect ratios (see src/lib/content/create/ebook.ts). */
/** "4:5" is the report cover only; the aspect menu offers the other two. */
export const EbookAspect = z.enum(["1:1", "1:4", "4:5"]);
export type EbookAspect = z.infer<typeof EbookAspect>;

/**
 * An image SLOT inside an eBook chapter. Starts as a `placeholder` the model inserts
 * where an illustration belongs (anchored in bodyHtml via `<div data-ebook-image="id">`);
 * becomes `generated` once an on-brand image is rendered/uploaded. Only the workspace-
 * asset FILENAME is stored (served via the authenticated /asset proxy) — never bytes.
 */
export const EbookImageSlotSchema = z.object({
  id: z.string().min(1).max(64),
  status: z.enum(["placeholder", "generated"]).default("placeholder"),
  imageAssetRef: z.string().max(2000).nullable().optional(),
  aspect: EbookAspect.default("1:1"),
  /** Rendered width as a % of the reading column — the operator resize value. */
  width: z.number().int().min(20).max(100).default(100),
  /** Horizontal placement of the image in the page. */
  align: z.enum(["left", "center", "right"]).default("center"),
  /** When true, chapter text wraps around the image (float); else it's a block on its own line. */
  wrap: z.boolean().default(false),
  /** One-line brief the model wrote for this illustration; seeds "Create image". */
  contextPrompt: z.string().max(1000).default(""),
  /** The expanded image prompt actually rendered (transparency / re-roll reference). */
  imagePrompt: z.string().max(1000).nullable().optional(),
  /** This image's own style, picked when it was made (a style or old preset id); absent = the brand's. */
  imageStyleId: z.string().max(40).nullable().optional(),
  /** v2: the cover as a report cover and what it draws. */
  format: ImageFormatIdSchema.optional().catch(undefined),
  formatInputs: FormatInputsSchema.optional().catch(undefined),
});
export type EbookImageSlot = z.infer<typeof EbookImageSlotSchema>;

/** One eBook chapter. `bodyHtml` is sanitized rich text ("" until generated). */
export const EbookChapterSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().min(1).max(200),
  /** ToC one-liner — what this chapter covers. */
  summary: z.string().max(1000).default(""),
  bodyHtml: z.string().max(MAX_CHAPTER_CHARS).default(""),
  status: z.enum(["planned", "generating", "generated", "confirmed"]).default("planned"),
  images: z.array(EbookImageSlotSchema).max(MAX_IMAGES_PER_CHAPTER).default([]),
});
export type EbookChapter = z.infer<typeof EbookChapterSchema>;

/**
 * The full eBook document. Lives on `ContentPlan.ebookDraft` while authoring in the
 * studio, then is copied onto the hub `ContentNode.ebook` when the plan is finalized
 * onto the canvas. Additive + nullable everywhere so non-eBook plans are unaffected.
 */
export const EbookDocSchema = z.object({
  title: z.string().min(1).max(200),
  subtitle: z.string().max(300).default(""),
  /** The industry framing captured in the Scope step (grounds ToC + chapters). */
  industryLens: z.string().max(500).default(""),
  chapters: z.array(EbookChapterSchema).max(MAX_CHAPTERS).default([]),
  /** True once the operator confirms the ToC and chapter generation may begin. */
  tocConfirmed: z.boolean().default(false),
  coverImage: EbookImageSlotSchema.nullable().optional(),
});
export type EbookDoc = z.infer<typeof EbookDocSchema>;

// ── Blog hub, written to the CITABLE structure (flag CREATE_BLOG_CITABLE_ENABLED) ──
// A blog hub carries a BRIEF on the plan (what buyers ask, which pages it may link to,
// which sources it may cite) and a small META record on the hub node (what the writer
// proposed, and what the checks found). All additive + nullable: plans saved before
// this, and every non-blog plan, parse and behave exactly as they did.

/** Only https links are ever written into an article or shown as a link in the admin. */
const HttpsUrl = z
  .string()
  .max(2000)
  .refine((u) => /^https:\/\/[^\s<>"']+$/i.test(u), "must be an https URL");

/** Who put a row in the brief. Research replaces its own rows; a person's rows stay. */
export const BlogRowBy = z.enum(["research", "operator"]);
export type BlogRowBy = z.infer<typeof BlogRowBy>;

/** The buyer intent a question (and its section of the article) answers. */
export const BlogIntent = z.enum([
  "definition",
  "how_to",
  "alternatives",
  "comparison",
  "integrations",
  "use_cases",
  "pricing",
  "limits",
  "benchmarks",
  "other",
]);
export type BlogIntent = z.infer<typeof BlogIntent>;

export const BlogQuestionSchema = z.object({
  question: z.string().min(1).max(300),
  intent: BlogIntent.default("other"),
  by: BlogRowBy.default("operator"),
  /** The brand map question this is, when it is one (its id). Optional with no default, so
   *  briefs saved before the brand map parse exactly as they did. */
  ref: z.string().max(64).optional(),
});
export type BlogQuestion = z.infer<typeof BlogQuestionSchema>;

/** What a page is for when the article links to it: `convert` = a page that turns a
 *  reader into a lead or customer (pricing, demo, sign-up); the rest go deeper. */
export const BlogLinkIntent = z.enum(["convert", "product", "proof", "compare", "learn"]);
export type BlogLinkIntent = z.infer<typeof BlogLinkIntent>;

export const BlogLinkSchema = z.object({
  url: HttpsUrl,
  label: z.string().max(160).default(""),
  intent: BlogLinkIntent.default("learn"),
  by: BlogRowBy.default("operator"),
});
export type BlogLink = z.infer<typeof BlogLinkSchema>;

/**
 * A third-party source the article may cite. `verified` = the figures in `fact` were
 * found on the page itself when research fetched it; `unverified` = search returned the
 * page but the figures could not be confirmed on it (blocked, or not there), so the
 * writer is NOT given it until a person checks it; `operator` = added or confirmed by a
 * person.
 */
export const BlogSourceStatus = z.enum(["verified", "unverified", "operator"]);
export type BlogSourceStatus = z.infer<typeof BlogSourceStatus>;

/**
 * Where research found a source (flag CREATE_BLOG_CITE_SOURCES_ENABLED). `web` = its web
 * search found the page. `cited` = it is one of the brand's CITE SOURCES — a knowledge
 * source marked as one an article may cite — and the fact was checked against the text
 * held from that page. Research looks in both and neither is preferred. Absent on a row
 * a person added, and on every row from before cite sources (those came from the web).
 */
export const BlogSourceOrigin = z.enum(["web", "cited"]);
export type BlogSourceOrigin = z.infer<typeof BlogSourceOrigin>;

export const BlogSourceSchema = z.object({
  url: HttpsUrl,
  title: z.string().max(200).default(""),
  /** The site's own name, else its domain. Never the model's guess at who said it. */
  publisher: z.string().max(120).default(""),
  /** The year the page says it was published; null when the page does not say. */
  year: z.number().int().min(1990).max(2100).nullable().default(null),
  /** One sentence the article may state and cite to this source. */
  fact: z.string().max(600).default(""),
  status: BlogSourceStatus.default("operator"),
  origin: BlogSourceOrigin.optional(),
});
export type BlogSource = z.infer<typeof BlogSourceSchema>;

/** A thing the article should name, and how it relates to the brand. */
export const BlogEntityRelation = z.enum([
  "brand",
  "product",
  "category",
  "alternative",
  "integration",
  "audience",
  "use_case",
]);
export type BlogEntityRelation = z.infer<typeof BlogEntityRelation>;

export const BlogEntitySchema = z.object({
  name: z.string().min(1).max(120),
  relation: BlogEntityRelation,
  by: BlogRowBy.default("operator"),
});
export type BlogEntity = z.infer<typeof BlogEntitySchema>;

/**
 * What the publisher's robots.txt says to the AI answer engines' crawlers (flag
 * CREATE_BLOG_CITE_SOURCES_ENABLED): a page they are kept out of cannot be cited. Read
 * when research runs; shown to the operator with the hand-over, since only whoever runs
 * the site can change it.
 */
export const BlogCrawlerCheckSchema = z.object({
  /** The site whose robots.txt was read, e.g. https://example.com. */
  site: z.string().max(300),
  /** The path the rules were read for: the article's own when its address is known, else "/". */
  path: z.string().max(2000).default("/"),
  /** False when the site has no robots.txt — nobody is kept out. */
  found: z.boolean(),
  /** The crawlers kept away from that path, by the name robots.txt knows them by. */
  blocked: z.array(z.string().max(40)).max(20).default([]),
  checkedAt: z.string(),
});
export type BlogCrawlerCheck = z.infer<typeof BlogCrawlerCheckSchema>;

/** The `why` of a note a person added to an article by hand: a later match keeps it. */
export const SEEN_ADDED_BY_YOU = "Added by you";

/** One of the brand's own first-hand notes (BRAND_NOTES_ENABLED), as an article holds it. */
export const BlogSeenNoteSchema = z.object({
  /** The note's id on Brand › What we've seen. */
  id: z.string().min(1).max(64),
  text: z.string().min(1).max(1200),
  /** Why it was matched to this article, in a few words ("Linked to the subject Pricing"). */
  why: z.string().max(160).default(""),
  /** The note names a customer or person who agreed to be named. */
  canName: z.boolean().default(false),
  /** How many other articles were written with it, and when the last one was (BRAND_NOTES_REST_ENABLED). */
  usedIn: z.number().int().min(0).max(50).optional(),
  lastUsedAt: z.string().max(40).nullable().optional(),
});
export type BlogSeenNote = z.infer<typeof BlogSeenNoteSchema>;

/**
 * A note that fits the article but rests (BRAND_NOTES_REST_ENABLED): used in enough articles
 * already, written into one recently, held by another article's draft, or taken out of others by a
 * person. Shown so a person can still add it; the match never does.
 */
export const BlogSeenRestingSchema = BlogSeenNoteSchema.extend({
  reason: z.enum(["used_up", "recent", "held"]),
  /** When it rests until, for "recent" and "held". */
  until: z.string().max(40).nullable().default(null),
  /**
   * The articles a person took it out of, when that is why it rests (NOTES_REMOVED_REST_ENABLED).
   * Its reason then reads "used_up": it goes in only when a person adds it too, and a copy of the
   * app from before this one can still read the brief.
   */
  takenOut: z.number().int().min(1).max(50).optional(),
  /** The article behind the reason (the last written with it, or the draft holding it), as it was called then, and when. */
  byTitle: z.string().max(200).nullable().default(null),
  byAt: z.string().max(40).nullable().default(null),
});
export type BlogSeenResting = z.infer<typeof BlogSeenRestingSchema>;

/**
 * What the brand has seen, for one article (BRAND_NOTES_ENABLED): the notes that match its
 * question strongly (put in by the match, removable), the weaker ones a person may add, what a
 * person wrote for this article alone, and the questions that would help when nothing matched.
 * The editorial writer takes first-hand experience from here and nowhere else.
 */
/**
 * One of the questions an article asked its team (BRAND_NOTES_QUESTIONS_ENABLED): kept on What
 * we've seen as a note of its own. `answer` is a copy of that note's answer for the browser; the
 * note holds the real one, and the server copies it back in before the article is written or checked.
 */
export const BlogSeenQuestionSchema = z.object({
  /** The question's note on Brand › What we've seen. */
  id: z.string().min(1).max(64),
  question: z.string().min(1).max(300),
  answer: z.string().max(1200).default(""),
  /** The other articles that asked it too, by name (a few), so the article shows it is shared. */
  also: z.array(z.string().max(200)).max(3).optional(),
});
export type BlogSeenQuestion = z.infer<typeof BlogSeenQuestionSchema>;

export const BlogSeenSchema = z.object({
  notes: z.array(BlogSeenNoteSchema).max(6).default([]),
  /** Weaker matches: shown on request, never used unless a person adds one. */
  near: z.array(BlogSeenNoteSchema).max(5).default([]),
  /** Notes that fit but rest (BRAND_NOTES_REST_ENABLED): shown on request, used only if a person adds one. */
  resting: z.array(BlogSeenRestingSchema).max(5).optional(),
  /** Notes a person took out of this article: never put back by a later match. */
  removed: z.array(z.string().max(64)).max(50).default([]),
  /** What a person wrote for this article. */
  own: z.string().max(3000).default(""),
  /** Also keep `own` as one of the brand's notes when the article is written (one per article, updated after). */
  save: z.boolean().default(true),
  /** Questions written for this article, shown when nothing matched. */
  asks: z.array(z.string().max(300)).max(3).default([]),
  /** The questions as saved on What we've seen, with their answers (BRAND_NOTES_QUESTIONS_ENABLED). */
  questions: z.array(BlogSeenQuestionSchema).max(3).optional(),
  /** The question the last match ran for; a different question now means match again. */
  matchedFor: z.string().max(300).default(""),
  matchedAt: z.string().nullable().default(null),
});
export type BlogSeen = z.infer<typeof BlogSeenSchema>;

const MAX_BLOG_QUESTIONS = 10;
const MAX_BLOG_LINKS = 12;
const MAX_BLOG_SOURCES = 12;
const MAX_BLOG_ENTITIES = 16;
const MAX_BLOG_THEIR_FIGURES = 400;
const MAX_BLOG_SUGGESTED = 120;

/**
 * Which approved strategy and content plan a piece of work came from (STRATEGY_RESULTS_ENABLED), on a
 * Next up pick, an autopilot run and an article's brief: when each was approved, the focus buying
 * situation it serves and the plan's slot it fills, each null when it has none. Absent while the
 * switch is off or nothing is approved, and on everything made before.
 */
export const BasedOnSchema = z.object({
  strategyAt: z.string().max(40).nullable().catch(null).default(null),
  planAt: z.string().max(40).nullable().catch(null).default(null),
  situationId: z.string().max(64).nullable().catch(null).default(null),
  slotId: z.string().max(64).nullable().catch(null).default(null),
});
export type BasedOn = z.infer<typeof BasedOnSchema>;

/**
 * The figures in competitors' words an article was shown on its way (their questions, angles,
 * titles, summaries and the numbers they cite), as the figure check normalises them ("2,300" is
 * "2300"), newest first (CONTENT_THEIR_FIGURES_ENABLED). One counts as checked only when the
 * brand's own material, a checked source or a person states it. Read leniently: anything that
 * isn't such a number is dropped, and something that isn't a list reads as none.
 */
export const TheirFiguresSchema = z
  .array(z.unknown())
  .transform((xs) => [...new Set(xs.filter((x): x is string => typeof x === "string" && /^\d{1,24}(?:\.\d{1,12})?$/.test(x)))].slice(0, MAX_BLOG_THEIR_FIGURES))
  .optional()
  .catch(undefined);

/**
 * Marks of text on a brief that a model or a competitor wrote (textMark in content/blog/brief.ts: 16
 * hex characters of its words), newest first (CONTENT_THEIR_FIGURES_ENABLED). Text that no longer
 * reads the same was edited by a person and is theirs. Read leniently, like TheirFiguresSchema.
 */
export const TextMarksSchema = z
  .array(z.unknown())
  .transform((xs) => [...new Set(xs.filter((x): x is string => typeof x === "string" && /^[0-9a-f]{16}$/.test(x)))].slice(0, MAX_BLOG_SUGGESTED))
  .optional()
  .catch(undefined);

/** One point competitors' articles on an article's question make, in our words, with who makes it (COMPETITOR_COVERAGE_ENABLED). */
export const TheirPointSchema = z.object({
  text: z.string().min(1).max(160),
  /** The competitors that make it, by name, once each. */
  by: z.array(z.string().max(120)).max(5).default([]),
});
export type TheirPoint = z.infer<typeof TheirPointSchema>;

/** One of their articles on the question: a page to beat. */
export const TheirPageSchema = z.object({
  title: z.string().max(300).default(""),
  competitor: z.string().max(120).default(""),
  publishedAt: z.string().max(40).nullable().default(null),
  url: z.string().max(2000).default(""),
  /** Its headings, only while it has no points of its own (read before reader version 4): shown on screen only, never to research or the writer, as they are their words. */
  headings: z.array(z.string().max(200)).max(8).optional(),
});
export type TheirPage = z.infer<typeof TheirPageSchema>;

/** Fewest and most of something across their articles. */
const BarRangeSchema = z.object({ min: z.number().int().min(0), max: z.number().int().min(0) });

/**
 * The bar their articles on the question set (CREATE_BLOG_BAR_ENABLED), worked out by research from
 * the articles it found: what they argue and what evidence they use, in our words with no figures or
 * competitor names, and how deep they go, counted in code. A line left empty couldn't be kept.
 * The server's, inside theirCoverage: kept on every save. Never part of what the figure check reads.
 */
export const BlogTheirBarSchema = z.object({
  argue: z.string().max(240).default(""),
  evidence: z.string().max(240).default(""),
  /** Headings across the articles read: only the counts, never the headings. */
  sections: BarRangeSchema.nullable().default(null),
  /** Words across the articles read, where known. */
  words: BarRangeSchema.nullable().default(null),
  /** How many of their articles it was worked out from. */
  from: z.number().int().min(1).max(5),
  /** When it was worked out (ISO). */
  at: z.string().max(40).default(""),
});
export type BlogTheirBar = z.infer<typeof BlogTheirBarSchema>;

/**
 * What competitors' articles on an article's question cover (COMPETITOR_COVERAGE_ENABLED), worked out
 * by research: their points grouped by meaning, most made first, with no figures; their pages to
 * beat; and the brief's own questions none of their articles answer (absent when that couldn't be
 * worked out in time). The server's: kept on every save. Never part of what the figure check reads.
 */
export const BlogTheirCoverageSchema = z.object({
  points: z.array(TheirPointSchema).max(12).default([]),
  pages: z.array(TheirPageSchema).max(5).default([]),
  nobody: z.array(z.string().max(300)).max(10).optional(),
  /** The bar they set (CREATE_BLOG_BAR_ENABLED): absent while off, or when it couldn't be worked out. */
  bar: BlogTheirBarSchema.optional().catch(undefined),
  /** When it was worked out (ISO). */
  at: z.string().max(40).default(""),
});
export type BlogTheirCoverage = z.infer<typeof BlogTheirCoverageSchema>;

/**
 * Which of their points the article covers (COMPETITOR_COVERAGE_ENABLED), matched by meaning against
 * its parts each time it is written. The server's: a canvas save keeps the stored one.
 */
export const BlogTheirPointsSchema = z.object({
  covered: z.array(z.string().max(160)).max(12).default([]),
  missing: z.array(z.string().max(160)).max(12).default([]),
  /** When it was checked (ISO). */
  at: z.string().max(40).default(""),
});
export type BlogTheirPoints = z.infer<typeof BlogTheirPointsSchema>;

/** Why a figure the press reported was left out of the sources an article may cite (PUBLISHER_SOURCES_ENABLED). */
export const PRESS_LEFT_OUT_REASONS = ["competitor", "competitor_publisher", "platform", "not_on_page", "not_read", "not_checked", "old", "enough", "address", "page_full", "competitor_research"] as const;
export type PressLeftOutReason = (typeof PRESS_LEFT_OUT_REASONS)[number];

/** Press sources kept on a brief, at most. */
export const MAX_PRESS_SOURCES = 6;
/** Press sources from one page, at most: one page should not be the article's only witness. */
export const MAX_PRESS_PER_PAGE = 2;
/** Figures left out listed on a brief, at most; past it, only how many more. */
export const MAX_PRESS_LEFT_OUT = 12;

/** One of the publisher articles on an article's question: a page the press wrote. */
export const PressPageSchema = z.object({
  title: z.string().max(300).default(""),
  /** The publisher's name, as the brand watches it. */
  publisher: z.string().max(120).default(""),
  publishedAt: z.string().max(40).nullable().default(null),
  url: z.string().max(2000).default(""),
});
export type PressPage = z.infer<typeof PressPageSchema>;

/**
 * A source the press led to, which an article may cite: always the original. `their_own` is the
 * publication's own survey, study or data, cited to its own article; `named` is the page it names,
 * read by us (its robots.txt allowing it) with the figure found on it, cited to that page, with that
 * page's own sentence as the fact.
 */
export const PressSourceSchema = z.object({
  url: HttpsUrl,
  title: z.string().max(200).default(""),
  /** The original's own name, else its domain. */
  publisher: z.string().max(120).default(""),
  year: z.number().int().min(1990).max(2100).nullable().default(null),
  /** One sentence the article may state and cite to the original. */
  fact: z.string().min(1).max(600),
  /** The figure the publication reported, as it wrote it. */
  figure: z.string().max(40).default(""),
  kind: z.enum(["their_own", "named"]),
  /** The publication's article that led to it. */
  via: z.object({ publisher: z.string().max(120).default(""), title: z.string().max(300).default(""), url: z.string().max(2000).default("") }),
});
export type PressSource = z.infer<typeof PressSourceSchema>;

/** A figure the press reported that is not among the sources, and why: shown on the brief, never given to the writer. */
export const PressLeftOutSchema = z.object({
  figure: z.string().max(40).default(""),
  /** The publisher that reported it. */
  via: z.string().max(120).default(""),
  /** The page it would have been cited to (the original), or the publisher's article. */
  url: z.string().max(2000).default(""),
  domain: z.string().max(253).default(""),
  reason: z.enum(PRESS_LEFT_OUT_REASONS),
  /** The competitor's name, for "competitor", "competitor_publisher" and "competitor_research". */
  name: z.string().max(120).default(""),
});
export type PressLeftOut = z.infer<typeof PressLeftOutSchema>;

/**
 * What the press says on an article's question (PUBLISHER_SOURCES_ENABLED), worked out by research
 * from the publisher articles the brand had read that answer it: their points grouped by meaning, in
 * our words with no figures, with the publishers that make each; their pages; the sources an article
 * may cite, each the original; and the figures left out, with why. The server's: kept on every save.
 * Read leniently: one that doesn't parse reads as none. Its sources join the brief's usable sources
 * only while the switch is on, so a rollback leaves every brief as it was.
 */
export const BlogPressSchema = z.object({
  points: z.array(TheirPointSchema).max(12).default([]),
  pages: z.array(PressPageSchema).max(5).default([]),
  sources: z.array(PressSourceSchema).max(MAX_PRESS_SOURCES).default([]),
  leftOut: z.array(PressLeftOutSchema).max(MAX_PRESS_LEFT_OUT).default([]),
  /** How many more figures were left out than `leftOut` lists. Absent = none. */
  leftOutMore: z.number().int().min(1).max(10_000).optional(),
  /** When it was worked out (ISO). */
  at: z.string().max(40).default(""),
});
export type BlogPress = z.infer<typeof BlogPressSchema>;

/**
 * The formats an article's outline may take (CREATE_BLOG_OUTLINE_ENABLED): the one list competitor
 * articles already have (ARTICLE_FORMATS), without `listing`, a page of other posts, never an article.
 */
export const OUTLINE_FORMATS = ["how_to", "list", "comparison", "case_study", "research", "opinion", "news", "guide", "glossary", "template", "other"] as const satisfies readonly ArticleFormat[];
export type OutlineFormat = (typeof OUTLINE_FORMATS)[number];

/** Who made an outline: the model, or a person who changed it (theirs until they make it again). */
export const OutlineBy = z.enum(["model", "person"]);
export type OutlineBy = z.infer<typeof OutlineBy>;

/**
 * What backs a section: one of the brief's sources (its address), one of the plan's proof assets
 * (a hash of its text) or one of What we've seen notes (its id). What it is, not where it was in a
 * list, so a person's outline still points at the right thing after research runs again; one no
 * longer on the brief is left out wherever it's read.
 */
export const OutlineEvidenceSchema = z.object({
  kind: z.enum(["source", "proof", "note", "figure"]),
  ref: z.string().min(1).max(2000),
});
export type OutlineEvidence = z.infer<typeof OutlineEvidenceSchema>;

export const BlogOutlineSectionSchema = z.object({
  heading: z.string().trim().min(1).max(120),
  /** What the section argues, in a sentence. */
  claim: z.string().max(240).default(""),
  evidence: z.array(OutlineEvidenceSchema).max(4).default([]),
  /** A figure that would back the claim and isn't in the brief yet. "" = none. */
  missing: z.string().max(160).default(""),
});
export type BlogOutlineSection = z.infer<typeof BlogOutlineSectionSchema>;

/**
 * An article's outline (CREATE_BLOG_OUTLINE_ENABLED, the article_outline grant): the question it
 * argues and its answer in a sentence, its format, a claim per section with what backs it, and the
 * figures that would make it stronger. Made before writing; a person may change it. The server's:
 * a canvas save keeps the stored one, and only the outline route changes it. Never part of what
 * the figure check reads, so a number made up in it is still flagged in the article.
 */
export const BlogOutlineSchema = z.object({
  question: z.string().max(300).default(""),
  answer: z.string().max(240).default(""),
  format: z.enum(OUTLINE_FORMATS).catch("other"),
  sections: z.array(BlogOutlineSectionSchema).min(2).max(9),
  missing: z.array(z.string().max(160)).max(3).default([]),
  /** The brand's skills picked for it and what from (BRAND_SKILLS_WRITERS_ENABLED), so its article follows the same
   *  ones, and those it was planned with, to know when one has changed. Absent = none, or they couldn't be checked. */
  skills: z
    .object({
      from: z.string().min(1).max(64),
      skillIds: z.array(z.string().max(64)).max(BRAND_SKILL_LIMITS.MAX_IN_A_DRAFT),
      used: z.array(z.object({ skillId: z.string().max(64), version: z.number().int().min(1) })).max(BRAND_SKILL_LIMITS.MAX_IN_A_DRAFT).default([]),
    })
    .optional()
    .catch(undefined),
  by: OutlineBy.default("model"),
  /** When it was made or last changed (ISO). */
  at: z.string().max(40).default(""),
});
export type BlogOutline = z.infer<typeof BlogOutlineSchema>;

/** The blog hub's brief. Lives on the plan; research fills it and the operator edits it. */
export const BlogBriefSchema = z.object({
  /** The question the article answers — its H1. "" = research (or the writer) picks one. */
  primaryQuestion: z.string().max(300).default(""),
  /** Whatever the operator knows buyers ask (sales calls, support, search data), pasted as
   *  is. Untrusted DATA in every prompt. */
  buyerQuestions: z.string().max(6000).default(""),
  /** The questions buyers ask next — one section of the article each. */
  questions: z.array(BlogQuestionSchema).max(MAX_BLOG_QUESTIONS).default([]),
  /** The ONLY pages the article may link to on the brand's own site. */
  links: z.array(BlogLinkSchema).max(MAX_BLOG_LINKS).default([]),
  /** The ONLY third-party pages the article may cite. */
  sources: z.array(BlogSourceSchema).max(MAX_BLOG_SOURCES).default([]),
  entities: z.array(BlogEntitySchema).max(MAX_BLOG_ENTITIES).default([]),
  /** The brand the article is published by (suggested schema markup). "" = the programme's name. */
  publisherName: z.string().max(120).default(""),
  /** The brand's site, e.g. https://example.com. "" = left out of the markup. */
  publisherUrl: z.union([HttpsUrl, z.literal("")]).default(""),
  /** A named author for the byline. "" = the brand is the author. */
  author: z.string().max(120).default(""),
  /** When research last ran (ISO); null = never. */
  researchedAt: z.string().nullable().default(null),
  /** Whether AI crawlers may read the article, as of the last research. Null or absent =
   *  not looked at, or the site's robots.txt could not be read. */
  crawlers: BlogCrawlerCheckSchema.nullable().optional(),
  /** The brand map subject this article is for (CREATE_BLOG_BRAND_MAP_ENABLED): absent = not
   *  looked at yet (research may pick one), null = a person said none, an id = chosen. */
  subjectId: z.string().max(64).nullable().optional(),
  /** The brand map question the article's main question is (its id), when it is one. */
  primaryRef: z.string().max(64).optional(),
  /** The buying situation the article is written for (BRAND_MAP_SITUATIONS_ENABLED): absent =
   *  not looked at yet (research may pick one), null = a person said none, an id = chosen. */
  situationId: z.string().max(64).nullable().optional(),
  /** The strategy and plan the article came from (STRATEGY_RESULTS_ENABLED): set when Next up's pick made it. */
  basedOn: BasedOnSchema.optional().catch(undefined),
  /** The numbers in competitors' words it was shown (TheirFiguresSchema): the server's, kept on every save. Absent = none. */
  theirFigures: TheirFiguresSchema,
  /** Marks of text on it a model or a competitor wrote: a competitor's question in What buyers ask, a suggested
   *  Spark, what Vizzy wrote (TextMarksSchema). The server's, kept on every save. Absent = none. */
  suggested: TextMarksSchema,
  /** Marks of research's questions and the main question it chose (TextMarksSchema): a question a person only
   *  re-labelled is still research's words. The server's, kept on every save. Absent = none. */
  researchQuestions: TextMarksSchema,
  /** What competitors' articles on its question cover (COMPETITOR_COVERAGE_ENABLED), as research last worked it
   *  out. The server's, kept on every save; read leniently (one that doesn't parse reads as none). Absent = none. */
  theirCoverage: BlogTheirCoverageSchema.optional().catch(undefined),
  /** What the press says on its question (PUBLISHER_SOURCES_ENABLED), as research last worked it out. The server's,
   *  kept on every save; read leniently (one that doesn't parse reads as none). Absent = none. */
  press: BlogPressSchema.optional().catch(undefined),
  /** The article's outline (CREATE_BLOG_OUTLINE_ENABLED). The server's, kept on every save; read leniently (one
   *  that doesn't parse reads as none). Absent = none. */
  outline: BlogOutlineSchema.optional().catch(undefined),
  /** The author's role, for the byline and the author box (CREATE_BLOG_EDITORIAL_ENABLED).
   *  Optional with no default, so briefs saved before parse exactly as they did. */
  authorRole: z.string().max(120).optional(),
  /** A few sentences about the author, shown word for word in the author box at the end. */
  authorBio: z.string().max(600).optional(),
  /** The author's own profile page (the client's, never ours), for the markup's sameAs. */
  authorUrl: z.union([HttpsUrl, z.literal("")]).optional(),
  /** What the brand has seen, for this article (BRAND_NOTES_ENABLED). Absent = never matched. */
  seen: BlogSeenSchema.optional(),
  /** "editorial" once research ran for the editorial writer; absent = researched before (or never), so
   *  an editorial article is researched again before it is written. */
  researchStyle: z.enum(["editorial"]).optional(),
});
export type BlogBrief = z.infer<typeof BlogBriefSchema>;

/** One sentence the fact check changed because the brand's material does not say it. */
export const BlogCorrectionSchema = z.object({
  /** The sentence as the writer had it. */
  before: z.string().max(600),
  /** What it was changed to; "" = it was taken out. */
  after: z.string().max(600).default(""),
  /** Why, in a few words. */
  reason: z.string().max(200).default(""),
});
export type BlogCorrection = z.infer<typeof BlogCorrectionSchema>;

/** That the article is live at its address (BRAND_MAP_PAGES_ENABLED): seen by the live check,
 *  or said by a person (for a site that turns the check away, or fills its title in late). */
export const BlogArticleLiveSchema = z.object({
  /** The address it was live at; a different address since means it has not been seen there. */
  url: z.string().max(2000),
  /** When it was first seen live at that address (kept by later checks: "newer" and "older" go by it). */
  at: z.string().max(40),
  by: z.enum(["check", "operator"]),
  /** The page's title was the article's when it was checked. */
  titleMatched: z.boolean().default(false),
  /** When the live check last found it. */
  checkedAt: z.string().max(40).optional(),
  /** The live page carries a share image (og:image), as last checked (BLOG_HERO_ENABLED). */
  shareImage: z.boolean().optional(),
  /** How much of the article's text was on the page (0 to 1), as last checked (BLOG_LIVE_WATCH_ENABLED). */
  textShare: z.number().min(0).max(1).optional(),
  /** Where it was found: at the address saved on the article, or on the brand's sitemap. */
  found: z.enum(["address", "sitemap"]).optional(),
  /** Found with nobody pressing anything (the live watch). */
  auto: z.boolean().optional(),
  /** Being found live approved the article (a canvas left open keeps that approval on its next save). */
  approvedOnLive: z.boolean().optional(),
  /**
   * A hash of the article's words when this mark was written (foundLive.ts articleBodyHash). Once the
   * words change (a refresh, an edit), the mark no longer approves them: a person does.
   */
  bodyHash: z.string().max(40).optional(),
});
export type BlogArticleLive = z.infer<typeof BlogArticleLiveSchema>;

/**
 * A blog article's hero image (BLOG_HERO_ENABLED): made after the fact check, in the
 * brand's style or the article's own pick. Server-owned, like `live`: a canvas save or a
 * fact check never overwrites it (src/lib/tenant/workspaceContent.ts).
 */
export const BlogHeroSchema = z.object({
  /** pending = being made; ready; fallback = the title card (the image model failed); failed = not saved. */
  status: z.enum(["pending", "ready", "fallback", "failed"]),
  /** The style it was made in (a style id, or "title_card"). */
  styleId: z.string().max(40).nullable().default(null),
  /** The article's own style pick; absent = the brand's. */
  styleOverride: z.string().max(40).nullable().optional(),
  /** Who made that pick (PICKS_KEPT_ENABLED): absent on a pick from before it was kept, and with none. */
  styleBy: z.enum(["person", "vizzy"]).nullable().optional().catch(undefined),
  /** Workspace-asset filenames: the 1600x900 hero and the 1200x630 share card. */
  heroRef: z.string().max(2000).nullable().default(null),
  shareRef: z.string().max(2000).nullable().default(null),
  alt: z.string().max(250).default(""),
  /** The image prompt, for a model style. */
  prompt: z.string().max(1000).nullable().optional(),
  attempts: z.number().int().min(0).max(10).default(0),
  error: z.string().max(200).nullable().optional(),
  /** The headline it was made for, to say "the title changed since". */
  forTitle: z.string().max(200).default(""),
  note: z.enum(["no_screenshot", "bundled_font", "no_numbers"]).nullable().optional(),
  /** v2: a format for the hero, what it draws, and Data story's numbers. */
  format: ImageFormatIdSchema.optional().catch(undefined),
  formatInputs: FormatInputsSchema.optional().catch(undefined),
  chart: ChartSchema.optional().catch(undefined),
  /** The Brand Kit image record of the hero, for its thumbs (learning per style). */
  assetId: z.string().max(128).nullable().optional(),
  startedAt: z.string().max(40).nullable().default(null),
  updatedAt: z.string().max(40).nullable().default(null),
});
export type BlogHero = z.infer<typeof BlogHeroSchema>;

/**
 * A blog article's true dates (BLOG_DATES_ENABLED). Server-owned, like `live`: set by the live
 * check, Found live or a person's word, and kept through every other write. Each `at` is an ISO
 * instant, or a day ("2026-04-28") when its source gave only a day.
 */
export const BlogArticleDatesSchema = z.object({
  /** When the page went up: the page's own date, else when Found live first saw it, else a person's word. */
  published: z.object({ at: z.string().max(40), source: z.enum(["page", "found", "person"]) }).optional(),
  /** The last real change, a later day than Published: the page's own dateModified, or (later) an applied refresh. */
  updated: z.object({ at: z.string().max(40), source: z.enum(["page", "person", "change"]) }).optional(),
  /** The dates the live page itself carries, as last read (null = it carries none). */
  page: z.object({ published: z.string().max(40).nullable(), modified: z.string().max(40).nullable(), readAt: z.string().max(40) }).optional(),
});
export type BlogArticleDates = z.infer<typeof BlogArticleDatesSchema>;

/**
 * Why a live article is due, or soon due, a refresh (BLOG_FRESHNESS_ENABLED). `their_new_points`
 * (REFRESH_THEIR_POINTS_ENABLED) and `newer_source` (PUBLISHER_REFRESH_ENABLED) are never stored in
 * an article's `reasons`: they are worked out when read from the record's `theirPoints` and
 * `newerSource` (theirNewPoints.ts, newerSourceReason.ts), as a build without them reads `reasons`
 * with a strict list and would refuse the whole plan.
 */
export const FRESHNESS_REASONS = ["age", "losing_clicks", "within_reach", "old_figure", "old_source", "dead_link", "new_questions", "no_page_date", "page_behind", "their_new_points", "newer_source"] as const;
export type FreshnessReasonKind = (typeof FRESHNESS_REASONS)[number];
/** The reasons worked out when read, never stored on the article. */
export const DERIVED_FRESHNESS_REASONS: ReadonlySet<FreshnessReasonKind> = new Set<FreshnessReasonKind>(["their_new_points", "newer_source"]);

const FreshnessReasonSchema = z.object({ kind: z.enum(FRESHNESS_REASONS), detail: z.string().max(200), hard: z.boolean() });

/**
 * A freshness record's reasons, read leniently: one of a kind this build doesn't know, or one worked
 * out when read, is dropped rather than failing the article (and so its whole plan), 12 at most.
 */
const FreshnessReasonsSchema = z
  .array(z.unknown())
  .catch([])
  .default([])
  .transform((xs) =>
    xs
      .flatMap((x) => {
        const r = FreshnessReasonSchema.safeParse(x);
        return r.success && !DERIVED_FRESHNESS_REASONS.has(r.data.kind) ? [r.data] : [];
      })
      .slice(0, 12),
  );

/**
 * What a competitor published since that this live article doesn't cover (REFRESH_THEIR_POINTS_ENABLED),
 * on its freshness record: the competitor article that last raised it, with the points it covers
 * that this article doesn't, cleared when the article is checked or updated. Which competitor
 * articles were compared with it lives on the brand's freshness watch doc, which survives a sweep
 * with the switch off and a rollback. A new field, so a build without it strips it and reads the
 * rest of the record as it always did.
 */
export const FreshnessTheirPointsSchema = z.object({
  raised: z
    .object({
      articleId: z.string().max(64),
      competitor: z.string().max(120).default(""),
      title: z.string().max(300).default(""),
      url: z.string().max(2000).default(""),
      /** When it was published (else when we found it), as a day or a time; null for not known. */
      publishedAt: z.string().max(40).nullable().default(null),
      missing: z.array(z.string().max(160)).max(8).default([]),
      at: z.string().max(40),
    })
    .nullable()
    .default(null),
});
export type FreshnessTheirPoints = z.infer<typeof FreshnessTheirPointsSchema>;

/**
 * A newer source the press led to (PUBLISHER_REFRESH_ENABLED), on a live article's freshness record:
 * a checked original (PressSourceSchema: the publication's own research, or the page it names, read
 * with the figure found on it) that a publisher article answering the article's question reported,
 * with a later year than any of the article's own sources give (or, when none of them gives one, than
 * the year it was last updated), and the publisher article that led to it. Cleared when the article
 * is checked or updated. Which publisher articles were compared with it lives on the brand's
 * freshness watch doc. A new field, so a build without it strips it and reads the rest of the record
 * as it always did.
 */
export const FreshnessNewerSourceSchema = z.object({
  raised: z
    .object({
      /** The publisher article that led to it. */
      articleId: z.string().max(120),
      source: PressSourceSchema,
      /** The year its figure is from: the latest year its fact names, else the source's own. Null: read as the source's. */
      figureYear: z.number().int().min(1990).max(2100).nullable().default(null),
      /** What it is newer than: the article's own sources, or (none of them dated) the article itself. */
      than: z.enum(["sources", "article"]).default("sources"),
      at: z.string().max(40),
    })
    .nullable()
    .default(null),
});
export type FreshnessNewerSource = z.infer<typeof FreshnessNewerSourceSchema>;
/**
 * What "Checked, nothing to change", or a refresh review, settled on a live article (src/lib/content/blog/settled.ts): what
 * each reason stood on when a person looked, by a short hash, so the daily look raises one again
 * only for something they haven't seen. For the two reasons read from Search Console, when they were
 * settled: they rest 28 days, and an erase of its numbers clears them. A new field, so a build
 * without it strips it and reads the rest of the record as it always did.
 */
export const FreshnessSettledSchema = z.object({
  figures: z.array(z.string().max(16)).max(300).default([]),
  links: z.array(z.string().max(16)).max(300).default([]),
  sources: z.array(z.string().max(16)).max(300).default([]),
  noPageDate: z.boolean().default(false),
  losingAt: z.string().max(40).nullable().default(null),
  reachAt: z.string().max(40).nullable().default(null),
});
export type FreshnessSettled = z.infer<typeof FreshnessSettledSchema>;

/** The clocks a live article can have, in days (the owner's test, 2026-11-24). */
export const FRESHNESS_CLOCKS = [20, 30, 45] as const;
export type FreshnessClock = (typeof FRESHNESS_CLOCKS)[number];
const ClockDaysSchema = z.union([z.literal(20), z.literal(30), z.literal(45)]);

/**
 * A live blog article's freshness (BLOG_FRESHNESS_ENABLED). Server-owned, like `live` and `dates`:
 * written by the daily freshness watch and "Checked, nothing to change", kept through every other
 * write. `events` keep what happened under which clock, for the clock test's readout.
 */
export const BlogArticleFreshnessSchema = z.object({
  clockDays: ClockDaysSchema,
  /** test: given at random for the clock test; fixed: the brand chose one clock. */
  arm: z.enum(["test", "fixed"]),
  assignedAt: z.string().max(40),
  /** A person (or, later, a review) checked it and found nothing worth changing: the clock starts again. */
  checkedAt: z.string().max(40).nullable().default(null),
  state: z.enum(["fresh", "soon", "due"]),
  reasons: FreshnessReasonsSchema,
  dueAt: z.string().max(40),
  sweptAt: z.string().max(40),
  /** The article's outbound links that answered 404 or 410 at the last weekly check. */
  deadLinks: z.array(z.string().max(2000)).max(10).default([]),
  linksCheckedAt: z.string().max(40).nullable().default(null),
  /**
   * How many questions on the article's subject were open when its clock last started: questions
   * past this count are new since then. Null until the watch next looks (a check clears it).
   */
  openAtStart: z.number().int().min(0).nullable().default(null),
  events: z
    .array(z.object({ at: z.string().max(40), kind: z.enum(["due", "checked", "updated"]), clockDays: z.number().int().min(1).max(365) }))
    .max(20)
    .default([]),
  /** What a competitor published since that it doesn't cover (REFRESH_THEIR_POINTS_ENABLED). Absent: none looked at. */
  theirPoints: FreshnessTheirPointsSchema.optional().catch(undefined),
  /** A newer source the press led to (PUBLISHER_REFRESH_ENABLED). Absent: none looked at. */
  newerSource: FreshnessNewerSourceSchema.optional().catch(undefined),
  /** What a check settled, so it isn't raised again. Absent: never checked, or nothing to settle. */
  settled: FreshnessSettledSchema.optional().catch(undefined),
});
export type BlogArticleFreshness = z.infer<typeof BlogArticleFreshnessSchema>;
export type FreshnessReason = z.infer<typeof FreshnessReasonSchema>;

/** What the writer proposed for a blog hub, and what the checks found. On the hub node. */
export const BlogArticleMetaSchema = z.object({
  metaTitle: z.string().max(120).default(""),
  metaDescription: z.string().max(320).default(""),
  slug: z.string().max(120).default(""),
  /** The date stamped into the article's "Last updated" line (YYYY-MM-DD, server clock). */
  lastUpdated: z.string().max(10).default(""),
  /** Figures in the copy that were not found in anything the writer was given. */
  unsupportedFigures: z.array(z.string().max(60)).max(20).default([]),
  /** Links the writer used that were not on the allowed lists (taken out of the copy). */
  removedLinks: z.array(z.string().max(300)).max(20).default([]),
  /** The competitors' numbers the writer was shown at draft time (TheirFiguresSchema): both checks read them with the brief's. Absent = none. */
  theirFigures: TheirFiguresSchema,
  /** Which of their points the copy covers, as last written (COMPETITOR_COVERAGE_ENABLED). The writer's: a canvas save keeps it. Absent = not checked. */
  theirPoints: BlogTheirPointsSchema.optional().catch(undefined),
  /** Which of the press's points the copy covers, as last written (PUBLISHER_SOURCES_ENABLED). The writer's: a canvas save keeps it. Absent = not checked. */
  pressPoints: BlogTheirPointsSchema.optional().catch(undefined),
  /**
   * The brand's own approved figures it states (BRAND_FIGURES_ENABLED), each with its number and dates as
   * written, and every line code wrote one in beside the same line with its references ({{F1}}), so a
   * newer month or a withdrawn figure changes those lines and nothing is guessed. Set as it is written,
   * checked, refreshed or restored: a canvas save keeps the stored ones. Absent = none.
   */
  ownFigures: z
    .object({
      figures: z.array(z.object({ id: z.string().min(1).max(80), said: z.string().min(1).max(40), dates: z.string().min(1).max(120), ref: z.string().regex(/^F\d{1,3}$/) })).min(1).max(20),
      lines: z.array(z.object({ text: z.string().min(1).max(20_000), source: z.string().min(1).max(20_000) })).max(120),
    })
    .optional()
    .catch(undefined),
  /** When the fact check last ran on this copy (ISO); null = not yet. */
  checkedAt: z.string().nullable().default(null),
  /** What the fact check changed, for the operator to see. */
  corrections: z.array(BlogCorrectionSchema).max(12).default([]),
  /** Live at its address. Optional with no default, so metas saved before parse exactly as they did. */
  live: BlogArticleLiveSchema.nullable().optional(),
  /** The shape the article was written in: "editorial" (CREATE_BLOG_EDITORIAL_ENABLED), else
   *  absent = the CITABLE structure. Its checklist follows this, not the switch. */
  style: z.enum(["editorial"]).optional(),
  /** The language it was written in, when not English (CONTENT_LANGUAGE_ENABLED): the checks that read English words skip it. */
  language: z.string().max(16).optional(),
  /** The outline it was written from (CREATE_BLOG_OUTLINE_ENABLED): its format, who made it and when. The
   *  writer's: a canvas save keeps the stored one. Absent = written with no outline. Never the node's own
   *  `format`, which names the content template. */
  fromOutline: z.object({ format: z.enum(OUTLINE_FORMATS).catch("other"), by: OutlineBy, at: z.string().max(40).default("") }).optional().catch(undefined),
  /** The hero image (BLOG_HERO_ENABLED). Optional with no default, so old metas parse exactly as they did. */
  hero: BlogHeroSchema.optional(),
  /** True Published and Updated dates (BLOG_DATES_ENABLED). Optional with no default, like `hero`. */
  dates: BlogArticleDatesSchema.optional(),
  /** Its clock and freshness (BLOG_FRESHNESS_ENABLED). Optional with no default, like `dates`. */
  freshness: BlogArticleFreshnessSchema.optional(),
  /** Where the client put the hero / share card on their own site (https). Our hosted addresses
   *  never go into client markup, so the image is in the export only once one is set. */
  imageUrl: z.string().max(2000).optional(),
  shareImageUrl: z.string().max(2000).optional(),
});
export type BlogArticleMeta = z.infer<typeof BlogArticleMetaSchema>;

export const ContentNodeSchema = z.object({
  id: z.string().min(1).max(64),
  type: ContentNodeType,
  /** Destination channel id (src/lib/content/channels.ts). */
  channel: z.string().min(1).max(40),
  /** Channel-native format id (src/lib/content/channels.ts). */
  format: z.string().max(40).nullable().optional(),
  /** Modular ROLE id (src/lib/content/blocks.ts). */
  blockType: z.string().max(40).nullable().optional(),
  /** Human label shown on the node ("Hub: Newsletter", "Pre-Hub Promo (X)"). */
  role: z.string().min(1).max(120),
  position: z.object({ x: z.number(), y: z.number() }),
  /** A workspace Template skeleton this node draws from (if one was matched). */
  templateId: z.string().max(64).nullable().optional(),
  /** Content ANGLE for a spoke (framework id, src/lib/content/frameworks.ts); null for
   *  hub/promo. Angles live on the node — the graph is the source of truth. Optional so
   *  pre-existing saved plans (no angle) still parse and generate as before. */
  framework: z.string().max(40).nullable().optional(),
  /** Per-node generation instruction the Architect wrote. */
  brief: z.string().max(2000).nullable().optional(),
  /** FINAL filled copy — "" until generated. This IS the Distribute payload body. */
  body: z.string().max(MAX_BODY_CHARS).default(""),
  /** Filled {{token}} values, reconciled against the body. */
  placeholderValues: z.record(z.string(), z.string()).default({}),
  status: ContentNodeStatus.default("empty"),
  /** Distribute fills this (ISO); null until scheduled. */
  scheduledAt: z.string().nullable().optional(),
  /** Distribute lifecycle badge (scheduled → posting → posted/failed); null until scheduled.
   *  Server-owned: written by the schedule route + Distribute worker, never by canvas editing. */
  distributionStatus: ContentDistributionStatus.nullable().optional(),
  /** What Vizzy last wrote for this LinkedIn or X post (Write or Regenerate), kept when a person
   *  edits `body` so Distribute can show what changed (CONTENT_AI_DRAFT_KEPT_ENABLED).
   *  Server-owned: written only by fillPlanNode; a canvas Save keeps the stored value. */
  aiDraft: z
    .object({ body: z.string().max(MAX_BODY_CHARS), at: z.string().max(40) })
    .nullable()
    .optional(),
  /** What made the node's words (LOOPS_ENABLED, learning loops step 5): its stamp, or why it has
   *  none. Server-owned: written only by updateContentPlanNode; a canvas Save keeps the stored
   *  value, so it can't forge or clear one. A stamp that no longer parses is dropped, never fatal. */
  made: MadeSchema.optional().catch(undefined),
  /** What made the node's image (an image kind's stamp), kept apart so a new image never takes the
   *  words' stamp away. Server-owned like `made`. */
  imageMade: MadeSchema.optional().catch(undefined),
  warnings: z.array(z.string()).default([]),
  /** A newsletter hub: the What's new draft whose approved section went into its words when they
   *  were written (Work task 39), or null when none did. */
  whatsNewDraftId: z.string().max(64).nullable().optional(),
  /** An issue of the brand's one newsletter: when its clippings were last read to write it (Work
   *  task 57), so the next issue starts from the ones saved after. Server-owned: written only by
   *  fillPlanNode; a canvas Save keeps the stored value. */
  clippingsReadAt: z.string().max(40).optional(),
  /** The brand's skills its words were written with, and the ones someone said aren't for it
   *  (BRAND_SKILLS_WRITERS_ENABLED, Work task 86). Server-owned: written only by fillPlanNode and
   *  setNotForPiece; a canvas Save keeps the stored value. */
  skills: PieceSkillsSchema.nullable().optional().catch(undefined),
  // ── Email-sequence fields (only on `email`/`wait`/`condition` nodes; null/[]
  //    elsewhere so hub-and-spoke plans are unaffected). ──
  /** Email node — the subject line (email nodes only). */
  subject: z.string().max(200).nullable().optional(),
  /** Email node — inbox preview / preheader text. */
  previewText: z.string().max(200).nullable().optional(),
  /** Email node — 2-3 alternative subject lines for A/B testing. */
  subjectVariants: z.array(z.string().max(200)).max(4).default([]),
  /** Wait node — the delay before the next step. */
  waitConfig: z
    .object({
      amount: z.number().int().positive().max(365),
      unit: z.enum(["hours", "days"]),
    })
    .nullable()
    .optional(),
  /** Condition node — a branch split (visual only; not executed). */
  conditionConfig: z
    .object({
      label: z.string().max(120),
      yesLabel: z.string().max(60).default("Yes"),
      noLabel: z.string().max(60).default("No"),
    })
    .nullable()
    .optional(),
  /** Email node — optional visual LAYOUT. When present, `body` is DERIVED via
   *  renderEmailLayout(layout) and the AI copy lives in the role:"copy" block. */
  layout: EmailLayoutSchema.nullable().optional(),
  // ── Social post image (linkedin/x/instagram nodes; author-time on-brand image).
  //    Additive + nullable so hub-and-spoke / email plans are unaffected and old
  //    plans still parse. Persisted through the whole-graph PUT (ContentGraphSchema). ──
  /** Workspace-asset FILENAME of the generated post image (served via the
   *  authenticated /api/admin/workspace/{ws}/asset proxy); null = none. */
  imageAssetRef: z.string().max(2000).nullable().optional(),
  /** The operator-chosen social aspect ratio the image was rendered at. */
  imageAspect: z.enum(["1:1", "4:5", "1.91:1"]).nullable().optional(),
  /** The expanded image prompt (transparency / re-roll reference). */
  imagePrompt: z.string().max(1000).nullable().optional(),
  /** This image's own style, picked when it was made (a style or old preset id); absent/null =
   *  the brand's. Saved so a regenerate keeps it. */
  imageStyleId: z.string().max(40).nullable().optional(),
  /** Brand image style: the words drawn on this post's image (`*stars*` mark the highlight). */
  imageHeadline: z.string().max(160).nullable().optional(),
  /** v2: this post's image format, what it draws, and Data story's numbers. Saved with the post. */
  imageFormat: ImageFormatIdSchema.optional().catch(undefined),
  imageFormatInputs: FormatInputsSchema.optional().catch(undefined),
  imageChart: ChartSchema.optional().catch(undefined),
  /** A LinkedIn post's carousel (CAROUSELS_ENABLED, Work task 90). Server-owned: written only by
   *  saveCarousel; a canvas Save keeps the stored one. Ask carouselOf whether the post has one. */
  carousel: CarouselSchema.nullable().optional().catch(undefined),
  /** The brand's skills that carousel was written with, and the ones someone said aren't for it
   *  (BRAND_SKILLS_WRITERS_ENABLED). Server-owned: written only by saveCarousel and setNotForPiece. */
  carouselSkills: CarouselSkillsSchema.nullable().optional().catch(undefined),
  /** The files made of that carousel, private to the workspace. Server-owned too: written by
   *  keepCarouselFiles, and gone with the next change of a slide. */
  carouselFiles: CarouselFilesSchema.optional().catch(undefined),
  /** A press release's parts (PRESS_RELEASES_ENABLED, Work task 116), on the one piece of its workflow:
   *  `body` is the same words as text. Server-owned, as its `body` and `status` are: written only by
   *  saveRelease and approveRelease. It may hold a quote nobody has agreed to yet, and says which. */
  release: ReleaseSchema.optional().catch(undefined),
  /** "agent": Vizzy or Suggest an angle put down what that press release is about, and nobody has
   *  written it since (ownNews). Server-owned, as `release` is. */
  newsBy: z.literal("agent").optional().catch(undefined),
  // ── eBook hub (only on the `hub` node of an "ebook" plan; null elsewhere). The
  //    authored book is copied here from `ContentPlan.ebookDraft` at finalize so the
  //    canvas hub node IS the eBook. Additive + nullable so old/other plans parse. ──
  ebook: EbookDocSchema.nullable().optional(),
  // ── Blog hub (only on the `hub` node of a blog plan written to the CITABLE structure;
  //    null elsewhere). Additive + nullable so old/other plans parse. ──
  blog: BlogArticleMetaSchema.nullable().optional(),
});
export type ContentNode = z.infer<typeof ContentNodeSchema>;

export const ContentEdgeSchema = z.object({
  id: z.string().min(1).max(96),
  source: z.string().min(1).max(64),
  target: z.string().min(1).max(64),
  /** Branch label ("Yes"/"No") for a condition node's outgoing edges. */
  label: z.string().max(40).nullable().optional(),
});
export type ContentEdge = z.infer<typeof ContentEdgeSchema>;

export const ContentGraphSchema = z.object({
  nodes: z.array(ContentNodeSchema).max(MAX_NODES).default([]),
  edges: z.array(ContentEdgeSchema).max(MAX_EDGES).default([]),
});
export type ContentGraph = z.infer<typeof ContentGraphSchema>;

export const ContentStrategySchema = z.object({
  objective: ContentObjective,
  /** The hub's public URL, substituted into promo CTAs as {{hub_url}}. */
  hubUrl: z.string().max(2000).nullable().optional(),
  /** Manual subscriber count, substituted as {{subscriber_count}}. */
  subscriberCount: z.number().int().nonnegative().nullable().optional(),
  /** The chosen sequence archetype (only when objective === "email_sequence"). */
  sequenceType: SequenceType.nullable().optional(),
});
export type ContentStrategy = z.infer<typeof ContentStrategySchema>;

export const ContentScopeSchema = z.object({
  /** Content Matrix topic ids to ground + organise around. */
  topics: z.array(z.string().max(60)).max(26).default([]),
  /** The angle / thesis the operator wants this workflow to make. */
  spark: z.string().max(4000).default(""),
  /** eBook only — the industry framing/lens to write through (grounds ToC + chapters). */
  industryLens: z.string().max(500).default(""),
});
export type ContentScope = z.infer<typeof ContentScopeSchema>;

export const ContentKnowledgeSchema = z.object({
  /** "global" = all workspace knowledge; "scoped" = pre-filter RAG by the scope topics. */
  groundingScope: z.enum(["global", "scoped"]).default("global"),
  /** Pasted proof / case-study text the operator wants woven in (untrusted DATA). */
  proofAssets: z.array(z.string().max(4000)).max(10).default([]),
});
export type ContentKnowledge = z.infer<typeof ContentKnowledgeSchema>;

export const ContentTopologySchema = z.object({
  /** "linkedin": the workflow is one LinkedIn post on its own (CAROUSELS_ENABLED, src/lib/content/create/ownPost.ts). "press_release": it is one press release (PRESS_RELEASES_ENABLED, src/lib/pressReleases/kind.ts). */
  hubChannel: z.enum(["newsletter", "blog", "ebook", "linkedin", "press_release"]).default("newsletter"),
  /** Social/channel ids to generate spokes for. */
  spokeChannels: z.array(z.string().max(40)).max(8).default([]),
  /**
   * The article's other languages, as chosen in Create (PAGE_LANGUAGES_ENABLED). Absent: decided by
   * readers and site folders when it is approved. `[]`: none.
   */
  languages: z.array(z.string().max(10)).max(24).optional(),
});
export type ContentTopology = z.infer<typeof ContentTopologySchema>;

/** Where an article came from (src/lib/content/blog/cameFrom.ts). */
export const CAME_FROM = ["next_up", "suggestion", "autopilot", "person"] as const;
export type CameFrom = (typeof CAME_FROM)[number];

export const ContentPlanSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  workspaceId: z.string(),
  name: z.string().min(1).max(200),
  status: ContentPlanStatus.default("draft"),
  strategy: ContentStrategySchema,
  scope: ContentScopeSchema,
  knowledge: ContentKnowledgeSchema,
  topology: ContentTopologySchema,
  graph: ContentGraphSchema.default({ nodes: [], edges: [] }),
  /** eBook only — the book being authored in the studio BEFORE it's finalized onto the
   *  canvas hub node. Null for newsletter/blog/sequence plans and until the ToC exists. */
  ebookDraft: EbookDocSchema.nullable().optional(),
  /** Blog only — the hub's brief (buyer questions, allowed links and sources). Null for
   *  every other plan, and for blog plans made before the CITABLE structure. */
  blog: BlogBriefSchema.nullable().optional(),
  /**
   * Newsletter only: the product whose approved What's new section goes into the hub, word for
   * word, after its opening (NEWSLETTER_WHATS_NEW_ENABLED, Work task 39). Chosen in Create; absent
   * or null, none goes in.
   */
  whatsNewFrom: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).nullable().optional().catch(undefined),
  /** Who made the plan: a person, or Vizzy from chat (nav v2 phase 4). Absent = a person. */
  authoredBy: z.enum(["human", "agent"]).optional(),
  /** Bumped on each Vizzy save; the canvas remounts on a change so it shows Vizzy's version. */
  agentRevision: z.number().int().nonnegative().optional(),
  /** What the operator asked Vizzy for, kept for the record. */
  agentBrief: z.string().max(4000).optional(),
  /**
   * The article autopilot is writing this plan (CREATE_ARTICLE_AUTOPILOT_ENABLED). While "working",
   * the plan's edit routes answer 409 so a canvas can't save over the run (or the run over a
   * person); "Take over" stops the run. Written by the server only.
   */
  autopilot: z
    .object({ runId: z.string().max(64), state: z.enum(["working", "done", "stopped"]), at: z.string().max(40) })
    .nullable()
    .optional(),
  /** Blog only: where the article came from, worked out by the server when it was made (RULE_RESULTS_KEPT_ENABLED). Absent: not known. */
  cameFrom: z.enum(CAME_FROM).optional().catch(undefined),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ContentPlan = z.infer<typeof ContentPlanSchema>;

export const CONTENT_PLAN_LIMITS = {
  MAX_NODES,
  MAX_EDGES,
  MAX_BODY_CHARS,
  MAX_EMAIL_BLOCKS,
  MAX_CHAPTERS,
  MAX_IMAGES_PER_CHAPTER,
  MAX_CHAPTER_CHARS,
  MAX_BLOG_QUESTIONS,
  MAX_BLOG_LINKS,
  MAX_BLOG_SOURCES,
  MAX_BLOG_ENTITIES,
  MAX_BLOG_THEIR_FIGURES,
  MAX_BLOG_SUGGESTED,
} as const;
