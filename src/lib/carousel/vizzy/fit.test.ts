import { describe, expect, it } from "vitest";
import type { SlideFont } from "../draw/fonts";
import { layOut, type SlideBrand } from "../layout";
import { lookFor } from "../look";
import { SLIDE_SIZE, type Area, type CarouselSlide } from "../types";
import type { Screen } from "./crops";
import { fitted } from "./fit";
import { px, testScreen } from "./testing";

const font: SlideFont = { ascent: 0.9, descent: 0.3, width: (text, size) => size * 0.5 * text.length, paths: () => [], missing: () => [] };
const colors = { palette: [{ hex: "#101014" }, { hex: "#ffffff" }], accent: "#e4572e" };
const brand: SlideBrand = { name: "Crumbwick", language: "en", fonts: { title: font, figure: font, headline: font, name: font, body: font, caption: font }, looks: { dark: lookFor(colors, "dark"), light: lookFor(colors, "light") }, logos: { dark: null, light: null } };
const [table, chart] = [px(280, 100, 620, 600), px(280, 100, 560, 230)];
const screens = new Map<string, Screen>([["orders", testScreen([{ name: "the orders", kind: "table", area: table }])], ["sales", testScreen([{ name: "sales by day", kind: "chart", area: chart }])]]);
type Screens = Extract<CarouselSlide, { kind: "screens" }>;
const slide = (...cuts: { picture: string; area: Area; ring?: Area }[]): Screens => ({ id: "s", kind: "screens", headline: "Every order in one place.", line: "From your phone.", cuts });
const place = { number: 2, of: 5 };
const drawn = (each: CarouselSlide) => layOut(each, place, brand, new Map([...screens].map(([id, { width, height, density }]) => [id, { image: new Uint8Array(), width, height, density }]))).slide.marks.flatMap((mark) => (mark.kind === "picture" && mark.cut ? [{ top: mark.y, height: mark.height, bottom: mark.y + mark.height }] : []));
const fit = (each: Screens) => fitted(each, place, brand, screens) as Screens;

describe("a slide of screens too tall for it", () => {
  it("has the tallest cut short after a whole row, so that the one under it shows whole", () => {
    const before = slide({ picture: "orders", area: table }, { picture: "sales", area: chart });
    expect(drawn(before)[1]!.bottom).toBeGreaterThan(SLIDE_SIZE.height);
    const after = fit(before);
    expect(after.cuts[1]!.area).toEqual(chart);
    expect(after.cuts[0]!.area).toMatchObject({ x: table.x, y: table.y, width: table.width });
    expect(after.cuts[0]!.area.height).toBeLessThan(table.height * 0.8);
    expect(drawn(after)[1]!.bottom).toBeLessThanOrEqual(SLIDE_SIZE.height);
  });

  it("has two tall ones share the room", () => {
    const [one, two] = fit(slide({ picture: "orders", area: table }, { picture: "orders", area: { ...table, height: table.height - 40 } })).cuts;
    expect(Math.abs(one!.area.height - two!.area.height)).toBeLessThan(table.height * 0.2);
  });

  it("never shows half a chart: one with no room beside another picture has the slide to itself", () => {
    const sales = px(280, 100, 620, 560);
    const busy = new Map([...screens, ["busy", testScreen([{ name: "sales by day", kind: "chart", area: sales }])]]);
    const both = slide({ picture: "busy", area: sales }, { picture: "orders", area: table });
    expect((fitted(both, place, brand, busy) as Screens).cuts).toEqual([{ picture: "busy", area: sales }]);
    const flow = new Map([...screens, ["busy", testScreen([{ name: "the journey", kind: "diagram", area: sales }])]]);
    expect((fitted(both, place, brand, flow) as Screens).cuts).toEqual([{ picture: "busy", area: sales }]);
    // Beside a picture somebody put there, both stay.
    expect((fitted(both, place, brand, busy, [both.cuts[1]!]) as Screens).cuts).toHaveLength(2);
    const tall = slide({ picture: "busy", area: { ...sales, height: 1700 } });
    expect((fitted(tall, place, brand, busy) as Screens).cuts).toHaveLength(1);
  });

  it("makes a chart too tall for the slide smaller, so that its foot shows too", () => {
    for (const [width, height] of [[400, 560], [300, 500], [620, 640], [620, 780]] as const) {
      const area = px(280, 100, width, height);
      const busy = new Map([["busy", testScreen([{ name: "sales by day", kind: "chart", area }])]]);
      const made = fitted({ ...slide({ picture: "busy", area }), headline: "Every loaf you sold this week, and the day you sold it on." }, place, brand, busy);
      expect((made as Screens).cuts[0]!.area).toEqual(area);
      const [mark] = layOut(made, place, brand, new Map([...busy].map(([id, { width: w, height: h, density }]) => [id, { image: new Uint8Array(), width: w, height: h, density }]))).slide.marks.filter(({ kind }) => kind === "picture") as { y: number; height: number }[];
      expect(mark!.y + mark!.height, `${width}x${height}`).toBeLessThanOrEqual(SLIDE_SIZE.height);
    }
  });

  it("takes what was said of both pictures off with the one that had no room", () => {
    const sales = px(280, 100, 620, 560);
    const busy = new Map([...screens, ["busy", testScreen([{ name: "sales by day", kind: "chart", area: sales }])]]);
    const both = { ...slide({ picture: "busy", area: sales }, { picture: "orders", area: table }), alt: "Sales by day, and under them the orders." };
    const made = fitted(both, place, brand, busy) as Screens;
    expect([made.cuts.length, made.alt]).toEqual([1, undefined]);
  });

  it("leaves out a ring too low to show, rather than what was chosen above it", () => {
    const tall = { ...table, height: 1500 };
    const cover = (ring: Area): CarouselSlide => ({ id: "c", kind: "cover", headline: "Your bread", cut: { picture: "orders", area: tall, ring } });
    const ringOf = (each: CarouselSlide) => (fitted(each, place, brand, screens) as Extract<CarouselSlide, { kind: "cover" }>).cut!.ring;
    const [high, low] = [{ ...tall, y: tall.y + 20, height: 60 }, { ...tall, y: tall.y + 1400, height: 60 }];
    expect([ringOf(cover(high)), ringOf(cover(low))]).toEqual([high, undefined]);
    expect(fit(slide({ picture: "orders", area: tall, ring: low })).cuts[0]).toEqual({ picture: "orders", area: tall, ring: undefined });
  });

  it("is never cut through its ring, and one that fits stays as it is", () => {
    const ring = { ...table, y: table.y + table.height - 80, height: 60 };
    expect(fit(slide({ picture: "orders", area: table, ring }, { picture: "sales", area: chart })).cuts[0]!.area).toEqual(table);
    const fits = slide({ picture: "sales", area: chart });
    expect(fit(fits)).toEqual(fits);
    const cover = { id: "c", kind: "cover", headline: "Your bread", cut: { picture: "orders", area: table } } as const;
    expect(fitted(cover, place, brand, screens)).toBe(cover);
  });
});
