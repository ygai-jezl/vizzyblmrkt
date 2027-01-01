import { describe, expect, it } from "vitest";
import { boxBetween, fitBox, heldByAll, middleOf, moveBox, pullBox, shared, type Side } from "./boxes";

const whole = { width: 1000, height: 600 };
const box = { x: 100, y: 200, width: 300, height: 100 };

describe("a box on a picture", () => {
  it("moves in whole pixels, and stops at the picture's edges as large as it was", () => {
    expect(moveBox(box, 10.4, -20.6, whole)).toEqual({ ...box, x: 110, y: 179 });
    expect(moveBox(box, -999, 999, whole)).toEqual({ ...box, x: 0, y: 500 });
    expect(moveBox(box, 999, -999, whole)).toEqual({ ...box, x: 700, y: 0 });
  });

  it("has sides that move alone or two at a time", () => {
    expect(pullBox(box, ["left"], 50, 999, whole)).toEqual({ ...box, x: 150, width: 250 });
    expect(pullBox(box, ["right"], 50, 999, whole)).toEqual({ ...box, width: 350 });
    expect(pullBox(box, ["top"], 999, 50, whole)).toEqual({ ...box, y: 250, height: 50 });
    expect(pullBox(box, ["bottom"], 999, 50, whole)).toEqual({ ...box, height: 150 });
    expect(pullBox(box, ["top", "left"], -10, -20, whole)).toEqual({ x: 90, y: 180, width: 310, height: 120 });
  });

  it("never turns inside out, gets too small or leaves the picture", () => {
    for (const sides of [["left"], ["right"], ["top"], ["bottom"], ["top", "left"], ["top", "right"], ["bottom", "left"], ["bottom", "right"]] as Side[][]) {
      for (const [dx, dy] of [[5000, 5000], [-5000, -5000], [5000, -5000], [-5000, 5000]] as const) {
        const { x, y, width, height } = pullBox(box, sides, dx, dy, whole, 24);
        expect([x >= 0, y >= 0, x + width <= 1000, y + height <= 600, width >= 24, height >= 24], sides.join()).toEqual(Array(6).fill(true));
      }
    }
  });

  it("is drawn from any corner to the one across, and stays on the picture", () => {
    const wanted = { x: 10, y: 20, width: 90, height: 60 };
    for (const [a, b] of [[[10, 20], [100, 80]], [[100, 80], [10, 20]], [[100, 20], [10, 80]]] as const) expect(boxBetween({ x: a[0], y: a[1] }, { x: b[0], y: b[1] }, whole)).toEqual(wanted);
    expect(boxBetween({ x: 900, y: 500 }, { x: 2000, y: -40 }, whole)).toEqual({ x: 900, y: 0, width: 100, height: 500 });
  });

  it("moves into another box before it gets smaller", () => {
    expect(fitBox({ x: 0, y: 0, width: 50, height: 50 }, box)).toEqual({ x: 100, y: 200, width: 50, height: 50 });
    expect(fitBox({ x: 900, y: 590, width: 50, height: 500 }, box)).toEqual({ x: 350, y: 200, width: 50, height: 100 });
    expect(fitBox({ x: 150, y: 220, width: 50, height: 50 }, box)).toEqual({ x: 150, y: 220, width: 50, height: 50 });
  });

  it("starts in the middle", () => {
    expect(middleOf(box, { width: 0.4, height: 0.3 })).toEqual({ x: 190, y: 235, width: 120, height: 30 });
    expect(middleOf({ x: 5, y: 5, width: 1, height: 1 }, { width: 0.1, height: 0.1 })).toEqual({ x: 5, y: 5, width: 1, height: 1 });
  });
});

it("boxes share what is in both, and a place two of them hold counts once", () => {
  expect(shared(box, { x: 350, y: 250, width: 500, height: 500 })).toEqual({ x: 350, y: 250, width: 50, height: 50 });
  expect(shared(box, { ...box, x: 400 })).toBeNull();
  expect(heldByAll(box, [])).toBe(0);
  expect(heldByAll(box, [{ ...box, width: 150 }, { ...box, x: 200, width: 100 }])).toBeCloseTo(200 / 300);
  expect(heldByAll(box, [box, { ...box, width: 20 }])).toBe(1);
  // Two corners, apart in both ways.
  expect(heldByAll(box, [{ x: 0, y: 0, width: 130, height: 250 }, { x: 370, y: 250, width: 900, height: 900 }])).toBeCloseTo((30 * 50 + 30 * 50) / (300 * 100));
});
