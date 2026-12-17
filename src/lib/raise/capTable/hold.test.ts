import { describe, expect, it } from "vitest";
import { capHoldsIn, couldHoldCapFigure } from "./match";

// The hold's own match (capHoldsIn): deliberately lenient, since a hold costs an answer only its
// place in brand search. A number the cap table gave, at the precision shown, with any currency or
// none, and a count at any size from two significant digits. Every figure is made up.

describe("the hold's match", () => {
  it("holds a money figure the cap table gave, written with any currency or none", () => {
    const post = [12_400_000];
    for (const f of ["CHF 12,400,000", "12,400,000 CHF", "CHF 12'400'000", "12.4 million francs", "CHF 12.4M", "$12,400,000", "12,400,000", "12 400 000 €", "12.400.000 CHF", "₹1,24,00,000", "USD12,400,000", "twelve million four hundred thousand"]) {
      expect(capHoldsIn(`Post money ${f}.`, post), f).toBe(true);
    }
    // At the precision shown: "$12M" is 12,400,000 to the nearest million.
    expect(capHoldsIn("Post money $12M.", post)).toBe(true);
    for (const f of ["12,500,000", "$12.5M", "12,400,001", "1,240%", "12.4x", "$1M"]) expect(capHoldsIn(`Post money ${f}.`, post), f).toBe(false);
  });

  it("holds a count at any size from two significant digits", () => {
    const small = [7_450, 6_000, 2_500, 950, 420, 2];
    expect(capHoldsIn("We have 7,450 shares fully diluted.", small)).toBe(true);
    expect(capHoldsIn("Founders hold 6,000 shares of common and investors 2,500 preferred.", small)).toBe(true);
    expect(capHoldsIn("The pool reserves 950 shares.", small)).toBe(true);
    expect(capHoldsIn("420 are left.", small)).toBe(true);
    // One significant digit never holds: "2" SAFEs isn't "2 founders".
    expect(capHoldsIn("We are 2 founders.", small)).toBe(false);
    expect(capHoldsIn("We have 7,451 users.", small)).toBe(false);
  });

  it("holds a price per share, and never a figure inside a longer one", () => {
    expect(capHoldsIn("Our 409A is 21 cents a share.", [0.21])).toBe(true);
    expect(capHoldsIn("Our 409A is $0.21.", [0.21])).toBe(true);
    expect(capHoldsIn("We are worth 1,500,000,000.", [1_500_000])).toBe(false);
    expect(capHoldsIn("Order 31,500,000.", [1_500_000])).toBe(false);
  });

  it("could hold any figure of two significant digits while the cap table can't be read, but never a year, a percentage or a multiple", () => {
    for (const f of ["We have 7,450 shares.", "Pool: 950.", "19,850,000 post money.", "CHF 12.4M.", "We raised $2.5M."]) expect(couldHoldCapFigure(f), f).toBe(true);
    for (const f of ["We are 3 founders.", "Founded in 2019.", "We grew 40% a month.", "3x in a year.", "We raised $2M.", "We serve cafés."]) expect(couldHoldCapFigure(f), f).toBe(false);
  });
});
