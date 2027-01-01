import { z } from "zod";
import { ChartPointSchema } from "@/lib/types/imageStyle";

/**
 * A LinkedIn carousel as data: what each slide says and which part of which picture it shows, never
 * where things go or what they look like. layout.ts works that out from these words and the brand,
 * so changing a word can't leave a slide broken, and an agent reads the same words a person does.
 *
 * A slide may be unfinished: its words can be empty and its picture not chosen yet, so nothing
 * somebody has typed is ever refused.
 */

/** 4 by 5: the tallest a post shows whole in the feed. */
export const SLIDE_SIZE = { width: 1080, height: 1350 } as const;

export const CAROUSEL_LIMITS = {
  slides: 20,
  headline: 140,
  line: 280,
  note: 160,
  corner: 40,
  alt: 500,
  cuts: 3,
  /** Names and other private things covered, on all of a carousel's pictures together. */
  covers: 120,
  points: 5,
  point: 140,
  /** A number slide's title: one big word or number. */
  big: 24,
  figures: 4,
  figure: 14,
  label: 60,
  source: 160,
  bars: 12,
  bar: 14,
  foot: 60,
  title: 100,
  /** LinkedIn's own limit for a comment. */
  comment: 1250,
} as const;
const L = CAROUSEL_LIMITS;

const words = (max: number) => z.string().trim().max(max);

/** A part of a picture, in the picture's own pixels, the right way up. */
export const AreaSchema = z.object({
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  width: z.number().int().min(1),
  height: z.number().int().min(1),
});
export type Area = z.infer<typeof AreaSchema>;

/** What a slide shows of one picture: a screen of a product, or a photo of anything else. */
export const CutSchema = z.object({
  /** The picture, by its id in Brand. */
  picture: z.string().min(1).max(64),
  area: AreaSchema,
  /** The one thing to look at, with a line drawn round it. */
  ring: AreaSchema.optional(),
  /** Fades out towards the bottom, for a list that goes on. */
  fade: z.boolean().optional(),
  /** All of it shows: too tall for its room, it gets smaller and never runs off the slide. Half of a chart says nothing. */
  whole: z.boolean().optional(),
  /** The side of the slide it lines up with. Left out, the layout decides. */
  side: z.enum(["left", "right"]).optional(),
});
export type Cut = z.infer<typeof CutSchema>;

/** A part of a picture that no slide may show, such as somebody's name. */
export const CoverSchema = AreaSchema.extend({ picture: CutSchema.shape.picture });
export type Cover = z.infer<typeof CoverSchema>;

/** One big number. */
export const FigureSchema = z.object({
  /** As it should read: "436", "£4.2k", "42%". */
  value: words(L.figure),
  /** What it counts. It may hold a line break. */
  label: words(L.label),
  /** Where it comes from, in a few words. Not drawn: it's for the checks, and for agents. */
  source: z.string().trim().max(L.source).optional(),
});
export type Figure = z.infer<typeof FigureSchema>;

const base = {
  /** Stays the same when slides move, so a change lands on the right one. */
  id: z.string().min(1).max(40),
  /** Light or dark, when it shouldn't be what its kind usually is. */
  tone: z.enum(["dark", "light"]).optional(),
  /** What the top corner says. Left out, a cover asks people to swipe and the others give their number. Empty, nothing. */
  corner: z.string().trim().max(L.corner).optional(),
  /** What its pictures show, for people who can't see them and for agents. */
  alt: z.string().trim().max(L.alt).optional(),
};
/** `*Stars*` mark the words in the accent colour. A line break starts a new line. */
const headline = words(L.headline);
const line = words(L.line);
/** A small line with a dot, such as "Pebblequill is a made-up brand." */
const note = z.string().trim().max(L.note).optional();
/** Small words at the bottom, left and right. */
const feet = { footLeft: z.string().trim().max(L.foot).optional(), footRight: z.string().trim().max(L.foot).optional() };

export const SlideSchema = z.discriminatedUnion("kind", [
  /** The hook. Its picture runs off the slide, so there is more to see. */
  z.object({ kind: z.literal("cover"), ...base, headline, line: line.optional(), note, cut: CutSchema.optional() }),
  /** One to three parts of the brand's pictures, one under the other. */
  z.object({ kind: z.literal("screens"), ...base, headline, line: line.optional(), note, cuts: z.array(CutSchema).max(L.cuts).default([]) }),
  /** One picture inside a phone. */
  z.object({ kind: z.literal("phone"), ...base, headline, line: line.optional(), note, cut: CutSchema.optional() }),
  /** Up to four big numbers and a bar chart: either, or both. */
  z.object({
    kind: z.literal("numbers"),
    ...base,
    title: words(L.big),
    line: line.optional(),
    figures: z.array(FigureSchema).max(L.figures).default([]),
    chart: z
      .object({
        title: words(L.label),
        /** `partial` marks one still being counted, such as this month. */
        bars: z.array(ChartPointSchema.extend({ label: words(L.bar), value: z.number().finite().min(0), partial: z.boolean().optional() })).max(L.bars),
        source: z.string().trim().max(L.source).optional(),
      })
      .optional(),
    ...feet,
  }),
  /** Words alone, and points if it has some. */
  z.object({ kind: z.literal("words"), ...base, headline, line: line.optional(), points: z.array(words(L.point)).max(L.points).default([]), note }),
  /** The one thing to do next. */
  z.object({
    kind: z.literal("close"),
    ...base,
    headline,
    line: line.optional(),
    /** The ask, in the accent colour. */
    ask: line.optional(),
    /** One more thing, under a line. */
    more: z.object({ title: words(L.label), line: line.optional() }).optional(),
    ...feet,
  }),
]);
export type CarouselSlide = z.infer<typeof SlideSchema>;
export type SlideKind = CarouselSlide["kind"];

export const CarouselSchema = z.object({
  /** One more with every save, so two people editing can't overwrite each other. */
  version: z.number().int().min(1),
  /** The document's name on LinkedIn. */
  title: words(L.title),
  /** None: somebody took them all away, and its post has no carousel (carouselOf). The version stays, so an older copy can't come back over it. */
  slides: z
    .array(SlideSchema)
    .max(L.slides)
    .refine((slides) => new Set(slides.map((slide) => slide.id)).size === slides.length, "Each slide needs an id of its own"),
  /** What is covered on its pictures. Kept here and not on a slide, so another slide with the same picture can't show it. */
  covers: z.array(CoverSchema).max(L.covers).optional(),
  /** Posted under the carousel, where its links go. */
  firstComment: z.string().trim().max(L.comment).optional(),
});
export type Carousel = z.infer<typeof CarouselSchema>;

/** What a carousel is posted and downloaded as, by the names its files have in the workspace's private storage. */
export const CarouselFilesSchema = z.object({
  /** Everything they show, as one short code. The same code, and they are still right. */
  key: z.string().max(64),
  pdf: z.string().max(100),
  /** Each slide in order: a PNG, or a JPEG when its photos make the PNG too large to keep. */
  slides: z.array(z.string().max(100)).max(L.slides),
});
export type CarouselFiles = z.infer<typeof CarouselFilesSchema>;

/** What somebody changes of a carousel. Its version is the server's. */
export const CarouselWordsSchema = CarouselSchema.omit({ version: true });
export type CarouselWords = z.infer<typeof CarouselWordsSchema>;

/** The carousel a post has, if it has one. Moved to another channel it has none, until it comes back to LinkedIn. */
export const carouselOf = (post: { channel: string; carousel?: Carousel | null }): Carousel | null => (post.channel === "linkedin" && post.carousel?.slides.length ? post.carousel : null);

type Approval = { status: string; channel: string; carousel?: Carousel | null };
/**
 * An approval by somebody who hasn't seen the post's slides as they are kept, so it still needs one:
 * its canvas was opened before they changed, or the post comes back to LinkedIn with them. On any
 * other channel they don't show, and nothing goes out with them.
 */
export function approvesOtherSlides(sent: Approval, stored: Approval): boolean {
  if (sent.status !== "approved" || sent.channel !== "linkedin") return false;
  if (stored.channel !== "linkedin") return Boolean(stored.carousel?.slides.length);
  return stored.status !== "approved" && (sent.carousel?.version ?? 0) !== (stored.carousel?.version ?? 0);
}

/** A headline without the stars that mark its accent. */
export const plainHeadline = (text: string) => text.replace(/\*([^*]+)\*/g, "$1");

/** The parts of pictures a slide shows. */
export function cutsOn(slide: CarouselSlide): Cut[] {
  if (slide.kind === "screens") return slide.cuts;
  return (slide.kind === "cover" || slide.kind === "phone") && slide.cut ? [slide.cut] : [];
}

/** Every word on a slide in the order it reads, to find its letters in a font, and for search and agents. */
export function wordsOn(slide: CarouselSlide): string[] {
  const said = (() => {
    switch (slide.kind) {
      case "numbers":
        return [
          slide.title,
          slide.line,
          ...slide.figures.map((f) => `${f.value} ${f.label}`),
          slide.chart?.title,
          ...(slide.chart?.bars.map((b) => `${b.label} ${b.display || b.value}`) ?? []),
          slide.footLeft,
          slide.footRight,
        ];
      case "words":
        return [plainHeadline(slide.headline), slide.line, ...slide.points, slide.note];
      case "close":
        return [plainHeadline(slide.headline), slide.line, slide.ask, slide.more?.title, slide.more?.line, slide.footLeft, slide.footRight];
      default:
        return [plainHeadline(slide.headline), slide.line, slide.note];
    }
  })();
  return [slide.corner, ...said, slide.alt].map((text) => (text ?? "").replace(/\s+/g, " ").trim()).filter(Boolean);
}
