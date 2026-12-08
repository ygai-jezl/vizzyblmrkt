import { describe, expect, it } from "vitest";
import { deckSentValue, parseDeckSent } from "./deckSent";

describe("Deck sent values", () => {
  it("say the deck, version and look in words, and read back the id, version and look", () => {
    const v = deckSentValue({ title: "Acme seed deck for Meadow Seed Fund", n: 2, lookLabel: "Clean", docId: "rd_abcdefghijkl" });
    expect(v).toBe("Acme seed deck for Meadow Seed Fund, version 2, Clean look (rd_abcdefghijkl)");
    expect(parseDeckSent(v)).toEqual({ docId: "rd_abcdefghijkl", n: 2, look: "Clean" });
  });

  it("read a title with commas, and nothing from a value typed some other way", () => {
    expect(parseDeckSent(deckSentValue({ title: "Seed, v2, for Meadow", n: 12, lookLabel: "Clean", docId: "rd_000000000001" }))).toEqual({ docId: "rd_000000000001", n: 12, look: "Clean" });
    // A title that itself says ", version 3," or "Bold look (": the end of the value wins.
    expect(parseDeckSent(deckSentValue({ title: "Seed deck, version 3, short", n: 5, lookLabel: "Clean", docId: "rd_000000000001" }))).toEqual({ docId: "rd_000000000001", n: 5, look: "Clean" });
    expect(parseDeckSent(deckSentValue({ title: "Acme, Bold look (draft)", n: 2, lookLabel: "Clean", docId: "rd_000000000001" }))).toEqual({ docId: "rd_000000000001", n: 2, look: "Clean" });
    expect(parseDeckSent("the seed deck")).toBeNull();
    expect(parseDeckSent("Deck, version 0, Clean look (rd_abcdefghijkl)")).toBeNull();
    expect(parseDeckSent(null)).toBeNull();
  });
});
