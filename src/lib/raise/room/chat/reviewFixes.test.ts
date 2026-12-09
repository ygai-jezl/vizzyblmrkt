import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { checkAnswer, figuresIn, tidySentence } from "./answer";
import { declineOf } from "./declines";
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

describe("2. what code turns down, any case, wider", () => {
  it("turns these questions down", () => {
    const down = [
      "What are the terms?",
      "What's the cap?",
      "what's the cap on the safe?",
      "What is the cap on your note?",
      "how much is the company worth?",
      "What price are you raising at?",
      "What rate do you offer?",
      "What interest do you pay?",
      "What discount do I get?",
      "Any angels in the round?",
      "WHO ELSE IS INVESTING?",
      "Are there co-investors?",
      "Who is the lead?",
      "Is there a syndicate?",
      "Do I get pro rata rights?",
      "Can I see the cap table?",
      "What returns should I expect?",
      "What multiple are you targeting?",
      "What IRR do you model?",
      "Is it a SAFE?",
      "is it a safe?",
    ];
    for (const q of down) expect(declineOf(q), q).not.toBeNull();
  });

  it("never lets an answer give an amount for a raise, a round, a note, a safe or a loan, or interest and repayment", () => {
    const answers = ["Acme is raising £1m on a safe.", "The note converts at a 15% discount.", "Acme is raising $2m at $10m.", "The loan is repaid over 36 months at 9%.", "The round is $3m.", "Interest is paid monthly."];
    for (const a of answers) expect(declineOf(a), a).not.toBeNull();
    const line = "Acme is raising £1m on a safe.";
    expect(checkAnswer({ answerable: true, sentences: [{ text: line, source: "S1", quote: line }] }, { sources: [{ id: "S1", kind: "deck", slide: 9, lines: [line] }] }, "Acme")).toMatchObject({ ok: false, why: "declined" });
  });

  it("still answers questions about the room's Tax returns and Legal items, and plain business questions", () => {
    for (const q of ["Are the tax returns ready?", "Do you have tax returns in the room?", "Is the legal section ready?", "Are the legal documents ready?", "How many clinics pay for Acme today?", "Is there interest from clinics?", "Is my data safe with Acme?", "What is your churn rate?"]) {
      expect(declineOf(q), q).toBeNull();
    }
  });
});

describe("4. room questions' time to live", () => {
  it("is in the per database ttl step and its comment, as code only", () => {
    const script = readFileSync("infra/lifecycle/setup.sh", "utf8");
    const ttl = script.slice(script.indexOf("  ttl)"), script.indexOf(";;", script.indexOf("  ttl)")));
    expect(ttl).toMatch(/^ {6}ttl_on "\$db" room_questions ttlAt$/m);
    expect(script).toMatch(/^# {3}room_questions\.ttlAt {2,}\S/m);
  });

  it("keeps ttlAt out of the indexes, as the other time to live fields are", () => {
    const file = JSON.parse(readFileSync("firestore.indexes.json", "utf8")) as { fieldOverrides: Array<{ collectionGroup: string; fieldPath: string; indexes: unknown[] }> };
    expect(file.fieldOverrides.filter((o) => o.collectionGroup === "room_questions" && o.fieldPath === "ttlAt")).toEqual([{ collectionGroup: "room_questions", fieldPath: "ttlAt", indexes: [] }]);
  });
});
