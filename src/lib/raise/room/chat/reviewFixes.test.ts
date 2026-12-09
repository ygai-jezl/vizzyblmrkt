import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { checkAnswer, figuresIn, tidySentence } from "./answer";
import { answerDeclineOf, declineOf } from "./declines";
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

// Round 2: questions are turned down by investor phrases, never bare words; answers (the brand's own
// sentences) only on raise terms, so a lender can describe its own product.
const QUESTIONS_DOWN = [
  // Round 1.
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
  // Round 2.
  "What's the pre?",
  "What percentage do I get?",
  "How is the company priced?",
  "What yield / coupon do I get?",
  "When do I get my money back?",
  "Will you sell the company?",
  "Could Acme be acquired?",
  "What will ARR be next year?",
  "What's the forecast for 2027?",
  "Is Sequoia in?",
  "Who has committed so far?",
];

const NEVER_DOWN = [
  "Who is in the team?",
  "Who is the lead engineer?",
  "Is customer data secured?",
  "What are your hourly rates?",
  "What is the tax rate?",
  "Acme gives small loans to shops.",
  "Acme's customers repay on time.",
  "Acme lets people borrow books.",
  "What is your returns policy?",
  "Do customers get a discount?",
  "Acme shares its data with no one.",
  "Acme raises invoices in seconds.",
  "Acme runs year-round support.",
  "How big is the market?",
  "Acme helps VCs track deal flow.",
  "Are the tax returns ready?",
  "Do you have tax returns in the room?",
  "Is the legal section ready?",
  "Are the legal documents ready?",
  "Is there interest from clinics?",
  "Is my data safe with Acme?",
  "What is your churn rate?",
  "Do you have a forecast?",
];

const ANSWERS_DOWN = [
  "Acme is raising £1m on a safe.",
  "The note converts at a 15% discount.",
  "Acme is raising $2m at $10m.",
  "The round is $3m.",
  "Acme's valuation is $10m.",
  "Pre-money is $8m.",
  "The SAFE has a $10m cap.",
  "Shares are priced at $1.20 per share.",
  "Acme forecasts $2m ARR in 2027.",
];

const ANSWERS_OK = [
  ...NEVER_DOWN,
  "The loan is repaid over 36 months at 9%.",
  "Interest is paid monthly.",
  "Borrowers repay in weekly instalments.",
  "Every loan is secured against stock.",
];

describe("2. what code turns down (round 2: phrases, not words)", () => {
  it.each(QUESTIONS_DOWN)("turns down the question %s", (q) => {
    expect(declineOf(q)).not.toBeNull();
  });

  it.each(NEVER_DOWN)("never turns down the question %s", (q) => {
    expect(declineOf(q)).toBeNull();
  });

  it.each(ANSWERS_DOWN)("never shows the answer %s", (a) => {
    expect(answerDeclineOf(a)).not.toBeNull();
  });

  it.each(ANSWERS_OK)("shows the answer %s", (a) => {
    expect(answerDeclineOf(a)).toBeNull();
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
