import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openFont, type SlideFont } from "./draw/fonts";
import type { Slide } from "./draw/paint";
import { FontTooDetailedError } from "./draw/wordShapes";
import { viewOf } from "./view";

const font = openFont(readFileSync(join(process.cwd(), "public/email-fonts/inter-700.v1.woff")))!;
const slide = (...marks: Slide["marks"]): Slide => ({ width: 1080, height: 1350, ground: "#0b0b0c", dots: { color: "#ffffff", opacity: 0.05 }, marks });
const words = (more: object = {}) => ({ kind: "words" as const, font: "body", size: 40, x: 100, baseline: 200, tracking: 0.02, pieces: [{ text: "Hello ", color: "#ffffff" }, { text: "you", color: "#f5b945" }], ...more });

describe("a slide as the editor draws it", () => {
  it("has its words as shapes, one for each colour, right where the server paints them", () => {
    const width = font.width("Hello you", 40, 0.02);
    for (const [anchor, x] of [["start", 100], ["middle", 100 - width / 2], ["end", 100 - width]] as const) {
      const [mark] = viewOf(slide(words({ anchor })), { body: font }, new Map()).marks;
      const [hello, you] = font.paths(["Hello ", "you"], 40, x, 200, 0.02);
      expect(mark).toEqual({ kind: "words", shapes: [{ color: "#ffffff", d: hello }, { color: "#f5b945", d: you }] });
    }
  });

  it("names its pictures and keeps everything else as it is", () => {
    const [screen, logo] = [new Uint8Array(3), new Uint8Array(3)];
    const placed = { kind: "picture" as const, x: 72, y: 700, width: 900, height: 500, radius: 22, cut: { left: 0, top: 0, width: 90, height: 50 }, runsOff: { right: true, bottom: false } };
    const ring = { kind: "ring" as const, x: 1, y: 2, width: 3, height: 4, color: "#f5b945" };
    const view = viewOf(slide({ ...placed, image: screen }, { ...placed, image: logo }, ring), {}, new Map([[screen, { picture: "p1", width: 2880, height: 1800 }], [logo, { logo: "dark" as const, width: 90, height: 40 }]]));
    expect(view).toEqual({ ...slide(), marks: [{ ...placed, image: { picture: "p1", width: 2880, height: 1800 } }, { ...placed, image: { logo: "dark", width: 90, height: 40 } }, ring] });
    expect(JSON.parse(JSON.stringify(view))).toEqual(view);
  });

  it("is refused when its letters are too detailed, as the server would refuse to paint it", () => {
    const ornate: SlideFont = { ...font, paths: (pieces) => pieces.map(() => "M0 0".repeat(1_000_000)) };
    expect(() => viewOf(slide(words()), { body: ornate }, new Map())).not.toThrow();
    expect(() => viewOf(slide(words(), words()), { body: ornate }, new Map())).toThrow(FontTooDetailedError);
  });
});
