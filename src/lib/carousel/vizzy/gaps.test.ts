import { describe, expect, it } from "vitest";
import { densityOf } from "../crop";
import { cutsWords, leftSide, rightSide, roughSide, wholeLines, wholeRows, withoutFoot, withoutMargins, withRoom } from "./gaps";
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

  it("is after a whole row of a card in another shade than the page beside it", () => {
    const soft = testScreen([{ name: "a card", kind: "card", area: card }]);
    // The page is light grey, and its card white in the middle of it.
    const { data, width } = soft.greys as unknown as { data: Uint8Array; width: number };
    const part = px(200, 100, 1160, 600);
    for (let row = part.y; row < part.y + part.height; row++) for (let at = part.x; at < part.x + part.width; at++) if (at < card.x || at >= card.x + card.width || row < card.y || row >= card.y + card.height) data[row * width + at] = 228;
    const height = wholeRows(part, 300, soft).height / 2;
    expect([height > 200, height <= 300]).toEqual([true, true]);
    expect((height - 40 - 15) % 40).toBeGreaterThan(10);
  });

  it("is the far end of a row, when more than one small thing stands there", () => {
    const row = px(280, 140, 900, 60);
    const at = (...words: [number, number][]) => {
      const screen = testScreen([]);
      const { data, width } = screen.greys as unknown as { data: Uint8Array; width: number };
      for (const [from, to] of words) for (let y = 2 * 160; y < 2 * 172; y++) for (let x = 2 * from; x < 2 * to; x++) if (x % 16 < 8) data[y * width + x] = 40;
      return screen;
    };
    const buttons = rightSide(row, 660, at([290, 800], [1000, 1060], [1080, 1170]))!;
    expect(buttons.x + buttons.width).toBe(row.x + row.width);
    expect([buttons.x / 2 > 800, buttons.x / 2 <= 986]).toEqual([true, true]);
    // Of a tall part only the row they're in.
    const tall = rightSide({ ...row, y: 2 * 100, height: 2 * 300 }, 660, at([290, 800], [1000, 1060], [1080, 1170]))!;
    expect([tall.y / 2, tall.height / 2]).toEqual([146, 40]);
    // One number, or no gap before it.
    expect(rightSide(row, 660, at([290, 800], [1140, 1170]))).toBeNull();
    expect(rightSide(row, 660, at([290, 1170]))).toBeNull();
  });

  it("is where the fewest lines go on, when one goes all the way across", () => {
    const list = testScreen([]);
    const { data, width } = list.greys as unknown as { data: Uint8Array; width: number };
    // Four short lines, and a long one with no space in it.
    for (const [y, end] of [[420, 600], [440, 640], [460, 1200], [480, 560], [500, 620]] as const) for (let row = 2 * y; row < 2 * (y + 8); row++) data.fill(40, row * width + 2 * 210, row * width + 2 * end);
    const part = px(200, 410, 1040, 120);
    expect(leftSide(part, 660, list)).toBeNull();
    const rough = roughSide(part, 660, list).width / 2;
    expect([rough > 440, rough <= 660]).toEqual([true, true]);
  });

  it("is where no line of words goes on, a little to either side", () => {
    // One line of words 5 apart, from 210 to `end`, as on a page of 1440.
    const line = (end: number) => {
      const screen = testScreen([]);
      const { data, width } = screen.greys as unknown as { data: Uint8Array; width: number };
      for (let y = 2 * 440; y < 2 * 450; y++) for (let x = 2 * 210; x < 2 * end; x++) if (x % 60 < 50) data[y * width + x] = 40;
      return screen;
    };
    const part = px(200, 400, 400, 100);
    const ends = (end: number, most = 660) => wholeLines(part, most, line(end)).width / 2;
    expect([cutsWords(part, line(700)), cutsWords(part, line(580))]).toEqual([true, false]);
    expect(ends(700)).toBeGreaterThan(490);
    expect(ends(700)).toBeLessThan(520);
    // No room to grow, or too far to go.
    expect([ends(700, 450), ends(1200), ends(580)]).toEqual([400, 400, 400]);
    // The side of a card isn't a word, however near.
    const card = testScreen([{ name: "a card", kind: "chart", area: px(300, 300, 300, 400) }]);
    (card.greys.data as Uint8Array).forEach((grey, i, all) => grey === 225 && (all[i] = 60));
    expect(cutsWords({ ...px(200, 250, 400, 500), width: 799 }, card)).toBe(false);
  });

  it("is where it ends, when nothing stands lower down", () => {
    const empty = testScreen([{ name: "a card", kind: "card", area: px(280, 140, 1000, 120) }]);
    const tall = px(280, 140, 1000, 400);
    const short = withoutFoot(tall, empty);
    expect(short.height / 2).toBeLessThan(160);
    expect(short.height / 2).toBeGreaterThan(95);
    expect(withoutFoot(px(280, 140, 1000, 120), empty).height).toBe(240);
  });

  it("starts a little before the card in it, and never cuts the edge off a card whose words stand far in", () => {
    const canvas = testScreen([]);
    const { data, width } = canvas.greys as unknown as { data: Uint8Array; width: number };
    const fill = ({ x, y, width: wide, height }: ReturnType<typeof px>, grey: number) => {
      for (let row = y; row < y + height; row++) data.fill(grey, row * width + x, row * width + x + wide);
    };
    // A light grey page on a white canvas, its words in the middle of it.
    const soft = px(420, 200, 500, 300);
    fill(soft, 232);
    fill(px(520, 300, 300, 20), 40);
    expect(withoutMargins(px(280, 140, 640, 360), canvas)).toEqual(px(406, 186, 514, 314));
    const own = px(416, 196, 508, 308);
    expect(withoutMargins(own, canvas)).toBe(own);
    // Nothing at all, and words without a card.
    expect(withoutMargins(px(0, 600, 640, 200), canvas)).toEqual(px(0, 600, 640, 200));
    fill(px(200, 700, 300, 20), 40);
    expect(withoutMargins(px(0, 600, 640, 200), canvas)).toEqual(px(0, 600, 640, 200));
  });

  it("has room round words that start at its edge, as far as the picture is empty there", () => {
    const words = testScreen([]);
    const ink = ({ x, y, width, height }: ReturnType<typeof px>) => {
      for (let row = y; row < y + height; row++) (words.greys.data as Uint8Array).fill(40, row * words.width + x, row * words.width + x + width);
    };
    const title = px(400, 100, 300, 40);
    ink(title);
    // Something else, 8 to its right.
    ink(px(708, 100, 50, 40));
    const roomy = withRoom(title, words);
    expect(roomy).toEqual(px(386, 86, 322, 68));
    // Words with room round them already.
    const own = px(270, 130, 1020, 140);
    const card = testScreen([{ name: "a card", kind: "card", area: px(280, 140, 1000, 120) }]);
    expect(withRoom(own, card)).toEqual(own);
    expect(withRoom(px(0, 0, 1440, 900), card)).toEqual(px(0, 0, 1440, 900));
  });

  it("stays inside a picture whose greys are smaller than it is", () => {
    // A phone's screen at 3 pixels to one of the page's, seen in 2.
    const size = { width: 1170, height: 2532 };
    const greys = { data: new Uint8Array(780 * 1688).fill(255), width: 780, height: 1688 };
    for (let at = 0; at < 60; at++) {
      const area = withRoom({ x: at, y: at, width: 600, height: 300 }, { greys, ...size, density: densityOf(size) });
      const far = withRoom({ x: size.width - 600 - at, y: size.height - 300 - at, width: 600, height: 300 }, { greys, ...size, density: densityOf(size) });
      for (const { x, y, width, height } of [area, far]) expect([x >= 0, y >= 0, x + width <= size.width, y + height <= size.height, Number.isInteger(x + y + width + height)], String(at)).toEqual([true, true, true, true, true]);
    }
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
