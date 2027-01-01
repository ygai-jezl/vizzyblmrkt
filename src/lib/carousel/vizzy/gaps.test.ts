import { describe, expect, it } from "vitest";
import { leftSide, withoutFoot, wholeRows } from "./gaps";
import { px, testScreen } from "./testing";

const card = px(280, 140, 1000, 500);
const page = testScreen([{ name: "a card", kind: "card", area: card }]);

describe("where a part can be cut", () => {
  it("is its widest clear gap, for the left side of a wide one", () => {
    const left = leftSide(card, 660, page)!;
    // The gap after its first column runs from 390 to 430 of the page's pixels.
    expect(left.width / 2).toBeGreaterThan(385);
    expect(left.width / 2).toBeLessThan(435);
    expect([left.x, left.y, left.height]).toEqual([card.x, card.y, card.height]);
    // Too little room to find a gap as wide as one between two columns.
    expect(leftSide(card, 245, page)).toBeNull();
  });

  it("is after a whole row, for one that is too tall", () => {
    expect(wholeRows(card, 600, page)).toBe(card);
    const { height } = wholeRows(card, 200, page);
    expect(height / 2).toBeLessThanOrEqual(200);
    expect(height / 2).toBeGreaterThan(140);
    // Its rows are 10 tall and start every 40 from 15 down.
    const intoRow = (height / 2 - 15) % 40;
    expect(intoRow).toBeGreaterThan(10);
  });

  it("is where it ends, when nothing stands lower down", () => {
    const empty = testScreen([{ name: "a card", kind: "card", area: px(280, 140, 1000, 120) }]);
    const tall = px(280, 140, 1000, 400);
    const short = withoutFoot(tall, empty);
    expect(short.height / 2).toBeLessThan(160);
    expect(short.height / 2).toBeGreaterThan(95);
    expect(withoutFoot(px(280, 140, 1000, 120), empty).height).toBe(240);
  });

  it("keeps the last bar of a chart, which has no words on its line", () => {
    const chart = testScreen([]);
    const bars = px(280, 140, 600, 400);
    for (const y of [180, 300, 420]) for (let row = y * 2; row < (y + 30) * 2; row++) (chart.greys.data as Uint8Array).fill(40, row * chart.width + 620, row * chart.width + 1400);
    const { height } = withoutFoot(bars, chart);
    expect(height / 2).toBeGreaterThan(310);
    expect(height / 2).toBeLessThan(340);
  });
});
