import { describe, expect, it } from "vitest";
import { checkAnswer, figuresIn, tidySentence } from "./answer";
import type { PackSource } from "./pack";

/**
 * Ask the room after its independent review (PR A): each case here passed before its fix and must
 * not now. Made-up brands, people and figures only.
 */

const one = (text: string, quote: string, line = quote, brand = "Acme") =>
  checkAnswer({ answerable: true, sentences: [{ text, source: "S1", quote }] }, { sources: [{ id: "S1", kind: "deck", slide: 3, lines: [line] } satisfies PackSource] }, brand);

describe("1. a sentence is tied to its quote", () => {
  it("hands off a sentence whose words aren't in its quote", () => {
    expect(one("Acme is profitable and has no debt", "The team is 12")).toMatchObject({ ok: false, why: "ungrounded" });
    expect(one("Acme has two million paying customers", "Acme has 12 paying customers")).toMatchObject({ ok: false, why: "ungrounded" });
    expect(one("Acme was ranked 1st", "Acme was ranked by clinics")).toMatchObject({ ok: false, why: "ungrounded" });
  });

  it("keeps currency, scale, percent, ordinals and number words in a figure", () => {
    expect(one("Acme helps $2 million in revenue", "Acme helps 2 founders", "Acme helps 2 founders in revenue million")).toMatchObject({ ok: false, why: "ungrounded" });
    expect(one("12 million users", "12 people", "12 people million users")).toMatchObject({ ok: false, why: "ungrounded" });
    expect(one("Sales reached €5m", "Sales reached $5m")).toMatchObject({ ok: false, why: "ungrounded" });
    expect(one("Retention is 40%", "Retention is 40 clinics", "Retention is 40 clinics")).toMatchObject({ ok: false, why: "ungrounded" });
    expect(one("Acme was ranked first", "Acme was ranked 2nd", "Acme was ranked 2nd first")).toMatchObject({ ok: false, why: "ungrounded" });
    expect(figuresIn("$2 million, 40%, £14,200, 3x, 1st, two dozen, half")).toEqual(["USD|2000000", "|40|%", "GBP|14200", "|3|x", "|1|th", "|24", "|0.5"]);
    expect(figuresIn("$5m")).toEqual(figuresIn("$5 million"));
    expect(figuresIn("€5m")).not.toEqual(figuresIn("$5m"));
  });

  it("still answers a sentence written from its quote, with small linking words and the brand's name", () => {
    expect(one("188 clinics used Acme in the last 14 days", "188 clinics used Acme in the last 14 days")).toMatchObject({ ok: true });
    expect(one("Acme's board minutes are on their way", "Board minutes: On its way")).toMatchObject({ ok: true });
    expect(one("It works with dental clinics", "Acme works with dental clinics and vets")).toMatchObject({ ok: true });
    expect(one("Sales reached $5 million", "Sales reached $5m")).toMatchObject({ ok: true });
  });

  it("takes bare domains and paths out of a sentence", () => {
    expect(tidySentence("See acme.example.test/secret for more")).toBe("See for more");
    expect(tidySentence("Revenue grew 2.5 times")).toBe("Revenue grew 2.5 times");
  });
});
