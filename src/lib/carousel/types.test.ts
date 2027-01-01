import { describe, expect, it } from "vitest";
import { CAROUSEL_LIMITS as L, CarouselSchema, cutsOn, SlideSchema, wordsOn } from "./types";

const cut = { picture: "shot", area: { x: 0, y: 0, width: 100, height: 50 } };
const words = (slide: object) => wordsOn(SlideSchema.parse({ id: "s", ...slide }));

describe("a carousel as data", () => {
  it("gives every word on a slide in the order it reads, and what its pictures show", () => {
    expect(words({ kind: "cover", headline: "Bake *fresh*\ndaily", line: "From six.", note: "Acme is made up.", cut, alt: "The order list" })).toEqual([
      "Bake fresh daily", "From six.", "Acme is made up.", "The order list",
    ]);
    expect(words({ kind: "words", headline: "Hi", points: ["One", "Two"], note: "Three" })).toEqual(["Hi", "One", "Two", "Three"]);
    expect(
      words({
        kind: "numbers",
        title: "Day 1",
        corner: "At the bakery",
        line: "So far",
        figures: [{ value: "436", label: "Loaves\nbaked", source: "The till" }],
        chart: { title: "A month", bars: [{ label: "Jan", value: 5, display: "" }, { label: "Feb", value: 4200, display: "£4.2k" }] },
        footLeft: "acme.example",
        footRight: "1 Feb",
      }),
    ).toEqual(["At the bakery", "Day 1", "So far", "436 Loaves baked", "A month", "Jan 5", "Feb £4.2k", "acme.example", "1 Feb"]);
    expect(words({ kind: "close", headline: "Hi", line: "a", ask: "b", more: { title: "c", line: "d" }, footLeft: "e", footRight: "f" })).toEqual(["Hi", "a", "b", "c", "d", "e", "f"]);
  });

  it("gives the parts of pictures a slide shows, whatever its kind", () => {
    const shown = (slide: object) => cutsOn(SlideSchema.parse({ id: "s", headline: "Hi", title: "Hi", ...slide })).length;
    expect(["cover", "phone"].map((kind) => shown({ kind, cut }))).toEqual([1, 1]);
    expect(shown({ kind: "screens", cuts: [cut, cut] })).toBe(2);
    expect(["cover", "words", "numbers", "close"].map((kind) => shown({ kind }))).toEqual([0, 0, 0, 0]);
  });

  it("takes a slide somebody is still writing, and has no words for what is empty", () => {
    expect(words({ kind: "screens", headline: "" })).toEqual([]);
    expect(words({ kind: "phone", headline: " " })).toEqual([]);
    expect(words({ kind: "numbers", title: "", figures: [{ value: "", label: "" }], chart: { title: "", bars: [{ label: "", value: 0 }] } })).toEqual(["0"]);
  });

  it("refuses what no slide can show", () => {
    const ok = (slide: object) => SlideSchema.safeParse({ id: "s", ...slide }).success;
    expect(ok({ kind: "screens", headline: "Hi", cuts: [cut] })).toBe(true);
    expect(ok({ kind: "screens", headline: "Hi", cuts: [cut, cut, cut, cut] })).toBe(false);
    expect(ok({ kind: "phone", headline: "Hi", cut: { ...cut, area: { ...cut.area, width: 0 } } })).toBe(false);
    expect(ok({ kind: "phone", headline: "Hi", cut: { ...cut, area: { ...cut.area, x: -1 } } })).toBe(false);
    expect(ok({ kind: "words", headline: "x".repeat(L.headline + 1) })).toBe(false);
    const chart = (values: number[]) => ({ kind: "numbers", title: "Hi", chart: { title: "Hi", bars: values.map((value) => ({ label: "Jan", value })) } });
    expect(ok(chart([1, 2]))).toBe(true);
    expect([ok(chart([1, -2])), ok(chart([1, Infinity]))]).toEqual([false, false]);
    expect(ok({ kind: "poster", headline: "Hi" })).toBe(false);
  });

  it("keeps a carousel within what LinkedIn takes", () => {
    const of = (more: object) => CarouselSchema.safeParse({ version: 1, title: "Hi", slides: [{ id: "a", kind: "words", headline: "Hi" }], ...more }).success;
    expect(of({})).toBe(true);
    const twice = [1, 2].map(() => ({ id: "a", kind: "words", headline: "Hi" }));
    expect(of({ slides: twice })).toBe(false);
    expect(of({ slides: [twice[0], { ...twice[1], id: "b" }] })).toBe(true);
    expect(of({ firstComment: "x".repeat(1250) })).toBe(true);
    expect(of({ firstComment: "x".repeat(1251) })).toBe(false);
  });
});
