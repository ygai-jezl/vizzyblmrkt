import { describe, expect, it } from "vitest";
import type { CarouselSlide, Cut } from "../types";
import { besides, withCuts } from "./put";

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
});
