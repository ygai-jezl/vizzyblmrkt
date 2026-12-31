import { describe, expect, it } from "vitest";
import type { Side } from "./boxes";
import { cleanEdges, crossed, cutsThrough, greysWidth, type Greys } from "./edges";
import type { Area } from "./types";

/** A laptop's screen of 1,440 by 900, two pixels to each of the page's: rows of words with a gap between every two, in two columns. */
const screen = { width: 2880, height: 1800 };
const WORDS = { left: 300, wide: 60, gap: 40, high: 26, row: 80, top: 200 };
const greys: Greys = (() => {
  const data = new Uint8Array(screen.width * screen.height).fill(250);
  for (let y = WORDS.top; y + WORDS.high < screen.height; y += WORDS.row) {
    for (let x = WORDS.left; x + WORDS.wide < screen.width - 200; x += WORDS.wide + WORDS.gap) {
      // Letters: a stroke and the thin space after it, which is no gap to cut at.
      for (let dy = 0; dy < WORDS.high; dy++) for (let dx = 0; dx < WORDS.wide; dx++) if (dx % 8 < 5 && dy % 13 < 9) data[(y + dy) * screen.width + x + dx] = 30;
    }
  }
  return { data, ...screen };
})();
/** How many of its edges run through a word, or right beside one's letters. */
const cuts = ({ x, y, width, height }: Area) => {
  const busy = (upright: boolean, line: number, along: [number, number]) => Math.max(...[-2, 0, 2].map((beside) => crossed(greys, upright, line + beside, along))) > 2;
  return [busy(false, y, [x, x + width]), busy(false, y + height, [x, x + width]), busy(true, x, [y, y + height]), busy(true, x + width, [y, y + height])].filter(Boolean).length;
};
const clean = (area: Area, sides?: Side[]) => cleanEdges(area, greys, screen, sides);

describe("the edges of a crop", () => {
  it("move out of the words they cut through, by no more than 16 of the page's pixels", () => {
    let [before, after, n, seed] = [0, 0, 0, 7];
    const some = (most: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % most;
    for (let i = 0; i < 300; i++) {
      const rough = { x: 200 + some(900), y: 150 + some(700), width: 300 + some(900), height: 120 + some(500) };
      const tidy = clean(rough);
      [before, after, n] = [before + cuts(rough), after + cuts(tidy), n + 4];
      for (const [was, is] of [[rough.x, tidy.x], [rough.y, tidy.y], [rough.x + rough.width, tidy.x + tidy.width], [rough.y + rough.height, tidy.y + tidy.height]] as const) expect(Math.abs(was - is)).toBeLessThanOrEqual(32);
    }
    expect(before / n).toBeGreaterThan(0.3);
    expect(after).toBe(0);
  });

  it("stay where they are in a gap, and move only when they are asked to", () => {
    const tidy = { x: 280, y: 180, width: 400, height: 226 };
    expect([cuts(tidy), clean(tidy)]).toEqual([0, tidy]);
    // Its right side goes through a word, and only its top was let go of.
    const rough = { ...tidy, width: 450 };
    expect(cuts(rough)).toBeGreaterThan(0);
    expect(clean(rough, ["top"])).toEqual(rough);
    const { x, y, width, height } = clean(rough, ["right"]);
    expect([x, y, height, cuts({ x, y, width, height })]).toEqual([280, 180, 226, 0]);
  });

  it("go to the nearest gap, not the widest", () => {
    // Six pixels into a word that starts at 400, in the thin space after its first letter.
    expect(clean({ x: 406, y: 180, width: 400, height: 226 }, ["left"]).x).toBe(397);
  });

  it("go between two letters when no gap is near, and not through one", () => {
    // One word 200 across, with its thin spaces.
    const long = { data: Uint8Array.from({ length: 400 * 60 }, (_, i) => (i % 400 >= 100 && i % 400 < 300 && i % 8 < 5 && Math.floor(i / 400) % 13 < 9 ? 30 : 250)), width: 400, height: 60 };
    const { x } = cleanEdges({ x: 202, y: 0, width: 150, height: 60 }, long, { width: 400, height: 60 }, ["left"]);
    expect([x % 8 >= 5, Math.abs(x - 202) <= 4]).toEqual([true, true]);
  });

  it("don't go further than 16 of the page's pixels for a gap", () => {
    // One solid block from 100 to 300, with no thin spaces to stop at.
    const block = { data: Uint8Array.from({ length: 400 * 60 }, (_, i) => (i % 400 >= 100 && i % 400 < 300 && Math.floor(i / 400) % 4 < 2 ? 30 : 250)), width: 400, height: 60 };
    const left = (x: number) => cleanEdges({ x, y: 0, width: 150, height: 60 }, block, { width: 400, height: 60 }, ["left"]).x;
    expect([left(110), left(125)]).toEqual([97, 125]);
  });

  it("stay where they are when there is no gap near, as in a photo", () => {
    let seed = 3;
    const grain = Uint8Array.from({ length: 400 * 300 }, () => (seed = (seed * 1103515245 + 12345) % 2147483648) % 256);
    const area = { x: 61, y: 47, width: 200, height: 120 };
    expect(cleanEdges(area, { data: grain, width: 400, height: 300 }, { width: 400, height: 300 })).toEqual(area);
  });

  it("stay at the picture's own edge, and never leave it", () => {
    const all = { x: 0, y: 0, ...screen };
    expect(clean(all)).toEqual(all);
    const near = clean({ x: 3, y: 3, width: screen.width - 5, height: screen.height - 5 });
    expect([near.x >= 0, near.y >= 0, near.x + near.width <= screen.width, near.y + near.height <= screen.height]).toEqual([true, true, true, true]);
  });

  it("are found in smaller greys than the picture, two for each of the page's pixels", () => {
    expect([greysWidth({ width: 5760, height: 3600 }), greysWidth(screen), greysWidth({ width: 1170, height: 2532 }), greysWidth({ width: 800, height: 600 }), greysWidth({ width: 1, height: 1 })]).toEqual([2880, 2880, 780, 800, 1]);
    // The same screen at twice the pixels, read at half of them.
    const rough = { x: 812, y: 360, width: 800, height: 452 };
    expect(cleanEdges(rough, greys, { width: 5760, height: 3600 }, ["left"]).x).toBe(794);
  });
});

describe("a crop that cuts through something", () => {
  const through = (area: Area, sides: Side[] = ["top", "bottom", "left", "right"]) => cutsThrough(area, greys, screen, sides);
  it("is said of one that could have missed it, and only of the sides that show", () => {
    const tidy = { x: 280, y: 180, width: 400, height: 226 };
    // Between two letters of a word: the line itself runs into nothing.
    const rough = { ...tidy, width: 450 };
    expect(crossed(greys, true, 730, [180, 406])).toBe(0);
    expect([through(tidy), through(rough), through(rough, ["top", "left", "bottom"]), through(rough, ["right"])]).toEqual([false, true, false, true]);
    for (const area of [{ ...tidy, x: 320 }, { ...tidy, y: 204 }, { ...tidy, height: 185 }]) expect([through(area), through(clean(area))]).toEqual([true, false]);
  });

  it("is never said of the picture's own edge, nor of a photo", () => {
    expect(through({ x: 0, y: 0, ...screen })).toBe(false);
    let seed = 3;
    const grain = Uint8Array.from({ length: 400 * 300 }, () => (seed = (seed * 1103515245 + 12345) % 2147483648) % 256);
    expect(cutsThrough({ x: 61, y: 47, width: 200, height: 120 }, { data: grain, width: 400, height: 300 }, { width: 400, height: 300 }, ["top", "bottom", "left", "right"])).toBe(false);
  });

  it("isn't said when a side stands right beside a word and through none", () => {
    // The last pixel before a word: moving would make it nicer, and nothing is cut.
    const beside = { x: 299, y: 180, width: 381, height: 226 };
    expect([through(beside, ["left"]), crossed(greys, true, 299, [180, 406])]).toEqual([false, 0]);
  });
});
