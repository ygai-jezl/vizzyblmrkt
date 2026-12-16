import { describe, expect, it } from "vitest";
import { figureSpans, figuresOf } from "./figures";

describe("the figure rule", () => {
  it("reads a date's year only from 1900 to 2100, so a figure after a date is still found", () => {
    expect(figuresOf("Since 1 June, 1200 clinics joined")).toEqual(["1200"]);
    expect(figuresOf("Since 3 March 4000 patients booked")).toEqual(["4000"]);
    expect(figuresOf("As of March 3, 2400 clinics use us")).toEqual(["2400"]);
    expect(figuresOf("on 5 May 1500 people came")).toEqual(["1500"]);
    expect(figuresOf("We launched on 26 Nov 2025.")).toEqual([]);
    expect(figuresOf("We launched on Nov 26, 2025 with 40 shops.")).toEqual(["40"]);
  });

  it("reads mm, mn, mln, pc and scientific notation as one figure each", () => {
    expect(figuresOf("$20MM")).toEqual(["$20000000"]);
    expect(figuresOf("£20mm and £20mn")).toEqual(["£20000000"]);
    expect(figuresOf("$20mln")).toEqual(["$20000000"]);
    expect(figuresOf("62pc of the shops")).toEqual(["62%"]);
    expect(figuresOf("2e7 rows")).toEqual(["20000000"]);
    expect(figuresOf("CAD 20mm and 62pc", true)).toEqual(["CAD:20000000", "62%"]);
    expect(figuresOf("2e7", true)).toEqual(["20000000"]);
    // Where each stands, never the digits inside it.
    expect(figureSpans("We hit $20MM.").map((f) => [f.at, f.end])).toEqual([[7, 12]]);
  });
});
