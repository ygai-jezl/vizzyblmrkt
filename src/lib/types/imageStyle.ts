import { z } from "zod";

/**
 * A brand's image style (Brand › Image style): the look every new image starts from, set
 * once per brand, with an optional style per channel. Any single image can still pick a
 * different style when it is made (its own `imageStyleId`). Lives on the tenant doc next to
 * the Email style. Every field reads leniently: a damaged value reads as none, never a throw.
 *
 * The 13 ids match the Design canvas study (Styles page). v1 builds 9 of them; the other 4
 * are listed so a saved choice survives, and resolve to their nearest built style
 * (src/lib/content/imageStyle/catalogue.ts).
 */
export const IMAGE_STYLE_IDS = [
  "product_noir",
  "headline_card",
  "data_story",
  "type_poster",
  "illustration",
  "editorial_photo",
  "soft_3d",
  "paper_collage",
  "natural_photo",
  "product_still_life",
  "brand_character",
  "split_card",
  "line_art",
] as const;
export const ImageStyleIdSchema = z.enum(IMAGE_STYLE_IDS);
export type ImageStyleId = z.infer<typeof ImageStyleIdSchema>;

/** Where a brand can set a style of its own, apart from the default. */
export const IMAGE_STYLE_CHANNELS = [
  "blogHero",
  "linkedin",
  "x",
  "instagram",
  "newsletter",
  "ebook",
  "launchEmail",
] as const;
export const ImageStyleChannelSchema = z.enum(IMAGE_STYLE_CHANNELS);
export type ImageStyleChannel = z.infer<typeof ImageStyleChannelSchema>;

const HexSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/** Per-channel styles, read leniently (a damaged entry reads as unset). */
const StoredChannelsSchema = z.object({
  blogHero: ImageStyleIdSchema.optional().catch(undefined),
  linkedin: ImageStyleIdSchema.optional().catch(undefined),
  x: ImageStyleIdSchema.optional().catch(undefined),
  instagram: ImageStyleIdSchema.optional().catch(undefined),
  newsletter: ImageStyleIdSchema.optional().catch(undefined),
  ebook: ImageStyleIdSchema.optional().catch(undefined),
  launchEmail: ImageStyleIdSchema.optional().catch(undefined),
});

/** What the style engine has learned for one style from the brand's thumbs up and down. */
export const LearnedStyleSchema = z.object({
  directive: z.string().max(2000).nullable(),
  sampleCount: z.number().int().nonnegative(),
  updatedAt: z.string().max(40),
});
export type LearnedStyle = z.infer<typeof LearnedStyleSchema>;

/** One font found on the brand's website, and what images use for it. */
export const SiteFontSchema = z.object({
  /** The family images use (a Google family, a free match, or a bundled font). */
  family: z.string().min(1).max(80),
  /** The family named on the site; null when the site uses only system fonts. */
  detected: z.string().max(80).nullable(),
  source: z.enum(["google", "match", "bundled"]),
});
export type SiteFont = z.infer<typeof SiteFontSchema>;

export const SiteFontsSchema = z.object({
  heading: SiteFontSchema.nullable(),
  body: SiteFontSchema.nullable(),
  /** The site that was read (host only). */
  domain: z.string().max(253),
  detectedAt: z.string().max(40),
  /** True when the site names only system fonts (e.g. -apple-system, Segoe UI). */
  systemOnly: z.boolean().optional(),
});
export type SiteFonts = z.infer<typeof SiteFontsSchema>;

/** The stored style. `learned` keys are style ids (checked on write). */
export const StoredImageStyleSchema = z.object({
  defaultStyleId: ImageStyleIdSchema.nullable().catch(null),
  channels: StoredChannelsSchema.optional().catch(undefined),
  /** The accent images use; absent = the brand palette's first colour. */
  accentHex: HexSchema.optional().catch(undefined),
  /** Social images carry the logo in a corner (template styles and type laid over art). */
  logoOnSocial: z.boolean().optional().catch(undefined),
  /** Social images carry the post's headline (template styles and type laid over art). */
  headlineOnSocial: z.boolean().optional().catch(undefined),
  /**
   * All the brand has saved is a style for a channel, used from an offer (Work task 54), so neither
   * goes over its painted images, as before it. Save drops this: the two above then say.
   */
  bareArt: z.literal(true).optional().catch(undefined),
  siteFonts: SiteFontsSchema.optional().catch(undefined),
  learned: z.record(z.string(), LearnedStyleSchema).optional().catch(undefined),
  updatedAt: z.string().max(40).optional().catch(undefined),
  /** Firebase UID of who saved it. Never shown or sent to Vizzy. */
  updatedBy: z.string().max(128).optional().catch(undefined),
});
export type StoredImageStyle = z.infer<typeof StoredImageStyleSchema>;

/** What the Brand › Image style page (and an applied suggestion) saves. Strict. */
export const ImageStyleInputSchema = z
  .object({
    defaultStyleId: ImageStyleIdSchema.nullable(),
    channels: z
      .object({
        blogHero: ImageStyleIdSchema.optional(),
        linkedin: ImageStyleIdSchema.optional(),
        x: ImageStyleIdSchema.optional(),
        instagram: ImageStyleIdSchema.optional(),
        newsletter: ImageStyleIdSchema.optional(),
        ebook: ImageStyleIdSchema.optional(),
        launchEmail: ImageStyleIdSchema.optional(),
      })
      .strict()
      .default({}),
    accentHex: HexSchema.nullable().default(null),
    logoOnSocial: z.boolean().default(true),
    headlineOnSocial: z.boolean().default(true),
  })
  .strict();
export type ImageStyleInput = z.infer<typeof ImageStyleInputSchema>;

export const IMAGE_STYLE_SUGGESTION_LIMITS = { reason: 500 } as const;

/**
 * A style Vizzy suggested, waiting for an admin to save it. Generation never reads it.
 * `suggestedAt` is the compare-and-clear key, so a Save or Dismiss never clears a newer one.
 */
export const ImageStyleSuggestionSchema = z.object({
  defaultStyleId: ImageStyleIdSchema,
  channels: ImageStyleInputSchema.shape.channels.optional(),
  /** Why, in a sentence (shown on the page). */
  reason: z.string().max(IMAGE_STYLE_SUGGESTION_LIMITS.reason),
  /** Firebase UID of who asked Vizzy, or "agent". Never shown or sent to Vizzy. */
  suggestedBy: z.string().min(1).max(128),
  suggestedAt: z.string().min(1).max(40),
});
export type ImageStyleSuggestion = z.infer<typeof ImageStyleSuggestionSchema>;

// ── v2: what drawn styles and formats draw ──

/** A chart's shape: a line over time, bars side by side, or a before and after. */
export const CHART_KINDS = ["line", "bar", "compare"] as const;

export const ChartPointSchema = z.object({
  label: z.string().trim().min(1).max(40),
  value: z.number().finite(),
  /** The number as the copy writes it ("4,235", "42%"), drawn on the chart. */
  display: z.string().trim().max(16).optional(),
});
export type ChartPoint = z.infer<typeof ChartPointSchema>;

/** Data story's numbers: from the copy (checked in code) or typed by a person. */
export const ChartSchema = z.object({
  kind: z.enum(CHART_KINDS),
  /** Shown after values that have no `display` ("%", "links"). */
  unit: z.string().trim().max(12).default(""),
  points: z.array(ChartPointSchema).min(2).max(12),
  /** The point the accent and the annotation go on. */
  highlight: z.number().int().min(0).max(11).optional(),
  /** Where the numbers come from, in a few words ("Our data, Sep 2026"). */
  source: z.string().trim().max(120).optional(),
});
export type Chart = z.infer<typeof ChartSchema>;

/** Type poster's one big number ("19" "days", "4,235" "links"). */
export const FigureSchema = z.object({
  value: z.string().trim().min(1).max(14),
  unit: z.string().trim().max(24).default(""),
});
export type Figure = z.infer<typeof FigureSchema>;

/** Formats work in any style: the brand's style skins them. */
export const IMAGE_FORMAT_IDS = ["standard", "portrait", "partner", "report_cover"] as const;
export const ImageFormatIdSchema = z.enum(IMAGE_FORMAT_IDS);
export type ImageFormatId = z.infer<typeof ImageFormatIdSchema>;

/**
 * What a format draws. Portrait card: a quote, name and role (the picture is a painted scene,
 * never a person). Partner lockup: the partner's name in type and one line (never their logo).
 * Report cover: title, subtitle and a big number.
 */
export const FormatInputsSchema = z.object({
  quote: z.string().trim().max(240).optional(),
  name: z.string().trim().max(80).optional(),
  role: z.string().trim().max(80).optional(),
  partner: z.string().trim().max(60).optional(),
  line: z.string().trim().max(140).optional(),
  title: z.string().trim().max(140).optional(),
  subtitle: z.string().trim().max(200).optional(),
  figure: FigureSchema.optional(),
});
export type FormatInputs = z.infer<typeof FormatInputsSchema>;
