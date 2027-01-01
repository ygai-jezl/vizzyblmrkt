import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adviceOn, unfinished, unfinishedOn } from "./checks";
import type { Picture } from "./crop";
import { openFont } from "./draw/fonts";
import { emptySlide, KINDS } from "./edit";
import { layOut, MADE_UP } from "./layout";
import { lookFor } from "./look";
import { SlideSchema, type CarouselSlide } from "./types";

const slide = (words: object) => SlideSchema.parse({ id: "a", ...words });
const area = { x: 0, y: 0, width: 2880, height: 1800 };
const cut = { picture: "people", area };

describe("what is left to do on a slide", () => {
  it("is everything on an empty one of each kind, but what it can do without", () => {
    expect(KINDS.map((kind) => [kind, unfinishedOn(emptySlide(kind))])).toEqual([
      ["cover", ["headline"]], ["screens", ["picture"]], ["phone", ["picture"]], ["numbers", expect.arrayContaining(["number"])], ["words", ["headline"]], ["close", ["headline"]],
    ]);
  });

  it.each([
    ["a cover needs no picture", { kind: "cover", headline: "Bake" }, []],
    ["stars aren't words", { kind: "cover", headline: "* *" }, ["headline"]],
    ["a picture can say it all", { kind: "screens", headline: "", cuts: [cut] }, []],
    ["so can a phone's", { kind: "phone", headline: "", cut }, []],
    ["points don't make a headline", { kind: "words", headline: "", points: ["Flour"] }, ["headline"]],
    ["numbers need something", { kind: "numbers", title: " " }, ["numbers"]],
    ["one big word is enough", { kind: "numbers", title: "Day 1" }, []],
    ["every number is filled in", { kind: "numbers", title: "Day 1", figures: [{ value: "4", label: "" }, { value: "", label: "loaves" }] }, ["number"]],
    ["a chart has a bar", { kind: "numbers", title: "", chart: { title: "Loaves", bars: [{ label: "", value: 0 }] } }, ["chart"]],
    ["every bar says something", { kind: "numbers", title: "", chart: { title: "Loaves", bars: [{ label: "Mon", value: 4 }, { label: "", value: 0 }] } }, ["bar"]],
    ["a day with none is a bar too", { kind: "numbers", title: "", chart: { title: "Loaves", bars: [{ label: "Mon", value: 4 }, { label: "Tue", value: 0 }] } }, []],
    ["every point is filled in", { kind: "words", headline: "Before you bake", points: ["Flour", " "] }, ["point"]],
    ["a bar can be nothing, with a name", { kind: "numbers", title: "", chart: { title: "", bars: [{ label: "Oct", value: 0 }] } }, []],
  ] as const)("%s", (_name, words, left) => expect(unfinishedOn(slide(words))).toEqual(left));

  it("is counted over the whole carousel, with its name", () => {
    const done = slide({ kind: "words", headline: "Hi" });
    const not = slide({ id: "b", kind: "screens", headline: "Hi" });
    expect(unfinished({ title: "Bread", slides: [done] })).toBeNull();
    expect(unfinished({ title: " ", slides: [done] })).toEqual({ name: true, slides: [] });
    expect(unfinished({ title: "Bread", slides: [not, done, { ...not, id: "c" }] })).toEqual({ name: false, slides: [1, 3] });
  });
});

const font = openFont(readFileSync(join(process.cwd(), "public/email-fonts/inter-700.v1.woff")))!;
const colors = { palette: [{ hex: "#101014" }], accent: "#e4572e" };
const brand = {
  name: "Acme Bakery", language: "en", fonts: { title: font, figure: font, headline: font, name: font, body: font, caption: font },
  looks: { dark: lookFor(colors, "dark"), light: lookFor(colors, "light") }, logos: { dark: null, light: null },
};
/** A laptop's screen, two pixels to each of the page's. */
const screen: Picture = { image: new Uint8Array(1), width: 2880, height: 1800, density: 2, shows: "The orders" };
const advice = (words: CarouselSlide, picture: Partial<Picture> = {}) => {
  const pictures = new Map([["people", { ...screen, ...picture }]]);
  return adviceOn(words, layOut(words, { number: 1, of: 2 }, brand, pictures).slide.marks, pictures);
};
const shown = (width: number, height: number, more: object = {}) => slide({ kind: "screens", headline: "Look", cuts: [{ picture: "people", area: { ...area, width, height } }], ...more });

describe("what would make a slide better", () => {
  it("is nothing for a part of a screen that reads on a phone", () => {
    expect(advice(shown(1000, 700))).toEqual([]);
    expect(advice(slide({ kind: "words", headline: "Slow is *good*", points: ["Flour", "Water"] }))).toEqual([]);
  });

  it("is to come closer when a page's words come out too small, and to show more when it's blurred", () => {
    expect(advice(shown(2880, 1800))).toEqual(["tiny_picture"]);
    // One pixel to each of the page's, as from an older screen, and one from a laptop is sharp enough.
    expect(advice(shown(400, 300), { width: 1440, height: 900, density: 1 })).toEqual(["soft_picture"]);
    expect(advice(shown(400, 300))).toEqual([]);
    // A picture of a phone's screen: 390 of the page's pixels across are plenty.
    expect(advice(slide({ kind: "phone", headline: "Look", cut: { picture: "people", area: { x: 0, y: 0, width: 1170, height: 2532 } } }), { width: 1170, height: 2532, density: 3 })).toEqual([]);
  });

  it("is to come down to a ring that's so far down that the slide leaves out what's above it", () => {
    const ringed = (y: number, height = 1800) => slide({ kind: "screens", headline: "Look", cuts: [{ picture: "people", area: { x: 0, y: 0, width: 900, height }, ring: { x: 100, y, width: 200, height: 60 } }] });
    expect([advice(ringed(1700)), advice(ringed(100)), advice(ringed(400, 600))]).toEqual([["low_ring"], [], []]);
  });

  it("is to say less when there is so much that it comes out small", () => {
    const most = slide({ kind: "words", headline: "Bread ".repeat(23), line: "Bread ".repeat(46), points: Array.from({ length: 5 }, () => "Bread ".repeat(23)), note: "Bread ".repeat(26) });
    const marks = layOut(most, { number: 1, of: 1 }, brand, new Map()).slide.marks;
    const smallest = Math.min(...marks.flatMap((mark) => (mark.kind === "words" ? mark.size : [])));
    expect([smallest < 17, advice(most)]).toEqual([smallest < 17, smallest < 17 ? ["tiny_words"] : []]);
    // Whatever the layout does with it, one small line is enough to say it.
    expect(adviceOn(most, [{ kind: "words", font: "body", size: 16.9, x: 0, baseline: 0, pieces: [] }], new Map())).toEqual(["tiny_words"]);
    expect(adviceOn(most, [{ kind: "words", font: "body", size: 17, x: 0, baseline: 0, pieces: [] }], new Map())).toEqual([]);
  });

  it.each(["Hi {{firstName}}", "[Your product] is here", "Up by [number] this week", "Lorem ipsum dolor"])("is to fill in what looks left for somebody: %s", (headline) => {
    expect(advice(slide({ kind: "words", headline }))).toEqual(["to_fill_in"]);
  });
  it.each(["Bake [twice] a day", "Prices [2026]", "Your number, your date"])("isn't that for words in brackets of any kind: %s", (headline) => {
    expect(advice(slide({ kind: "words", headline }))).toEqual([]);
  });

  it("is to say that data is made up when somebody's own note doesn't, in any language", () => {
    const told = (note?: string, madeUp = true) => advice(shown(1000, 700, { note }), { madeUp });
    expect([told("Orders come in all day"), told("See our inventory"), told("Orders come in all day", false)]).toEqual([["say_made_up"], ["say_made_up"], []]);
    // With no note of their own, the slide says it.
    expect(told()).toEqual([]);
    for (const note of [...Object.values(MADE_UP), "Acme is a made-up brand.", "Acme ist erfunden.", "Un exemple inventé."]) expect(told(note), note).toEqual([]);
  });

  it("is to say what a picture shows when neither Brand nor the slide does", () => {
    expect(advice(shown(1000, 700), { shows: undefined })).toEqual(["say_what_it_shows"]);
    expect(advice(shown(1000, 700, { alt: "The orders" }), { shows: undefined })).toEqual([]);
    // A picture that is gone has its own words, and a slide without one has nothing to say.
    expect(adviceOn(shown(1000, 700), [], new Map())).toEqual([]);
  });
});
