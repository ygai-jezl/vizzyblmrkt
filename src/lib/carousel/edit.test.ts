import { describe, expect, it } from "vitest";
import { addSlide, asKind, changeCuts, changeSlide, coverPicture, coversOf, emptySlide, firstCut, firstWords, KINDS, moveSlide, partAsked, removeSlide, tryKind, withAsked, withCovers } from "./edit";
import { CAROUSEL_LIMITS, CarouselWordsSchema, SlideSchema, type CarouselSlide, type CarouselWords, type Cut } from "./types";

const ids = (words: CarouselWords) => words.slides.map((slide) => slide.id).join("");
const slides = (...names: string[]): CarouselWords => ({ title: "Bread", slides: names.map((id) => ({ id, kind: "words", headline: id, points: [] })) });
const cut = (picture: string): Cut => ({ picture, area: { x: 0, y: 0, width: 10, height: 10 } });
/** As it's sent and stored. */
const stored = (slide: CarouselSlide) => JSON.parse(JSON.stringify(slide)) as CarouselSlide;

const abc = slides("a", "b", "c");

describe("slides", () => {
  it("are added after another one, or first", () => {
    const d = emptySlide("close", "d");
    expect([ids(addSlide(abc, d, "a")), ids(addSlide(abc, d, "c")), ids(addSlide(abc, d)), ids(addSlide(slides(), d, "a"))]).toEqual(["adbc", "abcd", "dabc", "d"]);
  });

  it("move one place at a time, and stay at either end", () => {
    expect([ids(moveSlide(abc, "b", -1)), ids(moveSlide(abc, "b", 1)), ids(moveSlide(abc, "a", -1)), ids(moveSlide(abc, "c", 1))]).toEqual(["bac", "acb", "abc", "abc"]);
    expect([moveSlide(abc, "a", -1), moveSlide(abc, "gone", 1)]).toEqual([abc, abc]);
    expect(ids(abc)).toBe("abc");
  });

  it("change or go one at a time, and the others stay the very same", () => {
    const changed = changeSlide(abc, "b", (slide) => ({ ...slide, corner: "Hi" }));
    expect([changed.slides[0] === abc.slides[0], changed.slides[1]!.corner, abc.slides[1]!.corner, changed.slides[2] === abc.slides[2]]).toEqual([true, "Hi", undefined, true]);
    // Nothing changed is no step for Undo.
    expect([changeSlide(abc, "b", (slide) => slide), changeSlide(abc, "gone", (slide) => ({ ...slide, corner: "Hi" }))]).toEqual([abc, abc]);
    expect(changeSlide(abc, "b", (slide) => slide)).toBe(abc);
    expect([ids(removeSlide(abc, "b")), ids(removeSlide(abc, "gone"))]).toEqual(["ac", "abc"]);
  });

  it("of every kind start empty, each with an id of its own", () => {
    for (const kind of KINDS) expect(SlideSchema.parse(emptySlide(kind))).toMatchObject({ kind, ...(kind === "numbers" ? { title: "" } : { headline: "" }) });
    expect(new Set(Array.from({ length: 50 }, () => emptySlide("words").id)).size).toBe(50);
  });
});

describe("the pictures of a slide", () => {
  const screens = SlideSchema.parse({ id: "s", kind: "screens", headline: "", cuts: [cut("one"), cut("two")] });
  const cover = SlideSchema.parse({ id: "c", kind: "cover", headline: "", cut: cut("one") });
  it("change where their kind keeps them, up to what it has room for", () => {
    expect(changeCuts(screens, (cuts) => cuts.slice(1))).toEqual({ ...screens, cuts: [cut("two")] });
    expect(changeCuts(cover, () => [cut("two"), cut("three")])).toEqual({ ...cover, cut: cut("two") });
    expect(changeCuts(cover, () => [])).toEqual({ ...cover, cut: undefined });
    expect(changeCuts(screens, (cuts) => [...cuts, cut("three"), cut("four")])).toMatchObject({ cuts: [{ picture: "one" }, { picture: "two" }, { picture: "three" }] });
    for (const slide of [screens, cover]) expect(changeCuts(slide, (cuts) => cuts)).toBe(slide);
    const words = emptySlide("words");
    expect(changeCuts(words, () => [cut("one")])).toBe(words);
  });
});

describe("what's covered on a picture", () => {
  const at = (x: number) => ({ x, y: 0, width: 5, height: 5 });
  it("is kept for the whole carousel, picture by picture", () => {
    const one = coverPicture(abc, "one", [at(1), at(2)]);
    const both = coverPicture(one, "two", [at(3)]);
    expect([coversOf(both, "one"), coversOf(both, "two"), coversOf(both, "three")]).toEqual([[at(1), at(2)], [at(3)], []]);
    expect(CarouselWordsSchema.parse(both).covers).toEqual([{ picture: "one", ...at(1) }, { picture: "one", ...at(2) }, { picture: "two", ...at(3) }]);
    expect(both.slides).toBe(abc.slides);
    const less = coverPicture(both, "one", []);
    expect([coversOf(less, "one"), coversOf(less, "two"), coverPicture(less, "two", []).covers]).toEqual([[], [at(3)], undefined]);
  });

  it("never drops one to make room for another", () => {
    const full = coverPicture(abc, "one", Array.from({ length: CAROUSEL_LIMITS.covers }, (_, i) => at(i)));
    expect(coversOf(full, "one")).toHaveLength(CAROUSEL_LIMITS.covers);
    expect(coverPicture(full, "two", [at(1)])).toBe(full);
    expect(coversOf(coverPicture(full, "one", [at(1)]), "one")).toEqual([at(1)]);
  });
});

describe("a first carousel", () => {
  it("opens with the post's first line", () => {
    expect(firstWords(" Bread ", "\n  We sold out by ten.  \nThen what?")).toMatchObject({ title: "Bread", slides: [{ kind: "cover", headline: "We sold out by ten." }] });
    expect(firstWords("Bread", "")).toMatchObject({ slides: [{ headline: "" }] });
  });

  it("cuts a long one at a word", () => {
    const { title, slides: [cover] } = CarouselWordsSchema.parse(firstWords("x".repeat(300), "twelve bakers ".repeat(20)));
    expect([title.length, cover]).toEqual([CAROUSEL_LIMITS.title, expect.objectContaining({ headline: "twelve bakers ".repeat(10).trim() })]);
    expect(firstWords("", "x".repeat(300)).slides[0]).toMatchObject({ headline: "x".repeat(CAROUSEL_LIMITS.headline) });
  });
});

describe("a slide made another kind", () => {
  const screens = SlideSchema.parse({ id: "s", kind: "screens", headline: "Watch *people* arrive.", line: "Every one.", note: "Made up.", tone: "light", corner: "1", alt: "Two screens", cuts: [cut("one"), cut("two")] });

  it("keeps its words and as many pictures as it has room for", () => {
    expect(asKind(screens, "screens")).toBe(screens);
    const shared = { id: "s", headline: "Watch *people* arrive.", line: "Every one.", tone: "light", corner: "1" };
    for (const kind of ["cover", "phone"] as const) expect(stored(asKind(screens, kind))).toEqual({ ...shared, kind, note: "Made up.", alt: "Two screens", cut: cut("one") });
    expect(stored(asKind(screens, "words"))).toEqual({ ...shared, kind: "words", note: "Made up.", points: [] });
    expect(stored(asKind(screens, "close"))).toEqual({ ...shared, kind: "close" });
    expect(stored(asKind(asKind(screens, "cover"), "screens"))).toEqual({ ...stored(screens), cuts: [cut("one")] });
  });

  it("puts a sentence under a number slide's title, never in it", () => {
    expect(asKind(screens, "numbers")).toMatchObject({ title: "Watch people arrive.", line: "Every one.", figures: [] });
    const long = { ...screens, headline: "This one is much too long for a title" } as CarouselSlide;
    expect(asKind({ ...long, line: "" }, "numbers")).toMatchObject({ title: "", line: "This one is much too long for a title" });
    expect(asKind(long, "numbers")).toMatchObject({ title: "", line: "Every one." });
    expect(asKind({ ...emptySlide("numbers", "n"), title: "4 am", footLeft: "Acme" } as CarouselSlide, "close")).toMatchObject({ headline: "4 am", footLeft: "Acme" });
  });

  it("comes back as it was written after a look at the others, and with what was changed on the way", () => {
    const start = { slide: screens, now: screens };
    let tried = start;
    for (const kind of [...KINDS, ...KINDS]) tried = tryKind(tried, tried.now, kind);
    expect(tried.now.kind).toBe("close");
    expect(tryKind(tried, tried.now, "screens").now).toBe(screens);
    const typed = { ...tried.now, headline: "Now *open*" } as CarouselSlide;
    const back = tryKind(tried, typed, "screens");
    expect(stored(back.now)).toMatchObject({ kind: "screens", headline: "Now *open*", cuts: [] });
    expect(tryKind(back, back.now, "close").now).toBe(typed);
  });

  it("can always be kept, whatever it was", () => {
    const full: CarouselSlide[] = [screens, ...KINDS.map((kind) => emptySlide(kind, kind))];
    for (const from of full) for (const kind of KINDS) {
      const made = SlideSchema.parse(stored(asKind(from, kind)));
      expect([made.kind, made.id]).toEqual([kind, from.id]);
      // What describes a picture never stays on a slide without one.
      if (kind === "words" || kind === "numbers" || kind === "close") expect(made.alt).toBeUndefined();
    }
  });
});

it("a picture's first crop is all of it, and in a phone no wider than a phone", () => {
  const laptop = { width: 2880, height: 1800 };
  expect(firstCut("p", laptop, "screens")).toEqual({ picture: "p", area: { x: 0, y: 0, ...laptop } });
  expect(firstCut("p", laptop, "phone").area).toEqual({ x: 0, y: 0, width: 900, height: 1800 });
  expect(firstCut("p", { width: 1170, height: 2532 }, "phone").area).toEqual({ x: 0, y: 0, width: 1170, height: 2532 });
  // An older phone's screen is wider, and all of it shows too.
  for (const older of [{ width: 750, height: 1334 }, { width: 1080, height: 1920 }]) expect(firstCut("p", older, "phone").area).toEqual({ x: 0, y: 0, ...older });
  expect(firstCut("p", { width: 1, height: 1 }, "phone").area.width).toBe(1);
});

describe("somebody's details", () => {
  const cover = (picture: string, i: number) => ({ picture, x: i * 10, y: 0, width: 5, height: 5 });
  const of = (picture: string, many: number) => Array.from({ length: many }, (_, i) => cover(picture, i));

  it("are still covered when other pictures have taken up all the room", () => {
    const full = { title: "A", slides: [], covers: [...of("one", 70), ...of("two", 50)] };
    const { covers } = withCovers(full, [cover("new", 1), cover("new", 2)]);
    expect(coversOf({ covers }, "new")).toHaveLength(2);
    // The picture with the most has one cover over all of them.
    expect(coversOf({ covers }, "one")).toEqual([{ x: 0, y: 0, width: 695, height: 5 }]);
    expect(coversOf({ covers }, "two")).toHaveLength(50);
  });
});

describe("what Vizzy changed of a slide", () => {
  const cut = (x: number) => ({ picture: "p", area: { x, y: 0, width: 10, height: 10 } });
  const now: CarouselSlide = { id: "a", kind: "screens", headline: "Mine, typed meanwhile", line: "Old line", tone: "light", cuts: [cut(7)] };

  it("is only what was asked for, on the slide as it is by now", () => {
    const made: CarouselSlide = { id: "a", kind: "screens", headline: "Old", line: "New line", cuts: [cut(1)] };
    expect(withAsked(now, made, "picture")).toEqual({ ...now, cuts: [cut(1)] });
    expect(withAsked(now, made, "words")).toEqual({ ...now, headline: "Old", line: "New line" });
    const points: CarouselSlide = { id: "a", kind: "words", headline: "How", line: undefined, points: ["Flour"] };
    expect(withAsked({ ...points, points: [], note: "Mine" }, points, "words")).toEqual({ ...points, note: "Mine" });
  });

  it("takes out a line that isn't there any more", () => {
    const made = JSON.parse(JSON.stringify({ id: "a", kind: "screens", headline: "Old", line: undefined, cuts: [cut(1)] })) as CarouselSlide;
    expect(withAsked(now, made, "words").line).toBeUndefined();
  });

  it("is left alone when somebody went on with that part, also with only a star, a source or a kind", () => {
    const figure = { value: "4", label: "ovens" };
    const numbers: CarouselSlide = { id: "a", kind: "numbers", title: "Day 1", figures: [figure] };
    const went: [CarouselSlide, CarouselSlide, "words" | "picture"][] = [[now, { ...now, headline: "*Mine*, typed meanwhile" }, "words"], [numbers, { ...numbers, figures: [{ ...figure, source: "The till" }] }, "words"], [now, asKind(now, "cover"), "picture"]];
    for (const [one, other, what] of went) {
      expect(partAsked(one, what)).not.toBe(partAsked(other, what));
      expect(partAsked(one, what === "words" ? "picture" : "words")).toBe(partAsked(other, what === "words" ? "picture" : "words"));
    }
  });

  it("fits a slide that became another kind", () => {
    const words: CarouselSlide = { id: "a", kind: "words", headline: "Mine", points: ["One"] };
    expect(withAsked(words, { id: "a", kind: "screens", headline: "Old", cuts: [cut(1)] }, "picture")).toMatchObject({ kind: "screens", headline: "Mine", cuts: [cut(1)] });
    expect(withAsked(now, { ...words, headline: "New" }, "words")).toMatchObject({ kind: "screens", headline: "New", cuts: [cut(7)] });
  });
});
