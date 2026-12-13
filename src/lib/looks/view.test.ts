import { describe, expect, it } from "vitest";
import { lookLinks, lookViewOf } from "./view";
import { FERNHILL, TALLYLINE, withColour } from "./testing/kits";

// What Brand › Look and get_look show: links only once a look is picked.

const ORIGIN = "https://grow.example.com";

describe("the look view", () => {
  it("lists the six looks drawn in the brand's colour, with no look and no links until one is picked", () => {
    const v = lookViewOf(FERNHILL, null, ORIGIN);
    expect(v.key).toBeNull();
    expect(v.label).toBeNull();
    expect(v.decks).toBe(false);
    expect(v.links).toBeNull();
    expect(v.choices.map((c) => [c.key, c.deck])).toEqual([["clean", true], ["bold", true], ["dark", true], ["paper", true], ["showcase", false], ["friendly", false]]);
    expect(v.choices[1]!.preview.band.ground).toBe("#2F5D46");
    expect(v.colour).toEqual({ hex: "#2F5D46", name: "Fern" });
    expect(v.fonts).toEqual({ heading: "Fraunces", body: "Inter" });
  });

  it("says the brand's look, whether decks start in it, and its links once picked", () => {
    const v = lookViewOf(FERNHILL, { look: { key: "paper" } }, ORIGIN);
    expect(v).toMatchObject({ key: "paper", label: "Paper", decks: true, links: lookLinks("ten_fernhill", ORIGIN) });
    expect(v.links).toEqual({ css: "https://grow.example.com/looks/ten_fernhill/look.css", tokens: "https://grow.example.com/looks/ten_fernhill/look.tokens.json" });
    expect(lookViewOf(FERNHILL, { look: { key: "friendly" } }, ORIGIN).decks).toBe(false);
  });

  it("reads an unknown key as no look, and a kit with no colour as the default blue", () => {
    expect(lookViewOf(TALLYLINE, { look: { key: "neon" } }, ORIGIN).key).toBeNull();
    const none = lookViewOf({ ...withColour(TALLYLINE, "#3B82F6"), brandKit: { palette: [] } as never }, null, ORIGIN);
    expect(none.colour).toBeNull();
  });
});
