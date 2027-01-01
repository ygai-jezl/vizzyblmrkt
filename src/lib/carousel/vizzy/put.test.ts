import { describe, expect, it } from "vitest";
import type { CarouselSlide, Cut } from "../types";
import { OFF_WORDS as W } from "../words";
import { besides, offOf, withCuts } from "./put";

const cut = (picture: string, width = 100, more: Partial<Cut> = {}): Cut => ({ picture, area: { x: 0, y: 0, width, height: 50 }, ...more });
const screens = (cuts: Cut[], alt?: string): CarouselSlide => ({ id: "s", kind: "screens", headline: "Orders", cuts, ...(alt ? { alt } : {}) });

describe("putting what Vizzy chose on a slide", () => {
  it("leaves where a picture stands and how it fades to the person", () => {
    const now = withCuts(screens([cut("a", 100, { side: "left", fade: true, ring: { x: 1, y: 1, width: 5, height: 5 } })]), [cut("a", 80), cut("b", 60)]);
    expect(now).toMatchObject({ cuts: [{ ...cut("a", 80), side: "left", fade: true }, cut("b", 60)] });
    expect(now).not.toHaveProperty("cuts.0.ring");
  });

  it("keeps what was said of its pictures while they are the same ones", () => {
    const slide = screens([cut("a")], "Today's orders");
    expect(withCuts(slide, [cut("a", 80)])).toMatchObject({ alt: "Today's orders" });
    expect(withCuts(slide, [cut("b")])).toMatchObject({ alt: undefined, cuts: [cut("b")] });
  });

  it("gives each picture the place it had, with the others that stay beside it while there is room", () => {
    const before = [cut("badge"), cut("a"), cut("gone")];
    const stays = ({ picture }: Cut) => picture === "badge";
    expect(besides(before, [cut("a", 80)], stays)).toEqual([cut("badge"), cut("a", 80)]);
    expect(besides(before, [cut("b"), cut("a", 80)], stays)).toEqual([cut("badge"), cut("a", 80), cut("b")]);
    expect(besides([cut("x"), cut("y"), cut("z")], [cut("b")], () => true)).toEqual([cut("x"), cut("y"), cut("b")]);
  });

  it("tells two parts of one picture apart by where they are", () => {
    const right = (width: number, more: Partial<Cut> = {}): Cut => ({ picture: "a", area: { x: 500, y: 0, width, height: 50 }, ...more });
    const before = [cut("a", 100, { side: "left" }), right(100, { side: "right", fade: true })];
    expect(withCuts(screens(before), [right(80), cut("a", 90)])).toMatchObject({ cuts: [right(80, { side: "right", fade: true }), cut("a", 90, { side: "left" })] });
    expect(besides(before, [right(80)], () => true)).toEqual([right(80)]);
  });
});

describe("what a slide had and hasn't any more", () => {
  const titles: Record<string, string> = { a: "The orders", b: "The ovens" };
  const off = (before: CarouselSlide, after: CarouselSlide, what: "words" | "picture" = "picture") => offOf(before, after, what, (id) => titles[id]);
  const ring = { x: 1, y: 1, width: 5, height: 5 };

  it("is a picture, a second part of one, a ring or the phone round it", () => {
    expect(off(screens([cut("a"), cut("b")]), screens([cut("a", 80)]))).toEqual(["The ovens"]);
    expect(off(screens([cut("a"), cut("a", 20)]), screens([cut("a", 80)]))).toEqual([W.part("The orders")]);
    expect(off(screens([cut("a", 100, { ring }), cut("badge")]), screens([cut("a", 80)]))).toEqual([W.ring("The orders"), W.picture]);
    expect(off({ id: "s", kind: "phone", headline: "Orders", cut: cut("a") }, screens([cut("a", 80)]))).toEqual([W.phone]);
    expect(off(screens([cut("a", 100, { ring })]), screens([cut("a", 80, { ring })]))).toEqual([]);
  });

  it("is a line or points when its words were asked about, and not what only reads another way", () => {
    const words = (line: string | undefined, ...points: string[]): CarouselSlide => ({ id: "w", kind: "words", headline: "How", line, points });
    expect(off(words("Slowly", "Flour", "Water", " "), words(undefined, "Flour"), "words")).toEqual([W.line, W.points(1)]);
    expect(off(words("Slowly", "Flour"), words("Slower", "Rye", "Salt"), "words")).toEqual([]);
    const numbers = (...values: string[]): CarouselSlide => ({ id: "n", kind: "numbers", title: "Day 1", figures: values.map((value) => ({ value, label: "" })) });
    expect(off(numbers("1", "2", "3"), numbers("1"), "words")).toEqual([W.figures(2)]);
    expect(off({ id: "c", kind: "close", headline: "Come by", ask: "Order" }, { id: "c", kind: "close", headline: "Come by" }, "words")).toEqual([W.ask]);
  });
});
