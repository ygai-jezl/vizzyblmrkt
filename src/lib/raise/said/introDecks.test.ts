import { describe, expect, it } from "vitest";
import { deckBeside, introDecks } from "./introDecks";

/** Which decks an intro can go with, and which a kept draft goes with. Made-up funds. */

const made = (id: string, fund?: string, audience: "investor" | "lender" = "investor") => ({ id, title: id, version: 1, audience, ...(fund ? { fund } : {}) });

describe("the decks for someone", () => {
  it("are their fund's own first, then the main decks, then other funds', and never a lender's", () => {
    const docs = [made("teal", "Teal Ventures"), made("main"), made("bank", undefined, "lender"), made("second"), made("meadow", "Meadow Seed Fund")];
    expect(introDecks(docs, "meadow seed fund").map((d) => d.id)).toEqual(["meadow", "main", "second", "teal"]);
    expect(introDecks(docs, null).map((d) => d.id)).toEqual(["main", "second", "teal", "meadow"]);
  });
});

describe("the deck a kept draft goes with", () => {
  const [main, second, theirs, other] = [{ id: "a", fund: null }, { id: "b", fund: null }, { id: "c", fund: "Meadow Seed Fund" }, { id: "d", fund: "Teal Ventures" }];
  it("is their fund's own, else the one it was written from, else the first", () => {
    expect(deckBeside([theirs, main, second], "meadow seed fund", "b")).toBe(theirs);
    expect(deckBeside([main, second, other], "Meadow Seed Fund", "b")).toBe(second);
    expect(deckBeside([main, second], null, "gone")).toBe(main);
    expect(deckBeside([], null, "b")).toBeNull();
  });
});
