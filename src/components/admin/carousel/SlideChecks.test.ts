import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { BrandTrouble } from "@/lib/carousel/layout";
import type { SlidePreview } from "@/lib/carousel/preview";
import { SlideSchema, type CarouselSlide } from "@/lib/carousel/types";
import { CHECK_WORDS as W } from "@/lib/carousel/words";
import { edgesShown, SlideChecks } from "./SlideChecks";

const slide = (words: object) => SlideSchema.parse({ id: "a", ...words });
const done = slide({ kind: "words", headline: "Slow is good" });
const fine: SlidePreview = { id: "a", view: { width: 1080, height: 1350, ground: "#fff", marks: [] }, alt: "", missing: [], gone: [], advice: [] };
const lines = (of: CarouselSlide, look?: SlidePreview, brand: BrandTrouble[] = [], madeUp = false) =>
  [...renderToStaticMarkup(createElement(SlideChecks, { slide: of, look, brand, madeUp })).matchAll(/<\/span>([^<]+)<\/li>/g)].map(([, text]) => text!.replaceAll("&#x27;", "'"));

describe("the checks beside a slide", () => {
  it("say it's good when nothing is wrong, and that made-up data is labelled when there is some", () => {
    expect([lines(done, fine), lines(done, fine, [], true)]).toEqual([[W.good], [W.goodMadeUp]]);
  });

  it("say nothing is good while there is one thing to do, or one that would make it better", () => {
    expect([lines(done, { ...fine, advice: ["tiny_picture"] }), lines(done, { ...fine, gone: ["people"] })]).toEqual([[W.advice.tiny_picture], [W.pictureGone]]);
  });

  it("say nothing is good before anybody has looked", () => expect(lines(done)).toEqual([]));

  it("say what's left first, then what is wrong, then what would make it better", () => {
    const empty = slide({ kind: "words", headline: "" });
    expect(lines(empty, { ...fine, missing: ["🥐", "🍞"], gone: ["people"], advice: ["to_fill_in", "tiny_words"] })).toEqual([W.left.headline, W.leftOut("🥐 🍞"), W.pictureGone, W.advice.to_fill_in, W.advice.tiny_words]);
    // What's left shows at once, without waiting for the drawing.
    expect(lines(empty)).toEqual([W.left.headline]);
  });

  it("say what to put right in Brand, which takes nothing from the slide", () => {
    expect(lines(done, fine, ["logo", "small_words"])).toEqual([W.good, W.brand.logo, W.brand.small_words]);
  });

  it("only look at the edges a slide shows", () => {
    expect([edgesShown(slide({ kind: "cover", headline: "" })), edgesShown(slide({ kind: "phone", headline: "" })), edgesShown(slide({ kind: "screens", headline: "" })), edgesShown(slide({ kind: "screens", headline: "" }), true)]).toEqual([
      ["top", "left"], ["top", "left", "right"], ["top", "bottom", "left", "right"], ["top", "left", "right"],
    ]);
  });
});
