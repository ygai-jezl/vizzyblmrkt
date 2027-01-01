import { bodyTokens } from "@/lib/content/placeholders";
import { altOf, type Picture } from "./crop";
import type { Slide } from "./draw/paint";
import { cutsOn, plainHeadline, wordsOn, type CarouselSlide, type CarouselWords } from "./types";

/**
 * What stands in the way of a carousel, and what would make it better. An unfinished one is never
 * drawn as files or posted. Everything else is advice, and only a person can say it doesn't matter.
 * Each has a name an agent can act on. What people read is in words.ts.
 */

/** Something a slide can't go out without. */
export type Unfinished = "headline" | "picture" | "numbers" | "number" | "chart" | "bar" | "point";

/** What is left to do on one slide. Client-safe. */
export function unfinishedOn(slide: CarouselSlide): Unfinished[] {
  const left: Unfinished[] = [];
  switch (slide.kind) {
    case "numbers":
      if (!slide.title.trim() && !slide.figures.length && !slide.chart) left.push("numbers");
      if (slide.figures.some(({ value }) => !value.trim())) left.push("number");
      if (slide.chart) {
        const empty = slide.chart.bars.filter(({ value, label, display }) => !value && !label.trim() && !display?.trim()).length;
        if (empty === slide.chart.bars.length) left.push("chart");
        else if (empty) left.push("bar");
      }
      break;
    // What these show can say it all.
    case "screens":
    case "phone":
      if (!cutsOn(slide).length) left.push("picture");
      break;
    default:
      if (!plainHeadline(slide.headline).trim()) left.push("headline");
  }
  // A slide numbers its points, so an empty one shows as a number with nothing after it.
  if (slide.kind === "words" && slide.points.some((point) => !point.trim())) left.push("point");
  return left;
}

/** What is left to do before it can go out. Null when nothing is. */
export interface LeftToDo {
  /** It has no name, and LinkedIn shows one. */
  name: boolean;
  /** The slides that aren't finished, by their numbers. */
  slides: number[];
}
export function unfinished({ title, slides }: Pick<CarouselWords, "title" | "slides">): LeftToDo | null {
  const left = { name: !title.trim(), slides: slides.flatMap((slide, i) => (unfinishedOn(slide).length ? [i + 1] : [])) };
  return left.name || left.slides.length ? left : null;
}

/** Something that would make a slide better. */
export type Advice = "to_fill_in" | "tiny_picture" | "soft_picture" | "low_ring" | "tiny_words" | "say_made_up" | "say_what_it_shows";

/** Words that look left for somebody to replace. Only advice: a slide about templates means them. */
const LEFT_TO_FILL = /\[(?:your|insert|add|name|number|link|date|company|brand|product)\b[^\]]*\]|\blorem ipsum\b/i;
const toFillIn = (text: string) => bodyTokens(text).length > 0 || LEFT_TO_FILL.test(text);

/** A slide's own smallest words are 20. On a phone it is about a third as wide as it's drawn. */
const SMALLEST = 17;
/** How large a page's words have to come out: at this, its usual 14 are 17 on the slide. */
const CLOSE_ENOUGH = 1.25;
/** Up to here, a picture made larger still looks sharp. */
const SHARP = 1.4;
/** How a note of somebody's own says it, in each language that MADE_UP in layout.ts knows. */
const SAYS_MADE_UP = /made[- ]?up|ficti|fict[ií]c|invent(?!or)|imagin|example|sample|demo|erfund|verzonn|zmyślon|вымышл|вигадан|kurgu|hư cấu|rekaan|架空|가상|虚构/i;

/** What to say about a slide from how it was laid out. `pictures` are the ones it shows. */
export function adviceOn(slide: CarouselSlide, marks: Slide["marks"], pictures: ReadonlyMap<string, Picture>): Advice[] {
  const advice = new Set<Advice>(wordsOn(slide).some(toFillIn) ? ["to_fill_in"] : []);
  for (const mark of marks) {
    if (mark.kind === "words" && mark.size < SMALLEST) advice.add("tiny_words");
    if (mark.kind !== "picture" || !mark.cut) continue;
    const { width, top } = mark.cut;
    const [id, picture] = [...pictures].find(([, { image }]) => image === mark.image) ?? [];
    if (!picture) continue;
    // Its ring would have gone past the bottom of the slide, so what is above it was left out (placeCut).
    if (cutsOn(slide).every((cut) => cut.picture !== id || cut.area.y < top)) advice.add("low_ring");
    const zoom = mark.width / width;
    if (zoom > SHARP) advice.add("soft_picture");
    else if (zoom * picture.density < CLOSE_ENOUGH) advice.add("tiny_picture");
  }
  const shown = cutsOn(slide).flatMap((cut) => pictures.get(cut.picture) ?? []);
  const note = "note" in slide ? slide.note : undefined;
  if (note && shown.some(({ madeUp }) => madeUp) && !SAYS_MADE_UP.test(note)) advice.add("say_made_up");
  if (shown.length && !altOf(slide, pictures)) advice.add("say_what_it_shows");
  return [...advice];
}
