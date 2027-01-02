import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IdeaStepsCard } from "@/components/admin/ideas/IdeaSteps";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { MEANINGS, numberKeys } from "@/lib/metrics/meanings";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { agentIdeas } from "./agentView";
import { SIGNALS_WORDS } from "./signalWords";
import { ideaSignals } from "./signalsView";
import { loadIdeaProgress } from "./steps";
import { AFTER, BISCUITS, buys, joins, MADE, seedIdea, seedShop, THIMBLE } from "./testing/thimble";

// What Vizzy and coding agents read of what happened after people joined: the card's own numbers, each
// with what it means, and never who. Thimble Dog Bakery is made up, and counted by hand.

const QUESTIONS = [
  { id: "q_aaaaaaaa", question_value: "What would you pay for a box?", optional: true, ask: "price", currency: "GBP", answer_value: ["£10", "£12", "£15"], amounts: [1000, 1200, 1500] },
  { id: "q_bbbbbbbb", question_value: "Why can't your dog eat meat?", optional: true, answer_value: null },
];
const said = (price: string, amount: number, why?: string) => ({
  answers: [
    { question_id: "q_aaaaaaaa", question_value: QUESTIONS[0]!.question_value, answer_value: price, amount, currency: "GBP" },
    ...(why ? [{ question_id: "q_bbbbbbbb", question_value: QUESTIONS[1]!.question_value, answer_value: why }] : []),
  ],
});
const COUNTS = [{ id: "ic_aaaaaaaa", what: "Saturday market", n: 14, of: "boxes", on: "2027-02-13", at: AFTER, by: "usr_wren" }];

let db: FakeFirestore;
let n = 0;
/** An idea of its own each time, as the numbers are kept for a minute. */
const biscuits = (over: Record<string, unknown> = {}) => seedIdea(db, `dog-biscuits-${++n}`, { questions: QUESTIONS, idea: { status: "testing", offer: BISCUITS, counts: COUNTS }, ...over });

beforeEach(() => {
  for (const key of ["LAUNCH_IDEAS_ENABLED", "IDEA_OFFER_ENABLED", "IDEA_SIGNALS_ENABLED"]) vi.stubEnv(key, "true");
  vi.useFakeTimers({ now: new Date(AFTER), toFake: ["Date"] });
  db = new FakeFirestore();
  seedShop(db);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("one idea's numbers, for an agent", () => {
  it("are the card's, each with what it means", async () => {
    const c = biscuits();
    joins(db, "ash", said("£12", 1200, "Her kidneys, says Dr Finch"), c.id);
    joins(db, "bea", said("£10", 1000), c.id);
    joins(db, "cal", {}, c.id);
    joins(db, "dev", { verified: false, status: "unverified" }, c.id);
    buys(db, "ash", 2);
    buys(db, "fay", 1);
    const view = (await ideaSignals(THIMBLE, c, db))!;
    expect(view).toEqual({
      waitlist: { ideaWaitlisted: 4, ideaVerified: 3 },
      steps: [
        { step: "Ordered", stepPeople: 2, stepFromWaitlist: 1, counts: "Biscuits ordered, from Thimble shop", ofThoseBefore: "25% of waitlisted" },
        { step: "Ordered again", stepPeople: 1, stepFromWaitlist: 1, counts: "Biscuits ordered twice or more, from Thimble shop", ofThoseBefore: "100% of ordered" },
      ],
      aYes: { yesWanted: 30, step: "Ordered", soFar: "2 so far: 1 from your waitlist and 1 who found you another way." },
      countedFrom: "Counted from 1 Feb, when you made this idea.",
      answers: {
        answeredPeople: 2,
        questions: [
          { question: "What would you pay for a box?", answeredPeople: 2, choices: [{ choice: "£10", pickedPeople: 1 }, { choice: "£12", pickedPeople: 1 }, { choice: "£15", pickedPeople: 0 }], pickedThePrice: "1 of 2 picked your £12 or more." },
          { question: "Why can't your dog eat meat?", answeredPeople: 1, inTheirOwnWords: SIGNALS_WORDS.ownWords },
        ],
      },
      typedByHand: ["Saturday market, 13 Feb: 14 boxes"],
      typedByHandUse: SIGNALS_WORDS.typedUse,
      use: SIGNALS_WORDS.use,
      meanings: expect.any(Object),
    });
    const keys = [...numberKeys({ ...view, meanings: null })];
    expect(Object.keys(view.meanings as object).sort()).toEqual(keys.sort());

    // The same figures and sentences as somebody sees on the Overview.
    const card = renderToStaticMarkup(createElement(IdeaStepsCard, { progress: (await loadIdeaProgress(THIMBLE, c, { db }))!, below: "" })).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    for (const s of view.steps as Array<Record<string, string>>) expect(card).toContain(`${s.step} ${s.stepFromWaitlist} ${s.ofThoseBefore}`);
    expect(card).toContain((view.aYes as { soFar: string }).soFar);
    // Never who, never their own words, and never who typed a count.
    expect(JSON.stringify(view)).not.toMatch(/example\.com|ash|Finch|kidney|usr_/);
  });

  it("say why a step isn't counted, and never nought", async () => {
    const c = biscuits({ questions: [], idea: { offer: { ...BISCUITS, then: [...BISCUITS.then, { id: "st_cccccccc", label: "Told a friend" }] } } });
    const view = (await ideaSignals(THIMBLE, c, db))!;
    expect(view).toMatchObject({
      steps: [
        { stepPeople: null, stepFromWaitlist: null, notCounted: "Thimble shop hasn't sent “Biscuits ordered” yet." },
        { stepPeople: null },
        { step: "Told a friend", stepPeople: null, counts: null, notCounted: "Nobody has picked what this counts yet." },
      ],
      aYes: { soFar: "Thimble shop hasn't sent “Biscuits ordered” yet." },
      answers: null,
      typedByHand: [],
    });
  });

  it("are just the waitlist for an idea with no steps, without reading everyone on it", async () => {
    const c = biscuits({ questions: [], idea: { status: "testing" } });
    joins(db, "ash", {}, c.id);
    const reads = vi.spyOn(db, "collection");
    expect(await ideaSignals(THIMBLE, c, db)).toMatchObject({ waitlist: { ideaWaitlisted: 1, ideaVerified: 1 }, steps: [], answers: null });
    expect(reads.mock.calls.flat()).not.toContain("product_users");
  });

  it("say so when they can't be read, and fail nothing around them", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const c = biscuits();
    const broken = failingFirestore(db, { collections: ["signups"] });
    expect(await ideaSignals(THIMBLE, c, broken)).toEqual({ unread: SIGNALS_WORDS.unread });
    expect(await agentIdeas(THIMBLE, { idea: c.id }, broken)).toMatchObject({ status: 200, body: { ideas: [{ whatItIs: BISCUITS.what, signals: { unread: SIGNALS_WORDS.unread } }] } });
  });

  it("are nobody's while the switch is off, and a plain list has none", async () => {
    expect(await ideaSignals(THIMBLE, biscuits({ idea: { justAList: true } }), db)).toBeUndefined();
    vi.stubEnv("IDEA_SIGNALS_ENABLED", "");
    expect(await ideaSignals(THIMBLE, biscuits(), db)).toBeUndefined();
  });
});

describe("Vizzy's get_ideas", () => {
  it("gives them for the one idea asked for, and says how to ask when it lists them all", async () => {
    const c = biscuits();
    joins(db, "ash", {}, c.id);
    const one = (await agentIdeas(THIMBLE, { idea: c.id }, db)).body as { ideas: Array<{ signals?: object }>; numbers?: string };
    expect(one.ideas[0]!.signals).toMatchObject({ waitlist: { ideaWaitlisted: 1 } });
    expect(one.numbers).toBeUndefined();
    const all = (await agentIdeas(THIMBLE, {}, db)).body as typeof one;
    expect(all.ideas[0]).not.toHaveProperty("signals");
    expect(all.numbers).toBe(SIGNALS_WORDS.askForOne);
    vi.stubEnv("IDEA_SIGNALS_ENABLED", "");
    const off = [await agentIdeas(THIMBLE, { idea: c.id }, db), await agentIdeas(THIMBLE, {}, db)];
    expect(JSON.stringify(off)).not.toMatch(/signals|askForOne|"numbers"/);
  });
});

it("keeps every word to the house style", () => {
  const ours = (["ideaWaitlisted", "ideaVerified", "ideaInvited", "stepPeople", "stepFromWaitlist", "yesWanted", "answeredPeople", "pickedPeople"] as const).flatMap((k) => Object.values(MEANINGS[k]));
  for (const line of [...Object.values(SIGNALS_WORDS), ...ours]) expect([dashesIn(line), aiTellsIn(line)], line).toEqual([[], []]);
  expect(MADE < AFTER).toBe(true);
});
