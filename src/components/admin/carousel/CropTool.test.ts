import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Area, Cut } from "@/lib/carousel/types";
import { CROP_WORDS as W, CHECK_WORDS } from "@/lib/carousel/words";

/** The picture's size, as the browser finds it. Null: it can't be opened. */
let size: { width: number; height: number } | null | undefined;
vi.mock("./pictureSize", () => ({ usePictureSize: () => size }));
const { CropTool } = await import("./CropTool");

const area: Area = { x: 288, y: 180, width: 1440, height: 900 };
const ring: Area = { x: 576, y: 360, width: 288, height: 180 };
const name: Area = { x: 1440, y: 900, width: 288, height: 90 };
const shown = (cut: Partial<Cut> = {}, more: object = {}) =>
  renderToStaticMarkup(createElement(CropTool, { cut: { picture: "people", area, ...cut }, covers: [], covering: false, roomToCover: true, alt: "The People page", onChange: () => {}, onCovers: () => {}, ...more }));
/** What the keyboard can move, and where each is. */
const sliders = (html: string) =>
  [...html.matchAll(/<span[^>]*role="slider"[^>]*>/g)].map(([tag]) => [/aria-label="([^"]*)"/.exec(tag)![1], /aria-orientation="(\w+)"/.exec(tag)![1], ...["min", "now", "max"].map((n) => Number(new RegExp(`aria-value${n}="(\\d+)"`).exec(tag)![1]))]);

beforeEach(() => {
  size = { width: 2880, height: 1800 };
});

describe("choosing what a slide shows of a picture", () => {
  it("shows all of the picture, says what it is, and marks the part where it is", () => {
    const html = shown();
    expect(html).toContain('src="/api/admin/brand-kit/assets/people/file"');
    expect(html).toContain('alt="The People page"');
    expect(html.match(/left:10%;top:10%;width:50%;height:50%/g)).toHaveLength(2); // the box, and what's dimmed round it
  });

  it("gives every side to the keyboard, in the page's own pixels", () => {
    expect(sliders(shown())).toEqual([
      [`${W.part}: ${W.sides.top}`, "vertical", 0, 90, 900],
      [`${W.part}: ${W.sides.bottom}`, "vertical", 0, 540, 900],
      [`${W.part}: ${W.sides.left}`, "horizontal", 0, 144, 1440],
      [`${W.part}: ${W.sides.right}`, "horizontal", 0, 864, 1440],
    ]);
    expect(sliders(shown({ ring })).slice(4).map(([label]) => label)).toEqual(["top", "bottom", "left", "right"].map((side) => `${W.ring}: ${W.sides[side as "top"]}`));
  });

  it("shows the ring inside the part, wherever it was left", () => {
    expect(shown({ ring })).toContain("left:20%;top:20%;width:10%;height:10%");
    expect(shown({ ring: { ...ring, x: 0, y: 0 } })).toContain("left:10%;top:10%;width:10%;height:10%");
  });

  it("always shows what's covered, and only lets it change while somebody is covering", () => {
    const place = "left:50%;top:50%;width:10%;height:5%";
    const [plain, covering] = [shown({ ring }, { covers: [name] }), shown({ ring }, { covers: [name], covering: true })];
    for (const html of [plain, covering]) expect(html).toContain(place);
    expect(plain).not.toContain(W.uncover(1));
    expect(covering).toContain(`aria-label="${W.uncover(1)}"`);
    expect(sliders(covering).map(([label]) => label)).toEqual(["top", "bottom", "left", "right"].map((side) => `${W.cover(1)}: ${W.sides[side as "top"]}`));
  });

  it("still lets somebody move a cover or take it away when there's no room for another", () => {
    const html = shown({}, { covers: [name], covering: true, roomToCover: false });
    expect([html.includes(`aria-label="${W.uncover(1)}"`), sliders(html).length, html.includes("cursor-crosshair")]).toEqual([true, 4, false]);
    expect(shown({}, { covers: [name], covering: true })).toContain("cursor-crosshair");
  });

  it("shows a long page wide enough to read when it's opened larger, and scrolls it", () => {
    const wide = (html: string) => /style="width:([^"]*)"/.exec(html)?.[1];
    expect(wide(shown())).toBeUndefined();
    expect(wide(shown({}, { large: true }))).toBe("max(calc((100dvh - 22rem) * 1.6), min(100%, 864px))");
    size = { width: 2880, height: 12000 };
    expect(wide(shown({}, { large: true }))).toBe("max(calc((100dvh - 22rem) * 0.24), min(100%, 864px))");
    size = { width: 1170, height: 2532 };
    expect(wide(shown({}, { large: true }))).toContain("min(100%, 390px)");
    // A finger moves what's on the picture, so it couldn't scroll to the rest of it.
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    expect(wide(shown({}, { large: true }))).toBe(`calc((100dvh - 22rem) * ${1170 / 2532})`);
    vi.unstubAllGlobals();
  });

  it("waits for a picture that is loading, and says when one can't be opened", () => {
    size = undefined;
    expect([shown().includes("<img"), sliders(shown())]).toEqual([true, []]);
    size = null;
    expect(shown()).toContain(CHECK_WORDS.pictureGone.replace("'", "&#x27;"));
  });
});
