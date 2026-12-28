import { z } from "zod";

/**
 * Your figures (BRAND_FIGURES_ENABLED): a number YouGrow counted from what the brand's own product
 * sends, that an admin approved for the brand's articles. One document per figure and period in
 * `brand_figures` (regional, beside the articles that state it). Totals only: a figure never holds
 * a person, an email or a user id from the product.
 *
 * Kept apart from two things that sit close to it: Proof text, the words typed for one article, and
 * a deck's typed numbers. Neither is counted or approved.
 */

/**
 * What a figure counts.
 *
 * - who: different people, or things such as clinics, that did something in a month.
 * - often: how many times something happened in a month.
 * - first_week: the share of people who signed up in 2 whole months and did something in their
 *   first 7 days.
 * - signed_up: everyone who signed up to the product, on the day it was read.
 * - active: the people using it now, on the day it was read, by the same rule as decks.
 */
export const BRAND_FIGURE_KINDS = ["who", "often", "first_week", "signed_up", "active"] as const;
export const BrandFigureKind = z.enum(BRAND_FIGURE_KINDS);
export type BrandFigureKind = z.infer<typeof BrandFigureKind>;

/**
 * approved: articles may use it. replaced: an admin approved a newer month of the same figure, so
 * new articles use that one, and an article that states this one is still right about its own month.
 * withdrawn: an admin took it back, so no new article uses it and one that states it is flagged.
 */
export const BrandFigureStatus = z.enum(["approved", "replaced", "withdrawn"]);
export type BrandFigureStatus = z.infer<typeof BrandFigureStatus>;

export const BRAND_FIGURE_LIMITS = {
  /** Approved at once, per brand. */
  MAX_APPROVED: 20,
  /** The most records read at once, replaced and withdrawn ones too: 20 a month for 20 years. */
  MAX_STORED: 5000,
  MIN_WORDS: 3,
  MAX_WORDS: 160,
  MAX_LABEL: 120,
  /** The articles that state it, newest last. */
  MAX_ARTICLES: 50,
  MAX_ARTICLE_TITLE: 200,
  /** A figure leaves new articles this many months after its period ends. */
  MONTHS_USABLE: 12,
} as const;

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** The days a figure covers, both ends counted, in UTC. One day for the kinds read as of a day. */
export const FigurePeriodSchema = z.object({ from: Day, to: Day });
export type FigurePeriod = z.infer<typeof FigurePeriodSchema>;

/** An article that states a figure: `<workspaceId>/<planId>`, what it was called and when it was written. */
export const FigureArticleSchema = z.object({
  ref: z.string().min(1).max(200),
  title: z.string().max(BRAND_FIGURE_LIMITS.MAX_ARTICLE_TITLE),
  at: z.string(),
});
export type FigureArticle = z.infer<typeof FigureArticleSchema>;

export const BrandFigureSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  /** The product (a connection) it was counted from, and the product's name when it was approved. */
  connectionId: z.string(),
  productName: z.string().max(BRAND_FIGURE_LIMITS.MAX_LABEL),
  kind: BrandFigureKind,
  /** The product's event it counts (who, often, first_week), or the onboarding step (first_week). */
  event: z.string().max(120).nullable(),
  step: z.string().max(120).nullable(),
  /** The event's or step's name in the Catalog when it was approved. */
  label: z.string().max(BRAND_FIGURE_LIMITS.MAX_LABEL),
  /** What was counted when it isn't people: the Catalog's plural, such as "clinics". */
  thing: z.string().max(60).nullable(),
  /** That thing's id in the Catalog, so another plural for it is still the same figure. */
  thingKind: z.string().max(40).nullable(),
  /** The admin's words after the number: "clinics took a booking". */
  words: z.string().min(1).max(BRAND_FIGURE_LIMITS.MAX_WORDS),
  /** The number: a count, or a whole percent. */
  value: z.number().int().nonnegative(),
  unit: z.enum(["count", "percent"]),
  /** A share's two counts: 24 of 64. */
  part: z.number().int().nonnegative().nullable(),
  base: z.number().int().nonnegative().nullable(),
  /** The different people behind it. */
  people: z.number().int().nonnegative(),
  /** active only: the days without activity after which the product's people stop counting as active. */
  clockDays: z.number().int().positive().nullable(),
  period: FigurePeriodSchema,
  /** When YouGrow counted it. */
  readAt: z.string(),
  status: BrandFigureStatus,
  /** User ids, never an address: shown by name only while they are on the team. */
  approvedBy: z.string(),
  approvedAt: z.string(),
  withdrawnBy: z.string().nullable(),
  withdrawnAt: z.string().nullable(),
  /** The newer month's figure that took its place. */
  replacedBy: z.string().nullable(),
  articles: z.array(FigureArticleSchema).max(BRAND_FIGURE_LIMITS.MAX_ARTICLES),
  updatedAt: z.string(),
});
export type BrandFigure = z.infer<typeof BrandFigureSchema>;

/** The words an admin gives a figure: one line with no full stop, as the number and month around them are YouGrow's. */
export const FigureWordsSchema = z
  .string()
  .transform((s) => s.replace(/\s+/g, " ").trim().replace(/[.。\s]+$/u, ""))
  .pipe(z.string().min(BRAND_FIGURE_LIMITS.MIN_WORDS).max(BRAND_FIGURE_LIMITS.MAX_WORDS));
