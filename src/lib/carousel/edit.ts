import { held, unionOf } from "./boxes";
import { CAROUSEL_LIMITS as L, CarouselWordsSchema, cutsOn, plainHeadline, type Area, type Carousel, type CarouselSlide, type CarouselWords, type Cover, type Cut, type SlideKind } from "./types";

/**
 * What somebody can do to a carousel in the editor. Each gives a new one and leaves the old as it
 * was, so Undo can go back to it, and keeps every slide it didn't touch, so only the others are
 * drawn again. Client-safe.
 */

export const KINDS: readonly SlideKind[] = ["cover", "screens", "phone", "numbers", "words", "close"];
/** How many slides Vizzy writes. A person can add more. */
export const STORY_SLIDES = { least: 5, most: 9 } as const;

export type SlideOf<K extends SlideKind> = Extract<CarouselSlide, { kind: K }>;

/** A slide with nothing on it yet. */
export function emptySlide(kind: SlideKind, id: string = newId()): CarouselSlide {
  switch (kind) {
    case "numbers":
      return { id, kind, title: "", figures: [{ value: "", label: "" }] };
    case "words":
      return { id, kind, headline: "", points: [] };
    case "screens":
      return { id, kind, headline: "", cuts: [] };
    default:
      return { id, kind, headline: "" };
  }
}

/** What somebody changes of a saved carousel. */
export const wordsOf = ({ version: _version, ...words }: Carousel): CarouselWords => words;

/** Whether two are the same once tidied, as the server keeps them. What can't be kept is never the same. */
export function sameWords(a: CarouselWords, b: CarouselWords): boolean {
  const [one, other] = [a, b].map((words) => CarouselWordsSchema.safeParse(words));
  return !!one?.success && !!other?.success && JSON.stringify(one.data) === JSON.stringify(other.data);
}

/** Where a post's first carousel starts: a cover that says what the post opens with. */
export function firstWords(title: string, body: string): CarouselWords {
  const hook = body.split("\n").map((line) => line.trim()).find(Boolean) ?? "";
  return { title: title.trim().slice(0, L.title), slides: [{ id: newId(), kind: "cover", headline: shortened(hook, L.headline) }] };
}

/** The slide changed from how it is now, which a picture that took a moment to open may not have seen. */
export function changeSlide(words: CarouselWords, id: string, change: (slide: CarouselSlide) => CarouselSlide): CarouselWords {
  const slide = words.slides.find((each) => each.id === id);
  const next = slide && change(slide);
  return !next || next === slide ? words : { ...words, slides: words.slides.map((each) => (each === slide ? next : each)) };
}

/** The pictures of a slide changed, wherever its kind keeps them. */
export function changeCuts(slide: CarouselSlide, change: (cuts: readonly Cut[]) => readonly Cut[]): CarouselSlide {
  const cuts = cutsOn(slide);
  const next = change(cuts);
  if (next === cuts) return slide;
  if (slide.kind === "screens") return { ...slide, cuts: next.slice(0, L.cuts) };
  return slide.kind === "cover" || slide.kind === "phone" ? { ...slide, cut: next[0] } : slide;
}

/** The same, and what was said of its pictures goes when they aren't the same ones any more. */
export function withPictures(slide: CarouselSlide, cuts: readonly Cut[]): CarouselSlide {
  const shown = (each: readonly Cut[]) => [...new Set(each.map(({ picture }) => picture))].sort().join();
  const next = changeCuts(slide, () => cuts);
  return next !== slide && "alt" in next && next.alt && shown(cutsOn(next)) !== shown(cutsOn(slide)) ? { ...next, alt: undefined } : next;
}

/** Puts a slide after another, or first when there is none. */
export function addSlide(words: CarouselWords, slide: CarouselSlide, after?: string): CarouselWords {
  const at = words.slides.findIndex(({ id }) => id === after) + 1;
  return { ...words, slides: [...words.slides.slice(0, at), slide, ...words.slides.slice(at)] };
}

export const removeSlide = (words: CarouselWords, id: string): CarouselWords => ({ ...words, slides: words.slides.filter((slide) => slide.id !== id) });

/** What is covered on one of its pictures, on every slide that shows it. */
export const coversOf = ({ covers = [] }: Pick<CarouselWords, "covers">, picture: string): Area[] => covers.flatMap(({ picture: id, ...area }) => (id === picture ? [area] : []));
/** All that is covered on one picture. One too many changes nothing. */
export function coverPicture(words: CarouselWords, picture: string, areas: readonly Area[]): CarouselWords {
  const covers = [...(words.covers ?? []).filter((cover) => cover.picture !== picture), ...areas.map((area) => ({ picture, ...area }))];
  return covers.length > L.covers ? words : { ...words, covers: covers.length ? covers : undefined };
}

/** Somebody's details, covered on every slide that shows their picture. With no room for one more, one cover goes over all of a picture's. */
export function withCovers(words: CarouselWords, covers: readonly Cover[]): CarouselWords {
  return covers.reduce((now, { picture, ...area }) => {
    const covered = coversOf(now, picture);
    if (covered.some((each) => held(area, each) === 1)) return now;
    const more = coverPicture(now, picture, [...covered, area]);
    if (more !== now) return more;
    const one = [unionOf([...covered, area])];
    const merged = coverPicture(now, picture, one);
    return merged === now ? coverPicture(withFewer(now), picture, one) : merged;
  }, words);
}
/** One cover over all of them on the picture that has the most. */
function withFewer(words: CarouselWords): CarouselWords {
  const most = [...new Set((words.covers ?? []).map(({ picture }) => picture))].map((picture) => ({ picture, areas: coversOf(words, picture) })).sort((a, b) => b.areas.length - a.areas.length)[0];
  return most ? coverPicture(words, most.picture, [unionOf(most.areas)]) : words;
}

/** One place earlier (-1) or later (1). At either end it stays. */
export function moveSlide(words: CarouselWords, id: string, by: -1 | 1): CarouselWords {
  const slides = [...words.slides];
  const from = slides.findIndex((slide) => slide.id === id);
  const other = slides[from + by];
  if (from < 0 || !other) return words;
  [slides[from], slides[from + by]] = [other, slides[from]!];
  return { ...words, slides };
}

/** The slide as another kind, with everything both kinds have. What the new one has no place for goes, and Undo brings it back. */
export function asKind(slide: CarouselSlide, kind: SlideKind): CarouselSlide {
  if (slide.kind === kind) return slide;
  const { id, corner, tone, line } = slide;
  const headline = slide.kind === "numbers" ? slide.title : slide.headline;
  const note = "note" in slide ? slide.note : undefined;
  const feet = "footLeft" in slide ? { footLeft: slide.footLeft, footRight: slide.footRight } : {};
  const cuts = cutsOn(slide);
  const shown = { note, alt: cuts.length ? slide.alt : undefined };
  switch (kind) {
    case "cover":
    case "phone":
      return { id, corner, tone, kind, headline, line, ...shown, cut: cuts[0] };
    case "screens":
      return { id, corner, tone, kind, headline, line, ...shown, cuts };
    case "words":
      return { id, corner, tone, kind, headline, line, note, points: [] };
    case "close":
      return { id, corner, tone, kind, headline, line, ...feet };
    case "numbers": {
      // Its title is one or two large words. A sentence goes under it instead.
      const plain = plainHeadline(headline).replace(/\s+/g, " ").trim();
      const short = plain.length <= L.big;
      return { id, corner, tone, kind, title: short ? plain : "", line: short ? line : line || plain, figures: [], ...feet };
    }
  }
}

/** What Vizzy changed of a slide, put on it as it is now: somebody may have gone on with the rest of it meanwhile. */
export function withAsked(now: CarouselSlide, made: CarouselSlide, what: "words" | "picture"): CarouselSlide {
  const like = asKind(now, what === "picture" ? made.kind : now.kind);
  if (what === "picture") return withPictures(like, cutsOn(made));
  const said = asKind(made, now.kind);
  // A line that was taken out isn't sent, so a slide of the same kind without one means just that.
  const words = Object.fromEntries(SAID.filter((key) => key in said || (made.kind === now.kind && key in now)).map((key) => [key, said[key as keyof CarouselSlide]]));
  return { ...like, ...words } as CarouselSlide;
}
/** The fields of a slide that are its words. */
const SAID = ["headline", "title", "line", "points", "figures", "ask"] as const;

/** All that Vizzy may change of a slide when it's asked about that, to tell whether somebody went on with it: also a star, a source or a kind. */
export const partAsked = (slide: CarouselSlide, what: "words" | "picture"): string =>
  JSON.stringify(what === "picture" ? [slide.kind, cutsOn(slide)] : SAID.map((key) => slide[key as keyof CarouselSlide]).map((said) => (said?.length ? said : null)));

/** A slide somebody is trying as other kinds: as they wrote it, and as it is now. */
export interface Tried {
  slide: CarouselSlide;
  now: CarouselSlide;
}
/** Each kind starts from the slide as it was written, so nothing is lost by looking at them all. A change made on the way counts as written. */
export function tryKind(tried: Tried, slide: CarouselSlide, kind: SlideKind): Tried {
  const from = tried.now === slide ? tried.slide : slide;
  return { slide: from, now: asKind(from, kind) };
}

/** A picture's first crop: all of it, or in a phone the left part of a wide one, where a screen's menu and title are. */
export function firstCut(picture: string, { width, height }: { width: number; height: number }, kind: SlideKind): Cut {
  const all: Area = { x: 0, y: 0, width, height };
  return { picture, area: kind === "phone" && !isPhoneScreen({ width, height }) ? { ...all, width: Math.max(1, Math.round(height * PHONE)) } : all };
}
/** How wide a phone's screen is for its height. */
const PHONE = 0.5;
/** Tall enough to be all of a phone's screen: an older one is 9 wide to 16 high. */
export const isPhoneScreen = ({ width, height }: { width: number; height: number }): boolean => height > width * 1.5;

/** Cut at a word when it's too long. */
function shortened(text: string, most: number): string {
  if (text.length <= most) return text;
  const cut = text.slice(0, most);
  return cut.slice(0, cut.lastIndexOf(" ") > most / 2 ? cut.lastIndexOf(" ") : most).trim();
}

/** An id no other slide has. */
export const newId = (): string => crypto.randomUUID().slice(0, 8);
