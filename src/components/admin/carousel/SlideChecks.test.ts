import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { BrandTrouble } from "@/lib/carousel/layout";
import type { SlidePreview } from "@/lib/carousel/preview";
import { SlideSchema, type CarouselSlide } from "@/lib/carousel/types";
import { CHECK_WORDS as W } from "@/lib/carousel/words";
import type { ViewMark } from "@/lib/carousel/view";
import { cutOff, picturesOn, SlideChecks } from "./SlideChecks";

const slide = (words: object) => SlideSchema.parse({ id: "a", ...words });
const done = slide({ kind: "words", headline: "Slow is good" });
const fine: SlidePreview = { id: "a", view: { width: 1080, height: 1350, ground: "#fff", marks: [] }, alt: "", missing: [], gone: [], advice: [] };
const lines = (of: CarouselSlide, look?: SlidePreview, brand: BrandTrouble[] = [], madeUp = false) =>
  [...renderToStaticMarkup(createElement(SlideChecks, { slide: of, look, brand, madeUp })).matchAll(/<\/span>([^<]+)<\/li>/g)].map(([, text]) => text!.replaceAll("&#x27;", "'"));

describe("the checks beside a slide", () => {
  it("say it's good when nothing is wrong, and that made-up data is labelled when there is some", () => {
    expect([lines(done, fine), lines(done, fine, [], true)]).toEqual([["Reads on a phone. Nothing is cut off."], ["Reads on a phone. Nothing is cut off. Made-up data is labelled."]]);
  });

  it("say nothing is good until the picture has been looked at, which only a browser can", () => {
    expect(lines(done, { ...fine, view: { ...fine.view, marks: [picture()] } })).toEqual([]);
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
    expect(lines(done, fine, ["logo", "small_words"])).toEqual([W.good({ cut: "nothing" }), W.brand.logo, W.brand.small_words]);
  });
});

/** Half of a laptop's screen, inside the slide from every side. */
const picture = (more: Partial<Extract<ViewMark, { kind: "picture" }>> = {}): ViewMark => ({ kind: "picture", image: { picture: "people", width: 2880, height: 1800 }, cut: { left: 0, top: 100, width: 1440, height: 900 }, x: 72, y: 600, width: 900, height: 562, radius: 22, ...more });
const on = (more?: Parameters<typeof picture>[0]) => picturesOn({ ...fine.view, marks: [{ kind: "box", x: 0, y: 0, width: 1, height: 1, fill: "#fff" }, picture(more), picture({ image: { logo: "dark", width: 9, height: 9 } })] });

describe("the pictures a slide shows", () => {
  it("are taken as they are drawn, with the sides that show where they were cut", () => {
    expect(on()).toEqual([{ picture: "people", area: { x: 0, y: 100, width: 1440, height: 900 }, sides: ["top", "bottom", "left", "right"], past: false, fade: false }]);
    // One that fades has no lower edge, and one that runs off the slide has none on that side.
    expect(on({ fade: true })).toMatchObject([{ sides: ["top", "left", "right"], past: false, fade: true }]);
    expect(on({ width: 1008, runsOff: { right: true, bottom: false } })).toMatchObject([{ sides: ["top", "bottom", "left"], past: false }]);
    expect(on({ height: 900, runsOff: { right: false, bottom: true } })).toMatchObject([{ sides: ["top", "left", "right"], past: true }]);
    // It ends just where the slide does.
    expect(on({ height: 750, runsOff: { right: false, bottom: true } })).toMatchObject([{ past: false }]);
  });
});

describe("what is cut off", () => {
  const all = { sides: ["top", "bottom", "left", "right"] as const, past: false, fade: false };
  it("is only nothing when no side crosses anything and all of the picture is on the slide", () => {
    expect([cutOff([]), cutOff([{ ...all, crossed: {} }])]).toEqual(["nothing", "nothing"]);
    expect(cutOff([{ ...all, crossed: {} }, { ...all, past: true, crossed: {} }])).toBe("past");
    // Nothing to miss it by, as in a photo, or a picture that can't be read: it isn't said to be whole.
    expect([cutOff([{ ...all, crossed: { left: "no_gap" } }]), cutOff([{ ...all, crossed: null }])]).toEqual(["through", "through"]);
  });

  it("is worth putting right when a side that shows could miss it", () => {
    expect(cutOff([{ ...all, past: true, crossed: { top: "could_miss" } }])).toBe("could_miss");
    // Off the edge of the slide nobody sees where it was cut, and still it is.
    expect(cutOff([{ ...all, sides: ["top", "left"], crossed: { right: "could_miss" } }])).toBe("through");
    expect(cutOff([{ ...all, sides: ["top", "left", "right"], fade: true, crossed: { bottom: "could_miss" } }])).toBe("nothing");
  });

  it("is said no stronger than it was checked", () => {
    expect([W.good({ cut: "past" }), W.good({ cut: "through" }), W.good({ cut: "nothing", guessed: true })]).toEqual([
      "Reads on a phone. Its picture goes on past the edge of the slide.", "Reads on a phone.", "Should read on a phone. Nothing is cut off.",
    ]);
  });
});
