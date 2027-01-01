import { describe, expect, it } from "vitest";
import type { Question } from "@/lib/types/campaign";
import type { Answer } from "@/lib/types/signup";
import { answersToKeep, keepQuestions } from "@/lib/waitlist/questions";
import { priceLabel } from "@/lib/waitlist/price";
import { addUpAnswers, EARLIER_ANSWERS } from "./answers";

// Thimble Dog Bakery's questions and the people who answered them. Made up, and counted by hand.
const PRICE: Question = { id: "q_aaaaaaaa", question_value: "What would you pay for a box?", optional: true, answer_value: ["£6", "£8", "£10", "£12", "£15"], ask: "price", currency: "GBP", amounts: [600, 800, 1000, 1200, 1500] };
const FLAVOURS: Question = { id: "q_bbbbbbbb", question_value: "Which flavours would you buy?", optional: true, answer_value: ["Peanut butter", "Carrot", "Beetroot"], ask: "several" };
const WHY: Question = { id: "q_cccccccc", question_value: "Why can't your dog eat meat?", optional: true, answer_value: null };
const ALL = [PRICE, FLAVOURS, WHY];

/** One person's answers, kept the way a sign-up keeps them. */
const person = (questions: Question[], ...said: Array<[Question, ...string[]]>) => ({
  answers: answersToKeep(questions, said.flatMap(([q, ...values]) => values.map((answer_value) => ({ question_value: q.question_value, answer_value, question_id: q.id })))),
});
const times = <T,>(n: number, make: () => T): T[] => Array.from({ length: n }, make);
const count = (questions: Question[], people: Array<{ answers?: Answer[] }>, price?: string | null) => addUpAnswers({ questions }, people, price);
const shown = (r: ReturnType<typeof count>, i = 0) => r.questions[i]!.choices.map((c) => [c.label, c.picked, ...(c.earlier ? ["earlier"] : [])]);

describe("answers to one question, together", () => {
  // 64 joined: 4 said £6, 9 £8, 14 £10, 17 £12 and 8 £15, which is 52. 12 said nothing.
  const people = [
    ...times(4, () => person(ALL, [PRICE, "£6"], [FLAVOURS, "Peanut butter", "Carrot"])),
    ...times(9, () => person(ALL, [PRICE, "£8"], [FLAVOURS, "Peanut butter"])),
    ...times(14, () => person(ALL, [PRICE, "£10"])),
    ...times(17, () => person(ALL, [PRICE, "£12"], [FLAVOURS, "Carrot", "Beetroot", "Peanut butter"])),
    ...times(8, () => person(ALL, [PRICE, "£15"], [WHY, "A secret about Biscuit"])),
    ...times(12, () => person(ALL)),
  ];
  const r = count(ALL, people, "£12 a box");

  it("counts people, and everyone who joined", () => {
    expect([r.joined, r.answered]).toEqual([64, 52]);
    expect(shown(r)).toEqual([["£6", 4], ["£8", 9], ["£10", 14], ["£12", 17], ["£15", 8]]);
    expect(r.questions[0]).toMatchObject({ how: "price", answered: 52, pay: { price: "£12", picked: 25, gavePrice: 52 } });
  });
  it("counts somebody once for each thing they ticked", () => {
    expect(shown(r, 1)).toEqual([["Peanut butter", 30], ["Carrot", 21], ["Beetroot", 17]]);
    expect(r.questions[1]).toMatchObject({ how: "several", answered: 30, pay: null });
  });
  it("says how many answered in their own words, and never what they said", () => {
    expect(r.questions[2]).toMatchObject({ how: "words", answered: 8, choices: [] });
    expect(JSON.stringify(r)).not.toContain("secret");
  });
  it("gives a question nobody has answered its choices at nought", () => {
    expect(shown(count([PRICE], [person([PRICE])]))).toEqual([["£6", 0], ["£8", 0], ["£10", 0], ["£12", 0], ["£15", 0]]);
    expect(count(ALL, [])).toMatchObject({ joined: 0, answered: 0 });
  });
});

describe("who would pay the idea's price", () => {
  const people = [person([PRICE], [PRICE, "£10"]), person([PRICE], [PRICE, "£12"])];
  const pay = (price: string | null, q: Question = PRICE) => count([q], people, price).questions[0]!.pay;

  it("counts a price between two of those offered from the one above it", () => {
    expect(pay("£11 a box")).toEqual({ price: "£11", picked: 1, gavePrice: 2, changed: false });
    expect(pay("£10")).toEqual({ price: "£10", picked: 2, gavePrice: 2, changed: false });
  });
  it.each([["another currency", "€12 a box"], ["less than the lowest offered", "£5"], ["more than the highest offered", "£20 a box"], ["no one price", "£12, or £20 for two"], ["no number", "Free"], ["nothing said", null]])("says nothing for %s", (_what, price) => expect(pay(price)).toBeNull());
  it("says nothing until somebody has given a price", () => {
    expect(count([PRICE], [person([PRICE])], "£12").questions[0]!.pay).toBeNull();
  });
});

describe("a question that has changed since", () => {
  const save = (was: Question[], ...next: Array<Partial<Question>>) => keepQuestions(was, next.map((n, i) => ({ ...was[i]!, ...n, was: undefined })), true);

  it("still counts answers given to its old words", () => {
    const old = [{ ...FLAVOURS }];
    const reworded = save(old, { question_value: "What should we bake first?" });
    const r = count(reworded, [person(old, [old[0]!, "Carrot"]), person(reworded, [reworded[0]!, "Carrot"])]);
    expect(r.questions[0]).toMatchObject({ question: "What should we bake first?", answered: 2 });
    expect(shown(r)[1]).toEqual(["Carrot", 2]);
  });
  it("keeps a price no longer offered on its own row, and still counts it for what they would pay", () => {
    const now = [{ ...PRICE, answer_value: ["£10", "£15"], amounts: [1000, 1500] }];
    const r = count(now, [person([PRICE], [PRICE, "£12"]), person([PRICE], [PRICE, "£8"]), person(now, [now[0]!, "£15"])], "£12");
    expect(shown(r)).toEqual([["£10", 0], ["£15", 1], ["£8", 1, "earlier"], ["£12", 1, "earlier"]]);
    expect(r.questions[0]!.pay).toEqual({ price: "£12", picked: 2, gavePrice: 3, changed: true });
  });
  it("never adds two currencies together, though they share a sign", () => {
    const usd: Question = { ...PRICE, currency: "USD", answer_value: ["$10", "$12"], amounts: [1000, 1200] };
    const cad: Question = { ...usd, currency: "CAD", answer_value: [1000, 1200].map((a) => priceLabel(a, "CAD")) };
    const r = count([cad], [person([usd], [usd, "$12"]), person([cad], [cad, cad.answer_value![0]!])], "$12");
    expect(shown(r)).toEqual([[cad.answer_value![0], 1], [cad.answer_value![1], 0], ["$12 (USD)", 1, "earlier"]]);
    expect(r.questions[0]!.answered).toBe(2);
    expect(r.questions[0]!.pay).toEqual({ price: priceLabel(1200, "CAD"), picked: 0, gavePrice: 1, changed: false });
  });
  it("never repeats an answer that isn't a choice now: it may be somebody's own words", () => {
    const inWords: Question = { ...WHY };
    const now: Question = { ...WHY, answer_value: ["An allergy", "Our choice"] };
    const r = count([now], [person([inWords], [inWords, "Biscuit gets itchy"]), person([inWords], [inWords, "An allergy"]), person([now], [now, "Our choice"])]);
    expect(shown(r)).toEqual([["An allergy", 1], ["Our choice", 1], [EARLIER_ANSWERS, 1, "earlier"]]);
    expect(JSON.stringify(r)).not.toContain("itchy");
  });
  it("leaves out somebody who answered only what the form doesn't ask now", () => {
    const heard: Question = { id: "q_dddddddd", question_value: "How did you hear of us?", optional: true, answer_value: null };
    const people = [...times(3, () => person([heard], [heard, "A friend"])), person([heard, FLAVOURS], [heard, "A poster"], [FLAVOURS, "Carrot"])];
    expect(count([heard, FLAVOURS], people)).toMatchObject({ joined: 4, answered: 4 });
    expect(count([FLAVOURS, PRICE], people)).toMatchObject({ joined: 4, answered: 1, questions: [{ answered: 1 }, { answered: 0 }] });
  });
  it("takes one price from a person, whatever was sent", () => {
    const r = count([PRICE], [person([PRICE], [PRICE, "£8", "£15"])], "£12");
    expect(r.questions[0]).toMatchObject({ answered: 1, pay: { picked: 0, gavePrice: 1 } });
    expect(shown(r).reduce((n, [, c]) => n + Number(c), 0)).toBe(1);
  });
});
