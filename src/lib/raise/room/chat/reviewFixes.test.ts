import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { checkAnswer, materialsForPrompt } from "./answer";
import { answerDeclineOf, declineOf } from "./declines";
import { brandLinesOf, type PackSource } from "./pack";

/**
 * Ask the room after its independent review (PR A): each case here passed before its fix and must
 * not now. Made-up brands, people and figures only.
 */

// Round 2, B: answers are extractive. The model only picks quotes; the page shows the whole sentence
// of the brand's own line that holds each, word for word, so a negation, the order and another
// company's name all survive.
const faq = (lines: string[]): PackSource[] => [{ id: "S1", kind: "faq", lines }];
const picks = (...quotes: string[]) => ({ answerable: true, picks: quotes.map((quote) => ({ source: "S1", quote })) });

describe("B. answers are the brand's own sentences, shown as written", () => {
  it.each([
    ["We do not sell customer data.", "sell customer data"],
    ["Acme is not profitable yet.", "profitable yet"],
    ["Rival Corp charges $50 a month.", "charges $50 a month"],
    ["We grew revenue 40% last year while churn fell to 5%.", "churn fell to 5%"],
    ["We grew revenue 40% last year while churn fell to 5%.", "grew revenue 40%"],
  ])("shows %s whole for the pick %s", (line, quote) => {
    expect(checkAnswer(picks(quote), { sources: faq([line]) })).toEqual({ ok: true, parts: [{ text: line, source: { kind: "faq" } }] });
  });

  it("shows only the sentence that holds the pick, once even when picked twice, and never model text", () => {
    const line = "Acme has 12 staff. We do not sell customer data. Ask Alex for more.";
    const raw = { answerable: true, text: "Acme sells data", picks: [{ source: "S1", quote: "sell customer data", text: "Acme sells data" }, { source: "S1", quote: "do not sell" }] };
    expect(checkAnswer(raw, { sources: faq([line]) })).toEqual({ ok: true, parts: [{ text: "We do not sell customer data.", source: { kind: "faq" } }] });
  });

  it("hands off a pick that spans two sentences, isn't there, or names no material", () => {
    const line = "Acme has 12 staff. We do not sell customer data.";
    expect(checkAnswer(picks("12 staff. We do not"), { sources: faq([line]) })).toMatchObject({ ok: false, why: "ungrounded" });
    expect(checkAnswer(picks("sells customer data"), { sources: faq([line]) })).toMatchObject({ ok: false, why: "ungrounded" });
    expect(checkAnswer({ answerable: true, picks: [{ source: "S9", quote: "12 staff" }] }, { sources: faq([line]) })).toMatchObject({ ok: false, why: "ungrounded" });
    expect(checkAnswer({ answerable: false, picks: [] }, { sources: faq([line]) })).toMatchObject({ ok: false, why: "not_answerable" });
  });

  it("hands off more than 3 picks, or sentences too long to show", () => {
    const lines = ["One clinic pays.", "Two clinics pay.", "Three clinics pay.", "Four clinics pay."];
    expect(checkAnswer(picks("One clinic pays", "Two clinics pay", "Three clinics pay", "Four clinics pay"), { sources: faq(lines) })).toMatchObject({ ok: false, why: "too_long" });
    const long = `Acme ${"helps small clinics book patients ".repeat(14)}today.`;
    expect(checkAnswer(picks("helps small clinics"), { sources: faq([long]) })).toMatchObject({ ok: false, why: "too_long" });
  });

  it("never shows a sentence holding a link or an email address, and turns down raise terms", () => {
    expect(checkAnswer(picks("our pricing page"), { sources: faq(["See our pricing page at acme.example.test/pricing."]) })).toMatchObject({ ok: false, why: "ungrounded" });
    expect(checkAnswer(picks("write to us"), { sources: faq(["Please write to us at hello@acme.example.test."]) })).toMatchObject({ ok: false, why: "ungrounded" });
    expect(checkAnswer(picks("raising £1m"), { sources: faq(["Acme is raising £1m on a safe."]) })).toEqual({ ok: false, why: "declined", declineKind: "terms" });
  });
});

describe("C. brand map lines carry their meaning", () => {
  const map = {
    identity: { statement: "Acme runs bookings for small clinics.", category: "Clinic software", isNot: ["a consulting agency", "a marketplace. Or a booking agent"] },
    names: [
      { name: "clinics", kind: "audience" },
      { name: "vets", kind: "audience" },
      { name: "Bookings", kind: "product" },
      { name: "reminders", kind: "use_case" },
    ],
  } as never;

  it("builds whole sentences for each kind of line", () => {
    expect(brandLinesOf(map, "statement", "Acme")).toEqual(["Acme runs bookings for small clinics."]);
    expect(brandLinesOf(map, "category", "Acme")).toEqual(["Category: Clinic software"]);
    expect(brandLinesOf(map, "audiences", "Acme")).toEqual(["Who Acme is for: clinics, vets"]);
    expect(brandLinesOf(map, "products", "Acme")).toEqual(["Products: Bookings"]);
    expect(brandLinesOf(map, "use_cases", "Acme")).toEqual(["Used for: reminders"]);
    expect(brandLinesOf(map, "is_not", "Acme")).toEqual(["Acme is not a consulting agency", "Acme is not a marketplace. Or a booking agent"]);
  });

  it("shows an \"is not\" line only ever with its \"is not\"", () => {
    const sources: PackSource[] = [{ id: "S1", kind: "brand", brandKey: "is_not", lines: brandLinesOf(map, "is_not", "Acme") }];
    expect(checkAnswer(picks("a consulting agency"), { sources })).toEqual({ ok: true, parts: [{ text: "Acme is not a consulting agency", source: { kind: "brand" } }] });
    expect(checkAnswer(picks("Or a booking agent"), { sources })).toEqual({ ok: true, parts: [{ text: "Acme is not a marketplace. Or a booking agent", source: { kind: "brand" } }] });
    expect(materialsForPrompt({ sources })).toContain("[S1] brand: what it is not");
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
    expect(ttl).toMatch(/^ {6}ttl_on "\$db" room_counters ttlAt$/m);
    expect(script).toMatch(/^# {3}room_counters\.ttlAt {2,}\S/m);
  });

  it("keeps ttlAt out of the indexes, as the other time to live fields are", () => {
    const file = JSON.parse(readFileSync("firestore.indexes.json", "utf8")) as { fieldOverrides: Array<{ collectionGroup: string; fieldPath: string; indexes: unknown[] }> };
    expect(file.fieldOverrides.filter((o) => o.collectionGroup === "room_questions" && o.fieldPath === "ttlAt")).toEqual([{ collectionGroup: "room_questions", fieldPath: "ttlAt", indexes: [] }]);
    expect(file.fieldOverrides.filter((o) => o.collectionGroup === "room_counters" && o.fieldPath === "ttlAt")).toEqual([{ collectionGroup: "room_counters", fieldPath: "ttlAt", indexes: [] }]);
  });
});
