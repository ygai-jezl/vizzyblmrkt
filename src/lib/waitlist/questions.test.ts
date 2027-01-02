import { describe, expect, it } from "vitest";
import type { Question } from "@/lib/types/campaign";
import { answersNamed, answersTo, answersToKeep, askedAs, formQuestions, keepQuestions, QUESTION_ID, questionAsked, questionId, type SentQuestion } from "./questions";

const words = (question_value: string, more: Partial<Question> = {}): Question => ({ question_value, optional: true, answer_value: null, ...more });
const pick = (question_value: string, answer_value: string[], more: Partial<Question> = {}): Question => ({ question_value, optional: true, answer_value, ...more });
const price = (question_value: string, more: Partial<Question> = {}): Question => pick(question_value, ["£8", "£12"], { ask: "price", currency: "GBP", amounts: [800, 1200], ...more });
const sent = ({ was: _was, ...q }: Question): SentQuestion => q;
const said = (question_value: string, answer_value: string, question_id?: string) => ({ question_value, answer_value, optional: true, ...(question_id ? { question_id } : {}) });

describe("a save keeps each question's answers", () => {
  it("gives a question an id the first time it is saved, and the same one after that", () => {
    const [first] = keepQuestions([], [sent(words("What breed?"))], true);
    expect(first!.id).toMatch(QUESTION_ID);
    const [again] = keepQuestions([first!], [sent(first!)], true);
    expect(again).toEqual(first);
  });
  it("keeps one reworded, with the words it had", () => {
    const stored = [words("What breed?", { id: "q_aaaaaaaa" })];
    const [q] = keepQuestions(stored, [{ ...sent(stored[0]!), question_value: "What breed is your dog?" }], true);
    expect(q).toMatchObject({ id: "q_aaaaaaaa", question_value: "What breed is your dog?", was: ["What breed?"] });
  });
  it("knows one reworded that had no id yet, as the editor sends the one its words make", () => {
    const old = words("What breed?");
    const [q] = keepQuestions([old], [{ ...sent(old), id: questionId(old), question_value: "Which breed?" }], true);
    expect(q).toMatchObject({ id: questionId(old), was: ["What breed?"] });
    // A new question with the old words is another question.
    const two = keepQuestions([q!], [sent(q!), sent(words("What breed?"))], true);
    expect(two[1]!.id).not.toBe(q!.id);
    expect(two[1]!.was).toBeUndefined();
  });
  it("never lists the words it says now among the ones it had, and keeps the first and the last nine", () => {
    let q = words("Words 0", { id: "q_aaaaaaaa" });
    for (let i = 1; i <= 12; i++) q = keepQuestions([q], [{ ...sent(q), question_value: `Words ${i}` }], true)[0]!;
    expect(q.was).toEqual(["Words 0", ...Array.from({ length: 9 }, (_, i) => `Words ${i + 3}`)]);
    q = keepQuestions([q], [{ ...sent(q), question_value: "Words 5" }], true)[0]!;
    expect(q.was).not.toContain("Words 5");
    expect(q.was!.at(-1)).toBe("Words 12");
  });
  it("keeps ids and ways to answer for a page that knows nothing of them", () => {
    const stored = [words("What breed?", { id: "q_aaaaaaaa", was: ["Breed?"] }), pick("Treats?", ["Chews", "Biscuits"], { id: "q_bbbbbbbb", ask: "several" }), price("What would you pay?", { id: "q_cccccccc" })];
    const three = stored.map(({ question_value, optional, answer_value }) => ({ question_value, optional, answer_value }));
    expect(keepQuestions(stored, three, true)).toEqual(stored);
    // In another order, and with one of the choices changed.
    const moved = keepQuestions(stored, [three[2]!, { ...three[1]!, answer_value: ["Chews", "Bones"] }, three[0]!], true);
    expect(moved.map((q) => q.id)).toEqual(["q_cccccccc", "q_bbbbbbbb", "q_aaaaaaaa"]);
    expect(moved[1]).toMatchObject({ ask: "several", answer_value: ["Chews", "Bones"] });
    // A price whose labels were typed over is a choice now: nothing reads a label back as money.
    const [typed] = keepQuestions(stored, [{ ...three[2]!, answer_value: ["£8", "A tenner"] }], true);
    expect(typed).toEqual({ question_value: "What would you pay?", optional: true, answer_value: ["£8", "A tenner"], id: "q_cccccccc" });
  });
  it("lets the editor change how a question is answered", () => {
    const stored = [price("What would you pay?", { id: "q_cccccccc" })];
    const [q] = keepQuestions(stored, [{ question_value: "What would you pay?", optional: false, answer_value: ["Less", "More"], id: "q_cccccccc" }], true);
    expect(q).toEqual({ question_value: "What would you pay?", optional: false, answer_value: ["Less", "More"], id: "q_cccccccc" });
  });
  it("gives no two questions one id, whatever it is sent", () => {
    const out = keepQuestions([words("A", { id: "q_aaaaaaaa" })], [sent(words("A", { id: "q_aaaaaaaa" })), sent(words("B", { id: "q_aaaaaaaa" })), sent(words("B"))], true);
    expect(new Set(out.map((q) => q.id)).size).toBe(3);
    expect(out[0]!.id).toBe("q_aaaaaaaa");
  });
  it("adds nothing while the switch is off, and loses nothing either", () => {
    expect(keepQuestions([], [{ ...sent(price("What would you pay?")), id: "q_cccccccc" }], false)).toEqual([pick("What would you pay?", ["£8", "£12"])]);
    const stored = [price("What would you pay?", { id: "q_cccccccc", was: ["Price?"] })];
    expect(keepQuestions(stored, [sent(stored[0]!)], false)).toEqual(stored);
    expect(keepQuestions([words("Old")], [sent(words("Old"))], false)).toEqual([words("Old")]);
  });
});

describe("whose answer it is", () => {
  const breed = words("Which breed?", { id: "q_aaaaaaaa", was: ["What breed?"] });
  const other = words("What breed?", { id: "q_bbbbbbbb" });
  it("goes by the id, whatever the words", () => {
    const a = said("What breed?", "Poodle", "q_bbbbbbbb");
    expect(answersTo(breed, [breed, other], [a])).toEqual([]);
    expect(answersTo(other, [breed, other], [a])).toEqual([a]);
  });
  it("takes an answer older than ids as the question that said those words then", () => {
    const a = said("What breed?", "Poodle");
    expect(answersTo(breed, [breed, other], [a])).toEqual([a]);
    expect(answersTo(other, [breed, other], [a])).toEqual([]);
  });
  it("goes by the words when the question it was given to is gone", () => {
    const a = said("What breed?", "Poodle", "q_zzzzzzzz");
    expect(answersTo(other, [other], [a])).toEqual([a]);
  });
  it("finds the question a journey named before it was reworded, and words no question has as they are", () => {
    const answers = [said("Which breed?", "Poodle", "q_aaaaaaaa"), said("Gone", "Yes")];
    expect(answersNamed([breed], "What breed?", answers).map((a) => a.answer_value)).toEqual(["Poodle"]);
    expect(answersNamed([breed], "Gone", answers).map((a) => a.answer_value)).toEqual(["Yes"]);
    expect(answersNamed([breed], "Which breed?", undefined)).toEqual([]);
  });
  it("lets the words of today win for an answer just sent with no id", () => {
    expect(questionAsked([breed, other], { question_value: "What breed?" })).toBe(other);
    expect(questionAsked([breed], { question_value: "What breed?" })).toBe(breed);
    expect(questionAsked([breed, other], { question_value: "What breed?", question_id: "q_aaaaaaaa" })).toBe(breed);
    expect(questionAsked([breed], { question_value: "Nothing like it" })).toBeUndefined();
  });
});

describe("what a sign-up keeps of its answers", () => {
  const treats = pick("Treats?", ["Chews", "Biscuits"], { id: "q_bbbbbbbb", ask: "several", optional: false });
  const pay = price("What would you pay?", { id: "q_cccccccc" });
  it("keeps a row for each pick once, and what a price came to", () => {
    const rows = answersToKeep([treats, pay], [said("Treats?", "Chews"), said("Treats?", "Biscuits"), said("Treats?", "Chews"), said("What would you pay?", "£12")]);
    expect(rows).toEqual([
      { question_value: "Treats?", optional: false, answer_value: "Chews", question_id: "q_bbbbbbbb" },
      { question_value: "Treats?", optional: false, answer_value: "Biscuits", question_id: "q_bbbbbbbb" },
      { question_value: "What would you pay?", optional: true, answer_value: "£12", question_id: "q_cccccccc", amount: 1200, currency: "GBP" },
    ]);
  });
  it("keeps nothing a visitor makes up: not words beside another question's id, nor an id of theirs", () => {
    expect(answersToKeep([treats], [{ ...said("Rude words", "Chews"), question_id: "q_bbbbbbbb" }])![0]!.question_value).toBe("Treats?");
    expect(answersToKeep([words("Breed?")], [{ ...said("Breed?", "Poodle"), question_id: "q_made_up" }])).toEqual([{ question_value: "Breed?", optional: true, answer_value: "Poodle" }]);
  });
  it("is as it was for a question with no id", () => {
    expect(answersToKeep([words("Breed?", { optional: false })], [said("Breed?", "Poodle")])).toEqual([{ question_value: "Breed?", optional: false, answer_value: "Poodle" }]);
    expect(answersToKeep([words("Breed?")], [])).toBeUndefined();
    expect(answersToKeep([words("Breed?")], undefined)).toBeUndefined();
  });
});

it("gives the form what it asks, and never what it used to say or the amounts behind a price", () => {
  const all = [words("Breed?", { id: "q_aaaaaaaa", was: ["Secret wording"] }), pick("Treats?", ["Chews"], { ask: "several" }), price("Pay?"), pick("Size?", ["S"])];
  expect(all.map(askedAs)).toEqual(["words", "several", "price", "one"]);
  expect(formQuestions(all)).toEqual([
    { id: "q_aaaaaaaa", question_value: "Breed?", optional: true, answer_value: null },
    { question_value: "Treats?", optional: true, answer_value: ["Chews"], several: true },
    { question_value: "Pay?", optional: true, answer_value: ["£8", "£12"] },
    { question_value: "Size?", optional: true, answer_value: ["S"] },
  ]);
});
