import { describe, expect, it } from "vitest";
import type { Side } from "./boxes";
import { cleanEdges, cleanPlace, crossed, crossings, greysWidth, type Greys } from "./edges";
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
    expect([left(110), left(118), left(125)]).toEqual([97, 118, 125]);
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
    // Words right up to the edge of the picture are no reason to leave it.
    const full = { data: Uint8Array.from({ length: 400 * 60 }, (_, i) => (i % 400 < 10 && i % 8 < 5 && Math.floor(i / 400) % 13 < 9 ? 30 : 250)), width: 400, height: 60 };
    const wide = { x: 0, y: 0, width: 200, height: 60 };
    expect(cleanEdges(wide, full, { width: 400, height: 60 })).toEqual(wide);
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

describe("a ring's edges", () => {
  it("only move outwards, so it still goes round all it went round", () => {
    // Both sides stand in a word, nearer to the gap inside than to the one outside.
    const ring = { x: 345, y: 180, width: 360, height: 60 };
    const [tidy, inwards] = [cleanEdges(ring, greys, screen, ["left", "right"], true), clean(ring, ["left", "right"])];
    expect([inwards.x > ring.x, inwards.x + inwards.width < ring.x + ring.width]).toEqual([true, true]);
    expect([tidy.x <= ring.x, tidy.x + tidy.width >= ring.x + ring.width]).toEqual([true, true]);
  });
});

describe("a box moved as a whole", () => {
  it("goes to where its sides miss the words, and keeps its size", () => {
    // From gap to gap it is 400 across and 240 down, so there is a place for all four sides.
    let [before, after, seed] = [0, 0, 11];
    const some = (most: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % most;
    for (let i = 0; i < 100; i++) {
      const rough = { x: 200 + some(900), y: 150 + some(700), width: 400, height: 240 };
      const tidy = cleanPlace(rough, greys, screen);
      expect([tidy.width, tidy.height, Math.abs(tidy.x - rough.x) <= 32, Math.abs(tidy.y - rough.y) <= 32]).toEqual([400, 240, true, true]);
      [before, after] = [before + cuts(rough), after + cuts(tidy)];
    }
    expect([before > 80, after]).toEqual([true, 0]);
  });

  it("stays at the picture's own edge, and where no place is better", () => {
    const edge = { x: 0, y: 180, width: 345, height: 226 };
    expect(cleanPlace(edge, greys, screen)).toEqual(edge);
    let seed = 3;
    const grain = { data: Uint8Array.from({ length: 400 * 300 }, () => (seed = (seed * 1103515245 + 12345) % 2147483648) % 256), width: 400, height: 300 };
    const area = { x: 61, y: 47, width: 200, height: 120 };
    expect(cleanPlace(area, grain, { width: 400, height: 300 })).toEqual(area);
  });
});

describe("a side that runs through something", () => {
  const through = (area: Area) => crossings(area, greys, screen);
  it("is said to have a gap near when it has", () => {
    const tidy = { x: 280, y: 180, width: 400, height: 226 };
    // Between two letters of a word: the line itself runs into nothing.
    const rough = { ...tidy, width: 450 };
    expect(crossed(greys, true, 730, [180, 406])).toBe(0);
    expect([through(tidy), through(rough)]).toEqual([{}, { right: "could_miss" }]);
    for (const [area, side] of [[{ ...tidy, x: 320 }, "left"], [{ ...tidy, y: 204 }, "top"], [{ ...tidy, height: 185 }, "bottom"]] as const) expect([through(area)[side], through(clean(area))[side]]).toEqual(["could_miss", undefined]);
  });

  it("is said to have none in a photo, or in the middle of something large", () => {
    let seed = 3;
    const grain = Uint8Array.from({ length: 400 * 300 }, () => (seed = (seed * 1103515245 + 12345) % 2147483648) % 256);
    const photo = { width: 400, height: 300 };
    expect(crossings({ x: 61, y: 47, width: 200, height: 120 }, { data: grain, ...photo }, photo)).toEqual({ top: "no_gap", bottom: "no_gap", left: "no_gap", right: "no_gap" });
    // The picture's own edge cuts nothing.
    expect(crossings({ x: 0, y: 0, width: 200, height: 300 }, { data: grain, ...photo }, photo)).toEqual({ right: "no_gap" });
    expect(through({ x: 0, y: 0, ...screen })).toEqual({});
  });

  it("isn't one that stands right beside a word and through none", () => {
    // The last pixel before a word: moving would make it nicer, and nothing is cut.
    const beside = { x: 299, y: 180, width: 381, height: 226 };
    expect([through(beside), crossed(greys, true, 299, [180, 406])]).toEqual([{}, 0]);
  });
});
